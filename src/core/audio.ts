import * as THREE from 'three';

/** Procedural sound effects via Web Audio (no audio files needed). */
class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private noise!: AudioBuffer;
  private listener = new THREE.Vector3();
  private listenerYaw = 0;
  volume = 0.8;

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 6;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);
    this.amb = ctx.createGain(); this.amb.gain.value = 0; this.amb.connect(this.master);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  setListener(pos: THREE.Vector3, yaw: number) {
    this.listener.copy(pos);
    this.listenerYaw = yaw;
  }

  /** Returns [gain, pan] for a world position. */
  private spatial(pos?: THREE.Vector3, range = 120): [number, number] {
    if (!pos) return [1, 0];
    const d = pos.distanceTo(this.listener);
    const g = Math.max(0, 1 - d / range) ** 1.6;
    const ang = Math.atan2(pos.x - this.listener.x, pos.z - this.listener.z) - (this.listenerYaw + Math.PI);
    return [g, Math.max(-1, Math.min(1, -Math.sin(ang)))];
  }

  private out(gain: number, pan: number) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = gain;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p).connect(this.sfx);
    return g;
  }

  private burst(dest: AudioNode, t: number, dur: number, freq: number, q = 0.7, type: BiquadFilterType = 'lowpass', vol = 1) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  private tone(dest: AudioNode, t: number, dur: number, f0: number, f1: number, vol = 1, type: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }

  gunshot(kind: 'pistol' | 'smg' | 'ar' | 'dmr' | 'bolt', pos?: THREE.Vector3, suppressed = false) {
    if (!this.ensure()) return;
    const [g, pan] = this.spatial(pos, suppressed ? 60 : 400);
    if (g <= 0.001) return;
    const t = this.ctx!.currentTime;
    const far = pos ? Math.min(1, pos.distanceTo(this.listener) / 150) : 0;
    const d = this.out(g * (suppressed ? 0.35 : 1), pan);
    const big = kind === 'bolt' || kind === 'dmr';
    if (suppressed) {
      this.burst(d, t, 0.09, 1800, 0.5, 'bandpass', 0.9);
      this.tone(d, t, 0.06, 300, 80, 0.5);
      return;
    }
    this.burst(d, t, big ? 0.5 : 0.28, (big ? 2600 : 3800) * (1 - far * 0.7), 0.6, 'lowpass', 1.1);
    this.burst(d, t, 0.05, 6000 * (1 - far * 0.8), 0.9, 'highpass', far > 0.3 ? 0.1 : 0.7);
    this.tone(d, t, big ? 0.35 : 0.18, big ? 140 : 180, 40, big ? 1.1 : 0.8);
    // tail / echo
    this.burst(d, t + 0.08, big ? 0.9 : 0.6, 700, 0.4, 'lowpass', 0.25);
  }

  footstep(pos?: THREE.Vector3, loud = 0.4) {
    if (!this.ensure()) return;
    const [g, pan] = this.spatial(pos, 30);
    if (g <= 0.001) return;
    const t = this.ctx!.currentTime;
    this.burst(this.out(g * loud, pan), t, 0.07 + Math.random() * 0.03, 500 + Math.random() * 400, 1.2, 'bandpass', 1);
  }

  impact(pos: THREE.Vector3, metal = false) {
    if (!this.ensure()) return;
    const [g, pan] = this.spatial(pos, 50);
    if (g <= 0.001) return;
    const t = this.ctx!.currentTime;
    const d = this.out(g * 0.5, pan);
    if (metal) this.tone(d, t, 0.25, 1800 + Math.random() * 1500, 900, 0.3, 'triangle');
    this.burst(d, t, 0.06, 2500, 0.8, 'bandpass', 0.8);
  }

  /** Knife swing whoosh. */
  swing() {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.5, 0.1);
    this.burst(d, t, 0.16, 900, 1.4, 'bandpass', 0.9);
    this.burst(d, t + 0.03, 0.12, 2400, 1.8, 'bandpass', 0.5);
  }

  /** Knife connecting with a target. */
  stab() {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.7, 0);
    this.tone(d, t, 0.09, 180, 60, 0.9);
    this.burst(d, t, 0.07, 700, 1.2, 'lowpass', 0.9);
  }

  click(freq = 1400, vol = 0.25) {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    this.tone(this.out(vol, 0), t, 0.04, freq, freq * 0.7, 1, 'square');
  }

  reload(stage: number) {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.5, 0.1);
    this.burst(d, t, 0.05, stage === 0 ? 1200 : 2200, 3, 'bandpass', 1);
    this.tone(d, t, 0.05, stage === 0 ? 400 : 900, 300, 0.4, 'square');
  }

  hit(head = false) {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.35, 0);
    this.tone(d, t, 0.06, head ? 2600 : 1700, head ? 2400 : 1500, 0.6, 'triangle');
  }

  hurt() {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.6, 0);
    this.tone(d, t, 0.2, 220, 90, 0.8);
    this.burst(d, t, 0.15, 600, 1, 'lowpass', 0.6);
  }

  ui(kind: 'ok' | 'error' | 'pick' | 'open' | 'coin' | 'level') {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.25, 0);
    if (kind === 'ok') { this.tone(d, t, 0.1, 880, 880, 0.7, 'triangle'); this.tone(d, t + 0.08, 0.16, 1320, 1320, 0.7, 'triangle'); }
    if (kind === 'error') { this.tone(d, t, 0.25, 200, 150, 0.8, 'sawtooth'); }
    if (kind === 'pick') { this.tone(d, t, 0.08, 1200, 1600, 0.5, 'triangle'); }
    if (kind === 'open') { this.burst(d, t, 0.18, 900, 1, 'bandpass', 0.7); }
    if (kind === 'coin') { this.tone(d, t, 0.08, 1500, 1500, 0.5, 'square'); this.tone(d, t + 0.07, 0.2, 2000, 2000, 0.5, 'square'); }
    if (kind === 'level') [660, 880, 1100, 1320].forEach((f, i) => this.tone(d, t + i * 0.08, 0.2, f, f, 0.6, 'triangle'));
  }

  alarm() {
    if (!this.ensure()) return;
    const t = this.ctx!.currentTime;
    const d = this.out(0.35, 0);
    for (let i = 0; i < 4; i++) this.tone(d, t + i * 0.35, 0.3, 700, 1100, 0.6, 'sawtooth');
  }

  /** Wind + distant sea ambience. */
  startAmbience() {
    if (!this.ensure()) return;
    const ctx = this.ctx!;
    if ((this as any)._amb) { this.amb.gain.setTargetAtTime(0.18, ctx.currentTime, 1); return; }
    const src = ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 260;
    lfo.connect(lfoGain).connect(f.frequency);
    src.connect(f).connect(this.amb);
    src.start(); lfo.start();
    (this as any)._amb = src;
    this.amb.gain.setTargetAtTime(0.18, ctx.currentTime, 1);
  }
  stopAmbience() {
    if (this.ctx) this.amb.gain.setTargetAtTime(0, this.ctx.currentTime, 0.5);
  }
}

export const audio = new AudioEngine();
