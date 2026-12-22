// Sonido sintetizado con WebAudio: sin archivos de audio.
export class GameAudio {
  constructor() { this.ctx = null; this.enabled = true; }
  unlock() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* sin audio */ } }
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  }
  tone(freq, dur = 0.12, type = 'sine', gain = 0.18, slideTo = null) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + dur);
  }
  noise(dur = 0.08, gain = 0.25, freq = 900) {
    if (!this.ctx || !this.enabled) return;
    const t = this.ctx.currentTime;
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    const src = this.ctx.createBufferSource(); src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.ctx.destination);
    src.start(t);
  }
  hit(power = 1) { this.noise(0.09, Math.min(0.4, 0.18 * power), 700); this.tone(90, 0.14, 'sine', 0.3, 45); }
  block() { this.noise(0.05, 0.15, 1800); this.tone(220, 0.07, 'triangle', 0.12); }
  whiff() { this.noise(0.12, 0.06, 2400); }
  // Aviso del bot: puño = dos pitidos agudos; patada = tono grave descendente.
  warning(type) {
    if (type === 'kick') { this.tone(180, 0.35, 'sawtooth', 0.16, 70); this.tone(90, 0.3, 'sine', 0.2, 50); }
    else { this.tone(1175, 0.11, 'square', 0.10); setTimeout(() => this.tone(1175, 0.11, 'square', 0.10), 150); }
  }
  bell() { [880, 1320].forEach((f, i) => setTimeout(() => this.tone(f, 0.5, 'sine', 0.14), i * 60)); }
  ko() { this.tone(320, 0.7, 'sawtooth', 0.16, 60); this.bell(); }
  vibrate(ms = 40) { try { navigator.vibrate?.(ms); } catch { /* no soportado */ } }
}
