const { createHash } = require("node:crypto");
const { MessageFlags, EmbedBuilder, escapeMarkdown } = require("discord.js");
const name = "Translate to English";
const spanishName = "Traducir al español";
const spanishLabels = { en: "Inglés", pt: "Portugués", fr: "Francés" };
const languages = new Map([["en", "English"], ["es", "Spanish"], ["pt", "Portuguese"], ["fr", "French"]]);
const unavailable = ["Translation is temporarily unavailable. Please try again later.", "La traducción no está disponible. Volvé a intentar más tarde."];
const busy = ["Translation is busy. Please try again shortly.", "Hay muchas solicitudes. Volvé a intentar en unos segundos."];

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
    timeout: limit("TIMEOUT_MS", 30000, 1, 90000),
    startup: limit("STARTUP_TIMEOUT_MS", 60000, 1, 90000),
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
    if (now - times.at(-1) < config.cooldown) return ["Please wait before translating again.", "Esperá antes de volver a traducir."];
    if (times.at(-config.minute) > now - 60000) return ["Your translation limit for this minute has been reached.", "Alcanzaste el límite de traducciones por minuto."];
    if (times.at(-config.day) > now - 86400000) return ["Your daily translation limit has been reached.", "Alcanzaste el límite diario de traducciones."];
    if (global.length >= config.global) return busy;
    times.push(now);
    global.push(now);
    users.set(id, times);
  };
}

async function translate(config, post, q, target) {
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
  if (language === target) return { language, text: "" };
  if (!languages.has(language)) return null;
  async function step(input, source, destination) {
    const { translatedText } = await request("/translate", { q: input, source, target: destination, format: "text" });
    if (typeof translatedText !== "string" || !translatedText.trim()) throw Error("Invalid translation");
    return translatedText;
  }
  // The deployed es_en 1.9 model repeats tokens. Keep both steps in one job and timeout.
  if (language === "es") {
    const portuguese = await step(q, "es", "pt");
    return { language, text: await step(portuguese, "pt", "en") };
  }
  // Reuse the English paths to avoid loading a separate pt_es model.
  if (target === "es" && language !== "en") {
    const english = await step(q, language, "en");
    return { language, text: await step(english, "en", "es") };
  }
  return { language, text: await step(q, language, target) };
}

function createHandler(env = process.env, post = fetch, now = Date.now, cachePath = "translation.db",
                       acquire = require("../lib/translationLease").acquire) {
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

  async function lookup(key, q, target, deadline) {
    // Another requester may have populated the cache during the Discord edit.
    if (cache) {
      const cached = await cache.get(key).catch(() => undefined);
      if (cached) return cached;
    }
    const remaining = deadline - now();
    if (remaining <= 0) return unavailable;
    const release = await acquire(Math.min(config.startup, remaining));
    let completed = false;
    let result;
    try {
      const timeout = Math.min(config.timeout, deadline - now());
      if (timeout <= 0) return unavailable;
      result = await translate({ ...config, timeout }, post, q, target);
      completed = true;
    } finally {
      release(completed);
    }
    if (result && cache) await cache.put(key, result).catch(() => {});
    return result;
  }

  function schedule(key, q, target, deadline) {
    if (pending.has(key)) return pending.get(key);
    if (active >= config.workers && queue.length >= config.queue) return busy;
    const job = new Promise(resolve => {
      async function run() {
        active++;
        try {
          resolve(await lookup(key, q, target, deadline));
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
    if (!interaction.isMessageContextMenuCommand() || ![name, spanishName].includes(interaction.commandName)) return;
    const spanish = interaction.commandName === spanishName;
    const target = spanish ? "es" : "en";
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const reply = payload => interaction.editReply({ allowedMentions: { parse: [], repliedUser: false }, ...payload });
    const notice = (english, localized) => reply({ content: spanish ? localized : english });
    if (!config || env.TRANSLATION_ENABLED !== "true") return notice("Translation is disabled.", "La traducción está desactivada.");
    const roles = interaction.member?.roles;
    if (interaction.guildId !== config.guild ||
        (config.channels.length && !config.channels.includes(interaction.channelId)) ||
        (config.roles.length && !config.roles.some(id => Array.isArray(roles) ? roles.includes(id) : roles?.cache?.has(id))))
      return notice("Translation is not available here or for your roles.", "La traducción no está disponible en este canal o para tus roles.");
    const raw = interaction.targetMessage?.content || "";
    if (raw.length > config.length) return notice("Please choose a message of at most " + config.length + " characters.", "Elegí un mensaje de hasta " + config.length + " caracteres.");
    // Never resolve Discord entities to display names or send their identifiers.
    const q = raw.replace(/<(?:@[!&]?|#|a?:[\w]+:|\/[\w -]+:)\d+>/g, " ")
      .replace(/https?:\/\/\S+|@\S+|\b\d{17,20}\b/gi, " ").trim();
    if (!q) return notice("Please choose a message containing text.", "Elegí un mensaje que tenga texto.");
    const denied = admit(interaction.user.id, now());
    if (denied) return notice(...denied);
    const key = createHash("sha256").update(target + "-v2:").update(q).digest("hex");
    // Cache reads consume neither a worker slot nor a container lease. Limits
    // still apply. Cap total admission + queue + cold start + inference time.
    const deadline = now() + 120000;
    let result = cache && await cache.get(key).catch(() => undefined);
    if (!result) {
      await notice("Preparing translation… This may take a minute.",
        "Preparando la traducción… Puede tardar un minuto.");
      let timer;
      try {
        result = await Promise.race([
          schedule(key, q, target, deadline),
          new Promise(resolve => {
            timer = setTimeout(() => resolve(unavailable), Math.max(0, deadline - now()));
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    if (Array.isArray(result)) return notice(...result);
    if (!result) return notice("Only Spanish, Portuguese and French can be translated to English.", "Solo se puede traducir del inglés, portugués o francés al español.");
    if (result.language === target) return notice("This message is already in English.", "Este mensaje ya está en español.");
    const text = escapeMarkdown(result.text).replace(/@/g, "@\u200b");
    const embed = new EmbedBuilder()
      .setTitle(spanish ? spanishLabels[result.language] + " → Español" : languages.get(result.language) + " → English")
      .setDescription(text.length > 4096 ? text.slice(0, 4095) + "…" : text);
    return reply({ content: null, embeds: [embed] });
  };
}

module.exports = { createHandler, name, spanishName };
