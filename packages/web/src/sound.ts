/**
 * 効果音。Web Audio API で合成するので音声ファイルは不要。
 * ブラウザの自動再生制限のため、最初のユーザー操作で unlock() を呼ぶ。
 */
export type SoundName =
  | 'submit'
  | 'reveal'
  | 'move'
  | 'marker'
  | 'swing'
  | 'whiff'
  | 'foul'
  | 'out'
  | 'single'
  | 'double'
  | 'homerun'
  | 'strike'
  | 'ball'
  | 'strikeout'
  | 'walk'
  | 'score'
  | 'pitcherChange'
  | 'fatigue'
  | 'inning'
  | 'win'
  | 'lose'
  | 'draw'
  | 'click'
  | 'dice';

class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;
  volume = 0.6;

  constructor() {
    try {
      const s = localStorage.getItem('atbat-sound');
      if (s) {
        const o = JSON.parse(s);
        this.muted = !!o.muted;
        this.volume = typeof o.volume === 'number' ? o.volume : 0.6;
      }
    } catch {
      /* 保存できない環境でも動かす */
    }
  }

  private save() {
    try {
      localStorage.setItem('atbat-sound', JSON.stringify({ muted: this.muted, volume: this.volume }));
    } catch {
      /* noop */
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.applyVolume();
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.applyVolume();
    this.save();
  }
  setVolume(v: number) {
    this.volume = v;
    this.applyVolume();
    this.save();
  }
  private applyVolume() {
    if (this.master && this.ctx) this.master.gain.setValueAtTime(this.muted ? 0 : this.volume * 0.5, this.ctx.currentTime);
  }

  // ---- 部品 ----
  private tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.3, endFreq?: number) {
    const c = this.ctx!;
    const t = c.currentTime + start;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  private noise(start: number, dur: number, gain = 0.3, filter: BiquadFilterType = 'bandpass', f0 = 1000, f1?: number, q = 1) {
    const c = this.ctx!;
    const t = c.currentTime + start;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const bf = c.createBiquadFilter();
    bf.type = filter;
    bf.Q.value = q;
    bf.frequency.setValueAtTime(f0, t);
    if (f1) bf.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bf).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }
  private arp(notes: number[], step: number, dur: number, type: OscillatorType = 'triangle', gain = 0.22, start = 0) {
    notes.forEach((f, i) => this.tone(f, start + i * step, dur, type, gain));
  }
  private crack() {
    this.noise(0, 0.12, 0.7, 'highpass', 2500, undefined, 0.7);
    this.tone(1800, 0, 0.05, 'square', 0.15, 600);
  }

  play(name: SoundName) {
    if (!this.ctx || this.muted) return;
    const N = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
    switch (name) {
      case 'click':
        this.tone(900, 0, 0.04, 'square', 0.06);
        break;
      case 'submit':
        this.noise(0, 0.12, 0.25, 'bandpass', 3000, 1500, 2);
        this.noise(0.1, 0.1, 0.2, 'bandpass', 2500, 1200, 2);
        break;
      case 'reveal':
        this.noise(0, 0.06, 0.3, 'highpass', 4000);
        this.tone(1200, 0.02, 0.08, 'triangle', 0.15);
        break;
      case 'move':
        this.tone(500, 0, 0.18, 'sine', 0.2, 900);
        break;
      case 'marker':
        this.tone(660, 0, 0.07, 'sine', 0.2, 520);
        break;
      case 'dice':
        for (let i = 0; i < 5; i++) this.noise(i * 0.06, 0.04, 0.25, 'bandpass', 2000 + Math.random() * 2000, undefined, 4);
        break;
      case 'swing':
        this.noise(0, 0.25, 0.35, 'bandpass', 400, 2500, 1.5);
        break;
      case 'whiff':
        this.tone(320, 0.05, 0.35, 'sawtooth', 0.12, 120);
        break;
      case 'foul':
        this.noise(0, 0.06, 0.4, 'bandpass', 1200, undefined, 3);
        this.tone(330, 0, 0.12, 'triangle', 0.2);
        break;
      case 'out':
        this.noise(0, 0.08, 0.4, 'bandpass', 900, undefined, 2);
        this.tone(220, 0.05, 0.3, 'triangle', 0.25, 160);
        break;
      case 'single':
        this.crack();
        this.arp([N(72), N(76)], 0.1, 0.18, 'triangle', 0.2, 0.12);
        break;
      case 'double':
        this.crack();
        this.arp([N(72), N(76), N(79)], 0.09, 0.2, 'triangle', 0.22, 0.12);
        break;
      case 'homerun':
        this.crack();
        this.noise(0.15, 1.8, 0.25, 'bandpass', 800, 1500, 0.5);
        this.arp([N(72), N(76), N(79), N(84)], 0.11, 0.25, 'square', 0.12, 0.15);
        this.arp([N(79), N(84), N(88)], 0.0, 0.9, 'triangle', 0.15, 0.62);
        this.arp([N(60), N(67)], 0.0, 0.9, 'sawtooth', 0.06, 0.62);
        break;
      case 'strike':
        this.tone(N(81), 0, 0.12, 'square', 0.1);
        this.tone(N(76), 0.12, 0.18, 'square', 0.1);
        break;
      case 'ball':
        this.tone(N(64), 0, 0.2, 'sine', 0.2);
        break;
      case 'strikeout':
        this.arp([N(76), N(72), N(67), N(60)], 0.1, 0.2, 'square', 0.1);
        break;
      case 'walk':
        this.arp([N(67), N(72), N(76)], 0.08, 0.18, 'sine', 0.2);
        break;
      case 'score':
        this.tone(N(88), 0, 0.1, 'square', 0.1);
        this.tone(N(93), 0.08, 0.35, 'square', 0.1);
        break;
      case 'pitcherChange':
        this.arp([N(60), N(64), N(67)], 0, 0.6, 'triangle', 0.12);
        this.arp([N(65), N(69), N(72)], 0, 0.6, 'triangle', 0.12, 0.45);
        break;
      case 'fatigue':
        this.tone(180, 0, 0.6, 'sawtooth', 0.1, 120);
        this.tone(185, 0.05, 0.6, 'sawtooth', 0.08, 110);
        break;
      case 'inning':
        this.arp([N(67), N(72), N(74), N(79)], 0.09, 0.18, 'triangle', 0.15);
        break;
      case 'win':
        this.arp([N(72), N(72), N(72), N(76), N(79)], 0.12, 0.25, 'square', 0.12);
        this.arp([N(84), N(88), N(91)], 0, 1.0, 'triangle', 0.15, 0.65);
        break;
      case 'lose':
        this.arp([N(67), N(66), N(65), N(64)], 0.22, 0.35, 'triangle', 0.15);
        this.tone(N(52), 0.9, 0.9, 'sawtooth', 0.08);
        break;
      case 'draw':
        this.arp([N(67), N(72), N(67)], 0.18, 0.3, 'triangle', 0.15);
        break;
    }
  }
}

export const sound = new Sound();
