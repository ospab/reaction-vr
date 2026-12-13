import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { buildCartridge } from './cartridge.js';
import { bakeSkinned } from './bake.js';

// Оружие из готовых glTF-моделей (авторы и лицензии — assets/CREDITS.md).
// Система координат оружия: ствол смотрит в -Z, вверх +Y, начало координат — контроллер.
//
// Точки muzzle / grip / heel / fore / handle заданы в единицах файла модели.
//   yaw    — поворот, после которого ствол модели смотрит в -Z;
//   length — настоящая длина оружия, м;
//   climb  — подброс ствола за выстрел, градусы (он уводит прицел!), recover — время возврата, с;
//   interval — минимальная пауза между выстрелами, с.

const PI = Math.PI;

export const GUNS = {
  deagle: {
    name: 'DESERT EAGLE', url: 'assets/deagle.glb', kind: 'mag', capacity: 7, calibre: '50ae',
    yaw: PI, length: 0.27, muzzle: [0, 1.05, 2.38], grip: [0, -0.4, -1.6], heel: [0, -1.2, -1.85], handle: [0, 1.1, -1.7],
    slide: ['gun_slider'], trigger: 'trigger', hammer: 'rear_trigger', travel: 0.045,
    magSource: { url: 'assets/deagle_mag.glb', node: 'Mag', yaw: PI / 2, scale: 0.27 / 2.36 },
    interval: 0.34, climb: 17, wander: 4, kickBack: 0.055, recover: 0.26,
  },
  glock: {
    name: 'GLOCK 19', url: 'assets/glock19.glb', kind: 'mag', capacity: 15, calibre: '9x19',
    yaw: PI, length: 0.187, muzzle: [0, 2.6, 5.16], grip: [0, -1.0, -3.0], heel: [0, -3.4, -4.1], handle: [0, 2.6, -3.8],
    slide: ['slider'], still: 'lower_barrel', trigger: 'trigger', mag: 'gun_charger', travel: 0.032,
    interval: 0.14, climb: 4.5, wander: 1.5, kickBack: 0.02, recover: 0.16,
  },
  fiveseven: {
    name: 'FIVE-SEVEN', url: 'assets/fiveseven.glb', kind: 'mag', capacity: 20, calibre: '57x28',
    yaw: PI / 2, length: 0.208, muzzle: [1.11, 0.25, 0], grip: [-0.7, -0.45, 0], heel: [-0.85, -1.0, 0], handle: [-0.75, 0.33, 0],
    remove: ['5728_0', '7528_mag_2'], // выставочные патрон и запасной магазин
    slide: ['bolt_3'], trigger: 'trigga_5', mag: '7528_mag_empty_1', travel: 0.032,
    interval: 0.12, climb: 3, wander: 1, kickBack: 0.016, recover: 0.14,
  },
  revolver: {
    name: '.44 MAGNUM', url: 'assets/revolver.glb', kind: 'revolver', capacity: 6, calibre: '44mag',
    yaw: 0, length: 0.29, muzzle: [0, 0.055, -0.117], grip: [0, -0.02, 0.12],
    trigger: 'Trigger', hammer: 'Hammer',
    interval: 0.42, climb: 19, wander: 4, kickBack: 0.05, recover: 0.27,
  },
  ak: {
    name: 'AK-102', url: 'assets/ak.glb', kind: 'mag', capacity: 30, calibre: '556', long: true, bore: 0.03,
    yaw: 0, length: 0.84, muzzle: [0, 0, -0.43], grip: [0, -0.085, 0.165], fore: [0, -0.015, -0.17], handle: [0.04, 0.02, 0],
    remove: ['casing_23', 'cartridge_24'],
    slide: ['bolt_carrier_20', 'bolt_21'], trigger: 'trigger_0', mag: 'magazine_22', travel: 0.09, noLock: true,
    modes: ['auto', 'semi'], interval: 0.1, climb: 2.6, wander: 1.5, kickBack: 0.018, recover: 0.24,
  },
  ar15: {
    name: 'HK416', url: 'assets/ar15.glb', kind: 'mag', capacity: 30, calibre: '556', long: true, bore: 0.03,
    yaw: PI / 2, length: 0.9, muzzle: [309, 43, 0], grip: [-90, -35, 0], fore: [120, 32, 0], handle: [-90, 60, 0],
    slide: ['bolt_07'], handle2: 'charginghandle_06', mag: ['mag_03', 'bullet_04', 'bullets_05'], travel: 0.07,
    modes: ['auto', 'semi'], interval: 0.075, climb: 2.2, wander: 1.3, kickBack: 0.016, recover: 0.22,
  },
};
for (const [id, spec] of Object.entries(GUNS)) spec.id = id;

const BORE_Y = -0.01;   // высота ствола пистолета относительно луча контроллера, м
const GRIP_Z = 0.05;    // середина рукояти — чуть позади начала луча, м
const MAG_DROP = 0.12;  // путь магазина при вставке, м
const X_AXIS = new THREE.Vector3(1, 0, 0);
const rad = THREE.MathUtils.degToRad;

// ------------------------------------------------------------ загрузка и подготовка моделей
function prepareMaterials(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (m.metalness !== undefined) m.metalness = Math.min(m.metalness, 0.25); // без карты окружения металл чёрный
      if (m.roughness !== undefined) m.roughness = Math.max(m.roughness, 0.45);
      if (m.emissive && !m.map) { // воронёная сталь в полутёмном тире иначе выглядит силуэтом
        m.color.r = Math.max(m.color.r, 0.025);
        m.color.g = Math.max(m.color.g, 0.025);
        m.color.b = Math.max(m.color.b, 0.028);
        m.emissive.copy(m.color).multiplyScalar(0.25);
      }
    }
  });
}

/** Ставит модель в систему координат оружия. */
function placeModel(scene, spec) {
  const art = new THREE.Group();
  art.add(scene);
  art.rotation.y = spec.yaw;
  art.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(art, true).getSize(new THREE.Vector3());
  const scale = spec.length / size.z;
  art.scale.setScalar(scale);
  const turned = (p) => new THREE.Vector3(...p).applyAxisAngle(new THREE.Vector3(0, 1, 0), spec.yaw).multiplyScalar(scale);
  const muzzle = turned(spec.muzzle);
  const grip = turned(spec.grip);
  art.position.set(-muzzle.x, (spec.bore ?? BORE_Y) - muzzle.y, GRIP_Z - grip.z);
  art.updateMatrixWorld(true);
  return { art, scale, point: (p) => turned(p).add(art.position) };
}

/** Самостоятельный магазин: начало координат — верх, тело уходит вниз по -Y. */
function magazineTemplate(art, names) {
  art.updateMatrixWorld(true);
  const body = new THREE.Group();
  for (const name of [].concat(names)) {
    const node = art.getObjectByName(name);
    const copy = node.clone(true);
    node.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    body.add(copy);
  }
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
  holder.rotation.x = tilt;           // выпрямляем наклон
  const out = new THREE.Group();
  out.add(holder);
  holder.updateMatrixWorld(true);
  const length = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3()).y;
  return { template: out, tilt, length, top };
}

/** Спидлоадер: шесть патронов по кругу и ручка; пули смотрят вниз (-Y). */
function speedloader(calibre) {
  const black = new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.6, metalness: 0.2 });
  const g = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.012, 24), black);
  disc.position.y = -0.012;
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.016, 16), black);
  knob.position.y = 0.002;
  g.add(disc, knob);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2;
    const round = buildCartridge(calibre, true);
    round.rotation.x = PI;
    round.position.set(Math.sin(a) * 0.015, -0.036, Math.cos(a) * 0.015);
    g.add(round);
  }
  return { template: g, tilt: -PI / 2, length: 0.062 };
}

export async function loadGunAssets() {
  const loader = new GLTFLoader();
  const scenes = {}, mags = {};
  await Promise.all(Object.values(GUNS).map(async (spec) => {
    const scene = bakeSkinned((await loader.loadAsync(spec.url)).scene);
    for (const name of spec.remove || []) scene.getObjectByName(name)?.removeFromParent();
    prepareMaterials(scene);
    scenes[spec.id] = scene;
    if (spec.magSource) {
      const src = spec.magSource;
      const art = new THREE.Group();
      art.add((await loader.loadAsync(src.url)).scene);
      art.rotation.y = src.yaw;
      art.scale.setScalar(src.scale);
      prepareMaterials(art);
      mags[spec.id] = magazineTemplate(art, src.node);
    }
  }));
  for (const spec of Object.values(GUNS)) {
    if (spec.mag) mags[spec.id] = magazineTemplate(placeModel(scenes[spec.id].clone(true), spec).art, spec.mag);
    if (spec.kind === 'revolver') mags[spec.id] = speedloader(spec.calibre);
  }
  return { scenes, mags };
}

// ------------------------------------------------------------ подвижные части
/** Поворот узла вокруг его собственного начала по поперечной оси оружия. */
function originHinge(node) {
  const rest = node.quaternion.clone();
  const axis = X_AXIS.clone().applyQuaternion(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
  const q = new THREE.Quaternion();
  return (angle) => node.quaternion.copy(q.setFromAxisAngle(axis, angle)).multiply(rest);
}

/** Шарнир в заданной точке: создаёт группу в parent и переносит в неё узлы. */
function pivotAt(parent, point, nodes) {
  const group = new THREE.Group();
  group.position.copy(parent.worldToLocal(point.clone()));
  parent.add(group);
  group.updateMatrixWorld(true);
  for (const n of nodes) group.attach(n);
  return group;
}

export class Weapon {
  constructor(sfx, assets, id) {
    this.sfx = sfx;
    this.spec = GUNS[id];
    const spec = this.spec;
    this.revolver = spec.kind === 'revolver';
    this.onEject = null;          // (worldPos, worldVel, live, worldQuat) — гильза / патрон
    this.onMagDrop = null;        // (worldPos, worldQuat, rounds) — выброшенный магазин
    this.onShot = null;           // выстрел: луч считается по текущему положению ствола

    this.root = new THREE.Group();        // крепится к контроллеру
    this.model = new THREE.Group();       // качается отдачей
    this.root.add(this.model);
    const { art, point } = placeModel(assets.scenes[id].clone(true), spec);
    this.model.add(art);
    this.model.updateMatrixWorld(true);

    const part = (name) => {
      const n = art.getObjectByName(name);
      if (!n) throw new Error(`В модели ${spec.url} нет узла ${name}`);
      return n;
    };
    const centre = (node, edge) => {
      const box = new THREE.Box3().setFromObject(node, true);
      const c = box.getCenter(new THREE.Vector3());
      if (edge === 'top') c.y = box.max.y;
      if (edge === 'bottom') c.y = box.min.y;
      return c;
    };
    const anchor = (v, parent = this.model) => { const o = new THREE.Object3D(); o.position.copy(v); parent.add(o); return o; };

    this.gripPoint = point(spec.grip);
    const muzzlePoint = point(spec.muzzle);
    this.muzzle = anchor(new THREE.Vector3(0, muzzlePoint.y, muzzlePoint.z - 0.002));
    this.eject = anchor(new THREE.Vector3(0.025, muzzlePoint.y + 0.012, GRIP_Z - 0.08));
    this.fore = spec.fore ? point(spec.fore) : this.gripPoint.clone();
    this.slideGrip = anchor(spec.handle ? point(spec.handle) : this.gripPoint);

    // ---------- спуск и курок ----------
    if (this.revolver) {
      const trig = part(spec.trigger), ham = part(spec.hammer);
      const tp = pivotAt(this.model, centre(trig, 'top'), [trig]);
      const hp = pivotAt(this.model, centre(ham, 'bottom'), [ham]);
      this.turnTrigger = (a) => { tp.rotation.x = a; };
      this.turnHammer = (a) => { hp.rotation.x = a; };
    } else {
      this.turnTrigger = spec.trigger ? originHinge(part(spec.trigger)) : () => {};
      this.turnHammer = spec.hammer ? originHinge(part(spec.hammer)) : null;
    }

    // ---------- затвор ----------
    this.moveSlide = () => {};
    this.moveHandle = () => {};
    if (!this.revolver) {
      const nodes = spec.slide.map(part);
      if (spec.still) nodes[0].parent.attach(part(spec.still));
      const slide = pivotAt(this.model, this.gripPoint, nodes);
      const rest = slide.position.z;
      this.moveSlide = (z) => { slide.position.z = rest + z; };
      if (spec.handle2) {
        const handle = pivotAt(this.model, this.gripPoint, [part(spec.handle2)]);
        const at = handle.position.z;
        this.moveHandle = (z) => { handle.position.z = at + z; };
      }
    }

    // ---------- магазин / барабан ----------
    const mag = assets.mags[id];
    this.magTemplate = mag.template.clone(true);
    if (!this.revolver) {
      const top = buildCartridge(spec.calibre, true);   // верхний патрон в губках
      top.rotation.x = -PI / 2;
      top.position.y = 0.002;
      this.magTemplate.add(top);
    }
    this.magTilt = -mag.tilt;
    this.magLength = mag.length;
    this.showMag = () => {};

    if (this.revolver) {
      const armNode = part('Cylinder_Arm'), cylNode = part('Revolving_Cylinder'), rodNode = part('Extractor_Rod');
      this.bullets = [1, 2, 3, 4, 5, 6].map((n) => part(`Bullet${n}`));
      const axis = centre(cylNode);
      const hinge = axis.clone();
      hinge.y = new THREE.Box3().setFromObject(armNode, true).min.y;
      this.swing = pivotAt(this.model, hinge, [armNode]);
      this.spin = pivotAt(this.swing, axis, [cylNode]);
      this.rod = pivotAt(this.spin, axis, [rodNode]);
      this.well = anchor(this.spin.worldToLocal(axis.clone()), this.spin);
    } else {
      const down = new THREE.Vector3(0, -Math.cos(mag.tilt), Math.sin(mag.tilt));
      if (spec.mag) {
        // магазин — узел модели: он виден и сдвигается вдоль своей оси
        const nodes = [].concat(spec.mag).map(part);
        const box = new THREE.Box3();
        for (const n of nodes) box.expandByObject(n, true);
        const holder = pivotAt(this.model, this.gripPoint, nodes);
        const rest = holder.position.clone();
        this.showMag = (present, out) => { holder.visible = present; holder.position.copy(rest).addScaledVector(down, out); };
        const c = box.getCenter(new THREE.Vector3());
        const heelY = spec.heel ? point(spec.heel).y : box.max.y - 0.02;
        const heelZ = spec.heel ? point(spec.heel).z : c.z;
        this.well = anchor(new THREE.Vector3(0, heelY, heelZ));
      } else {
        // магазин целиком внутри рукояти и виден только во время вставки
        const holder = new THREE.Group();
        holder.add(this.newMagazine());
        holder.rotation.x = this.magTilt;
        this.model.add(holder);
        const heel = point(spec.heel);
        heel.x = 0;
        const seated = heel.clone().addScaledVector(down, -mag.length);
        this.showMag = (present, out) => {
          holder.visible = present && out > 0.002;
          holder.position.copy(seated).addScaledVector(down, out);
        };
        this.well = anchor(heel);
      }
    }

    // индикатор патронов — табличка сбоку, видна стрелку
    const c = document.createElement('canvas');
    c.width = 192; c.height = 80;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.display = { c, t };
    this.displayMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.036, 0.015), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
    this.displayMesh.position.set(-0.044, muzzlePoint.y + 0.018, GRIP_Z);
    this.model.add(this.displayMesh);

    // вспышка у дула
    const fc = document.createElement('canvas'); fc.width = fc.height = 128;
    const fg = fc.getContext('2d');
    fg.translate(64, 64);
    fg.fillStyle = '#ffd36a';
    fg.beginPath();
    for (let i = 0; i < 16; i++) { const r = i % 2 ? 22 : 62, a = i * PI / 8; fg.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    fg.closePath(); fg.fill();
    fg.fillStyle = '#fffbe8'; fg.beginPath(); fg.arc(0, 0, 18, 0, PI * 2); fg.fill();
    const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: ft, transparent: true, depthWrite: false, toneMapped: false }));
    this.muzzle.add(this.flash);

    this.mode = (spec.modes || ['semi'])[0];
    this.reset();
    this.update(0);
  }

  /** Полностью заряженное оружие — перед началом забега. */
  reset() {
    Object.assign(this, {
      mag: this.spec.capacity,   // патронов в магазине, null — магазина нет
      chamber: this.revolver ? 0 : 1,
      locked: false,             // затвор стоит на задержке
      cocked: true, triggerHeld: false, shots: 0, cooldown: 0, support: false,
      slideZ: 0, slideTarget: 0, slideSpeed: 1, queue: [], manual: null,
      trigger: 0, triggerTarget: 0, hammer: 0, hammerT: 0,
      back: 0, backVel: 0, pitch: 0, yaw: 0, pendingPitch: 0, pendingYaw: 0, sinceShot: 9,
      magInsertT: 1, dryT: 0, flashT: 0, displayDirty: true,
      // барабан
      chambers: this.revolver ? Array(6).fill('live') : null,
      top: 0, spinAngle: 0, open: false, openT: 0, ejectT: 0,
    });
    this.flash.visible = false;
    this._showBullets();
  }

  // ------------------------------------------------------------ вспомогательное
  newMagazine() { return this.magTemplate.clone(true); }
  newCartridge(live) { return buildCartridge(this.spec.calibre, live); }
  setHand(hand) { this.displayMesh.position.x = hand === 'left' ? 0.044 : -0.044; }
  wellWorld(out) { return this.well.getWorldPosition(out); }
  get loaded() { return this.revolver ? this.chambers.filter((c) => c === 'live').length : (this.mag || 0) + this.chamber; }
  get total() { return this.loaded; }
  get capacityShown() { return this.spec.capacity + (this.revolver ? 0 : 1); }
  get ammoText() {
    if (this.revolver) return this.open ? `⊙ ${this.loaded}` : `${this.loaded}`;
    return this.mag === null ? `–+${this.chamber}` : `${this.mag}+${this.chamber}`;
  }

  _showBullets() {
    if (this.bullets) this.bullets.forEach((b, i) => { b.visible = this.chambers[i] !== null; });
  }

  _eject(velocity, live, from = this.eject) {
    if (!this.onEject) return;
    this.root.updateMatrixWorld(true);
    const p = from.getWorldPosition(new THREE.Vector3());
    const q = this.model.getWorldQuaternion(new THREE.Quaternion());
    const lie = new THREE.Quaternion().setFromAxisAngle(X_AXIS, -PI / 2); // вдоль ствола
    this.onEject(p, velocity.applyQuaternion(q), live, q.clone().multiply(lie));
  }

  // ------------------------------------------------------------ стрельба
  /** @returns 'shot' | 'dry' | null */
  pullTrigger(down) {
    this.triggerTarget = down ? 1 : 0;
    if (!down) { this.triggerHeld = false; return null; }
    if (this.triggerHeld) return null;
    this.triggerHeld = true;
    if (this.cooldown > 0 || this.queue.length || this.manual || this.open) return null;
    return this.shoot();
  }

  toggleMode() {
    const modes = this.spec.modes;
    if (!modes) return null;
    this.mode = modes[(modes.indexOf(this.mode) + 1) % modes.length];
    this.sfx.dryfire();
    return this.mode;
  }

  _dry() {
    this.sfx.dryfire();
    this.cocked = false; // курок падает вхолостую
    this.dryT = 0.12;
    return 'dry';
  }

  shoot() {
    if (this.revolver) return this._shootRevolver();
    if (this.locked || this.chamber === 0) return this._dry();
    this.chamber = 0;
    this._fire();
    this.cocked = false;
    this._eject(new THREE.Vector3(1.8 + Math.random() * 0.8, 1.3 + Math.random() * 0.6, 0.5 + Math.random() * 0.5), false);
    // цикл затвора: назад, затем досылание — или задержка, если магазин пуст
    const travel = this.spec.travel;
    const speed = Math.max(1.1, travel / (this.spec.interval * 0.45));
    this.slideZ = travel;
    if (this.mag > 0 || this.spec.noLock) {
      this.queue = [{ target: 0, speed, then: () => { this.feed(); this.cocked = true; this.sfx.slideFwd(0.35); } }];
    } else {
      this.queue = [{ target: travel, speed, then: () => { this.locked = true; this.cocked = true; this.sfx.lockBack(); this.displayDirty = true; } }];
    }
    this._advance();
    this.displayDirty = true;
    return 'shot';
  }

  _shootRevolver() {
    // самовзвод: спуск проворачивает барабан и взводит курок
    this.top = (this.top + 1) % 6;
    this.spinAngle += PI / 3;
    this.spin.rotation.z = this.spinAngle;
    this.hammerT = 0.09;
    this.displayDirty = true;
    if (this.chambers[this.top] !== 'live') return this._dry();
    this.chambers[this.top] = 'spent';
    this._fire();
    return 'shot';
  }

  /** Всё общее для выстрела: звук, вспышка, обратный вызов и отдача. */
  _fire() {
    const spec = this.spec;
    this.shots++;
    this.cooldown = spec.interval;
    this.sfx.gunshot(spec.id);
    this.flashT = 0.05;
    if (this.onShot) this.onShot(); // луч уходит до того, как ствол подбросит
    const hold = this.support ? (spec.long ? 0.4 : 0.55) : (spec.long ? 1.7 : 1); // длинное оружие одной рукой не удержать
    this.backVel += spec.kickBack * 42 * (this.support ? 0.7 : 1);
    this.pendingPitch += rad(spec.climb) * hold * (0.85 + Math.random() * 0.3);
    this.pendingYaw += rad(spec.wander) * hold * (Math.random() * 2 - 1);
    this.sinceShot = 0;
  }

  /** Досылает патрон из магазина (магазин могли сбросить, пока затвор в движении). */
  feed() {
    if (this.mag > 0) { this.chamber = 1; this.mag -= 1; }
    this.displayDirty = true;
  }

  /** Передёрнуть затвор / снять с задержки (кнопкой). */
  rack() {
    if (this.revolver || this.queue.length || this.manual) return false;
    const travel = this.spec.travel;
    if (this.locked) {
      this.queue = [{ target: 0, speed: this.mag > 0 ? 0.9 : 0.5, then: () => {
        this.locked = false; this.feed(); this.cocked = true; this.sfx.slideFwd();
      } }];
    } else {
      this.sfx.slideBack();
      this.queue = [{ target: travel, speed: 0.6, then: () => {
        this._extract();
        if (this.mag === 0 && !this.spec.noLock) { this.locked = true; this.sfx.lockBack(); } // пустой магазин держит затвор
        else this.queue.push({ target: 0, speed: 0.9, then: () => { this.feed(); this.sfx.slideFwd(); } });
      } }];
    }
    this._advance();
    return true;
  }

  /** Извлекает патрон из патронника (затвор дошёл до заднего положения). */
  _extract() {
    if (this.chamber) this._eject(new THREE.Vector3(1.2, 1.0, 0.4), true);
    this.chamber = 0; this.cocked = true; this.displayDirty = true;
  }

  // ---------- затвор рукой ----------
  grabSlide() {
    if (this.revolver || this.queue.length || this.manual) return false;
    this.manual = { base: this.slideZ, pulled: false };
    return true;
  }

  /** @param back смещение руки назад от точки хвата, м. @returns true в момент полного отвода */
  pullSlide(back) {
    const m = this.manual;
    if (!m) return false;
    const travel = this.spec.travel;
    this.slideZ = Math.min(travel, Math.max(0, m.base + back));
    if (m.pulled || back < travel * 0.75) return false;
    m.pulled = true;
    this.slideZ = travel;
    this.sfx.slideBack();
    this._extract();
    return true;
  }

  /** Отпустить затвор: после полного отвода он идёт вперёд и досылает патрон. */
  releaseSlide() {
    const m = this.manual;
    if (!m) return;
    this.manual = null;
    if (this.locked && !m.pulled) return; // не дотянули — остаётся на задержке
    if (m.pulled && this.mag === 0 && !this.spec.noLock) { this.locked = true; this.slideZ = this.spec.travel; this.sfx.lockBack(); return; }
    const feed = m.pulled;
    if (feed) this.locked = false;
    this.queue = [{ target: 0, speed: 0.9, then: () => { if (feed) { this.feed(); this.sfx.slideFwd(); } } }];
    this._advance();
  }

  _advance() {
    const s = this.queue[0];
    if (s) { this.slideTarget = s.target; this.slideSpeed = s.speed; }
  }

  // ---------- магазин / барабан ----------
  /** Кнопка B/Y: сбросить магазин, у револьвера — открыть или закрыть барабан. */
  releaseMag() {
    if (this.revolver) return this.toggleCylinder();
    if (this.mag === null) return null;
    const rounds = this.mag;
    this.mag = null;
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

  toggleCylinder() {
    this.open = !this.open;
    this.displayDirty = true;
    if (this.open) {
      this.sfx.cylinderOpen();
      this.ejectT = 0.3; // сначала барабан выходит, потом экстрактор выбивает гильзы
    } else {
      this.sfx.cylinderClose();
      this.ejectT = 0;
    }
    return this.open;
  }

  canInsert() { return this.revolver ? this.open && this.chambers.every((c) => c === null) : this.mag === null; }

  insertMag(rounds) {
    if (this.revolver) {
      this.chambers = Array(6).fill('live');
      this.ejectT = 0;
      this._showBullets();
    } else {
      this.mag = rounds;
      this.magInsertT = 0;
    }
    this.sfx.magIn();
    this.displayDirty = true;
  }

  // ------------------------------------------------------------ обновление
  update(dt) {
    const spec = this.spec;
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.triggerHeld && this.mode === 'auto' && this.cooldown <= 0 && this.chamber === 1 && !this.queue.length && !this.manual) this.shoot();

    // затвор (пока он в руке, положение задаёт pullSlide)
    if (!this.revolver) {
      if (!this.manual) {
        if (!this.queue.length) this.slideTarget = this.locked ? spec.travel : 0;
        const diff = this.slideTarget - this.slideZ;
        const step = (this.queue.length ? this.slideSpeed : 1) * dt;
        if (Math.abs(diff) <= step) {
          this.slideZ = this.slideTarget;
          const s = this.queue.shift();
          if (s && s.then) s.then();
          if (this.queue.length) this._advance();
        } else this.slideZ += Math.sign(diff) * step;
      }
      this.moveSlide(this.slideZ);
      this.moveHandle(this.manual ? this.slideZ : 0);
    }
    if (this.dryT > 0) {
      this.dryT -= dt;
      if (this.dryT <= 0 && this.chamber === 0) this.cocked = this.locked;
    }

    // барабан
    if (this.revolver) {
      this.openT += ((this.open ? 1 : 0) - this.openT) * Math.min(1, dt * 16);
      this.swing.rotation.z = this.openT * 1.35;
      if (this.ejectT > 0) {
        this.ejectT -= dt;
        this.rod.position.z = this.rod.userData.z ?? (this.rod.userData.z = this.rod.position.z);
        this.rod.position.z += Math.sin(Math.PI * Math.min(1, Math.max(0, 1 - this.ejectT / 0.2))) * 0.022;
        if (this.ejectT <= 0) {
          this.ejectT = 0;
          this.rod.position.z = this.rod.userData.z;
          let any = false;
          this.chambers.forEach((c) => {
            if (c === null) return;
            any = true;
            this._eject(new THREE.Vector3((Math.random() - 0.5) * 0.5, -0.4 - Math.random() * 0.4, 0.5 + Math.random() * 0.4), c === 'live', this.well);
          });
          if (any) { this.chambers.fill(null); this._showBullets(); this.displayDirty = true; }
        }
      }
    }

    // курок и спуск
    this.hammerT = Math.max(0, this.hammerT - dt);
    if (this.turnHammer) {
      // у пистолета курок в позе модели взведён, у револьвера — спущен
      const goal = this.revolver ? (this.hammerT > 0.05 ? 0.6 : 0) : (this.cocked ? 0 : -0.65);
      this.hammer += (goal - this.hammer) * Math.min(1, dt * 40);
      this.turnHammer(this.hammer);
    }
    this.trigger += (this.triggerTarget - this.trigger) * Math.min(1, dt * 30);
    this.turnTrigger(-this.trigger * 0.35);

    // отдача: толчок назад (пружина) и увод ствола вверх, который возвращается не сразу
    for (let left = dt; left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.backVel += (-380 * this.back - 30 * this.backVel) * h;
      this.back += this.backVel * h;
    }
    const rise = Math.min(1, dt * 28);
    this.pitch = Math.min(rad(70), this.pitch + this.pendingPitch * rise);
    this.yaw += this.pendingYaw * rise;
    this.pendingPitch *= 1 - rise;
    this.pendingYaw *= 1 - rise;
    this.sinceShot += dt;
    if (this.sinceShot > 0.07) {
      const keep = Math.exp(-dt / (spec.recover * (this.support ? 0.7 : 1)));
      const settle = rad(6) * dt; // последние градусы кисть выбирает сама
      this.pitch = Math.max(0, this.pitch * keep - settle);
      this.yaw = Math.sign(this.yaw) * Math.max(0, Math.abs(this.yaw) * keep - settle);
    }
    this.model.rotation.set(this.pitch, this.yaw, 0);
    // поворачиваем вокруг рукояти: кисть на месте, уходит ствол
    this.model.position.copy(this.gripPoint).sub(this.gripPoint.clone().applyEuler(this.model.rotation));
    this.model.position.z += this.back;

    // вставка магазина
    if (this.magInsertT < 1) this.magInsertT = Math.min(1, this.magInsertT + dt / 0.18);
    this.showMag(this.mag !== null, Math.pow(1 - this.magInsertT, 3) * MAG_DROP);

    // вспышка
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.visible = this.flashT > 0;
      this.flash.material.rotation = Math.random() * 6;
      this.flash.scale.setScalar((0.16 + Math.random() * 0.1) * Math.min(1.8, 0.6 + spec.climb / 12));
    }

    if (this.displayDirty) this._drawDisplay();
  }

  _drawDisplay() {
    this.displayDirty = false;
    const { c, t } = this.display;
    const g = c.getContext('2d');
    g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, 192, 80);
    g.fillStyle = this.total === 0 ? '#ff5a44' : this.total <= 2 ? '#ffb02e' : '#7dff9a';
    g.font = '900 56px "Segoe UI", Roboto, Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(this.ammoText, 96, 42);
    g.fillRect(8, 72, 176 * (this.total / this.capacityShown), 6);
    t.needsUpdate = true;
  }
}
