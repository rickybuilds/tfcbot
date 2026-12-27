// Short synthesized effects, unlocked by a player gesture.
export function slotAudio() {
  let context, master, noise, muted = false;
  try { muted = localStorage.getItem("fort-muted") === "1"; } catch {}
  const button = document.createElement("button");
  button.className = "fort-sound";
  function label() {
    button.textContent = muted ? "Sound off" : "Sound on";
    button.setAttribute("aria-pressed", String(!muted));
  }
  label();
  function unlock() {
    if (muted || !window.AudioContext) return;
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        master.gain.value = 0.22;
        master.connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === "suspended") context.resume().catch(() => {});
    } catch { muted = true; label(); }
  }
  function play(event) {
    if (!master || muted || document.hidden || !button.isConnected || button.closest("[hidden]")) return;
    const now = context.currentTime;
    function pulse(from, to, duration, volume, delay = 0, hiss = false) {
      const start = now + delay;
      const env = context.createGain();
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(volume, start + 0.005);
      env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      env.connect(master);
      const source = hiss ? context.createBufferSource() : context.createOscillator();
      const filter = hiss ? context.createBiquadFilter() : source;
      if (hiss) {
        source.buffer = noise;
        source.loop = true;
        filter.type = "bandpass";
        source.connect(filter);
      }
      filter.frequency.setValueAtTime(from, start);
      filter.frequency.exponentialRampToValueAtTime(to, start + duration);
      filter.connect(env);
      source.start(start);
      source.stop(start + duration);
    }
    switch (event) {
      case "spin":
        pulse(220, 70, .2, .55);
        pulse(450, 2400, 1.9, .38, 0, true);
        for (let i = 0; i < 13; i++) pulse(1350, 520, .048, .21, i * .052 + i*i*.003, true);
        break;
      case "stop":
        pulse(160, 44, .17, .62);
        pulse(3200, 700, .1, .6, 0, true);
        break;
      case "flag": pulse(520, 1180, .28, .34); break;
      case "defense": pulse(1900, 160, .25, .85, 0, true); pulse(130, 40, .22, .5); break;
      case "win": pulse(1180, 1150, .48, .28); pulse(2340, 2300, .32, .14, .04); break;
      case "bonus": pulse(280, 1240, .6, .46); pulse(560, 2480, .5, .19, .08); break;
    }
  }
  function silence() {
    if (master) master.gain.value = 0;
  }
  button.onclick = () => {
    muted = !muted;
    try { localStorage.setItem("fort-muted", muted ? "1" : "0"); } catch {}
    label();
    unlock();
    if (master) master.gain.value = muted ? 0 : .22;
    play("win");
  };
  return { button, unlock, play, silence, enable() {
    if (master && !muted) master.gain.value = .22;
  }};
}
