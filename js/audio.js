// Звук — записи из assets/sounds (источники и лицензии — assets/CREDITS.md).
// Эхо тира добавляет lib/reverb.js: сами записи обрезаны «сухими».
import { Reverb } from '../lib/reverb.js';

const SHOTS = ['deagle', 'glock', 'fiveseven', 'revolver', 'ak', 'ar15'].flatMap((g) => [`shot_${g}_1`, `shot_${g}_2`]);
const WAV = [...SHOTS, 'mag_out', 'mag_in', 'slide_back', 'slide_fwd', 'lock', 'dry'];
const OGG = ['casing_1', 'casing_2', 'plate_1', 'plate_2', 'wood_1', 'wood_2', 'dispense', 'bell', 'bell_short', 'gong', 'explosion', 'click', 'tick'];

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const vary = (v) => 1 + (Math.random() - 0.5) * v; // чтобы повторы не звучали одинаково

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.buffers = {};
    // файлы скачиваются сразу, декодируются после первого жеста пользователя
    this.files = [...WAV.map((n) => [n, 'wav']), ...OGG.map((n) => [n, 'ogg'])].map(([name, ext]) => [
      name,
      fetch(`assets/sounds/${name}.${ext}`)
        .then((r) => { if (!r.ok) throw new Error(`${r.status} ${r.url}`); return r.arrayBuffer(); }),
    ]);
    for (const [, data] of this.files) data.catch((e) => console.warn('Звук не загрузился', e));
  }

  /** Вызывать из обработчика пользовательского жеста (клик / курок / старт VR). */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        // мягкий ограничитель только для тихих звуков: выстрел идёт мимо, иначе от него остаётся щелчок
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -8;
        comp.ratio.value = 4;
        this.loud = this.ctx.createGain();
        this.loud.connect(this.ctx.destination);
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.9;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        this.reverb = new Reverb(this.ctx, { preset: 'range' });
        this.reverb.connect(this.ctx.destination);
        for (const [name, data] of this.files) {
          data.then((raw) => this.ctx.decodeAudioData(raw))
            .then((buf) => { this.buffers[name] = buf; })
            .catch((e) => console.warn('Звук не декодирован', name, e));
        }
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {
      console.warn('Audio unavailable', e);
    }
  }

  /** echo — доля сигнала, уходящая в эхо помещения. */
  play(name, { vol = 1, rate = 1, delay = 0, pan = 0, dur = null, loud = false, echo = 0.12 } = {}) {
    const c = this.ctx, buffer = this.buffers[name];
    if (!c || !buffer) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const gain = c.createGain();
    gain.gain.setValueAtTime(vol, t);
    if (dur) { gain.gain.setValueAtTime(vol, t + dur * 0.6); gain.gain.linearRampToValueAtTime(0, t + dur); }
    src.connect(gain);
    let out = gain;
    if (pan && c.createStereoPanner) {
      out = c.createStereoPanner();
      out.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(out);
    }
    out.connect(loud ? this.loud : this.master);
    if (echo > 0) out.connect(this.reverb.send(echo)).connect(this.reverb.input);
    src.start(t);
    if (dur) src.stop(t + dur);
  }

  // ---------- оружие ----------
  /** weapon — ключ из GUNS. */
  gunshot(weapon) {
    this.play(pick([`shot_${weapon}_1`, `shot_${weapon}_2`]), { vol: 0.66, rate: vary(0.06), loud: true, echo: 0.5 });
  }
  dryfire() { this.play('dry', { vol: 0.5, rate: 1.15 }); }
  slideBack() { this.play('slide_back', { vol: 0.8 }); }
  slideFwd(vol = 0.85) { this.play('slide_fwd', { vol }); }
  lockBack() { this.play('lock', { vol: 0.7 }); }
  magOut() { this.play('mag_out', { vol: 0.9 }); }
  magIn() { this.play('mag_in', { vol: 0.9 }); }
  cylinderOpen() { this.play('lock', { vol: 0.6, rate: 1.35 }); this.play('mag_out', { vol: 0.5, rate: 1.5, delay: 0.06 }); }
  cylinderClose() { this.play('mag_in', { vol: 0.8, rate: 1.4 }); }
  casing(pan = 0) { this.play(pick(['casing_1', 'casing_2']), { vol: 0.12, rate: 2.2 * vary(0.2), dur: 0.18, pan }); }
  dispense(pan = 0) { this.play('dispense', { vol: 0.35, rate: 1.3, pan }); }

  // ---------- игра ----------
  /** Пуля в стальную мишень. */
  hit(pan = 0) { this.play(pick(['plate_1', 'plate_2']), { vol: 0.55, rate: 1.25 * vary(0.1), delay: 0.05, pan, echo: 0.3 }); }
  bull() { this.play('bell_short', { vol: 0.3, rate: 1.5, delay: 0.07 }); }
  gold() { this.play('bell', { vol: 0.55, rate: 1.2, delay: 0.05 }); }
  bomb() { this.play('explosion', { vol: 0.7, echo: 0.5 }); }
  miss(pan = 0) { this.play(pick(['wood_1', 'wood_2']), { vol: 0.35, delay: 0.08, pan, echo: 0.25 }); }
  expire() { this.play('wood_2', { vol: 0.3, rate: 0.7 }); }
  comboUp() { this.play('bell_short', { vol: 0.35, delay: 0.15 }); }
  tick() { this.play('tick', { vol: 0.7, echo: 0 }); }
  go() { this.play('bell', { vol: 0.6 }); }
  click() { this.play('click', { vol: 0.5, echo: 0 }); }
  timeUp() { this.play('gong', { vol: 0.7 }); }
  fanfare(big) { this.play('bell', { vol: 0.5, delay: 0.15 }); if (big) this.play('bell', { vol: 0.5, rate: 1.26, delay: 0.4 }); }
}
