const { createHash } = require("node:crypto");
const { MessageFlags, EmbedBuilder, escapeMarkdown } = require("discord.js");
const name = "Translate to English";
const languages = new Map([["es", "Spanish"], ["pt", "Portuguese"], ["fr", "French"]]);
const unavailable = "Translation is temporarily unavailable. Please try again later.";
const busy = "Translation is busy. Please try again shortly.";

function settings(env) {
  function limit(key, fallback, minimum = 1, maximum = 2147483647) {
    const value = Number(env["TRANSLATION_" + key] ?? fallback);
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw Error(key);
    return value;
  }
  function ids(key) {
    const raw = env["TRANSLATION_" + key]?.trim();
    if (!raw) return [];
    const list = raw.split(",").map(s => s.trim());
    if (list.some(id => !/^\d{17,20}$/.test(id))) throw Error(key);
    return list;
  }
  const guild = env.TRANSLATION_GUILD_ID;
  const url = new URL(env.LIBRETRANSLATE_URL || "http://127.0.0.1:5000");
  if (!/^\d{17,20}$/.test(guild) || url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" || url.username || url.password || url.href !== url.origin + "/")
    throw Error("Invalid translation configuration");
  return {
    guild, origin: url.origin, channels: ids("CHANNEL_IDS"), roles: ids("ROLE_IDS"),
    cooldown: limit("COOLDOWN_MS", 5000, 0),
    minute: limit("MAX_PER_MINUTE", 10),
    day: limit("MAX_PER_DAY", 100),
    global: limit("GLOBAL_MAX_PER_MINUTE", 10),
    workers: limit("MAX_CONCURRENT", 1),
    queue: limit("MAX_QUEUE_SIZE", 3, 0),
    length: limit("MAX_CHARACTERS", 2000),
    timeout: limit("TIMEOUT_MS", 30000),
    ttl: limit("CACHE_TTL_HOURS", 720, 0) * 3600000,
    cleanup: limit("CACHE_CLEANUP_MINUTES", 60, 1, 35791),
  };
}

function limiter(config) {
  const users = new Map();
  const global = [];
  const prune = (times, cutoff) => {
    while (times.length && times[0] <= cutoff) times.shift();
  };
  let nextSweep = 0;
  return (id, now) => {
    const cutoff = now - Math.max(86400000, config.cooldown);
    if (now >= nextSweep) {
      for (const [key, times] of users) if (times.at(-1) <= cutoff) users.delete(key);
      nextSweep = now + 60000;
    }
    const times = users.get(id) || [];
    prune(times, cutoff);
    prune(global, now - 60000);
    if (now - times.at(-1) < config.cooldown) return "Please wait before translating again.";
    if (times.at(-config.minute) > now - 60000) return "Your translation limit for this minute has been reached.";
    if (times.at(-config.day) > now - 86400000) return "Your daily translation limit has been reached.";
    if (global.length >= config.global) return busy;
    times.push(now);
    global.push(now);
    users.set(id, times);
  };
}

async function translate(config, post, q) {
  const signal = AbortSignal.timeout(config.timeout);
  async function request(path, body) {
    const response = await post(config.origin + path, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error("Service failure");
    return response.json();
  }
  const detected = await request("/detect", { q });
  if (!Array.isArray(detected) || !/^[a-z]{2,3}(-[a-zA-Z]+)?$/.test(detected[0]?.language || ""))
    throw Error("Invalid detection");
  const language = detected[0].language;
  if (language === "en") return { language, text: "" };
  if (!languages.has(language)) return null;
  async function step(input, source, target) {
    const { translatedText } = await request("/translate", { q: input, source, target, format: "text" });
    if (typeof translatedText !== "string" || !translatedText.trim()) throw Error("Invalid translation");
    return translatedText;
  }
  // The deployed es_en 1.9 model repeats tokens. Keep both steps in one job and timeout.
  if (language === "es") {
    const portuguese = await step(q, "es", "pt");
    return { language, text: await step(portuguese, "pt", "en") };
  }
  return { language, text: await step(q, language, "en") };
}

function createHandler(env = process.env, post = fetch, now = Date.now, cachePath = "translation.db") {
  let config, cache;
  if (env.TRANSLATION_ENABLED === "true") {
    try {
      config = settings(env);
      if (config.ttl) cache = require("../lib/translationCache")(cachePath, config.ttl, config.cleanup);
    } catch {
      config = null;
      console.warn("[translation] initialization failed");
    }
  }
  const admit = limiter(config);
  const pending = new Map();
  const queue = [];
  let active = 0;

  async function lookup(key, q) {
    const found = await cache?.get(key).catch(() => undefined);
    if (found) return found;
    const result = await translate(config, post, q);
    if (result) await cache?.put(key, result).catch(() => {});
    return result;
  }

  function schedule(q) {
    const key = createHash("sha256").update("en-v2:").update(q).digest("hex");
    if (pending.has(key)) return pending.get(key);
    if (active >= config.workers && queue.length >= config.queue) return busy;
    const job = new Promise(resolve => {
      async function run() {
        active++;
        try {
          resolve(await lookup(key, q));
        } catch {
          resolve(unavailable);
        } finally {
          pending.delete(key);
          active--;
          queue.shift()?.();
        }
      }
      if (active < config.workers) run();
      else queue.push(run);
    });
    pending.set(key, job);
    return job;
  }

  return async interaction => {
    if (!interaction.isMessageContextMenuCommand() || interaction.commandName !== name) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reply = payload => interaction.editReply({ allowedMentions: { parse: [], repliedUser: false }, ...payload });
    const notice = content => reply({ content });
    if (!config || env.TRANSLATION_ENABLED !== "true") return notice("Translation is disabled.");
    const roles = interaction.member?.roles;
    if (interaction.guildId !== config.guild ||
        (config.channels.length && !config.channels.includes(interaction.channelId)) ||
        (config.roles.length && !config.roles.some(id => Array.isArray(roles) ? roles.includes(id) : roles?.cache?.has(id))))
      return notice("Translation is not available here or for your roles.");
    const raw = interaction.targetMessage?.content || "";
    if (raw.length > config.length) return notice("Please choose a message of at most " + config.length + " characters.");
    // Never resolve Discord entities to display names or send their identifiers.
    const q = raw.replace(/<(?:@[!&]?|#|a?:[\w]+:|\/[\w -]+:)\d+>/g, " ")
      .replace(/https?:\/\/\S+|@\S+|\b\d{17,20}\b/gi, " ").trim();
    if (!q) return notice("Please choose a message containing text.");
    const denied = admit(interaction.user.id, now());
    if (denied) return notice(denied);
    const result = await schedule(q);
    if (typeof result === "string") return notice(result);
    if (!result) return notice("Only Spanish, Portuguese and French can be translated to English.");
    if (result.language === "en") return notice("This message is already in English.");
    const text = escapeMarkdown(result.text).replace(/@/g, "@\u200b");
    const embed = new EmbedBuilder()
      .setTitle(languages.get(result.language) + " → English")
      .setDescription(text.length > 4096 ? text.slice(0, 4095) + "…" : text);
    return reply({ embeds: [embed] });
  };
}

module.exports = { createHandler, name };
