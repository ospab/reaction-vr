import * as THREE from 'three';
import { VRButton } from '../vendor/VRButton.js';
import { Sfx } from './audio.js';
import { GUNS, Weapon, loadGunAssets } from './weapons.js';
import { useReflections } from './cartridge.js';
import { Panel, txt, drawButton, drawBackground, FONT } from './panel.js';

// ============================================================ настройки
// Игра только для VR. Режим ?debug включает управление мышью — он нужен
// разработчику для проверки без шлема и не является частью игры.
const DEBUG = new URLSearchParams(location.search).has('debug');

const GAME_TIME = 30;
const COUNTDOWN = 3;
const EYE_DEFAULT = 1.6;
const BEST_KEY = 'reaction-aim-best';   // + режим и оружие
const HAND_KEY = 'reaction-vr-hand';
const GUN_KEY = 'reaction-aim-gun';
const MODES = { timed: 'НА ВРЕМЯ · 30 С', endless: 'БЕСКОНЕЧНЫЙ' };

const INK = '#231f20', PAPER = '#f1e6cf', RED = '#d6402f', MUSTARD = '#e8a920', MUTED = '#6b6152';
const COL = { good: 0xd6402f, gold: 0xe8a920, bomb: 0x555050 };

const GRAB_R = 0.16;        // зона хвата магазина у автомата, м
const INSERT_R = 0.16;      // насколько близко к рукояти отпустить магазин, м
const AUTO_INSERT_R = 0.11; // ближе этого магазин входит в рукоять сам
const SLIDE_R = 0.14;       // зона хвата затвора, м
const SUPPORT_R = 0.16;     // зона хвата второй рукой (цевьё или рукоять), м

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rand = (a, b) => a + Math.random() * (b - a);
const read = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } };

// ============================================================ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);
useReflections(renderer);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d1612);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 120);
camera.position.set(0, EYE_DEFAULT, 0);

scene.add(new THREE.HemisphereLight(0xfff0d8, 0x3a2a1c, 1.0));
const key = new THREE.DirectionalLight(0xfff2dd, 0.7);
key.position.set(1.5, 4, 3);
scene.add(key);

// Всё, что привязано к игроку (меню, стол, мишени), живёт в `content`:
// группа ставится в позицию головы и разворачивается по взгляду перед стартом.
const content = new THREE.Group();
scene.add(content);

// ---------- окружение: небольшой тир с деревянным полом ----------
const ROOM_R = 15;

function wallTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d9c9a5'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(120,95,60,0.10)';
  for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 32, 150);
  g.fillStyle = '#2f5f52'; g.fillRect(0, 150, 256, 106);
  g.fillStyle = '#231f20'; g.fillRect(0, 144, 256, 8);
  g.fillStyle = '#e8a920'; g.fillRect(0, 152, 256, 3);
  g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 3;
  for (let x = 0; x < 256; x += 64) g.strokeRect(x + 8, 172, 48, 70);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(11, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const wall = new THREE.Mesh(
  new THREE.CylinderGeometry(ROOM_R, ROOM_R, 6, 48, 1, true),
  new THREE.MeshBasicMaterial({ map: wallTexture(), side: THREE.BackSide, color: 0xd8d0c0 })
);
wall.position.y = 3;
scene.add(wall);

const ceiling = new THREE.Mesh(new THREE.CircleGeometry(ROOM_R, 40), new THREE.MeshBasicMaterial({ color: 0x2b2018 }));
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = 6;
scene.add(ceiling);

const floor = new THREE.Mesh(new THREE.CircleGeometry(ROOM_R, 48), new THREE.MeshBasicMaterial({ color: 0x5a4130 }));
floor.rotation.x = -Math.PI / 2;
floor.renderOrder = -10;
floor.material.depthWrite = false; // пол рисуется первым и не перекрывает панели/цели
scene.add(floor);

{
  const pts = [];
  for (let z = -ROOM_R; z <= ROOM_R; z += 0.32) {
    const hx = Math.sqrt(Math.max(0, ROOM_R * ROOM_R - z * z));
    pts.push(-hx, 0.003, z, hx, 0.003, z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const planks = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x35261a }));
  planks.renderOrder = -9;
  planks.material.depthWrite = false;
  scene.add(planks);
}

{
  const shadeGeo = new THREE.ConeGeometry(0.45, 0.35, 20, 1, true);
  const shadeMat = new THREE.MeshLambertMaterial({ color: 0x2f6f62, side: THREE.DoubleSide });
  const bulbGeo = new THREE.SphereGeometry(0.09, 10, 8);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe7b0 });
  const cordGeo = new THREE.CylinderGeometry(0.01, 0.01, 1.2, 4);
  const cordMat = new THREE.MeshBasicMaterial({ color: 0x15100c });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const grp = new THREE.Group();
    grp.position.set(Math.sin(a) * 7.5, 4.9, -Math.cos(a) * 7.5);
    const shade = new THREE.Mesh(shadeGeo, shadeMat);
    const bulb = new THREE.Mesh(bulbGeo, bulbMat); bulb.position.y = -0.12;
    const cord = new THREE.Mesh(cordGeo, cordMat); cord.position.y = 0.78;
    grp.add(shade, bulb, cord);
    scene.add(grp);
  }
}

// ============================================================ звук / состояние
const sfx = new Sfx();

let state = 'menu'; // menu | countdown | playing | ending | results
let mode = 'timed';
let clockT = 0;
let eyeY = EYE_DEFAULT;
let dominant = read(HAND_KEY) === 'left' ? 'left' : 'right';
let gunId = GUNS[read(GUN_KEY)] ? read(GUN_KEY) : 'deagle';
const freeSign = () => (dominant === 'right' ? -1 : 1); // сторона свободной руки

const game = {
  timeLeft: GAME_TIME, elapsed: 0, score: 0, shownScore: 0, combo: 0,
  countdown: COUNTDOWN, lastCount: -1, endTimer: 0, flash: 0, spawnT: 0,
  newRecord: false, endReason: 'time',
};
const emptyStats = () => ({ shots: 0, onTarget: 0, hits: 0, golds: 0, bulls: 0, bombs: 0, expired: 0, maxCombo: 0, rtSum: 0, rtN: 0, reloads: 0 });
const stats = emptyStats();
const bestKey = (m) => `${BEST_KEY}-${m}-${gunId}`;
const bestOf = (m) => parseInt(read(bestKey(m)) || '0', 10) || 0;

const multOf = (combo) => Math.min(3, 1 + 0.5 * Math.floor(combo / 5));
const difficulty = () => (mode === 'timed' ? clamp(game.elapsed / GAME_TIME, 0, 1) : 1 - Math.exp(-game.elapsed / 40));

// ---------- оружие ----------
let assets;
try {
  assets = await loadGunAssets();
} catch (e) {
  document.getElementById('loading').textContent = 'Не удалось загрузить модели оружия. Обновите страницу.';
  throw e;
}
const guns = Object.fromEntries(Object.keys(GUNS).map((id) => [id, new Weapon(sfx, assets, id)]));
let gun = guns[gunId];

// ============================================================ мишени
function discTexture(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const disc = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.fill(); };
  if (kind === 'good') {
    disc(127, INK); disc(118, PAPER); disc(100, RED); disc(74, PAPER); disc(50, RED); disc(32, PAPER); disc(12, INK);
  } else if (kind === 'gold') {
    disc(127, INK); disc(118, MUSTARD); disc(96, PAPER); disc(74, MUSTARD);
    g.fillStyle = INK; g.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 22 : 50, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); }
    g.closePath(); g.fill();
  } else { // бомба: тёмный диск с крестом «не стрелять»
    disc(127, PAPER); disc(116, INK);
    g.strokeStyle = RED; g.lineWidth = 30; g.lineCap = 'round';
    g.beginPath(); g.moveTo(76, 76); g.lineTo(180, 180); g.moveTo(180, 76); g.lineTo(76, 180); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const geoDisc = new THREE.CircleGeometry(1, 40);
const geoPost = new THREE.CylinderGeometry(0.025, 0.025, 1, 6).translate(0, 0.5, 0);
const geoFoot = new THREE.CylinderGeometry(0.16, 0.18, 0.05, 12);
const geoFuse = new THREE.CylinderGeometry(0.07, 0.07, 0.4, 6);
const geoSpark = new THREE.SphereGeometry(0.13, 8, 6);
const matDisc = Object.fromEntries(['good', 'gold', 'bomb'].map((k) =>
  [k, new THREE.MeshBasicMaterial({ map: discTexture(k), transparent: true, side: THREE.DoubleSide })]));
const matShadow = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false });
const matPost = new THREE.MeshLambertMaterial({ color: 0x6b4a30 });
const matFuse = new THREE.MeshBasicMaterial({ color: 0xb08a55 });
const matSpark = new THREE.MeshBasicMaterial({ color: 0xff9a2a });

const targets = [];
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpM = new THREE.Matrix4();

const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

class Target {
  /** Положение задаётся относительно игрока: дальность, угол в сторону (az) и по высоте (el). */
  constructor(type, opts) {
    this.type = type;
    this.swayAmp = 0; this.swaySpeed = 0;
    Object.assign(this, opts); // dist, az, el, radius, life
    this.age = 0;
    this.fall = -1; // >= 0 — мишень сбита и опрокидывается
    this.phase = Math.random() * 6;
    this.localPos = new THREE.Vector3();
    this.worldPos = new THREE.Vector3();

    this.group = new THREE.Group();
    this.body = new THREE.Group();
    const shadow = new THREE.Mesh(geoDisc, matShadow); shadow.position.set(0.07, -0.07, -0.03);
    this.body.add(shadow, new THREE.Mesh(geoDisc, matDisc[type]));
    if (type === 'bomb') {
      const fuse = new THREE.Mesh(geoFuse, matFuse); fuse.position.set(0.12, 1.15, 0); fuse.rotation.z = -0.4;
      this.spark = new THREE.Mesh(geoSpark, matSpark); this.spark.position.set(0.22, 1.35, 0);
      this.body.add(fuse, this.spark);
    }
    this.group.add(this.body);
    this.post = new THREE.Mesh(geoPost, matPost);
    this.foot = new THREE.Mesh(geoFoot, matPost);
    content.add(this.group, this.post, this.foot);
    this.update(0);
  }

  update(dt) {
    this.age += dt;
    const a = this.az + Math.sin(this.age * this.swaySpeed + this.phase) * this.swayAmp * Math.min(1, this.age);
    const x = Math.sin(a) * this.dist, z = -Math.cos(a) * this.dist;
    const y = Math.max(0.45, eyeY + Math.tan(this.el) * this.dist);
    this.localPos.set(x, y, z);
    this.group.position.copy(this.localPos);
    this.group.rotation.y = Math.atan2(-x, -z);
    const pop = this.age < 0.18 ? easeOutBack(this.age / 0.18) : 1;
    this.group.scale.setScalar(this.radius * Math.max(0.01, pop));
    if (this.fall >= 0) { this.fall += dt; this.body.rotation.x = -Math.min(1.45, this.fall * 7); }
    else if (this.type === 'gold') this.body.rotation.z = this.age * 2;
    if (this.spark) this.spark.scale.setScalar(0.8 + 0.5 * Math.abs(Math.sin(clockT * 22 + this.phase)));
    const postZ = z - 0.04 * Math.cos(a);
    this.post.position.set(x, 0, postZ);
    this.post.scale.set(1, Math.max(0.05, y - this.radius * 0.9), 1);
    this.foot.position.set(x, 0.025, postZ);
    this.worldPos.copy(this.localPos).applyMatrix4(content.matrixWorld);
  }

  dispose() { content.remove(this.group, this.post, this.foot); }
}

function removeTarget(t) {
  const i = targets.indexOf(t);
  if (i >= 0) targets.splice(i, 1);
  t.dispose();
}

function clearTargets(withBurst) {
  for (const t of [...targets]) {
    if (withBurst && t.fall < 0) burst(t.worldPos, COL[t.type], 8, 1.2);
    removeTarget(t);
  }
}

/** type: good | gold | bomb. Чем выше сложность, тем дальше, мельче, короче и подвижнее. */
function spawnTarget(type, overrides) {
  const d = difficulty();
  const angle = THREE.MathUtils.degToRad(lerp(2.2, 1.15, d) * (type === 'gold' ? 0.65 : 1)); // угловой радиус
  let spot = null;
  for (let i = 0; i < 12; i++) { // не ставим мишени друг на друга
    spot = {
      dist: rand(4, lerp(8, 13, d)),
      az: rand(-1, 1) * THREE.MathUtils.degToRad(lerp(24, 40, d)),
      el: THREE.MathUtils.degToRad(rand(-8, 7)),
    };
    if (targets.every((t) => Math.hypot(t.az - spot.az, t.el - spot.el) > angle * 2 + 0.07)) break;
  }
  const moving = d > 0.35 && Math.random() < (d - 0.2) * 0.7;
  const t = new Target(type, {
    ...spot,
    radius: spot.dist * Math.tan(angle),
    life: lerp(3.4, 1.9, d) * (type === 'gold' ? 0.75 : 1),
    swayAmp: moving ? rand(0.05, 0.13) : 0,
    swaySpeed: moving ? rand(1, 2.2) : 0,
    ...overrides,
  });
  targets.push(t);
  return t;
}

function spawnStep(dt) {
  if (DEBUG && window.__noSpawn) return; // только для автотеста
  const d = difficulty();
  const live = targets.filter((t) => t.fall < 0).length;
  game.spawnT -= dt;
  if (live === 0) game.spawnT = Math.min(game.spawnT, 0.25);
  if (game.spawnT > 0 || live >= 1 + Math.floor(d * 2.5)) return;
  game.spawnT = lerp(1.1, 0.55, d);
  const bombP = game.elapsed > 4 ? lerp(0.1, 0.2, d) : 0;
  const goldP = game.elapsed > 2 ? 0.1 : 0;
  const roll = Math.random();
  spawnTarget(roll < bombP ? 'bomb' : roll < bombP + goldP ? 'gold' : 'good');
}

// ============================================================ эффекты
const P_N = 400;
const pPos = new Float32Array(P_N * 3), pCol = new Float32Array(P_N * 3), pVel = new Float32Array(P_N * 3), pLife = new Float32Array(P_N);
let pHead = 0;
for (let i = 0; i < P_N; i++) pPos[i * 3 + 1] = -100;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.05, vertexColors: true }));
particles.frustumCulled = false;
scene.add(particles);
const cA = new THREE.Color(), cB = new THREE.Color(0xf1e6cf);

function burst(worldPos, hex, count = 16, speed = 2) {
  cA.set(hex);
  for (let n = 0; n < count; n++) {
    const i = pHead; pHead = (pHead + 1) % P_N;
    pPos[i * 3] = worldPos.x; pPos[i * 3 + 1] = worldPos.y; pPos[i * 3 + 2] = worldPos.z;
    const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), s = speed * (0.4 + Math.random() * 0.9);
    pVel[i * 3] = Math.sin(ph) * Math.cos(th) * s;
    pVel[i * 3 + 1] = Math.cos(ph) * s + 0.8;
    pVel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * s;
    const col = n % 2 ? cA : cB;
    pCol[i * 3] = col.r; pCol[i * 3 + 1] = col.g; pCol[i * 3 + 2] = col.b;
    pLife[i] = 0.5 + Math.random() * 0.5;
  }
}

function updateParticles(dt) {
  for (let i = 0; i < P_N; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -100; continue; }
    pVel[i * 3 + 1] -= 7 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

const popups = [];
function popup(localPos, text, color = PAPER, size = 0.28) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.font = `900 96px ${FONT}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const fit = Math.min(1, 480 / g.measureText(text).width);
  g.font = `900 ${Math.round(96 * fit)}px ${FONT}`;
  g.lineWidth = 16; g.strokeStyle = INK; g.lineJoin = 'round';
  g.strokeText(text, 256, 84);
  g.fillStyle = color;
  g.fillText(text, 256, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
  spr.renderOrder = 10;
  spr.position.copy(localPos);
  spr.position.z = Math.min(spr.position.z, -1.5); // не прямо перед глазами
  spr.scale.set(size * 3.2, size, 1);
  content.add(spr);
  popups.push({ spr, tex, t: 0, y0: spr.position.y, size });
}
function updatePopups(dt) {
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.t += dt;
    const k = p.t / 1.0;
    if (k >= 1) { content.remove(p.spr); p.tex.dispose(); p.spr.material.dispose(); popups.splice(i, 1); continue; }
    p.spr.position.y = p.y0 + 0.4 * (1 - Math.pow(1 - k, 2));
    const s = p.size * (0.7 + 0.3 * easeOutBack(clamp(p.t / 0.15, 0, 1)));
    p.spr.scale.set(s * 3.2, s, 1);
    p.spr.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
  }
}

// ============================================================ стол: автомат магазинов и кнопка «СТОП»
const table = new THREE.Group();
const vendor = new THREE.Group();
const stopSign = new THREE.Group();
const STOP_R = 0.075;
const vend = { state: 'ready', t: 0, mag: null };
let vendRing;
{
  const wood = new THREE.MeshLambertMaterial({ color: 0x6b4a30 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x231f20 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.04, 0.32), wood);
  top.position.y = -0.02;
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1, 0.08).translate(0, -0.5, 0), dark);
  leg.position.set(0, -0.04, -0.08);
  table.add(top, leg);
  table.userData.leg = leg;

  const box = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.11, 0.14), new THREE.MeshLambertMaterial({ color: 0xd6402f }));
  box.position.y = 0.055;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.016, 0.15), new THREE.MeshLambertMaterial({ color: 0xf1e6cf }));
  lid.position.y = 0.118;
  const slot = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.075).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0c0907 }));
  slot.position.y = 0.1265;
  vendRing = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.004, 6, 32).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x231f20 }));
  vendRing.position.y = 0.128;
  vendor.add(box, lid, slot, vendRing);

  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = INK; g.beginPath(); g.arc(128, 128, 127, 0, Math.PI * 2); g.fill();
  g.fillStyle = RED; g.beginPath(); g.arc(128, 128, 114, 0, Math.PI * 2); g.fill();
  g.fillStyle = PAPER; g.font = `900 72px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('СТОП', 128, 134);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const disc = new THREE.Mesh(new THREE.CircleGeometry(STOP_R, 32), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
  disc.position.y = 0.15;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.09, 8), dark);
  stem.position.y = 0.045;
  stopSign.add(disc, stem);
  stopSign.userData.disc = disc;
}
table.add(vendor, stopSign);
content.add(table);

const magShow = () => gun.magLength + 0.01; // на сколько готовый магазин выступает из щели

/** Ставит в автомат новый магазин (или спидлоадер) для текущего оружия. */
function loadVendor(instant) {
  if (vend.mag) vendor.remove(vend.mag);
  vend.mag = gun.newMagazine();
  vendor.add(vend.mag);
  vend.state = instant ? 'ready' : 'rise';
  vend.t = instant ? 1 : 0;
  vend.mag.position.set(0, 0.12 + magShow() * vend.t, 0);
}

function updateVendor(dt) {
  if (vend.state === 'wait') {
    vend.t -= dt;
    if (vend.t <= 0) { loadVendor(false); sfx.dispense(freeSign() * 0.5); }
  } else if (vend.state === 'rise') {
    vend.t = Math.min(1, vend.t + dt / 0.25);
    vend.mag.position.y = 0.12 + magShow() * easeOutBack(vend.t);
    if (vend.t >= 1) vend.state = 'ready';
  }
}

const grabPoint = new THREE.Vector3(), handPoint = new THREE.Vector3();
function nearVendor(c) {
  if (!vendor.visible || vend.state !== 'ready') return false;
  vend.mag.updateWorldMatrix(true, false);
  grabPoint.set(0, -gun.magLength / 2, 0).applyMatrix4(vend.mag.matrixWorld);
  c.updateMatrixWorld(true);
  return handPoint.setFromMatrixPosition(c.matrixWorld).distanceTo(grabPoint) < GRAB_R;
}

// ============================================================ мелочь с физикой: гильзы и магазины
const debris = [];
function dropObject(obj, pos, vel, { floorY = 0.008, sound = false } = {}) {
  obj.position.copy(pos);
  scene.add(obj);
  const spin = new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9));
  if (floorY > 0.02) spin.multiplyScalar(0.2); // магазин крутится медленнее гильзы
  debris.push({ obj, vel: vel.clone(), spin, floorY, sound, age: 0, rest: 0 });
  if (debris.length > 24) scene.remove(debris.shift().obj);
}

function clearDebris() { while (debris.length) scene.remove(debris.pop().obj); }

function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i], o = d.obj;
    d.age += dt;
    if (d.rest === 0) {
      d.vel.y -= 9.8 * dt;
      o.position.addScaledVector(d.vel, dt);
      o.rotation.x += d.spin.x * dt; o.rotation.y += d.spin.y * dt; o.rotation.z += d.spin.z * dt;
      if (o.position.y < d.floorY) {
        o.position.y = d.floorY;
        if (d.sound) { sfx.casing(clamp(o.position.x, -1, 1)); d.sound = false; }
        if (Math.abs(d.vel.y) < 0.6) d.rest = d.age;
        d.vel.y *= -0.35; d.vel.x *= 0.55; d.vel.z *= 0.55; d.spin.multiplyScalar(0.5);
      }
    }
    if (d.age > 3) { scene.remove(o); debris.splice(i, 1); }
  }
}

for (const g of Object.values(guns)) {
  g.onShot = () => fireShot(gunController());
  g.onEject = (pos, vel, live, quat) => {
    const round = g.newCartridge(live);
    round.quaternion.copy(quat);
    dropObject(round, pos, vel, { sound: true });
  };
  g.onMagDrop = (pos, quat) => {
    const m = g.newMagazine();
    m.quaternion.copy(quat);
    dropObject(m, pos, new THREE.Vector3(0, -0.4, 0), { floorY: 0.05 });
  };
}

// ============================================================ трассеры и следы пуль
const tracerGeo = new THREE.CylinderGeometry(0.004, 0.004, 1, 5).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
const tracers = Array.from({ length: 16 }, () => {
  const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: 0xffe7b0, transparent: true, opacity: 0.7, depthWrite: false }));
  m.visible = false; m.userData.t = 0; scene.add(m);
  return m;
});
let tracerHead = 0;
const FWD = new THREE.Vector3(0, 0, -1);

function tracer(from, to) {
  const m = tracers[tracerHead++ % tracers.length];
  tmpV.copy(to).sub(from);
  const len = tmpV.length();
  m.position.copy(from);
  m.quaternion.setFromUnitVectors(FWD, tmpV.normalize());
  m.scale.set(1, 1, len);
  m.visible = true; m.userData.t = 0.06;
}

const decalGeo = new THREE.CircleGeometry(0.045, 10);
const decalMat = new THREE.MeshBasicMaterial({ color: 0x140d09, side: THREE.DoubleSide });
const decals = Array.from({ length: 24 }, () => { const m = new THREE.Mesh(decalGeo, decalMat); m.visible = false; scene.add(m); return m; });
let decalHead = 0;
const clearDecals = () => { for (const m of decals) m.visible = false; };

/** Куда пуля попадёт в зале (пол или круглая стена); ставит след и возвращает точку. */
function hitRoom(ray) {
  const o = ray.origin, d = ray.direction;
  const R = ROOM_R - 0.07;
  const a = d.x * d.x + d.z * d.z;
  let t = 60, normal = null;
  if (a > 1e-6) {
    const b = o.x * d.x + o.z * d.z, c = o.x * o.x + o.z * o.z - R * R;
    const disc = b * b - a * c;
    if (disc > 0) {
      t = (-b + Math.sqrt(disc)) / a;
      normal = new THREE.Vector3(-(o.x + d.x * t), 0, -(o.z + d.z * t)).normalize();
    }
  }
  if (d.y < -1e-4) {
    const tf = (0.006 - o.y) / d.y;
    if (tf > 0 && tf < t) { t = tf; normal = new THREE.Vector3(0, 1, 0); }
  }
  const point = ray.at(t, new THREE.Vector3());
  if (normal && point.y < 6) {
    const m = decals[decalHead++ % decals.length];
    m.position.copy(point);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    m.visible = true;
  }
  return point;
}

function updateTracers(dt) {
  for (const m of tracers) if (m.visible) { m.userData.t -= dt; if (m.userData.t <= 0) m.visible = false; }
}

// ============================================================ UI-панели
function ratingOf(s) {
  if (s < 1500) return 'Новичок';
  if (s < 4000) return 'Стрелок';
  if (s < 8000) return 'Снайпер';
  return 'Легенда';
}

function drawDiscIcon(c, x, y, r, kind) {
  c.drawImage(matDisc[kind].map.image, x - r, y - r, r * 2, r * 2);
}

function setDominant(h) {
  dominant = h;
  write(HAND_KEY, h);
  layout();
  menuPanel.redraw();
}

function setGun(id) {
  dropHeld();
  gun.root.removeFromParent();
  gunId = id;
  gun = guns[id];
  gun.reset();
  write(GUN_KEY, id);
  layout();
  loadVendor(true);
  menuPanel.redraw();
}

const buttonLetters = () => (dominant === 'right' ? { rack: 'A', drop: 'B' } : { rack: 'X', drop: 'Y' });

function addButton(c, P, b) {
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === b.id);
}

const menuPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  txt(c, 'АИМ-ТРЕНЕР', 70, 90, 84, INK, 'left', '900');
  c.save(); c.translate(W - 190, 88); c.rotate(-0.1);
  c.strokeStyle = RED; c.lineWidth = 6; c.strokeRect(-95, -40, 190, 80);
  txt(c, 'VR-ТИР', 0, 2, 42, RED, 'center', '900');
  c.restore();
  c.fillStyle = INK; c.fillRect(70, 148, W - 158, 5);

  [['good', 'стреляй', 72], ['gold', '+250', 420], ['bomb', 'не стрелять', 720]].forEach(([kind, text, x]) => {
    drawDiscIcon(c, x + 22, 182, 22, kind);
    txt(c, text, x + 58, 182, 28, INK, 'left', '700');
  });
  const k = buttonLetters();
  txt(c, `Курок — огонь · ${k.rack} — затвор · ${k.drop} — магазин / барабан · стик — режим огня`, 72, 232, 25, INK, 'left', '700');
  txt(c, 'Свободная рука: магазин из автомата, затвор на себя, держи оружие двумя руками — меньше отдача.', 72, 268, 22, MUTED, 'left', '500');

  txt(c, 'Рука:', 72, 325, 30, INK, 'left', '900');
  [['handL', 'ЛЕВАЯ', 'left'], ['handR', 'ПРАВАЯ', 'right']].forEach(([id, text, hand], i) => {
    addButton(c, P, { id, x: 390 + i * 380, y: 298, w: 350, h: 54, label: text, font: 30, toggle: true, selected: dominant === hand, onClick: () => setDominant(hand) });
  });
  Object.values(GUNS).forEach((g, i) => {
    const x = 72 + (i % 3) * 364, y = 372 + Math.floor(i / 3) * 70;
    addButton(c, P, { id: g.id, x, y, w: 340, h: 56, label: `${g.name} · ${g.capacity}`, font: 27, toggle: true, selected: gunId === g.id, onClick: () => setGun(g.id) });
  });

  [['timed', 72], ['endless', 640]].forEach(([m, x]) => {
    addButton(c, P, { id: m, x, y: 540, w: 500, h: 100, label: MODES[m], font: 40, onClick: () => startRun(m) });
    const note = m === 'endless' ? ' · без жизней и таймера' : '';
    txt(c, `Рекорд: ${bestOf(m)}${note}`, x + 250, 690, 26, INK, 'center', '700');
  });
});

const resultPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  const title = game.endReason === 'time' ? 'ВРЕМЯ ВЫШЛО' : 'СТРЕЛЬБА ОКОНЧЕНА';
  txt(c, title, 70, 78, 62, INK, 'left', '900');
  txt(c, `${MODES[mode]} · ${GUNS[gunId].name}`, 72, 128, 24, MUTED, 'left', '700');
  c.fillStyle = INK; c.fillRect(70, 152, W - 158, 5);

  txt(c, 'очки', 74, 205, 28, MUTED, 'left', '500');
  txt(c, String(game.score), 66, 300, 160, INK, 'left', '900');
  c.save(); c.translate(280, 420); c.rotate(-0.05);
  const stamp = game.newRecord ? 'НОВЫЙ РЕКОРД' : ratingOf(game.score).toUpperCase();
  c.font = `900 40px ${FONT}`;
  const sw = c.measureText(stamp).width + 40;
  c.strokeStyle = RED; c.lineWidth = 5; c.strokeRect(-sw / 2, -34, sw, 68);
  txt(c, stamp, 0, 2, 40, RED, 'center', '900');
  c.restore();
  txt(c, `Рекорд: ${bestOf(mode)}`, 74, 500, 28, MUTED, 'left', '500');

  const hit = stats.hits + stats.golds;
  const onTarget = stats.onTarget;
  const rows = [
    ['Попаданий', `${hit}`],
    ['Точность', stats.shots ? `${Math.round((onTarget / stats.shots) * 100)} %` : '—'],
    ['В яблочко', `${stats.bulls}`],
    ['Выстрелов', `${stats.shots}`],
    ['Средняя реакция', stats.rtN ? `${Math.round((stats.rtSum / stats.rtN) * 1000)} мс` : '—'],
    ['Лучшая серия', `${stats.maxCombo}`],
    ['Перезарядок', `${stats.reloads}`],
  ];
  rows.forEach(([l, v], i) => {
    const y = 196 + i * 55;
    txt(c, l, 700, y, 30, INK, 'left', '400');
    txt(c, v, W - 90, y, 34, INK, 'right', '900');
    c.fillStyle = 'rgba(35,31,32,0.35)'; c.fillRect(700, y + 27, W - 90 - 700, 2);
  });

  addButton(c, P, { id: 'menu', x: 72, y: 600, w: 300, h: 100, label: 'МЕНЮ', onClick: showMenu });
  addButton(c, P, { id: 'restart', x: W - 90 - 420, y: 600, w: 420, h: 100, label: 'РЕСТАРТ', onClick: () => startRun(mode) });
});

function reloadHint() {
  const k = buttonLetters();
  if (gun.revolver) {
    const empty = gun.chambers.every((c) => c === null);
    if (gun.open && empty) return heldBy ? 'ПОДНЕСИ СПИДЛОАДЕР К БАРАБАНУ' : 'ВОЗЬМИ СПИДЛОАДЕР ИЗ АВТОМАТА';
    if (gun.open) return `ЗАКРОЙ БАРАБАН: ${k.drop}`;
    return gun.loaded === 0 ? `ПУСТО — ОТКРОЙ БАРАБАН: ${k.drop}` : '';
  }
  if (gun.mag === null) return heldBy ? 'ВСТАВЬ МАГАЗИН' : 'ВОЗЬМИ МАГАЗИН ИЗ АВТОМАТА';
  if (gun.total === 0) return `ПУСТО — СБРОСЬ МАГАЗИН: ${k.drop}`;
  if (gun.chamber === 0 && !gun.queue.length) return `ПЕРЕДЁРНИ ЗАТВОР РУКОЙ ИЛИ ${k.rack}`;
  return '';
}

const hudPanel = new Panel(2.4, 0.62, 512, (c, P) => {
  const W = P.W, H = P.H;
  const danger = mode === 'timed' && game.timeLeft <= 5 && state === 'playing';
  drawBackground(c, W, H, game.flash > 0.01 ? RED : INK);
  const col = (i) => W * (0.13 + i * 0.245);
  const head = (i, s) => txt(c, s, col(i), 56, 24, MUTED, 'center', '700');
  if (mode === 'timed') {
    head(0, 'ВРЕМЯ');
    txt(c, Math.max(0, game.timeLeft).toFixed(1), col(0), 122, 70, danger ? RED : INK, 'center', '900');
  } else {
    const s = Math.floor(game.elapsed);
    head(0, 'ВРЕМЯ');
    txt(c, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, col(0), 122, 70, INK, 'center', '900');
  }
  head(1, 'ОЧКИ');
  txt(c, String(Math.round(game.shownScore)), col(1), 122, 74, INK, 'center', '900');
  const m = multOf(game.combo);
  head(2, 'СЕРИЯ');
  txt(c, game.combo > 0 ? `${game.combo} ×${m % 1 ? m.toFixed(1) : m}` : '—', col(2), 122, 56, game.combo >= 5 ? RED : INK, 'center', '900');
  head(3, gun.spec.modes ? (gun.mode === 'auto' ? 'ПАТРОНЫ · АВТО' : 'ПАТРОНЫ · ОДИН.') : 'ПАТРОНЫ');
  txt(c, gun.ammoText, col(3), 122, 70, gun.total <= 2 ? RED : INK, 'center', '900');

  const hint = reloadHint();
  if (hint) txt(c, hint, W / 2, H - 75, 40, RED, 'center', '900');
  else if (mode === 'timed') {
    const bw = W - 120;
    c.fillStyle = 'rgba(35,31,32,0.2)'; c.fillRect(60, H - 82, bw, 14);
    c.fillStyle = danger ? RED : INK; c.fillRect(60, H - 82, bw * clamp(game.timeLeft / GAME_TIME, 0, 1), 14);
  } else txt(c, 'Выстрели в «СТОП» на столе, чтобы закончить', W / 2, H - 75, 28, MUTED, 'center', '500');
});

const bigText = { text: '', color: PAPER };
const bigPanel = new Panel(1.8, 0.9, 400, (c, P) => {
  const s = bigText.text;
  if (!s) return;
  const size = s.length > 6 ? 100 : s.length > 2 ? 150 : 300;
  c.font = `900 ${size}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineJoin = 'round'; c.lineWidth = 26; c.strokeStyle = INK;
  c.strokeText(s, P.W / 2, P.H / 2);
  c.fillStyle = bigText.color; c.fillText(s, P.W / 2, P.H / 2);
});
function showBig(text, color = PAPER) { bigText.text = text; bigText.color = color; bigPanel.mesh.visible = !!text; bigPanel.redraw(); }

for (const p of [menuPanel, resultPanel, hudPanel, bigPanel]) content.add(p.mesh);
hudPanel.mesh.visible = bigPanel.mesh.visible = resultPanel.mesh.visible = false;

function layout() {
  menuPanel.mesh.position.set(0, eyeY, -2.0);
  resultPanel.mesh.position.set(0, eyeY, -2.0);
  hudPanel.mesh.position.set(0, eyeY + 0.9, -3.4);
  bigPanel.mesh.position.set(0, eyeY + 0.1, -2.3);
  const tableY = Math.max(0.35, eyeY - 0.62);
  table.position.set(0, tableY, -0.55);
  table.userData.leg.scale.y = tableY - 0.04;
  vendor.position.set(freeSign() * 0.32, 0, 0.03);
  stopSign.position.set(-freeSign() * 0.4, 0, -0.08);
  content.updateMatrixWorld(true);
}

// ============================================================ руки: пистолет и свободная рука
const raycaster = new THREE.Raycaster();
raycaster.far = 40;
const rcMouse = new THREE.Raycaster();
const mouse = { ndc: new THREE.Vector2(), inside: false };

const skinMat = new THREE.MeshLambertMaterial({ color: 0xe8a920 });
function buildHand() {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.008, 8, 24), skinMat);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), skinMat);
  g.add(ring, dot);
  return g;
}

let heldBy = null; // { c, mesh, input } — магазин в свободной руке

const controllers = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  const u = c.userData = { hand: i === 0 ? 'left' : 'right', connected: false, input: null, prev: [], debugPose: null };
  const beamGeo = new THREE.CylinderGeometry(0.0025, 0.0025, 1, 6);
  beamGeo.rotateX(-Math.PI / 2); beamGeo.translate(0, 0, -0.5);
  u.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xf1e6cf, transparent: true, opacity: 0.5, depthWrite: false }));
  u.beam.scale.z = 4;
  u.glove = buildHand();
  c.add(u.beam, u.glove);
  c.visible = false;

  u.reticle = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xe8a920, depthTest: false }));
  u.reticle.renderOrder = 20;
  u.reticle.visible = false;
  scene.add(u.reticle);

  c.addEventListener('connected', (e) => {
    u.connected = true; u.input = e.data; c.visible = true; u.prev = [];
    if (e.data && (e.data.handedness === 'left' || e.data.handedness === 'right')) u.hand = e.data.handedness;
  });
  c.addEventListener('disconnected', () => {
    if ((heldBy && heldBy.c === c) || (slideBy && slideBy.c === c) || (supportBy && supportBy.c === c)) dropHeld();
    u.connected = false; u.input = null; c.visible = false; u.reticle.visible = false;
  });
  c.addEventListener('selectstart', () => onPress(c, 'select'));
  c.addEventListener('selectend', () => onRelease(c, 'select'));
  c.addEventListener('squeezestart', () => onPress(c, 'squeeze'));
  c.addEventListener('squeezeend', () => onRelease(c, 'squeeze'));
  scene.add(c);
  return c;
});

const isGunHand = (c) => c.userData.hand === dominant;
const gunController = () => controllers.find((c) => c.userData.connected && isGunHand(c)) || null;
const handling = () => state === 'countdown' || state === 'playing'; // можно перезаряжаться

function onPress(c, input) {
  sfx.unlock();
  if (activePanel()) {
    if (input === 'select') { setRayFromController(c, raycaster); click(raycaster, c); }
    return;
  }
  if (isGunHand(c)) {
    if (input !== 'select') return;
    if (state === 'playing') {
      if (gun.pullTrigger(true) === 'dry') haptic(c, 0.2, 20);
    } else gun.triggerTarget = 1;
  } else if (!tryGrab(c, input)) {
    if (!(slideIsCloser(c) && tryGrabSlide(c, input))) trySupport(c, input);
  }
}

function onRelease(c, input) {
  if (isGunHand(c)) { if (input === 'select') gun.pullTrigger(false); return; }
  if (heldBy && heldBy.c === c && heldBy.input === input) releaseHeld();
  if (slideBy && slideBy.c === c && slideBy.input === input) releaseSlideHand();
  if (supportBy && supportBy.c === c && supportBy.input === input) supportBy = null;
}

function tryGrab(c, input) {
  if (!handling() || heldBy || slideBy || supportBy || !nearVendor(c)) return false;
  const mesh = vend.mag;
  vendor.remove(mesh);
  vend.mag = null;
  vend.state = 'wait'; vend.t = 0.6;
  mesh.position.set(0, 0.02, -0.03);
  mesh.rotation.set(gun.magTilt, 0, 0);
  c.add(mesh);
  heldBy = { c, mesh, input };
  sfx.click();
  haptic(c, 0.5, 40);
  return true;
}

const magPos = new THREE.Vector3(), wellPos = new THREE.Vector3();
function releaseHeld() {
  const { c, mesh } = heldBy;
  c.updateMatrixWorld(true);
  gun.root.updateWorldMatrix(true, true);
  mesh.getWorldPosition(magPos);
  const close = gunController() && magPos.distanceTo(gun.wellWorld(wellPos)) <= INSERT_R;
  if (close && handling() && canTake()) insertHeld();
  else dropHeld();
}

/** Магазинное оружие само выбросит старый; револьверу нужен открытый пустой барабан. */
const canTake = () => !gun.revolver || gun.canInsert();

/** Вставляет магазин из руки; прежний магазин, если он ещё в рукояти, выпадает. */
function insertHeld() {
  const { c, mesh } = heldBy;
  c.remove(mesh);
  heldBy = null;
  if (!gun.revolver) gun.releaseMag();
  gun.insertMag(gun.spec.capacity);
  stats.reloads++;
  haptic(c, 0.6, 60);
  haptic(gunController(), 0.8, 70);
}

// ---------- затвор свободной рукой ----------
let slideBy = null; // { c, input, startZ }

/** Положение руки в координатах пистолета. */
function handInGun(c) {
  c.updateMatrixWorld(true);
  gun.root.updateWorldMatrix(true, true);
  return gun.root.worldToLocal(handPoint.setFromMatrixPosition(c.matrixWorld));
}

function nearSlide(c) {
  return !!gunController() && handInGun(c).distanceTo(gun.slideGrip.position) < SLIDE_R;
}

function tryGrabSlide(c, input) {
  if (!handling() || heldBy || slideBy || supportBy || !nearSlide(c) || !gun.grabSlide()) return false;
  slideBy = { c, input, startZ: handInGun(c).z };
  haptic(c, 0.35, 30);
  return true;
}

function releaseSlideHand() {
  slideBy = null;
  gun.releaseSlide();
}

// ---------- вторая рука на оружии: меньше отдача, длинным стволом ещё и целятся ----------
let supportBy = null; // { c, input }

/** Куда кладётся вторая рука: цевьё у длинного оружия, низ рукояти у пистолета. */
const supportPoint = new THREE.Vector3();
function supportAt() {
  if (gun.spec.long) return supportPoint.copy(gun.fore);
  return supportPoint.copy(gun.gripPoint).y -= 0.04, supportPoint;
}

function nearSupport(c) {
  if (!gunController()) return false;
  return handInGun(c).distanceTo(supportAt()) < (gun.spec.long ? SUPPORT_R * 1.3 : SUPPORT_R * 0.8);
}

function slideIsCloser(c) {
  if (gun.revolver || !gunController()) return false;
  const hand = handInGun(c);
  return hand.distanceTo(gun.slideGrip.position) < hand.distanceTo(supportAt());
}

function trySupport(c, input) {
  if (!handling() || heldBy || slideBy || supportBy || !nearSupport(c)) return false;
  supportBy = { c, input };
  haptic(c, 0.4, 35);
  return true;
}

const handLocal = new THREE.Vector3(), foreDir = new THREE.Vector3();
/** Разворачивает длинное оружие так, чтобы цевьё смотрело на вторую руку. */
function aimWithSupport(gc) {
  gun.support = !!supportBy && !!gc;
  gun.root.quaternion.identity();
  if (!gun.support || !gun.spec.long) return;
  supportBy.c.updateMatrixWorld(true);
  gc.updateMatrixWorld(true);
  gc.worldToLocal(handLocal.setFromMatrixPosition(supportBy.c.matrixWorld));
  if (handLocal.length() > 0.9) { supportBy = null; gun.support = false; return; } // руку увели
  foreDir.copy(gun.fore).normalize();
  handLocal.normalize();
  if (foreDir.angleTo(handLocal) < 1.2) gun.root.quaternion.setFromUnitVectors(foreDir, handLocal);
}

function dropHeld() {
  supportBy = null;
  if (slideBy) releaseSlideHand();
  if (!heldBy) return;
  const { c, mesh } = heldBy;
  c.updateMatrixWorld(true);
  const pos = mesh.getWorldPosition(new THREE.Vector3());
  mesh.getWorldQuaternion(mesh.quaternion);
  c.remove(mesh);
  heldBy = null;
  dropObject(mesh, pos, new THREE.Vector3(), { floorY: 0.05 });
}

function setRayFromController(c, rc) {
  c.updateMatrixWorld(true);
  tmpM.identity().extractRotation(c.matrixWorld);
  rc.ray.origin.setFromMatrixPosition(c.matrixWorld);
  rc.ray.direction.set(0, 0, -1).applyMatrix4(tmpM).normalize();
}

function haptic(c, intensity = 0.5, ms = 40) {
  try {
    const gp = c && c.userData && c.userData.input && c.userData.input.gamepad;
    if (!gp) return;
    const act = gp.hapticActuators && gp.hapticActuators[0];
    if (act && act.pulse) act.pulse(intensity, ms);
    else if (gp.vibrationActuator && gp.vibrationActuator.playEffect) {
      gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: intensity, weakMagnitude: intensity });
    }
  } catch (e) { /* не критично */ }
}

/** Отладка без шлема: пистолет держится у камеры и целится в точку под мышью. */
const debugAim = new THREE.Vector3(0, EYE_DEFAULT, -8);
function debugPose(c) {
  const u = c.userData;
  const m = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  if (u.debugPose) { m.copy(u.debugPose.p); q.copy(u.debugPose.q); }
  else if (isGunHand(c)) {
    if (mouse.inside) { rcMouse.setFromCamera(mouse.ndc, camera); rcMouse.ray.at(8, debugAim); }
    m.set(-freeSign() * 0.14, EYE_DEFAULT - 0.15, -0.45);
    const muzzle = gun.muzzle.position;
    for (let i = 0; i < 3; i++) { // поправка на вынос дула относительно контроллера
      const from = muzzle.clone().applyQuaternion(q).add(m);
      q.setFromUnitVectors(FWD, debugAim.clone().sub(from).normalize());
    }
  } else m.set(freeSign() * 0.3, EYE_DEFAULT - 0.35, -0.4);
  c.matrix.compose(m, q, one);
  c.matrixWorldNeedsUpdate = true;
}

function toggleMode() {
  const m = gun.toggleMode();
  if (m) popup(new THREE.Vector3(0, eyeY - 0.3, -1.6), m === 'auto' ? 'АВТО' : 'ОДИНОЧНЫЙ', MUSTARD, 0.1);
}

/** Заряженный барабан револьвера захлопывается резким движением кисти. */
const lastAim = new THREE.Quaternion(), nowAim = new THREE.Quaternion();
function flickClose(gc, dt) {
  if (!gc) return;
  gc.getWorldQuaternion(nowAim);
  const speed = dt > 0 ? lastAim.angleTo(nowAim) / dt : 0;
  lastAim.copy(nowAim);
  if (gun.revolver && gun.open && gun.loaded === 6 && speed > 7 && speed < 60) gun.toggleCylinder();
}

function updateHands(dt) {
  const presenting = renderer.xr.isPresenting;
  const menu = !!activePanel();
  for (const c of controllers) {
    const u = c.userData;
    if (DEBUG && !presenting) { u.connected = true; c.visible = true; debugPose(c); }
    if (!u.connected) continue;
    c.updateMatrixWorld(true);
    const gunHand = isGunHand(c);
    u.glove.visible = !gunHand && !(heldBy && heldBy.c === c);
    u.glove.scale.setScalar(slideBy && !gunHand ? 0.6 : 1);
    u.beam.visible = menu;
    if (!menu) u.reticle.visible = false;

    // A/X — затвор, B/Y — сброс магазина (нажатие, а не удержание)
    const pad = u.input && u.input.gamepad;
    if (gunHand && pad) {
      [[4, () => gun.rack()], [5, () => gun.releaseMag()], [3, () => toggleMode()]].forEach(([i, action]) => {
        const down = !!(pad.buttons[i] && pad.buttons[i].pressed);
        if (down && !u.prev[i] && handling()) { action(); haptic(c, 0.35, 30); }
        u.prev[i] = down;
      });
    }
  }

  const gc = gunController();
  if (gc) { if (gun.root.parent !== gc) gc.add(gun.root); gun.setHand(dominant); }
  else gun.root.removeFromParent();
  aimWithSupport(gc);
  flickClose(gc, dt);
  if (slideBy && gc && gun.pullSlide(handInGun(slideBy.c).z - slideBy.startZ)) {
    haptic(slideBy.c, 0.8, 50);
    haptic(gc, 0.4, 40);
  }
  gun.update(dt);

  // магазин у самой рукояти входит сам — кнопку отпускать не обязательно
  if (heldBy && gc && handling() && canTake()) {
    heldBy.c.updateMatrixWorld(true);
    gun.root.updateWorldMatrix(true, true);
    if (heldBy.mesh.getWorldPosition(magPos).distanceTo(gun.wellWorld(wellPos)) <= AUTO_INSERT_R) insertHeld();
  }

  const free = controllers.find((c) => c.userData.connected && !isGunHand(c));
  const ready = free && !heldBy && !slideBy && !supportBy && handling();
  const onVendor = ready && nearVendor(free);
  vendRing.material.color.setHex(onVendor ? 0xe8a920 : 0x231f20);
  // кольцо свободной руки белеет, когда можно взяться за затвор
  skinMat.color.setHex(ready && !onVendor && (nearSlide(free) || nearSupport(free)) ? 0xffffff : 0xe8a920);
}

// ============================================================ стрельба и очки
function addScore(delta) { game.score = Math.max(0, game.score + delta); }

function penalty(points, localPos, label) {
  addScore(-points);
  game.combo = 0;
  popup(localPos, label || `−${points}`, '#ff7a66', 0.05 * Math.max(3, -localPos.z));
}

const shotRay = new THREE.Ray(), stopPos = new THREE.Vector3();
/** Хитскан: луч из дула вдоль направления контроллера (без подброса от отдачи). */
function fireShot(c) {
  stats.shots++;
  haptic(c, 1, 90);
  gun.root.updateWorldMatrix(true, true);
  gun.muzzle.getWorldPosition(shotRay.origin);
  tmpM.identity().extractRotation(gun.muzzle.matrixWorld);
  const aim = new THREE.Vector3(0, 0, -1).applyMatrix4(tmpM).normalize();
  const from = shotRay.origin.clone();

  const pellets = gun.spec.pellets || 1;
  const spread = THREE.MathUtils.degToRad(gun.spec.spread || 0);
  const struck = new Map(); // мишень -> самое точное попадание
  let stop = false, wall = null;
  for (let p = 0; p < pellets; p++) {
    shotRay.direction.copy(aim);
    if (spread) shotRay.direction.add(tmpV2.randomDirection().multiplyScalar(Math.random() * spread)).normalize();

    let best = null, bestAlong = Infinity, bestOff = 0;
    for (const t of targets) {
      if (t.fall >= 0) continue;
      const along = tmpV.copy(t.worldPos).sub(from).dot(shotRay.direction);
      if (along <= 0 || along >= bestAlong) continue;
      const off = shotRay.distanceToPoint(t.worldPos) / t.radius;
      if (off <= 1.08) { best = t; bestAlong = along; bestOff = off; }
    }
    if (mode === 'endless') {
      stopSign.userData.disc.getWorldPosition(stopPos);
      if (shotRay.distanceToPoint(stopPos) <= STOP_R && stopPos.distanceTo(from) < bestAlong) { stop = true; tracer(from, stopPos); break; }
    }
    if (best) {
      tracer(from, shotRay.at(bestAlong, new THREE.Vector3()));
      if (!struck.has(best) || bestOff < struck.get(best)) struck.set(best, bestOff);
    } else {
      const point = hitRoom(shotRay);
      tracer(from, point);
      if (!wall) { wall = point; burst(point, 0x8a8070, 6, 0.9); }
    }
  }
  if (stop) { stats.shots--; endRun('stop'); return; }

  if (!struck.size) {
    sfx.miss(clamp(aim.x * 2, -1, 1));
    penalty(10, content.worldToLocal(wall.clone().lerp(from, 0.06)));
    return;
  }
  if ([...struck.keys()].some((t) => t.type !== 'bomb')) stats.onTarget++;
  for (const [t, off] of struck) hitTarget(t, off, c);
}

function hitTarget(t, off, c) {
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  const size = 0.05 * Math.max(3, t.dist);
  t.fall = 0;
  burst(wp, COL[t.type], t.type === 'gold' ? 36 : 20, t.type === 'gold' ? 3.5 : 2.5);
  if (t.type === 'bomb') {
    stats.bombs++;
    sfx.bomb();
    penalty(150, lp, 'БАХ! −150');
    game.flash = 1;
    haptic(c, 1, 200);
    return;
  }
  const bull = off < 0.25;
  game.combo++;
  stats.maxCombo = Math.max(stats.maxCombo, game.combo);
  stats.rtSum += t.age; stats.rtN++;
  if (bull) stats.bulls++;
  let base;
  if (t.type === 'gold') { stats.golds++; base = 250; sfx.gold(); }
  else {
    stats.hits++;
    base = 100 + (bull ? 100 : 0) + Math.round(100 * clamp(1 - (t.age - 0.35) / 1.4, 0, 1));
    sfx.hit(clamp(lp.x / 5, -1, 1));
    if (bull) sfx.bull();
  }
  const pts = Math.round(base * multOf(game.combo));
  addScore(pts);
  popup(lp, `+${pts}`, t.type === 'gold' ? MUSTARD : PAPER, size);
  if (bull) popup(lp.clone().add(new THREE.Vector3(0, -size, 0)), 'В ЯБЛОЧКО', '#b9e0a6', size * 0.75);
  if (game.combo % 5 === 0) {
    sfx.comboUp();
    popup(new THREE.Vector3(0, eyeY + 0.35, -3.2), `СЕРИЯ ×${game.combo}`, MUSTARD, 0.2);
  }
}

function updateTargets(dt) {
  for (const t of [...targets]) {
    if (!targets.includes(t)) continue; // забег закончился внутри цикла
    t.update(dt);
    if (t.fall > 0.3) { removeTarget(t); continue; }
    if (state !== 'playing' || t.fall >= 0 || t.age < t.life) continue;
    const lp = t.localPos.clone();
    burst(t.worldPos, 0x8a8070, 5, 0.8);
    removeTarget(t);
    if (t.type !== 'good') continue; // золото и бомба исчезают без штрафа
    stats.expired++;
    sfx.expire();
    penalty(20, lp);
  }
}

// ============================================================ состояния игры
function resetRun() {
  Object.assign(game, {
    timeLeft: GAME_TIME, elapsed: 0, score: 0, shownScore: 0, combo: 0,
    newRecord: false, flash: 0, spawnT: 0.2,
  });
  Object.assign(stats, emptyStats());
  dropHeld();
  clearTargets(false);
  clearDebris();
  clearDecals();
  gun.reset();
  loadVendor(true);
}

/** Ставит контент в позицию головы и разворачивает по взгляду; подстраивает высоту под рост/сидячую позу. */
function recenter() {
  if (renderer.xr.isPresenting) {
    camera.updateMatrixWorld(true);
    camera.getWorldPosition(tmpV);
    eyeY = clamp(tmpV.y, 0.8, 2.1);
    content.position.set(tmpV.x, 0, tmpV.z);
    camera.getWorldDirection(tmpV2);
    if (Math.hypot(tmpV2.x, tmpV2.z) > 0.2) content.rotation.y = Math.atan2(-tmpV2.x, -tmpV2.z);
  } else {
    eyeY = EYE_DEFAULT;
    content.position.set(0, 0, 0);
    content.rotation.y = 0;
  }
  layout();
}

function showMenu() {
  state = 'menu';
  dropHeld();
  clearTargets(false);
  gun.reset();
  recenter();
  menuPanel.redraw();
  menuPanel.mesh.visible = true;
  resultPanel.mesh.visible = hudPanel.mesh.visible = table.visible = false;
  showBig('');
}

function startRun(m) {
  sfx.unlock();
  mode = m;
  resetRun();
  recenter();
  state = 'countdown';
  game.countdown = COUNTDOWN;
  game.lastCount = -1;
  menuPanel.mesh.visible = resultPanel.mesh.visible = false;
  hudPanel.mesh.visible = table.visible = true;
  stopSign.visible = mode === 'endless';
  lastHud = '';
}

function startPlaying() {
  state = 'playing';
  showBig('ОГОНЬ!', MUSTARD);
  sfx.go();
}

function endRun(reason) {
  state = 'ending';
  game.endReason = reason;
  if (reason === 'time') game.timeLeft = 0;
  game.endTimer = 1.5;
  dropHeld();
  sfx.timeUp();
  clearTargets(true);
  showBig(reason === 'time' ? 'ВРЕМЯ!' : 'СТОП!', '#ff7a66');
}

function showResults() {
  game.newRecord = game.score > bestOf(mode);
  if (game.newRecord) write(bestKey(mode), String(game.score));
  state = 'results';
  showBig('');
  hudPanel.mesh.visible = table.visible = false;
  recenter();
  resultPanel.redraw();
  resultPanel.mesh.visible = true;
  sfx.fanfare(game.newRecord || game.score >= 4000);
}

// ============================================================ меню: указка
function activePanel() {
  if (state === 'menu') return menuPanel;
  if (state === 'results') return resultPanel;
  return null;
}

function click(rc, controller) {
  const panel = activePanel();
  const p = panel && panel.pick(rc);
  if (p && p.button) {
    sfx.click();
    haptic(controller, 0.6, 50);
    p.button.onClick();
  }
}

function updatePointers() {
  const panel = activePanel();
  if (!panel) return;
  let hoverBtn = null;
  const probe = (rc) => {
    const p = panel.pick(rc);
    if (p) { if (p.button) hoverBtn = p.button.id; return p.distance; }
    return null;
  };
  if (renderer.xr.isPresenting) {
    for (const c of controllers) {
      const u = c.userData;
      if (!u.connected) continue;
      setRayFromController(c, raycaster);
      const d = probe(raycaster);
      const len = d != null ? d : 5;
      u.beam.scale.z = len;
      u.beam.material.color.setHex(d != null ? 0xe8a920 : 0xf1e6cf);
      u.beam.material.opacity = d != null ? 0.85 : 0.45;
      u.reticle.visible = d != null;
      if (d != null) raycaster.ray.at(len, u.reticle.position);
    }
  } else if (DEBUG && mouse.inside) {
    rcMouse.setFromCamera(mouse.ndc, camera);
    probe(rcMouse);
    for (const c of controllers) c.userData.beam.visible = false;
  }
  panel.setHover(hoverBtn);
}

// ============================================================ главный цикл
let hudT = 0, lastHud = '';
let xrFrames = -1;

function updateGame(dt) {
  if (state === 'countdown') {
    game.countdown -= dt;
    const n = Math.ceil(game.countdown);
    if (n !== game.lastCount && n > 0) { game.lastCount = n; showBig(String(n), PAPER); sfx.tick(); }
    if (game.countdown <= 0) startPlaying();
  } else if (state === 'playing') {
    game.elapsed += dt;
    if (game.elapsed > 0.6 && bigText.text) showBig('');
    if (mode === 'timed') {
      game.timeLeft = Math.max(0, GAME_TIME - game.elapsed);
      if (game.timeLeft <= 0) { endRun('time'); return; }
    }
    spawnStep(dt);
  } else if (state === 'ending') {
    game.endTimer -= dt;
    if (game.endTimer <= 0) showResults();
  }
}

function updateHud(dt) {
  if (!hudPanel.mesh.visible) return;
  const diff = game.score - game.shownScore;
  if (Math.abs(diff) > 0.5) game.shownScore += diff * Math.min(1, dt * 12); else game.shownScore = game.score;
  game.flash = Math.max(0, game.flash - dt * 2.5);
  hudT += dt;
  const sig = [game.timeLeft.toFixed(1), Math.round(game.shownScore), game.combo, Math.floor(game.elapsed), game.flash > 0.01, gun.ammoText, reloadHint()].join('|');
  if (sig !== lastHud && hudT > 0.045) { lastHud = sig; hudT = 0; hudPanel.redraw(); }
}

function step(dt) {
  clockT += dt;
  const presenting = renderer.xr.isPresenting;
  content.visible = presenting || DEBUG;
  if (!presenting && !DEBUG) { // витрина на обычном экране: медленный обзор зала
    camera.rotation.set(0, Math.sin(clockT * 0.15) * 0.5, 0);
  }

  if (xrFrames >= 0) {
    xrFrames++;
    if (xrFrames === 12 && (state === 'menu' || state === 'results')) { // поза головы уже известна
      recenter();
      menuPanel.redraw();
      resultPanel.redraw();
    }
  }

  updateGame(dt);
  updateHands(dt);
  updateVendor(dt);
  updateTargets(dt);
  updatePointers();
  updateDebris(dt);
  updateTracers(dt);
  updateParticles(dt);
  updatePopups(dt);
  updateHud(dt);
  renderer.render(scene, camera);
}

let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  step(dt);
});

// ============================================================ ввод (только отладка)
/** Взять магазин из автомата и вставить — свободная рука двигается сама. */
function debugReload() {
  const c = controllers.find((x) => !isGunHand(x));
  if (!handling() || heldBy || vend.state !== 'ready') return false;
  const at = (p) => { c.userData.debugPose = { p, q: new THREE.Quaternion() }; debugPose(c); c.updateMatrixWorld(true); };
  at(vend.mag.getWorldPosition(new THREE.Vector3()));
  if (!tryGrab(c, 'squeeze')) return false;
  step(0.016);
  gun.root.updateWorldMatrix(true, true);
  at(gun.wellWorld(new THREE.Vector3()).add(new THREE.Vector3(0, -0.04, 0)));
  releaseHeld();
  c.userData.debugPose = null;
  return true;
}

if (DEBUG) {
  const point = (e) => {
    mouse.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    mouse.inside = true;
  };
  renderer.domElement.addEventListener('pointermove', point);
  renderer.domElement.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    point(e);
    camera.updateMatrixWorld(true);
    if (activePanel()) { rcMouse.setFromCamera(mouse.ndc, camera); click(rcMouse, null); return; }
    const c = controllers.find(isGunHand);
    debugPose(c);
    onPress(c, 'select');
  });
  window.addEventListener('pointerup', () => gun.pullTrigger(false));
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR' && state !== 'countdown') startRun(mode);
    else if (e.code === 'Escape' && state !== 'menu') showMenu();
    else if (!handling()) return;
    else if (e.code === 'KeyF') gun.rack();
    else if (e.code === 'KeyB') gun.releaseMag();
    else if (e.code === 'KeyE') debugReload();
    else if (e.code === 'KeyV') toggleMode();
  });
  document.body.classList.add('debug');
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================ VR-сессия
renderer.xr.addEventListener('sessionstart', () => {
  sfx.unlock();
  document.body.classList.add('in-vr');
  xrFrames = 0;
  camera.rotation.set(0, 0, 0);
  if (state !== 'menu' && state !== 'results') showMenu();
  else { recenter(); menuPanel.redraw(); resultPanel.redraw(); }
});
renderer.xr.addEventListener('sessionend', () => {
  document.body.classList.remove('in-vr');
  xrFrames = -1;
  camera.position.set(0, EYE_DEFAULT, 0);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  dropHeld();
  gun.root.removeFromParent();
  for (const c of controllers) { const u = c.userData; u.reticle.visible = false; c.visible = false; u.connected = false; }
  if (state !== 'menu' && state !== 'results') showMenu();
  else { recenter(); menuPanel.redraw(); resultPanel.redraw(); }
});

const vrSlot = document.getElementById('vr-slot');
const vrNote = document.getElementById('vr-note');
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    if (ok) {
      const btn = VRButton.createButton(renderer);
      vrSlot.appendChild(btn);
      const tr = () => {
        const m = { 'ENTER VR': 'ВОЙТИ В VR', 'EXIT VR': 'ВЫЙТИ ИЗ VR' };
        if (m[btn.textContent]) btn.textContent = m[btn.textContent];
      };
      new MutationObserver(tr).observe(btn, { childList: true, characterData: true, subtree: true });
      tr();
      vrNote.textContent = 'Возьмите контроллеры и нажмите кнопку.';
    } else vrNote.textContent = 'VR-режим на этом устройстве недоступен. Откройте страницу в браузере шлема (Meta Quest).';
  }).catch(() => { vrNote.textContent = 'VR-режим недоступен. Откройте страницу в браузере шлема (Meta Quest).'; });
} else {
  vrNote.textContent = 'Нужен VR-шлем и безопасное соединение (HTTPS). Откройте страницу в браузере Meta Quest.';
}

// ============================================================ старт
loadVendor(true);
layout();
showMenu();
document.getElementById('loading').remove();

// Отладочный доступ (используется автотестом, на игру не влияет)
if (DEBUG) {
  window.__game = {
    get state() { return state; },
    get mode() { return mode; },
    get gun() { return gun; },
    get held() { return heldBy; },
    stats, game, targets, camera, controllers, content, renderer, scene, vend, stopSign, mouse, debugAim,
    guns, setDominant, setGun, startRun, showMenu, spawnTarget, step, debugReload, onPress, onRelease,
    /** Прицелиться в точку мира и нажать на спуск. */
    shootAt(p) {
      const c = controllers.find(isGunHand);
      mouse.inside = false; debugAim.copy(p); debugPose(c); c.updateMatrixWorld(true);
      onPress(c, 'select'); onRelease(c, 'select');
    },
  };
}
