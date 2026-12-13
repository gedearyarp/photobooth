// Tiny synth so the booth has sound without shipping any audio files.
let ctx: AudioContext | null = null;

export function unlockAudio() {
  if (typeof window === "undefined") return;
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
  }
  if (ctx.state === "suspended") ctx.resume();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", gain = 0.12) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t = ctx.currentTime + start;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export function tick() {
  tone(1320, 0, 0.08, "triangle", 0.1);
}

export function chime() {
  // little original "post office bell" motif
  [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.11, 0.5, "triangle", 0.08));
}

export function shutter() {
  if (!ctx) return;
  const len = Math.floor(ctx.sampleRate * 0.12);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 1800;
  const g = ctx.createGain();
  g.gain.value = 0.35;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
}

export function printer(seconds: number) {
  if (!ctx) return;
  const steps = Math.floor(seconds / 0.18);
  for (let i = 0; i < steps; i++) tone(110 + (i % 2) * 18, i * 0.18, 0.12, "square", 0.025);
}
