import * as THREE from 'three';

// Desert Eagle .50 AE — модель собрана из примитивов в коде (внешних файлов нет).
// Система координат: ствол смотрит в -Z, вверх +Y. Единицы — метры, реальные размеры
// (длина ≈ 27 см). Подвижные части — отдельные узлы: затвор (slide), курок (hammer),
// спуск (trigger), магазин (mag). Всё анимируется в update().

export const MAG_CAP = 7;          // патронов в магазине (+1 в патроннике)
const SLIDE_TRAVEL = 0.05;         // ход затвора, м
const MAG_DROP = 0.09;             // насколько магазин «входит» при вставке, м

const mat = {
  slide: new THREE.MeshStandardMaterial({ color: 0x23262b, metalness: 0.45, roughness: 0.42 }),
  frame: new THREE.MeshStandardMaterial({ color: 0x33373d, metalness: 0.4, roughness: 0.5 }),
  rib: new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.3, roughness: 0.6 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x171717, metalness: 0.0, roughness: 0.95 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x6f757c, metalness: 0.6, roughness: 0.35 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc9a13c, metalness: 0.7, roughness: 0.3 }),
  hole: new THREE.MeshBasicMaterial({ color: 0x050505 }),
  accent: new THREE.MeshStandardMaterial({ color: 0xd6402f, metalness: 0.2, roughness: 0.6 }),
};

const box = (w, h, d, m, x = 0, y = 0, z = 0) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  return mesh;
};

/** Магазин. Начало координат — верх магазина, тело уходит вниз по -Y. */
export function buildMagazine() {
  const g = new THREE.Group();
  g.add(box(0.026, 0.1, 0.048, mat.frame, 0, -0.05, 0));
  g.add(box(0.0275, 0.01, 0.0525, mat.rubber, 0, -0.105, 0));          // башмак
  g.add(box(0.0265, 0.006, 0.049, mat.steel, 0, -0.0015, 0));           // губки
  const bullets = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.016, 10), mat.brass);
  bullets.position.set(0, 0.006, 0);
  g.add(bullets);
  g.add(box(0.0275, 0.012, 0.01, mat.accent, 0, -0.07, 0.0));           // метка на боку
  return g;
}

function displayTexture() {
  const c = document.createElement('canvas');
  c.width = 192; c.height = 80;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return { c, t };
}

export class DesertEagle {
  constructor(sfx) {
    this.sfx = sfx;
    this.onEject = null;          // (worldPos, worldVel, live) — гильза / патрон
    this.onMagDrop = null;        // (worldPos, rounds) — выброшенный магазин

    // --- логика ---
    this.mag = MAG_CAP;           // патронов в магазине, null — магазина нет
    this.chamber = 1;
    this.locked = false;          // затвор стоит на задержке
    this.cocked = true;
    this.shots = 0;

    // --- анимация ---
    this.slideZ = 0;              // 0..SLIDE_TRAVEL (назад)
    this.slideTarget = 0;
    this.slideSpeed = 1;
    this.queue = [];              // последовательность {target, speed, then}
    this.trigger = 0;
    this.triggerTarget = 0;
    this.recoilPos = 0; this.recoilVel = 0;
    this.recoilRot = 0; this.recoilRotVel = 0;
    this.magInsertT = 1;
    this.flashT = 0;
    this.pendingChamber = 0;
    this.displayDirty = true;

    // --- модель ---
    this.root = new THREE.Group();        // крепится к контроллеру
    this.model = new THREE.Group();       // смещение ствола на луч контроллера
    this.model.position.set(0, -0.022, 0.07);
    this.root.add(this.model);

    // рама, ствол (неподвижные)
    const frame = new THREE.Group();
    frame.add(box(0.03, 0.03, 0.2, mat.frame, 0, -0.015, -0.07));                 // рама + пыльник
    frame.add(box(0.026, 0.04, 0.17, mat.slide, 0, 0.02, -0.155));                // кожух ствола
    frame.add(box(0.012, 0.007, 0.17, mat.rib, 0, 0.0455, -0.155));               // верхняя планка
    for (let i = 0; i < 7; i++) frame.add(box(0.0125, 0.0045, 0.006, mat.hole, 0, 0.0485, -0.085 - i * 0.021)); // пазы
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0115, 0.03, 16).rotateX(Math.PI / 2), mat.steel);
    muzzle.position.set(0, 0.0, -0.255);
    frame.add(muzzle);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.0075, 16), mat.hole);
    bore.position.set(0, 0.0, -0.2705); bore.rotation.y = Math.PI;
    frame.add(bore);
    frame.add(box(0.004, 0.009, 0.01, mat.rib, 0, 0.0545, -0.232));               // мушка
    // скоба
    frame.add(box(0.012, 0.004, 0.07, mat.frame, 0, -0.06, -0.03));
    frame.add(box(0.012, 0.03, 0.006, mat.frame, 0, -0.045, -0.067));
    // кнопка защёлки магазина
    frame.add(box(0.005, 0.01, 0.01, mat.steel, 0.0165, -0.03, 0.02));
    this.model.add(frame);

    // спуск (качается вокруг верхней точки)
    this.triggerNode = new THREE.Group();
    this.triggerNode.position.set(0, -0.03, -0.028);
    const trig = box(0.008, 0.026, 0.006, mat.steel, 0, -0.013, 0);
    this.triggerNode.add(trig);
    this.model.add(this.triggerNode);

    // рукоять (наклонена назад)
    this.grip = new THREE.Group();
    this.grip.rotation.x = -0.22;
    this.grip.position.set(0, 0, 0.02);
    this.grip.add(box(0.032, 0.12, 0.052, mat.frame, 0, -0.06, 0.03));
    for (const s of [-1, 1]) {
      this.grip.add(box(0.005, 0.105, 0.046, mat.rubber, s * 0.0185, -0.062, 0.03));
      for (let i = 0; i < 6; i++) this.grip.add(box(0.0054, 0.0035, 0.044, mat.hole, s * 0.0186, -0.02 - i * 0.015, 0.03));
    }
    this.well = new THREE.Object3D();               // точка вставки магазина (низ рукояти)
    this.well.position.set(0, -0.12, 0.03);
    this.grip.add(this.well);
    // магазин в рукояти
    this.magNode = buildMagazine();
    this.magNode.position.set(0, -0.02, 0.03);
    this.grip.add(this.magNode);
    this.model.add(this.grip);

    // затвор (подвижный)
    this.slide = new THREE.Group();
    this.slide.add(box(0.034, 0.042, 0.15, mat.slide, 0, 0.022, 0.0));
    this.slide.add(box(0.012, 0.006, 0.15, mat.rib, 0, 0.0465, 0.0));
    for (let i = 0; i < 6; i++) { // насечки сзади
      for (const s of [-1, 1]) this.slide.add(box(0.0022, 0.03, 0.0035, mat.hole, s * 0.0171, 0.022, 0.05 + i * 0.0075));
    }
    this.slide.add(box(0.018, 0.009, 0.012, mat.rib, 0, 0.0505, 0.066));           // целик
    this.slide.add(box(0.004, 0.006, 0.012, mat.slide, 0, 0.0507, 0.066));
    const port = box(0.0024, 0.017, 0.05, mat.hole, 0.0171, 0.028, -0.01);          // окно выброса
    this.slide.add(port);
    // курок
    this.hammerNode = new THREE.Group();
    this.hammerNode.position.set(0, 0.012, 0.079);
    this.hammerNode.add(box(0.012, 0.022, 0.006, mat.steel, 0, 0.011, 0));
    this.slide.add(this.hammerNode);
    // экран патронов на затворе
    const d = displayTexture();
    this.display = d;
    const dispMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.034, 0.0142), new THREE.MeshBasicMaterial({ map: d.t, toneMapped: false }));
    dispMesh.rotation.x = -Math.PI / 2;
    dispMesh.position.set(0, 0.0432, 0.02);
    this.slide.add(dispMesh);
    this.model.add(this.slide);

    // якоря
    this.muzzle = new THREE.Object3D(); this.muzzle.position.set(0, 0.0, -0.272); this.model.add(this.muzzle);
    this.eject = new THREE.Object3D(); this.eject.position.set(0.02, 0.03, 0.0); this.slide.add(this.eject);

    // вспышка
    const fc = document.createElement('canvas'); fc.width = fc.height = 128;
    const fg = fc.getContext('2d');
    fg.translate(64, 64);
    fg.fillStyle = '#ffd36a';
    fg.beginPath();
    for (let i = 0; i < 16; i++) { const r = i % 2 ? 22 : 62, a = i * Math.PI / 8; fg.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    fg.closePath(); fg.fill();
    fg.fillStyle = '#fffbe8'; fg.beginPath(); fg.arc(0, 0, 18, 0, Math.PI * 2); fg.fill();
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: ft, transparent: true, depthWrite: false, toneMapped: false }));
    this.flash.scale.setScalar(0.22);
    this.flash.visible = false;
    this.muzzle.add(this.flash);

    this.refreshVisual();
  }

  // ------------------------------------------------------------ вспомогательное
  muzzleWorld(out) { return this.muzzle.getWorldPosition(out); }
  wellWorld(out) { return this.well.getWorldPosition(out); }
  ejectWorld(out) { return this.eject.getWorldPosition(out); }
  get total() { return (this.mag || 0) + this.chamber; }

  refreshVisual() {
    this.magNode.visible = this.mag !== null;
    this.displayDirty = true;
  }

  // ------------------------------------------------------------ действия
  pullTrigger(down) {
    this.triggerTarget = down ? 1 : 0;
    if (!down) { this.triggerHeld = false; return null; }
    if (this.triggerHeld) return null; // полуавтомат: один выстрел на нажатие
    this.triggerHeld = true;
    if (this.slideZ > 0.004 && !this.queue.length && !this.locked) return null; // затвор в движении
    return this.shoot();
  }

  /** @returns 'shot' | 'dry' | null */
  shoot() {
    if (this.locked || this.chamber === 0) {
      this.sfx.dryfire();
      this.cocked = false; // курок падает вхолостую
      setTimeout(() => { if (this.chamber === 0) this.cocked = this.locked; }, 120);
      return 'dry';
    }
    this.chamber = 0;
    this.shots++;
    this.cocked = false;
    this.sfx.gunshot();
    // отдача: смещение + подброс
    this.recoilVel += 1.6; this.recoilRotVel += 9.0;
    this.flashT = 0.05;
    // выброс гильзы
    if (this.onEject) {
      const p = this.ejectWorld(new THREE.Vector3());
      const q = this.slide.getWorldQuaternion(new THREE.Quaternion());
      const v = new THREE.Vector3(1.8 + Math.random() * 0.8, 1.3 + Math.random() * 0.6, 0.5 + Math.random() * 0.5).applyQuaternion(q);
      this.onEject(p, v, false);
    }
    // цикл затвора
    this.slideZ = SLIDE_TRAVEL;
    if (this.mag > 0) {
      this.queue = [{ target: 0, speed: 1.1, then: () => { this.chamber = 1; this.mag -= 1; this.cocked = true; this.displayDirty = true; this.sfx.slideFwd(); } }];
    } else {
      this.queue = [{ target: SLIDE_TRAVEL, speed: 1, then: () => { this.locked = true; this.cocked = true; this.sfx.lockBack(); this.displayDirty = true; } }];
      this.slideTarget = SLIDE_TRAVEL;
    }
    this.advanceQueue();
    this.displayDirty = true;
    return 'shot';
  }

  /** Передёрнуть затвор / снять с задержки. */
  rack() {
    if (this.queue.length) return false;
    if (this.locked) {
      if (this.mag === null || this.mag <= 0) { // нечем заряжать — просто отпустить затвор
        this.queue = [{ target: 0, speed: 0.5, then: () => { this.locked = false; this.cocked = true; this.displayDirty = true; this.sfx.slideFwd(); } }];
      } else {
        this.queue = [{ target: 0, speed: 0.9, then: () => { this.locked = false; this.chamber = 1; this.mag -= 1; this.cocked = true; this.displayDirty = true; this.sfx.slideFwd(); } }];
      }
    } else {
      // отвод назад: выброс патрона из патронника, затем подача нового
      this.sfx.slideBack();
      this.queue = [
        { target: SLIDE_TRAVEL, speed: 0.55, then: () => {
          if (this.chamber && this.onEject) {
            const p = this.ejectWorld(new THREE.Vector3());
            const q = this.slide.getWorldQuaternion(new THREE.Quaternion());
            this.onEject(p, new THREE.Vector3(1.2, 1.0, 0.4).applyQuaternion(q), true);
          }
          this.chamber = 0; this.cocked = true; this.displayDirty = true;
        } },
        { target: 0, speed: 0.9, then: () => {
          if (this.mag > 0) { this.chamber = 1; this.mag -= 1; }
          this.cocked = true; this.displayDirty = true; this.sfx.slideFwd();
        } },
      ];
    }
    this.advanceQueue();
    return true;
  }

  advanceQueue() {
    const s = this.queue[0];
    if (s) { this.slideTarget = s.target; this.slideSpeed = s.speed; }
  }

  /** Сбросить магазин. @returns количество патронов в сброшенном магазине или null */
  releaseMag() {
    if (this.mag === null) return null;
    const rounds = this.mag;
    this.mag = null;
    this.sfx.magOut();
    this.magNode.visible = false;
    if (this.onMagDrop) this.onMagDrop(this.wellWorld(new THREE.Vector3()), rounds);
    this.displayDirty = true;
    return rounds;
  }

  canInsert() { return this.mag === null; }

  insertMag(rounds) {
    this.mag = rounds;
    this.magInsertT = 0;
    this.magNode.visible = true;
    this.sfx.magIn();
    this.displayDirty = true;
    // затвор на задержке — после вставки автоматически дослать патрон
    if (this.locked) this.pendingChamber = 0.4;
  }

  // ------------------------------------------------------------ обновление
  update(dt) {
    // затвор
    const diff = this.slideTarget - this.slideZ;
    const step = this.slideSpeed * dt;
    if (Math.abs(diff) <= step) {
      this.slideZ = this.slideTarget;
      const s = this.queue.shift();
      if (s && s.then) s.then();
      if (this.queue.length) this.advanceQueue();
    } else this.slideZ += Math.sign(diff) * step;
    if (!this.queue.length && !this.locked) this.slideTarget = 0;
    if (!this.queue.length && this.locked) this.slideTarget = SLIDE_TRAVEL;
    this.slide.position.z = this.slideZ;

    // автодосыл после вставки магазина
    if (this.pendingChamber > 0) {
      this.pendingChamber -= dt;
      if (this.pendingChamber <= 0 && this.locked) this.rack();
    }

    // курок
    const hammerGoal = this.cocked ? -0.75 : 0.05;
    this.hammerNode.rotation.x += (hammerGoal - this.hammerNode.rotation.x) * Math.min(1, dt * 40);

    // спуск
    this.trigger += (this.triggerTarget - this.trigger) * Math.min(1, dt * 30);
    this.triggerNode.rotation.x = this.trigger * 0.45;
    this.triggerNode.position.z = -0.028 + this.trigger * 0.004;

    // отдача: затухающая пружина
    const k = 420, c = 26;
    this.recoilVel += (-k * this.recoilPos - c * this.recoilVel) * dt;
    this.recoilPos += this.recoilVel * dt;
    this.recoilRotVel += (-k * 1.6 * this.recoilRot - c * 1.4 * this.recoilRotVel) * dt;
    this.recoilRot += this.recoilRotVel * dt;
    this.model.position.z = 0.07 + this.recoilPos * 0.01 * 6;
    this.model.rotation.x = this.recoilRot * 0.02 * 4;

    // вставка магазина
    if (this.magInsertT < 1) {
      this.magInsertT = Math.min(1, this.magInsertT + dt / 0.18);
      const e = 1 - Math.pow(1 - this.magInsertT, 3);
      this.magNode.position.y = -0.02 - (1 - e) * MAG_DROP;
    } else this.magNode.position.y = -0.02;

    // вспышка
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.visible = this.flashT > 0;
      this.flash.material.rotation = Math.random() * 6;
      this.flash.scale.setScalar(0.16 + Math.random() * 0.1);
    }

    if (this.displayDirty) this.drawDisplay();
  }

  drawDisplay() {
    this.displayDirty = false;
    const { c, t } = this.display;
    const g = c.getContext('2d');
    g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 192, 80);
    const empty = this.total === 0;
    g.fillStyle = empty ? '#ff5a44' : this.total <= 2 ? '#ffb02e' : '#7dff9a';
    g.font = '900 58px "Segoe UI", Roboto, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const text = this.mag === null ? `-+${this.chamber}` : `${this.mag}+${this.chamber}`;
    g.fillText(text, 96, 44);
    g.fillRect(8, 74, 176 * (this.total / (MAG_CAP + 1)), 5);
    t.needsUpdate = true;
  }
}
