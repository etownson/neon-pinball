// Synthesized sound effects via Web Audio — no audio files needed.

export class Sound {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.5;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.35;
    return this.muted;
  }

  get ok() { return this.ctx && this.ctx.state === 'running' && !this.muted; }

  tone(type, f0, f1, dur, vol = 0.3, delay = 0) {
    if (!this.ok) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  noise(dur, vol, freq, q = 1) {
    if (!this.ok) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur);
  }

  flipper() { this.noise(0.05, 0.5, 2200, 2); this.tone('square', 140, 60, 0.05, 0.12); }
  bumper() { this.tone('square', 900, 200, 0.12, 0.2); this.tone('sawtooth', 450, 90, 0.16, 0.1); }
  sling() { this.tone('triangle', 650, 260, 0.09, 0.3); this.noise(0.04, 0.3, 3000); }
  target() { this.tone('sine', 1320, 1320, 0.14, 0.25); this.tone('sine', 1980, 1980, 0.12, 0.15, 0.05); }
  rollover() { this.tone('sine', 900, 1700, 0.09, 0.2); }
  spinner() { this.tone('square', 2400, 1800, 0.025, 0.06); }
  nudge() { this.noise(0.12, 0.6, 180, 0.7); }
  launch(p) { this.noise(0.35, 0.2 + 0.4 * p, 500 + 700 * p, 0.8); this.tone('sawtooth', 70, 260 + 300 * p, 0.28, 0.12); }
  drain() { this.tone('sawtooth', 420, 40, 0.9, 0.22); this.tone('square', 210, 30, 0.9, 0.08); }
  tilt() { this.tone('square', 110, 100, 0.7, 0.3); this.tone('square', 116, 104, 0.7, 0.2); }
  arp(notes, step = 0.07, type = 'square', vol = 0.15) {
    notes.forEach((n, i) => this.tone(type, n, n * 1.01, step * 1.6, vol, i * step));
  }
  orbit(combo) { const b = 440 * Math.pow(1.06, Math.min(combo, 8) * 2); this.arp([b, b * 1.26, b * 1.5, b * 2], 0.05); }
  jingle() { this.arp([523, 659, 784, 1047, 784, 1047, 1319], 0.08, 'square', 0.14); }
  save() { this.arp([784, 988, 1175], 0.07, 'triangle', 0.25); }
  start() { this.arp([262, 330, 392, 523, 659, 784], 0.06, 'sawtooth', 0.1); }
}
