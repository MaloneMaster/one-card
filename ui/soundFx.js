let audioCtx = null;
let muted = false;
let cachedNoiseBuffer = null;

function getAudioContext() {
  if (muted) return null;
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function getNoiseBuffer(ctx) {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 0.16);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  cachedNoiseBuffer = buffer;
  return buffer;
}

function playTone(freq, duration, type = "triangle", gainPeak = 0.08, slideTo = null, delay = 0) {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (slideTo !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function playFilteredNoise({ filterType = "bandpass", freq = 1400, q = 1.6, duration = 0.045, gainPeak = 0.07, delay = 0 }) {
  const ctx = getAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(freq, now);
  filter.Q.setValueAtTime(q, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + duration + 0.01);
}

export function isMuted() {
  return muted;
}

export function toggleMute() {
  muted = !muted;
  return muted;
}

export function playCardSnap() {
  playFilteredNoise({
    filterType: "bandpass",
    freq: 1900,
    q: 1.8,
    duration: 0.042,
    gainPeak: 0.075,
  });
  playTone(620, 0.038, "triangle", 0.03, 280);
}

export function playFeltLand() {
  playFilteredNoise({
    filterType: "lowpass",
    freq: 360,
    q: 0.9,
    duration: 0.055,
    gainPeak: 0.09,
  });
  playTone(135, 0.05, "sine", 0.04, 62);
}

export function playCardFlick() {
  playCardSnap();
}

export function playChipClink() {
  playTone(1880, 0.065, "sine", 0.045, 2120, 0);
  playTone(2680, 0.075, "sine", 0.038, 2400, 0.03);
  playFilteredNoise({
    filterType: "highpass",
    freq: 3200,
    q: 1.1,
    duration: 0.025,
    gainPeak: 0.028,
    delay: 0.004,
  });
}

export function playAttackHit(tier = 1) {
  const safeTier = Math.max(1, Math.min(3, tier));
  const baseFreq = safeTier === 3 ? 130 : safeTier === 2 ? 155 : 180;
  const duration = 0.14 + safeTier * 0.035;
  const peak = 0.06 + safeTier * 0.018;
  playTone(baseFreq, duration, "sawtooth", peak, 52);
  playTone(baseFreq * 2, 0.08, "square", 0.025 + safeTier * 0.008, 90, 0.015);
  playFilteredNoise({
    filterType: "lowpass",
    freq: 600 + safeTier * 220,
    q: 1.2,
    duration: 0.09,
    gainPeak: 0.07 + safeTier * 0.015,
  });
}

export function playShieldDing() {
  playTone(880, 0.15, "sine", 0.06, 1320);
  playTone(1320, 0.19, "triangle", 0.045, 1760, 0.05);
}

export function playOneCardAlert() {
  playTone(740, 0.1, "triangle", 0.065, 987, 0);
  playTone(987, 0.15, "triangle", 0.065, 1175, 0.08);
}

export function playWinFanfare() {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, idx) => {
    playTone(n, 0.24, "triangle", 0.06, null, idx * 0.075);
  });
}
