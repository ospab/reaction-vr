// Звук целиком синтезируется через WebAudio — внешние аудиофайлы не нужны.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.music = false;
    this.bpm = 110;
    this.step = 0;
    this.nextT = 0;
    this.kicks = [];
    this.beatQueue = [];
  }

  /** Вызывать из обработчика пользовательского жеста (клик / курок / старт VR). */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        const comp = this.ctx.createDynamicsCompressor();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.85;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {
      console.warn('Audio unavailable', e);
    }
  }

  _dest(pan) {
    const c = this.ctx;
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      p.connect(this.master);
      return p;
    }
    return this.master;
  }

  tone({ f = 440, f2 = null, dur = 0.15, type = 'sine', vol = 0.3, delay = 0, pan = 0, attack = 0.004 }) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + Math.max(0, delay);
    const osc = c.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t);
    if (f2) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this._dest(pan));
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  noise({ dur = 0.2, vol = 0.3, type = 'lowpass', freq = 1000, freq2 = null, delay = 0, pan = 0 }) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + Math.max(0, delay);
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = c.createBiquadFilter();
    flt.type = type;
    flt.frequency.setValueAtTime(freq, t);
    if (freq2) flt.frequency.exponentialRampToValueAtTime(Math.max(20, freq2), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(this._dest(pan));
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  // ---------- игровые звуки ----------

  hit(combo, pan = 0) {
    const scale = [0, 2, 4, 7, 9];
    const n = Math.min(combo, 14);
    const semi = scale[n % 5] + 12 * Math.floor(n / 5);
    const f = 392 * Math.pow(2, semi / 12);
    this.tone({ f, f2: f * 1.5, dur: 0.14, type: 'triangle', vol: 0.32, pan });
    this.tone({ f: f * 2, dur: 0.09, type: 'sine', vol: 0.12, pan, delay: 0.02 });
    this.noise({ dur: 0.05, vol: 0.06, type: 'highpass', freq: 5000, pan });
  }

  gold(pan = 0) {
    [659, 784, 988, 1319, 1568].forEach((f, i) => {
      this.tone({ f, dur: 0.2, type: 'square', vol: 0.1, delay: i * 0.05, pan });
      this.tone({ f: f * 2, dur: 0.18, type: 'sine', vol: 0.08, delay: i * 0.05, pan });
    });
  }

  bomb(pan = 0) {
    this.noise({ dur: 0.5, vol: 0.6, type: 'lowpass', freq: 2200, freq2: 90, pan });
    this.tone({ f: 170, f2: 38, dur: 0.45, type: 'sawtooth', vol: 0.35, pan });
  }

  miss() {
    this.tone({ f: 220, f2: 110, dur: 0.12, type: 'sine', vol: 0.18 });
    this.noise({ dur: 0.07, vol: 0.08, type: 'bandpass', freq: 1200 });
  }

  expire() {
    this.tone({ f: 320, f2: 170, dur: 0.2, type: 'triangle', vol: 0.14 });
  }

  comboUp(level) {
    const root = 523 * Math.pow(2, Math.min(level, 4) / 12 * 2);
    [1, 1.26, 1.5, 2].forEach((m, i) => this.tone({ f: root * m, dur: 0.35, type: 'triangle', vol: 0.12, delay: i * 0.04 }));
  }

  tick() { this.tone({ f: 880, dur: 0.1, type: 'sine', vol: 0.28 }); }

  go() {
    this.tone({ f: 1320, dur: 0.4, type: 'square', vol: 0.14 });
    this.tone({ f: 660, dur: 0.4, type: 'sine', vol: 0.25 });
  }

  click() { this.tone({ f: 740, f2: 980, dur: 0.07, type: 'square', vol: 0.1 }); }

  timeUp() {
    [880, 660, 440].forEach((f, i) => this.tone({ f, dur: 0.28, type: 'square', vol: 0.12, delay: i * 0.2 }));
    this.noise({ dur: 0.7, vol: 0.18, type: 'lowpass', freq: 3000, freq2: 200 });
  }

  fanfare(big) {
    const notes = big ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    notes.forEach((f, i) => this.tone({ f, dur: 0.4, type: 'triangle', vol: 0.2, delay: 0.1 + i * 0.12 }));
  }

  // ---------- звуки ближнего боя ----------

  /** Удар молотком: глухой «тум» + щелчок. */
  thud(pan = 0) {
    this.tone({ f: 130, f2: 55, dur: 0.18, type: 'sine', vol: 0.5, pan });
    this.noise({ dur: 0.06, vol: 0.25, type: 'bandpass', freq: 1800, pan });
  }

  whoosh(k = 0.5) {
    this.noise({ dur: 0.18, vol: 0.05 + 0.1 * k, type: 'bandpass', freq: 500, freq2: 2200 });
  }

  /** Слабое касание — не засчитано. */
  tock() { this.tone({ f: 260, f2: 200, dur: 0.06, type: 'triangle', vol: 0.1 }); }

  deflect(pan = 0) {
    this.noise({ dur: 0.08, vol: 0.25, type: 'bandpass', freq: 2500, pan });
    this.tone({ f: 620, f2: 280, dur: 0.14, type: 'square', vol: 0.1, pan });
  }

  // ---------- фоновый пульс, ускоряется вместе с игрой ----------

  startMusic() {
    if (!this.ctx) return;
    this.music = true;
    this.step = 0;
    this.kicks.length = 0;
    this.beatQueue.length = 0;
    this.bpm = 108;
    this.nextT = this.ctx.currentTime + 0.1;
  }

  stopMusic() { this.music = false; this.beatQueue.length = 0; }

  /** Сколько долей музыки наступило с прошлого вызова (спавн мишеней привязан к ритму). */
  consumeBeats() {
    const c = this.ctx;
    if (!c || !this.music) return 0;
    let n = 0;
    while (this.beatQueue.length && this.beatQueue[0] <= c.currentTime) { this.beatQueue.shift(); n++; }
    return n;
  }

  update(progress) {
    const c = this.ctx;
    if (!c || !this.music) return;
    this.bpm = 108 + progress * 48;
    const stepDur = 60 / this.bpm / 2;
    if (this.nextT < c.currentTime) this.nextT = c.currentTime + 0.02;
    while (this.nextT < c.currentTime + 0.12) {
      this._step(this.step, this.nextT);
      this.step++;
      this.nextT += stepDur;
    }
  }

  /** 0..1 — «удар» последней доли, для визуальной пульсации сцены. */
  pulse() {
    const c = this.ctx;
    if (!c || !this.music) return 0;
    const now = c.currentTime;
    while (this.kicks.length > 1 && this.kicks[1] <= now) this.kicks.shift();
    if (!this.kicks.length || this.kicks[0] > now) return 0;
    return Math.exp(-(now - this.kicks[0]) * 7);
  }

  _step(i, t) {
    const d = t - this.ctx.currentTime;
    if (i % 2 === 0) {
      this.tone({ f: 150, f2: 42, dur: 0.16, type: 'sine', vol: 0.3, delay: d });
      this.kicks.push(t);
      this.beatQueue.push(t);
    } else {
      this.noise({ dur: 0.04, vol: 0.05, type: 'highpass', freq: 7500, delay: d });
      const bass = [55, 55, 65.4, 49][Math.floor(i / 8) % 4];
      this.tone({ f: bass * 2, dur: 0.14, type: 'sawtooth', vol: 0.06, delay: d });
    }
  }
}
