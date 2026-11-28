import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';

// Пистолеты из готовых glTF-моделей (авторы и лицензии — assets/CREDITS.md).
// Система координат пистолета: ствол смотрит в -Z, вверх +Y, начало координат — контроллер.
// Подвижные части — узлы самой модели: затвор, спуск, курок, магазин. Всё анимируется в update().
//
// Параметры посадки (в единицах файла модели, где ствол смотрит в +Z):
//   length  — реальная длина, м;   bore — высота оси ствола;   front/rear — концы по Z;
//   gripZ   — середина рукояти;    heel — низ рукояти (y, z).

export const GUNS = {
  deagle: {
    id: 'deagle', name: 'DESERT EAGLE', url: 'assets/deagle.glb', capacity: 7,
    length: 0.27, bore: 1.05, front: 2.38, rear: -2.42, gripZ: -1.6, heel: [-1.2, -1.85],
    slide: 'gun_slider', trigger: 'trigger', hammer: 'rear_trigger', mag: null,
    travel: 0.045, kickBack: 0.7, kickUp: 1.2, pitch: 1, magScale: 1.15,
  },
  glock: {
    id: 'glock', name: 'GLOCK 19', url: 'assets/glock19.glb', capacity: 15,
    length: 0.187, bore: 2.6, front: 5.16, rear: -5.2, gripZ: -3.0, heel: [-3.4, -4.1],
    slide: 'slider', trigger: 'trigger', hammer: null, mag: 'gun_charger', still: 'lower_barrel',
    travel: 0.032, kickBack: 0.45, kickUp: 0.65, pitch: 1.35, magScale: 1,
  },
};

const BORE_Y = -0.01;   // ось ствола относительно луча контроллера, м
const GRIP_Z = 0.05;    // середина рукояти — чуть позади начала луча, м
const MAG_DROP = 0.1;   // путь магазина при вставке, м
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** Загружает модель и ставит её в систему координат пистолета. */
function placeModel(scene, spec) {
  const scale = spec.length / (spec.front - spec.rear);
  const art = new THREE.Group();
  art.add(scene);
  art.rotation.y = Math.PI;
  art.scale.setScalar(scale);
  art.position.set(0, BORE_Y - scale * spec.bore, GRIP_Z + scale * spec.gripZ);
  art.traverse((o) => {
    if (o.isMesh) {
      o.material.metalness = Math.min(o.material.metalness, 0.25); // без карты окружения металл выглядит чёрным
      o.material.roughness = Math.max(o.material.roughness, 0.45);
      o.material.emissive.copy(o.material.color).multiplyScalar(0.12); // подсветка в полутёмном тире
    }
  });
  return { art, scale };
}

/** Самостоятельный магазин: начало координат — верх, тело уходит вниз по -Y. */
function magazineTemplate(glockScene) {
  const { art } = placeModel(glockScene.clone(true), GUNS.glock);
  art.updateMatrixWorld(true);
  const node = art.getObjectByName(GUNS.glock.mag);
  const body = node.clone(true);
  node.matrixWorld.decompose(body.position, body.quaternion, body.scale);
  const holder = new THREE.Group();
  holder.add(body);
  holder.updateMatrixWorld(true);

  const pts = [];
  holder.traverse((o) => {
    if (!o.isMesh) return;
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld));
  });
  const box = new THREE.Box3().setFromPoints(pts);
  const h = box.max.y - box.min.y;
  const centre = (list) => list.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(list.length);
  const top = centre(pts.filter((p) => p.y > box.max.y - h * 0.15));
  const bottom = centre(pts.filter((p) => p.y < box.min.y + h * 0.15));
  const tilt = Math.atan2(bottom.z - top.z, top.y - bottom.y);

  body.position.sub(top);
  holder.rotation.x = tilt;           // выпрямляем наклон рукояти
  const out = new THREE.Group();
  out.add(holder);
  return { template: out, tilt };
}

/** Смещение узла вдоль направления пистолета, выраженное в координатах его родителя. */
function makeSlider(node, dir) {
  const rest = node.position.clone();
  const w = node.getWorldPosition(new THREE.Vector3());
  const a = node.parent.worldToLocal(w.clone());
  const delta = node.parent.worldToLocal(w.clone().add(dir)).sub(a);
  return (metres) => node.position.copy(rest).addScaledVector(delta, metres);
}

/** Поворот узла вокруг поперечной оси пистолета. */
function makeHinge(node) {
  const rest = node.quaternion.clone();
  const axis = X_AXIS.clone().applyQuaternion(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
  const q = new THREE.Quaternion();
  return (angle) => node.quaternion.copy(q.setFromAxisAngle(axis, angle)).multiply(rest);
}

export async function loadGunAssets() {
  const loader = new GLTFLoader();
  const ids = Object.keys(GUNS);
  const files = await Promise.all(ids.map((id) => loader.loadAsync(GUNS[id].url)));
  const scenes = Object.fromEntries(ids.map((id, i) => [id, files[i].scene]));
  return { scenes, mag: magazineTemplate(scenes.glock) };
}

export class Pistol {
  constructor(sfx, assets, id) {
    this.sfx = sfx;
    this.spec = GUNS[id];
    this.onEject = null;          // (worldPos, worldVel, live) — гильза / патрон
    this.onMagDrop = null;        // (worldPos, worldQuat, rounds) — выброшенный магазин
    const spec = this.spec;

    this.root = new THREE.Group();        // крепится к контроллеру
    this.model = new THREE.Group();       // качается отдачей
    this.root.add(this.model);
    const { art, scale } = placeModel(assets.scenes[id].clone(true), spec);
    this.model.add(art);
    this.model.updateMatrixWorld(true);

    const part = (name) => {
      const n = art.getObjectByName(name);
      if (!n) throw new Error(`В модели ${spec.url} нет узла ${name}`);
      return n;
    };
    const slide = part(spec.slide);
    if (spec.still) slide.parent.attach(part(spec.still));
    this.slide = slide;
    this.moveSlide = makeSlider(slide, new THREE.Vector3(0, 0, 1));
    this.turnTrigger = makeHinge(part(spec.trigger));
    this.turnHammer = spec.hammer ? makeHinge(part(spec.hammer)) : null;

    const artY = art.position.y, artZ = art.position.z;
    const heelY = artY + scale * spec.heel[0], heelZ = artZ - scale * spec.heel[1];
    const { template, tilt } = assets.mag;
    this.magTemplate = template.clone(true);
    this.magTemplate.scale.setScalar(spec.magScale);
    this.magTilt = -tilt;
    const down = new THREE.Vector3(0, -Math.cos(tilt), Math.sin(tilt));

    // магазин в рукояти: у Glock это узел модели, у Desert Eagle он целиком внутри рукояти
    if (spec.mag) {
      const node = part(spec.mag);
      const slideMag = makeSlider(node, down);
      this.showMag = (present, out) => { node.visible = present; slideMag(out); };
    } else {
      const holder = new THREE.Group();
      const inner = this.newMagazine();
      holder.add(inner);
      holder.rotation.x = this.magTilt;
      this.model.add(holder);
      const length = 0.09;
      const top = new THREE.Vector3(0, heelY, heelZ).addScaledVector(down, -length);
      this.showMag = (present, out) => {
        holder.visible = present && out > 0.002; // вставленный магазин скрыт рукоятью
        holder.position.copy(top).addScaledVector(down, out);
      };
    }

    const anchor = (x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); this.model.add(o); return o; };
    this.muzzle = anchor(0, BORE_Y, artZ - scale * spec.front - 0.002);
    this.eject = anchor(0.018, BORE_Y + 0.012, 0.0);
    this.well = anchor(0, heelY, heelZ);

    // индикатор патронов — табличка сбоку от затвора, видна стрелку
    const c = document.createElement('canvas');
    c.width = 192; c.height = 80;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.display = { c, t };
    this.displayMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.015), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
    this.displayMesh.position.set(-0.044, 0.008, GRIP_Z);
    this.model.add(this.displayMesh);

    // вспышка у дула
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
    this.muzzle.add(this.flash);

    this.reset();
    this.update(0);
  }

  /** Полный магазин и патрон в патроннике — перед началом забега. */
  reset() {
    Object.assign(this, {
      mag: this.spec.capacity,   // патронов в магазине, null — магазина нет
      chamber: 1,
      locked: false,             // затвор стоит на задержке
      cocked: true, triggerHeld: false, shots: 0,
      slideZ: 0, slideTarget: 0, slideSpeed: 1, queue: [],
      trigger: 0, triggerTarget: 0,
      recoilPos: 0, recoilVel: 0, recoilRot: 0, recoilRotVel: 0,
      magInsertT: 1, pendingChamber: 0, dryT: 0, flashT: 0, hammer: 0, displayDirty: true,
    });
    this.flash.visible = false;
  }

  // ------------------------------------------------------------ вспомогательное
  newMagazine() { return this.magTemplate.clone(true); }
  setHand(hand) { this.displayMesh.position.x = hand === 'left' ? 0.044 : -0.044; }
  wellWorld(out) { return this.well.getWorldPosition(out); }
  get total() { return (this.mag || 0) + this.chamber; }

  _eject(velocity, live) {
    if (!this.onEject) return;
    this.root.updateMatrixWorld(true);
    const p = this.eject.getWorldPosition(new THREE.Vector3());
    const q = this.model.getWorldQuaternion(new THREE.Quaternion());
    this.onEject(p, velocity.applyQuaternion(q), live);
  }

  // ------------------------------------------------------------ действия
  /** @returns 'shot' | 'dry' | null */
  pullTrigger(down) {
    this.triggerTarget = down ? 1 : 0;
    if (!down) { this.triggerHeld = false; return null; }
    if (this.triggerHeld) return null; // полуавтомат: один выстрел на нажатие
    this.triggerHeld = true;
    if (this.queue.length) return null; // затвор в движении
    return this.shoot();
  }

  shoot() {
    if (this.locked || this.chamber === 0) {
      this.sfx.dryfire();
      this.cocked = false; // курок падает вхолостую
      this.dryT = 0.12;
      return 'dry';
    }
    this.chamber = 0;
    this.shots++;
    this.cocked = false;
    this.sfx.gunshot(this.spec.pitch);
    this.recoilVel += 1.6; this.recoilRotVel += 9.0;
    this.flashT = 0.05;
    this._eject(new THREE.Vector3(1.8 + Math.random() * 0.8, 1.3 + Math.random() * 0.6, 0.5 + Math.random() * 0.5), false);
    // цикл затвора: назад, затем досылание — или задержка, если магазин пуст
    this.slideZ = this.spec.travel;
    if (this.mag > 0) {
      this.queue = [{ target: 0, speed: 1.1, then: () => { this.feed(); this.cocked = true; this.sfx.slideFwd(); } }];
    } else {
      this.queue = [{ target: this.spec.travel, speed: 1, then: () => { this.locked = true; this.cocked = true; this.sfx.lockBack(); this.displayDirty = true; } }];
    }
    this._advance();
    this.displayDirty = true;
    return 'shot';
  }

  /** Досылает патрон из магазина (магазин могли сбросить, пока затвор в движении). */
  feed() {
    if (this.mag > 0) { this.chamber = 1; this.mag -= 1; }
    this.displayDirty = true;
  }

  /** Передёрнуть затвор / снять с задержки. */
  rack() {
    if (this.queue.length) return false;
    if (this.locked) {
      // с пустым магазином затвор просто отпускается, с полным — досылает патрон
      this.queue = [{ target: 0, speed: this.mag > 0 ? 0.9 : 0.5, then: () => {
        this.locked = false; this.feed(); this.cocked = true; this.sfx.slideFwd();
      } }];
    } else {
      // отвод назад: выброс патрона из патронника, затем подача нового
      this.sfx.slideBack();
      this.queue = [{ target: this.spec.travel, speed: 0.55, then: () => {
        if (this.chamber) this._eject(new THREE.Vector3(1.2, 1.0, 0.4), true);
        this.chamber = 0; this.cocked = true; this.displayDirty = true;
        if (this.mag === 0) { this.locked = true; this.sfx.lockBack(); } // пустой магазин держит затвор
        else this.queue.push({ target: 0, speed: 0.9, then: () => { this.feed(); this.sfx.slideFwd(); } });
      } }];
    }
    this._advance();
    return true;
  }

  _advance() {
    const s = this.queue[0];
    if (s) { this.slideTarget = s.target; this.slideSpeed = s.speed; }
  }

  /** Сбросить магазин. @returns число патронов в сброшенном магазине или null */
  releaseMag() {
    if (this.mag === null) return null;
    const rounds = this.mag;
    this.mag = null;
    this.pendingChamber = 0;
    this.magInsertT = 1;
    this.sfx.magOut();
    if (this.onMagDrop) {
      this.root.updateMatrixWorld(true);
      const q = this.model.getWorldQuaternion(new THREE.Quaternion())
        .multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, this.magTilt));
      this.onMagDrop(this.wellWorld(new THREE.Vector3()), q, rounds);
    }
    this.displayDirty = true;
    return rounds;
  }

  canInsert() { return this.mag === null; }

  insertMag(rounds) {
    this.mag = rounds;
    this.magInsertT = 0;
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
      if (this.queue.length) this._advance();
    } else this.slideZ += Math.sign(diff) * step;
    if (!this.queue.length) this.slideTarget = this.locked ? this.spec.travel : 0;
    this.moveSlide(this.slideZ);

    // автодосыл после вставки магазина
    if (this.pendingChamber > 0) {
      this.pendingChamber -= dt;
      if (this.pendingChamber <= 0 && this.locked) this.rack();
    }
    if (this.dryT > 0) {
      this.dryT -= dt;
      if (this.dryT <= 0 && this.chamber === 0) this.cocked = this.locked;
    }

    // курок (в позе модели он взведён) и спуск
    if (this.turnHammer) {
      this.hammer += ((this.cocked ? 0 : -0.65) - this.hammer) * Math.min(1, dt * 40);
      this.turnHammer(this.hammer);
    }
    this.trigger += (this.triggerTarget - this.trigger) * Math.min(1, dt * 30);
    this.turnTrigger(-this.trigger * 0.35);

    // отдача: затухающая пружина (мелкими шагами — устойчиво при просадках кадров)
    const k = 420, c = 26;
    for (let left = dt; left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.recoilVel += (-k * this.recoilPos - c * this.recoilVel) * h;
      this.recoilPos += this.recoilVel * h;
      this.recoilRotVel += (-k * 1.6 * this.recoilRot - c * 1.4 * this.recoilRotVel) * h;
      this.recoilRot += this.recoilRotVel * h;
    }
    this.model.position.z = this.recoilPos * this.spec.kickBack;
    this.model.rotation.x = this.recoilRot * this.spec.kickUp;

    // вставка магазина
    if (this.magInsertT < 1) this.magInsertT = Math.min(1, this.magInsertT + dt / 0.18);
    this.showMag(this.mag !== null, Math.pow(1 - this.magInsertT, 3) * MAG_DROP);

    // вспышка
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.visible = this.flashT > 0;
      this.flash.material.rotation = Math.random() * 6;
      this.flash.scale.setScalar((0.16 + Math.random() * 0.1) * this.spec.kickUp);
    }

    if (this.displayDirty) this._drawDisplay();
  }

  get ammoText() { return this.mag === null ? `–+${this.chamber}` : `${this.mag}+${this.chamber}`; }

  _drawDisplay() {
    this.displayDirty = false;
    const { c, t } = this.display;
    const g = c.getContext('2d');
    g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 192, 80);
    g.fillStyle = this.total === 0 ? '#ff5a44' : this.total <= 2 ? '#ffb02e' : '#7dff9a';
    g.font = '900 56px "Segoe UI", Roboto, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(this.ammoText, 96, 42);
    g.fillRect(8, 72, 176 * (this.total / (this.spec.capacity + 1)), 6);
    t.needsUpdate = true;
  }
}
