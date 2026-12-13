// Reverb — процедурная реверберация для WebAudio. Ни от чего не зависит, аудиофайлы не нужны:
// импульсная характеристика считается по размерам помещения и поглощению стен.
//
//   import { Reverb } from './lib/reverb.js';
//   const reverb = new Reverb(audioContext, { preset: 'range' });
//   reverb.connect(audioContext.destination);
//   source.connect(audioContext.destination);                // прямой звук
//   source.connect(reverb.send(0.4)).connect(reverb.input);  // доля, уходящая в эхо
//   reverb.setRoom({ preset: 'cave', level: 0.8 });          // помещение можно менять на ходу
//
// Что внутри:
//   * ранние отражения — метод мнимых источников для прямоугольной комнаты (до 2-го порядка);
//   * хвост — затухающий шум, длина по формуле Сабина RT60 = 0.161·V / (α·S);
//   * верхние частоты гаснут быстрее нижних (damping), каналы независимы — звук «широкий».

const SPEED_OF_SOUND = 343;

export const PRESETS = {
  //            ширина, высота, глубина (м); поглощение 0..1; глушение верхов 0..1; громкость эха
  room:    { size: [5, 3, 6],    absorption: 0.3,  damping: 0.5,  level: 0.7 },
  range:   { size: [20, 6, 30],  absorption: 0.45, damping: 0.65, level: 0.6 },
  hall:    { size: [25, 12, 40], absorption: 0.25, damping: 0.45, level: 0.7 },
  corridor:{ size: [2.5, 3, 30], absorption: 0.15, damping: 0.35, level: 0.7 },
  cave:    { size: [30, 10, 40], absorption: 0.12, damping: 0.75, level: 0.9 },
  outdoor: { size: [80, 40, 80], absorption: 0.92, damping: 0.8,  level: 0.35 },
};

function random(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** Время затухания на 60 дБ, секунды. */
export function rt60({ size: [w, h, d], absorption }) {
  const surface = 2 * (w * h + w * d + h * d);
  return Math.min(4, Math.max(0.15, (0.161 * w * h * d) / (absorption * surface)));
}

/** Возвращает [левый, правый] — Float32Array с импульсной характеристикой без прямого звука. */
export function buildImpulse(sampleRate, room) {
  const { size: [w, h, d], absorption, damping = 0.5, seed = 7 } = room;
  const decay = rt60(room);
  const length = Math.ceil(sampleRate * decay);
  const out = [new Float32Array(length), new Float32Array(length)];
  const rnd = random(seed);

  // слушатель чуть сбоку от середины, источник — в вытянутой руке перед ним
  const ear = [w * 0.47, 1.6, d * 0.55];
  const src = [w * 0.5, 1.4, d * 0.55 - 0.6];
  const image = (i, x, max) => i * max + (i % 2 ? max - x : x);
  const reflect = Math.sqrt(1 - absorption);
  const direct = Math.hypot(src[0] - ear[0], src[1] - ear[1], src[2] - ear[2]);
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      for (let k = -2; k <= 2; k++) {
        const order = Math.abs(i) + Math.abs(j) + Math.abs(k);
        if (order === 0 || order > 2) continue;
        const dx = image(i, src[0], w) - ear[0];
        const dy = image(j, src[1], h) - ear[1];
        const dz = image(k, src[2], d) - ear[2];
        const dist = Math.hypot(dx, dy, dz);
        const at = Math.round(((dist - direct) / SPEED_OF_SOUND) * sampleRate);
        if (at >= length) continue;
        const gain = (reflect ** order) / Math.max(1, dist * 0.35);
        const pan = dx / (dist || 1);
        out[0][at] += gain * (1 - 0.5 * pan);
        out[1][at] += gain * (1 + 0.5 * pan);
      }
    }
  }

  // хвост начинается после среднего пробега звука между стенами
  const meanFreePath = (4 * w * h * d) / (2 * (w * h + w * d + h * d));
  const start = Math.round((meanFreePath / SPEED_OF_SOUND) * sampleRate);
  const k = Math.log(1000) / decay;
  for (let c = 0; c < 2; c++) {
    let low = 0;
    for (let n = start; n < length; n++) {
      const t = n / sampleRate;
      const cutoff = 14000 * Math.pow(1 - damping * 0.95, 1 + (2 * t) / decay); // темнеет со временем
      const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
      low += a * ((rnd() * 2 - 1) - low);
      const rise = Math.min(1, (n - start) / (0.02 * sampleRate));
      out[c][n] += low * Math.exp(-k * t) * rise * 0.22;
    }
  }

  // выравниваем энергию, чтобы разные помещения звучали с одной громкостью
  for (const ch of out) {
    let energy = 0;
    for (let n = 0; n < length; n++) energy += ch[n] * ch[n];
    const g = 1 / Math.sqrt(energy || 1);
    for (let n = 0; n < length; n++) ch[n] *= g;
  }
  return out;
}

export class Reverb {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = false;
    this.input.connect(this.convolver);
    this.convolver.connect(this.output);
    this.setRoom(options);
  }

  /** options: { preset } и/или { size, absorption, damping, level, seed }. */
  setRoom(options = {}) {
    this.room = { ...PRESETS[options.preset || 'room'], ...options };
    const [l, r] = buildImpulse(this.ctx.sampleRate, this.room);
    const buffer = this.ctx.createBuffer(2, l.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(l);
    buffer.getChannelData(1).set(r);
    this.convolver.buffer = buffer;
    this.output.gain.value = this.room.level;
  }

  /** Узел-посыл с заданной долей: source.connect(reverb.send(0.3)).connect(reverb.input). */
  send(amount) {
    const gain = this.ctx.createGain();
    gain.gain.value = amount;
    return gain;
  }

  connect(destination) {
    this.output.connect(destination);
    return destination;
  }
}
