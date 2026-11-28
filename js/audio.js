// Звук целиком синтезируется через WebAudio — внешние аудиофайлы не нужны.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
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

  // ---------- звуки пистолета ----------

  /** pitch > 1 — калибр поменьше: звонче и тише. */
  gunshot(pitch = 1) {
    const v = 1 / Math.sqrt(pitch);
    this.noise({ dur: 0.07, vol: 0.9 * v, type: 'highpass', freq: 900 * pitch });
    this.noise({ dur: 0.45 / pitch, vol: 0.75 * v, type: 'lowpass', freq: 3200 * pitch, freq2: 120 * pitch });
    this.tone({ f: 190 * pitch, f2: 34 * pitch, dur: 0.28 / pitch, type: 'sawtooth', vol: 0.5 * v, attack: 0.001 });
    this.noise({ dur: 0.5, vol: 0.12 * v, type: 'bandpass', freq: 700, freq2: 250, delay: 0.09 }); // эхо тира
  }

  /** Металлический щелчок: короткий шум + звон. */
  _clack(freq, vol, delay = 0) {
    this.noise({ dur: 0.035, vol, type: 'bandpass', freq, delay });
    this.tone({ f: freq * 0.6, f2: freq * 0.35, dur: 0.04, type: 'square', vol: vol * 0.25, delay });
  }

  dryfire() { this._clack(3200, 0.25); }
  slideBack() { this.noise({ dur: 0.08, vol: 0.18, type: 'bandpass', freq: 1500, freq2: 2600 }); this._clack(1800, 0.3, 0.07); }
  slideFwd() { this._clack(2300, 0.4); this._clack(1200, 0.3, 0.018); }
  lockBack() { this._clack(1500, 0.45); this._clack(3600, 0.2, 0.025); }
  magOut() { this._clack(1100, 0.3); this.noise({ dur: 0.12, vol: 0.1, type: 'bandpass', freq: 900, freq2: 400, delay: 0.02 }); }
  magIn() { this.noise({ dur: 0.1, vol: 0.12, type: 'bandpass', freq: 600, freq2: 1300 }); this._clack(900, 0.45, 0.13); this._clack(2600, 0.25, 0.15); }
  casing(pan = 0) {
    [0, 0.07].forEach((delay, i) => this.tone({ f: 4200 + Math.random() * 900, dur: 0.08, type: 'sine', vol: 0.05 / (i + 1), delay, pan }));
  }
  dispense(pan = 0) { this.noise({ dur: 0.16, vol: 0.16, type: 'bandpass', freq: 500, freq2: 1600, pan }); this._clack(1400, 0.2, 0.17); }
  ding(pan = 0) { this.tone({ f: 1760, dur: 0.35, type: 'sine', vol: 0.14, delay: 0.18, pan }); }
  hitMarker(pan = 0) { this.tone({ f: 2100, f2: 1500, dur: 0.05, type: 'square', vol: 0.1, pan }); }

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
}
