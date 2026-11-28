import * as THREE from 'three';
import { VRButton } from '../vendor/VRButton.js';
import { Sfx } from './audio.js';
import { Panel, rrect, txt, drawButton, drawBackground, FONT } from './panel.js';

// ============================================================ настройки
// Игра только для VR. Режим ?debug включает управление мышью — он нужен
// разработчику для проверки без шлема и не является частью игры.
const DEBUG = new URLSearchParams(location.search).has('debug');

const GAME_TIME = 30;
const COUNTDOWN = 3;
const EYE_DEFAULT = 1.6;
const BEST_KEY = 'reaction-vr-best';
const HAND_KEY = 'reaction-vr-hand';

const INK = '#231f20', PAPER = '#f1e6cf', RED = '#d6402f', MUSTARD = '#e8a920', MUTED = '#6b6152';
const COL = { good: 0xd6402f, gold: 0xe8a920, bomb: 0x555050 };

// геометрия боя (локальные координаты контента: игрок в (0, eyeY, 0), вперёд = -Z)
const SPAWN_Z = -6.7;       // «окна» тира
const STRIKE_Z = -0.6;      // плоскость, в которую летят мишени
const REACH_Z = -1.4;       // с этого места мишень достижима рукой — отсюда считается реакция
const SWING_MIN = 1.2;      // м/с — слабое касание молотком не засчитывается
const LANES = [-2, -1, 0, 1, 2];
const LANE_END = 0.36;      // боковой шаг на плоскости удара, м
const LANE_START = 0.62;    // боковой шаг «окон», м
const ROW_END = [-0.55, -0.3, -0.04]; // высота удара относительно глаз

const MALLET_TIP = new THREE.Vector3(0, 0, -0.33), MALLET_R = 0.1;
const GLOVE_C = new THREE.Vector3(0, 0, -0.1), GLOVE_R = 0.14;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rand = (a, b) => a + Math.random() * (b - a);

// ============================================================ renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1d1612);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 120);
camera.position.set(0, EYE_DEFAULT, 0);

scene.add(new THREE.HemisphereLight(0xfff0d8, 0x3a2a1c, 1.0));
const key = new THREE.DirectionalLight(0xfff2dd, 0.7);
key.position.set(1.5, 4, 3);
scene.add(key);

// Всё, что привязано к игроку (меню, окна тира, мишени), живёт в `content`:
// группа ставится в позицию головы и разворачивается по взгляду перед стартом.
const content = new THREE.Group();
scene.add(content);

// ---------- окружение: небольшой тир с деревянным полом ----------
const ROOM_R = 11;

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
  t.wrapS = THREE.RepeatWrapping; t.repeat.set(8, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const wall = new THREE.Mesh(
  new THREE.CylinderGeometry(ROOM_R, ROOM_R, 5, 40, 1, true),
  new THREE.MeshBasicMaterial({ map: wallTexture(), side: THREE.BackSide, color: 0xd8d0c0 })
);
wall.position.y = 2.5;
scene.add(wall);

const ceiling = new THREE.Mesh(new THREE.CircleGeometry(ROOM_R, 40), new THREE.MeshBasicMaterial({ color: 0x2b2018 }));
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = 5;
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
    grp.position.set(Math.sin(a) * 5.5, 3.9, -Math.cos(a) * 5.5);
    const shade = new THREE.Mesh(shadeGeo, shadeMat);
    const bulb = new THREE.Mesh(bulbGeo, bulbMat); bulb.position.y = -0.12;
    const cord = new THREE.Mesh(cordGeo, cordMat); cord.position.y = 0.78;
    grp.add(shade, bulb, cord);
    scene.add(grp);
  }
}

// ---------- стена тира с «окнами», откуда вылетают мишени ----------
const holes = []; // [lane][row] -> меш окна
{
  const board = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.0, 0.25), new THREE.MeshLambertMaterial({ color: 0x2f6f62 }));
  board.position.set(0, 1.5, SPAWN_Z - 0.2);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.14, 0.3), new THREE.MeshLambertMaterial({ color: 0xe8a920 }));
  trim.position.set(0, 3.07, SPAWN_Z - 0.2);
  const base = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.5, 0.5), new THREE.MeshLambertMaterial({ color: 0x6b4a30 }));
  base.position.set(0, 0.25, SPAWN_Z - 0.1);
  content.add(board, trim, base);

  const hg = new THREE.CircleGeometry(0.24, 28);
  const rg = new THREE.RingGeometry(0.24, 0.29, 28);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xf1e6cf });
  LANES.forEach((l, i) => {
    holes[i] = [];
    [0.95, 1.5, 2.05].forEach((y, r) => {
      const m = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: 0x0c0907 }));
      m.position.set(l * LANE_START, y, SPAWN_Z - 0.07);
      const ring = new THREE.Mesh(rg, ringMat);
      ring.position.copy(m.position);
      content.add(m, ring);
      m.userData.flash = 0;
      holes[i][r] = m;
    });
  });

  const c = document.createElement('canvas');
  c.width = 1024; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#f1e6cf'; g.fillRect(0, 0, 1024, 160);
  g.strokeStyle = '#231f20'; g.lineWidth = 10; g.strokeRect(5, 5, 1014, 150);
  g.fillStyle = '#231f20'; g.font = `900 110px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('РЕАКЦИЯ', 512, 86);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.375), new THREE.MeshBasicMaterial({ map: tex }));
  sign.position.set(0, 3.55, SPAWN_Z - 0.2);
  content.add(sign);
}

// ============================================================ звук / состояние
const sfx = new Sfx();

let state = 'menu'; // menu | countdown | playing | ending | results
let clockT = 0;
let eyeY = EYE_DEFAULT;
let dominant = 'right';
try { const v = localStorage.getItem(HAND_KEY); if (v === 'left' || v === 'right') dominant = v; } catch (e) { /* ignore */ }

const game = {
  timeLeft: GAME_TIME, elapsed: 0, score: 0, shownScore: 0, combo: 0,
  countdown: COUNTDOWN, lastCount: -1, endTimer: 0, flash: 0,
  best: 0, newRecord: false, beatIdx: 0, fallbackBeat: 0, lastLane: 0,
};
const stats = { hits: 0, golds: 0, deflects: 0, bombs: 0, expired: 0, maxCombo: 0, rtSum: 0, rtN: 0 };
try { game.best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { /* ignore */ }

const multOf = (combo) => Math.min(3, 1 + 0.5 * Math.floor(combo / 5));
const difficulty = () => clamp(game.elapsed / GAME_TIME, 0, 1);
const bpmNow = () => 108 + difficulty() * 48;

// ============================================================ мишени
function discTexture(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const disc = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.fill(); };
  if (kind === 'good') {
    disc(127, INK); disc(118, PAPER); disc(100, RED); disc(74, PAPER); disc(50, RED); disc(24, PAPER); disc(12, INK);
  } else {
    disc(127, INK); disc(118, MUSTARD); disc(96, PAPER); disc(74, MUSTARD);
    g.fillStyle = INK; g.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 22 : 50, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); }
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const geoDisc = new THREE.CircleGeometry(1, 40);
const geoBall = new THREE.SphereGeometry(1, 20, 14);
const geoNeck = new THREE.CylinderGeometry(0.22, 0.28, 0.3, 10);
const geoFuse = new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6);
const geoSpark = new THREE.SphereGeometry(0.13, 8, 6);
const matDisc = {
  good: new THREE.MeshBasicMaterial({ map: discTexture('good'), transparent: true }),
  gold: new THREE.MeshBasicMaterial({ map: discTexture('gold'), transparent: true }),
};
const matShadow = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false });
const matBall = new THREE.MeshLambertMaterial({ color: 0x1e1b1c });
const matShine = new THREE.MeshBasicMaterial({ color: 0x77706a });
const matFuse = new THREE.MeshBasicMaterial({ color: 0xb08a55 });
const matSpark = new THREE.MeshBasicMaterial({ color: 0xff9a2a });

const targets = [];
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpM = new THREE.Matrix4();
const headW = new THREE.Vector3();

const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

class Target {
  /** S — точка старта (локально), V — скорость (м/с), летит по прямой сквозь плоскость удара. */
  constructor(type, S, V, radius) {
    this.type = type;
    this.S = S; this.V = V;
    this.radius = radius;
    this.hitR = radius * (type === 'bomb' ? 1.0 : 1.25);
    this.age = 0;
    this.state = 'fly'; // fly | away (отбитая бомба)
    this.awayV = null; this.awayT = 0;
    this.seed = Math.random() * 6;
    this.touchCool = 0;
    this.localPos = S.clone();
    this.worldPos = new THREE.Vector3();

    this.group = new THREE.Group();
    this.body = new THREE.Group();
    if (type === 'bomb') {
      const ball = new THREE.Mesh(geoBall, matBall); ball.scale.setScalar(0.9);
      const shine = new THREE.Mesh(geoBall, matShine); shine.scale.setScalar(0.18); shine.position.set(-0.3, 0.32, 0.72);
      const neck = new THREE.Mesh(geoNeck, matBall); neck.position.y = 0.9;
      const fuse = new THREE.Mesh(geoFuse, matFuse); fuse.position.set(0.12, 1.2, 0); fuse.rotation.z = -0.5;
      this.spark = new THREE.Mesh(geoSpark, matSpark); this.spark.position.set(0.26, 1.45, 0);
      this.body.add(ball, shine, neck, fuse, this.spark);
    } else {
      const sh = new THREE.Mesh(geoDisc, matShadow); sh.position.set(0.07, -0.07, -0.03);
      this.body.add(sh, new THREE.Mesh(geoDisc, matDisc[type]));
    }
    this.group.add(this.body);
    content.add(this.group);
    this.sync();
  }

  sync() {
    this.group.position.copy(this.localPos);
    this.worldPos.copy(this.localPos).applyMatrix4(content.matrixWorld);
  }

  dispose() { content.remove(this.group); }
}

function removeTarget(t) {
  const i = targets.indexOf(t);
  if (i >= 0) targets.splice(i, 1);
  t.dispose();
}

function clearTargets(withBurst) {
  for (const t of [...targets]) {
    if (withBurst) burst(t.worldPos, COL[t.type], 8, 1.2);
    removeTarget(t);
  }
}

/** type: good | gold | bomb; lane -2..2, row 0..2. Время полёта кратно долям музыки — попадания ложатся в ритм. */
function spawnTarget(type, lane, row) {
  const d = difficulty();
  const beats = d < 0.35 ? 4 : d < 0.7 ? 3.5 : 3;
  const T = beats * 60 / bpmNow();
  const radius = type === 'gold' ? lerp(0.15, 0.12, d) : lerp(0.17, 0.13, d);

  const li = LANES.indexOf(lane);
  const S = new THREE.Vector3(lane * LANE_START, lerp(0.95, 2.05, row / 2), SPAWN_Z);
  const E = new THREE.Vector3(lane * LANE_END, eyeY + ROW_END[row], STRIKE_Z);
  if (type === 'bomb') { // бомбы летят в голову: отбить ладонью или увернуться
    headLocal();
    E.set(tmpHead.x + rand(-0.1, 0.1), tmpHead.y + rand(-0.12, 0.04), tmpHead.z);
  }
  const V = E.clone().sub(S).divideScalar(T);
  targets.push(new Target(type, S, V, radius));
  const hole = holes[li][row];
  hole.userData.flash = 0.18;
  game.lastLane = lane;
}

const tmpHead = new THREE.Vector3();
function headLocal() {
  camera.getWorldPosition(tmpHead);
  content.worldToLocal(tmpHead);
  return tmpHead;
}

function pickLane(avoidNear) {
  for (let i = 0; i < 10; i++) {
    const l = LANES[Math.floor(Math.random() * LANES.length)];
    if (!avoidNear || Math.abs(l - game.lastLane) >= 1) return l;
  }
  return 0;
}

/** Одна доля музыки → решаем, что выпустить (волна из 1–2 объектов). */
function onBeat() {
  if (DEBUG && window.__noSpawn) return; // только для автотеста
  game.beatIdx++;
  if (game.beatIdx < 2) return;
  const d = difficulty();
  if (Math.random() > lerp(0.55, 0.95, d)) return;

  const gloveSide = dominant === 'right' ? -1 : 1; // золото — на сторону свободной руки
  const bombP = game.elapsed > 4 ? lerp(0.1, 0.2, d) : 0;
  const goldP = game.elapsed > 2 ? 0.1 : 0;
  const roll = Math.random();
  const row = Math.floor(Math.random() * 3);

  if (roll < bombP) {
    spawnTarget('bomb', pickLane(true), row);
  } else if (roll < bombP + goldP) {
    spawnTarget('gold', gloveSide * (1 + Math.floor(Math.random() * 2)), row);
  } else {
    const lane = pickLane(true);
    spawnTarget('good', lane, row);
    // двойная волна: вторая рука работает одновременно
    if (d > 0.3 && Math.random() < 0.15 + 0.25 * d) {
      const l2 = lane > 0 ? -1 - Math.floor(Math.random() * 2) : 1 + Math.floor(Math.random() * 2);
      spawnTarget(Math.random() < 0.6 ? 'gold' : 'good', l2 === 0 ? 2 : l2, (row + 1 + Math.floor(Math.random() * 2)) % 3);
    }
  }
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

// ============================================================ UI-панели
function ratingOf(s) {
  if (s < 1200) return 'Новичок';
  if (s < 3000) return 'Стрелок';
  if (s < 6000) return 'Мастер реакции';
  return 'Легенда';
}

function drawDiscIcon(c, x, y, r, kind) {
  if (kind === 'bomb') {
    c.fillStyle = INK; c.beginPath(); c.arc(x, y + 4, r * 0.85, 0, Math.PI * 2); c.fill();
    c.fillRect(x - 6, y - r * 0.95, 12, 12);
    c.strokeStyle = '#b08a55'; c.lineWidth = 4; c.beginPath(); c.moveTo(x, y - r * 0.95); c.lineTo(x + 10, y - r * 1.25); c.stroke();
    c.fillStyle = '#ff9a2a'; c.beginPath(); c.arc(x + 12, y - r * 1.3, 5, 0, Math.PI * 2); c.fill();
    return;
  }
  const rings = kind === 'gold' ? [INK, MUSTARD, PAPER, MUSTARD, INK] : [INK, PAPER, RED, PAPER, RED, INK];
  rings.forEach((col, i) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r * (1 - i / rings.length), 0, Math.PI * 2); c.fill(); });
}

function setDominant(h) {
  dominant = h;
  try { localStorage.setItem(HAND_KEY, h); } catch (e) { /* ignore */ }
  menuPanel.redraw();
}

const menuPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  txt(c, 'РЕАКЦИЯ', 70, 100, 100, INK, 'left', '900');
  c.save(); c.translate(W - 190, 92); c.rotate(-0.1);
  c.strokeStyle = RED; c.lineWidth = 6; c.strokeRect(-95, -42, 190, 84);
  txt(c, '30 СЕК', 0, 2, 50, RED, 'center', '900');
  c.restore();
  txt(c, 'Мишени летят на тебя — бей, лови, отбивай.', 72, 168, 30, MUTED, 'left', '500');
  c.fillStyle = INK; c.fillRect(70, 196, W - 158, 5);

  const rows = [
    ['good', 'Мишень', 'бей молотком: 100 очков'],
    ['gold', 'Золото', 'лови свободной рукой: 300'],
    ['bomb', 'Бомба', 'отбей ладонью или увернись'],
  ];
  rows.forEach(([kind, a, b], i) => {
    const y = 255 + i * 62;
    drawDiscIcon(c, 105, y, 25, kind);
    txt(c, a, 165, y, 38, INK, 'left', '900');
    c.font = `900 38px ${FONT}`;
    const w = c.measureText(a).width;
    txt(c, b, 165 + w + 20, y, 34, INK, 'left', '400');
  });
  txt(c, 'Слабое касание не считается — бей с замахом. Бомба −150, пропуск −20.', 72, 425, 23, MUTED, 'left', '500');
  txt(c, 'Серия попаданий умножает очки до ×3.', 72, 452, 23, MUTED, 'left', '500');

  txt(c, 'Молоток в руке:', 72, 515, 34, INK, 'left', '900');
  [['handL', 'left', 'ЛЕВОЙ', 450], ['handR', 'right', 'ПРАВОЙ', 730]].forEach(([id, hand, label, x]) => {
    const b = { id, x, y: 478, w: 240, h: 72, label, toggle: true, selected: dominant === hand, onClick: () => setDominant(hand) };
    P.buttons.push(b);
    drawButton(c, b, P.hoverId === id);
  });

  const b = { id: 'start', x: 72, y: 582, w: 420, h: 105, label: 'СТАРТ', onClick: startCountdown };
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === 'start');
  txt(c, `Рекорд: ${game.best}`, W - 90, 600, 40, INK, 'right', '900');
  txt(c, 'Стойте на месте — камера не двигается.', W - 90, 648, 24, MUTED, 'right', '500');
});

const resultPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  txt(c, 'ВРЕМЯ ВЫШЛО', 70, 90, 70, INK, 'left', '900');
  c.fillStyle = INK; c.fillRect(70, 140, W - 158, 5);

  txt(c, 'очки', 74, 200, 28, MUTED, 'left', '500');
  txt(c, String(game.score), 66, 300, 170, INK, 'left', '900');
  c.save(); c.translate(250, 410); c.rotate(-0.05);
  const stamp = game.newRecord ? 'НОВЫЙ РЕКОРД' : ratingOf(game.score).toUpperCase();
  c.font = `900 40px ${FONT}`;
  const sw = c.measureText(stamp).width + 40;
  c.strokeStyle = RED; c.lineWidth = 5; c.strokeRect(-sw / 2, -34, sw, 68);
  txt(c, stamp, 0, 2, 40, RED, 'center', '900');
  c.restore();
  txt(c, `Рекорд: ${game.best}`, 74, 480, 28, MUTED, 'left', '500');

  const avg = stats.rtN ? Math.round((stats.rtSum / stats.rtN) * 1000) : 0;
  const rows = [
    ['Мишеней сбито', `${stats.hits}`], ['Золота поймано', `${stats.golds}`], ['Бомб отбито', `${stats.deflects}`],
    ['Бомб задело', `${stats.bombs}`], ['Пропущено', `${stats.expired}`], ['Лучшая серия', `${stats.maxCombo}`],
    ['Средняя реакция', stats.rtN ? `${avg} мс` : '—'],
  ];
  rows.forEach(([l, v], i) => {
    const y = 185 + i * 56;
    txt(c, l, 700, y, 30, INK, 'left', '400');
    txt(c, v, W - 90, y, 34, INK, 'right', '900');
    c.fillStyle = 'rgba(35,31,32,0.35)'; c.fillRect(700, y + 28, W - 90 - 700, 2);
  });

  const m = { id: 'menu', x: 72, y: 590, w: 300, h: 105, label: 'МЕНЮ', onClick: showMenu };
  const b = { id: 'restart', x: W - 90 - 420, y: 590, w: 420, h: 105, label: 'РЕСТАРТ', onClick: startCountdown };
  P.buttons.push(m, b);
  drawButton(c, m, P.hoverId === 'menu');
  drawButton(c, b, P.hoverId === 'restart');
});

const hudPanel = new Panel(2.2, 0.55, 512, (c, P) => {
  const W = P.W, H = P.H;
  const danger = game.timeLeft <= 5 && state === 'playing';
  drawBackground(c, W, H, game.flash > 0.01 ? RED : INK);
  const secs = Math.max(0, game.timeLeft);
  txt(c, 'ВРЕМЯ', W * 0.14, 60, 24, MUTED, 'center', '700');
  txt(c, secs.toFixed(1), W * 0.14, 118, 70, danger ? RED : INK, 'center', '900');
  txt(c, 'ОЧКИ', W * 0.5, 60, 24, MUTED, 'center', '700');
  txt(c, String(Math.round(game.shownScore)), W * 0.5, 118, 78, INK, 'center', '900');
  const m = multOf(game.combo);
  txt(c, 'СЕРИЯ', W * 0.86, 60, 24, MUTED, 'center', '700');
  txt(c, game.combo > 0 ? `${game.combo} ×${m % 1 ? m.toFixed(1) : m}` : '—', W * 0.86, 118, 56, game.combo >= 5 ? RED : INK, 'center', '900');
  const bw = W - 120, bx = 60, by = H - 62;
  c.fillStyle = 'rgba(35,31,32,0.2)'; c.fillRect(bx, by, bw, 14);
  const k = clamp(secs / GAME_TIME, 0, 1);
  c.fillStyle = danger ? RED : INK; c.fillRect(bx, by, bw * k, 14);
});

const bigText = { text: '', color: PAPER };
const bigPanel = new Panel(1.8, 0.9, 400, (c, P) => {
  const s = bigText.text;
  if (!s) return;
  const size = s.length > 2 ? 150 : 300;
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
  hudPanel.mesh.position.set(0, Math.min(eyeY + 0.85, 2.7), -3.4);
  bigPanel.mesh.position.set(0, eyeY + 0.1, -2.3);
  content.updateMatrixWorld(true);
}

// ============================================================ руки: молоток и ладонь
const raycaster = new THREE.Raycaster();
raycaster.far = 40;
const rcMouse = new THREE.Raycaster();
const mouse = { ndc: new THREE.Vector2(), inside: false };

const woodMat = new THREE.MeshLambertMaterial({ color: 0x8a6240 });
const malletHeadMat = new THREE.MeshLambertMaterial({ color: 0xd6402f });
const bandMat = new THREE.MeshLambertMaterial({ color: 0x231f20 });
const gloveMat = new THREE.MeshLambertMaterial({ color: 0xe8a920 });
const greyMat = new THREE.MeshLambertMaterial({ color: 0x4a4440 });

function buildMallet() {
  const g = new THREE.Group();
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.016, 0.36, 10).rotateX(Math.PI / 2), woodMat);
  h.position.z = -0.12;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.17, 18).rotateZ(Math.PI / 2), malletHeadMat);
  head.position.z = -0.33;
  for (const sx of [-0.075, 0.075]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.053, 0.02, 18).rotateZ(Math.PI / 2), bandMat);
    band.position.set(sx, 0, -0.33);
    g.add(band);
  }
  g.add(h, head);
  return g;
}
function buildGlove() {
  const g = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 28).rotateX(Math.PI / 2), gloveMat);
  disc.position.z = -0.1;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 6, 28), bandMat);
  rim.position.z = -0.1;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.14, 8).rotateX(Math.PI / 2), greyMat);
  grip.position.z = -0.02;
  g.add(disc, rim, grip);
  return g;
}

const controllers = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  const u = c.userData = {
    index: i, hand: i === 0 ? 'left' : 'right', connected: false, input: null,
    prevTip: new THREE.Vector3(), tip: new THREE.Vector3(), hasPrev: false, role: null,
    speeds: [0, 0, 0], peak: 0, whooshCool: 0, debugPose: null,
  };
  const beamGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 1, 6);
  beamGeo.rotateX(-Math.PI / 2); beamGeo.translate(0, 0, -0.5);
  u.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xf1e6cf, transparent: true, opacity: 0.5, depthWrite: false }));
  u.beam.scale.z = 4;
  u.mallet = buildMallet();
  u.glove = buildGlove();
  c.add(u.beam, u.mallet, u.glove);
  c.visible = false;

  u.reticle = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xe8a920, depthTest: false }));
  u.reticle.renderOrder = 20;
  u.reticle.visible = false;
  scene.add(u.reticle);

  c.addEventListener('connected', (e) => {
    u.connected = true; u.input = e.data; c.visible = true; u.hasPrev = false;
    if (e.data && (e.data.handedness === 'left' || e.data.handedness === 'right')) u.hand = e.data.handedness;
  });
  c.addEventListener('disconnected', () => { u.connected = false; u.input = null; c.visible = false; u.reticle.visible = false; });
  c.addEventListener('selectstart', () => {
    sfx.unlock();
    setRayFromController(c, raycaster);
    fire(raycaster, c);
  });
  scene.add(c);
  return c;
});

const roleOf = (c) => (c.userData.hand === dominant ? 'mallet' : 'glove');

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

function hapticBoth(intensity, ms) { for (const c of controllers) haptic(c, intensity, ms); }

/** Расстояние от точки p до отрезка ab. */
const segTmp = new THREE.Vector3();
function distPointSeg(p, a, b) {
  segTmp.copy(b).sub(a);
  const l2 = segTmp.lengthSq();
  let t = l2 > 1e-9 ? tmpV2.copy(p).sub(a).dot(segTmp) / l2 : 0;
  t = clamp(t, 0, 1);
  return tmpV2.copy(a).addScaledVector(segTmp, t).distanceTo(p);
}

const toolCenter = new THREE.Vector3();
function updateTools(dt) {
  const presenting = renderer.xr.isPresenting;
  for (const c of controllers) {
    const u = c.userData;
    if (DEBUG && !presenting) {
      u.connected = true; c.visible = true;
      if (u.debugPose) { c.matrix.compose(u.debugPose.p, u.debugPose.q, new THREE.Vector3(1, 1, 1)); c.matrixWorldNeedsUpdate = true; }
      else if (u.hand === dominant && mouse.inside) {
        rcMouse.setFromCamera(mouse.ndc, camera);
        const dir = rcMouse.ray.direction;
        const pos = rcMouse.ray.origin.clone().addScaledVector(dir, 0.75);
        c.matrix.compose(pos, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir), new THREE.Vector3(1, 1, 1));
        c.matrixWorldNeedsUpdate = true;
      }
    }
    if (!u.connected) continue;

    const role = roleOf(c);
    if (role !== u.role) { u.role = role; u.hasPrev = false; }
    u.mallet.visible = role === 'mallet';
    u.glove.visible = role === 'glove';
    const showBeam = state === 'menu' || state === 'results';
    u.beam.visible = showBeam;
    if (!showBeam) u.reticle.visible = false;

    c.updateMatrixWorld(true);
    u.tip.copy(role === 'mallet' ? MALLET_TIP : GLOVE_C).applyMatrix4(c.matrixWorld);
    if (u.hasPrev && dt > 0.0005) {
      const sp = u.tip.distanceTo(u.prevTip) / dt;
      u.speeds.shift(); u.speeds.push(sp);
      u.peak = Math.max(...u.speeds);
    } else { u.speeds = [0, 0, 0]; u.peak = 0; u.prevTip.copy(u.tip); }
    u.hasPrev = true;

    u.whooshCool -= dt;
    if (role === 'mallet' && state === 'playing' && u.peak > 2.4 && u.whooshCool <= 0) {
      sfx.whoosh(clamp(u.peak / 6, 0, 1));
      u.whooshCool = 0.28;
    }
  }
}

function finishToolFrame() {
  for (const c of controllers) if (c.userData.connected) c.userData.prevTip.copy(c.userData.tip);
}

// ============================================================ бой
function addScore(delta) { game.score = Math.max(0, game.score + delta); }
const resetCombo = () => { game.combo = 0; };

function reactionOf(t) { // секунды с момента, как мишень вошла в зону досягаемости
  const vz = t.V.z;
  return clamp((t.localPos.z - REACH_Z) / vz, 0, 2);
}

function scoreSuccess(t, lp, wp, baseColor, label) {
  game.combo++;
  stats.maxCombo = Math.max(stats.maxCombo, game.combo);
  const rt = reactionOf(t);
  stats.rtSum += rt; stats.rtN++;
  const base = t.type === 'gold' ? 300 : t.type === 'bomb' ? 50 : 100;
  const bonus = t.type === 'bomb' ? 0 : Math.round(100 * clamp(1 - rt / 0.45, 0, 1));
  const pts = Math.round((base + bonus) * multOf(game.combo));
  addScore(pts);
  burst(wp, baseColor, t.type === 'gold' ? 36 : 20, t.type === 'gold' ? 3 : 2.2);
  popup(lp, `+${pts}`, t.type === 'gold' ? MUSTARD : PAPER, 0.26);
  if (bonus >= 70) popup(lp.clone().add(new THREE.Vector3(0, -0.28, 0)), 'БЫСТРО!', '#b9e0a6', 0.2);
  if (label) popup(lp.clone().add(new THREE.Vector3(0, 0.25, 0)), label, '#b9e0a6', 0.2);
  if (game.combo % 5 === 0) {
    sfx.comboUp(game.combo / 5);
    popup(new THREE.Vector3(0, eyeY - 0.75, -2.6), `СЕРИЯ ×${game.combo}`, MUSTARD, 0.36);
  }
}

function hitRed(t, c) {
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  removeTarget(t);
  stats.hits++;
  sfx.thud(); sfx.hit(game.combo);
  scoreSuccess(t, lp, wp, COL.good);
  haptic(c, 0.8, 55);
}

function catchGold(t, c) {
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  removeTarget(t);
  stats.golds++;
  sfx.gold();
  scoreSuccess(t, lp, wp, COL.gold);
  haptic(c, 0.9, 90);
}

function deflectBomb(t, c) {
  t.state = 'away';
  t.awayT = 0;
  // улетает обратно к стене тира (в локальных координатах), чуть вверх
  t.awayV = new THREE.Vector3(rand(-1, 1), rand(1.2, 2), -Math.abs(t.V.z) * 1.6 - 2);
  stats.deflects++;
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  sfx.deflect();
  scoreSuccess(t, lp, wp, COL.bomb, 'ОТБИЛ');
  haptic(c, 0.7, 60);
}

function bombBlast(t, reason, c) {
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  removeTarget(t);
  stats.bombs++;
  addScore(-150);
  resetCombo();
  sfx.bomb();
  burst(wp, COL.bomb, 30, 3);
  popup(lp, reason === 'head' ? 'БАХ! −150' : '−150', '#ff7a66', 0.3);
  game.flash = 1;
  if (reason === 'head') hapticBoth(1, 160); else haptic(c, 1, 160);
}

function expireRed(t) {
  const lp = t.localPos.clone(), wp = t.worldPos.clone();
  removeTarget(t);
  stats.expired++;
  addScore(-20);
  resetCombo();
  sfx.expire();
  burst(wp, 0x8a8070, 5, 0.8);
  popup(lp, '−20', '#ff7a66', 0.2);
}

function updateTargets(dt) {
  camera.getWorldPosition(headW);
  for (const t of [...targets]) {
    t.age += dt;
    t.touchCool -= dt;
    if (t.state === 'fly') {
      t.localPos.copy(t.S).addScaledVector(t.V, t.age);
    } else {
      t.awayT += dt;
      t.localPos.addScaledVector(t.awayV, dt);
      if (t.awayT > 0.7) { burst(t.worldPos, COL.bomb, 10, 1.4); removeTarget(t); continue; }
    }
    t.sync();
    const pop = easeOutBack(clamp(t.age / 0.2, 0, 1));
    t.group.scale.setScalar(t.radius * pop);
    if (t.type === 'bomb') {
      t.body.rotation.z = Math.sin(clockT * 5 + t.seed) * 0.12;
      t.spark.scale.setScalar(0.8 + 0.5 * Math.abs(Math.sin(clockT * 22 + t.seed)));
    } else if (t.type === 'gold') t.body.rotation.z = clockT * 2 + t.seed;

    if (state !== 'playing' || t.state !== 'fly') continue;

    // --- бомба в голову ---
    if (t.type === 'bomb') {
      if (t.worldPos.distanceTo(headW) < 0.27 + t.radius) { bombBlast(t, 'head'); continue; }
      if (t.localPos.z > 0.6) { removeTarget(t); continue; }
    } else if (t.localPos.z > 0.3) { // пролетела мимо игрока
      if (t.type === 'good') expireRed(t); else removeTarget(t);
      continue;
    }

    // --- контакт с руками ---
    let consumed = false;
    for (const c of controllers) {
      const u = c.userData;
      if (!u.connected || consumed) continue;
      if (u.role === 'mallet') {
        const d = distPointSeg(t.worldPos, u.prevTip, u.tip);
        if (d < t.hitR + MALLET_R) {
          if (t.type === 'bomb') { bombBlast(t, 'mallet', c); consumed = true; }
          else if (t.type === 'good') {
            if (u.peak >= SWING_MIN) { hitRed(t, c); consumed = true; }
            else if (t.touchCool <= 0) { sfx.tock(); haptic(c, 0.15, 20); t.touchCool = 0.3; }
          }
        }
      } else if (u.role === 'glove') {
        if (u.tip.distanceTo(t.worldPos) < t.hitR + GLOVE_R) {
          if (t.type === 'gold') { catchGold(t, c); consumed = true; }
          else if (t.type === 'bomb') { deflectBomb(t, c); consumed = true; }
        }
      }
    }
  }

  for (const row of holes) for (const h of row) {
    if (h.userData.flash > 0) { h.userData.flash -= dt; h.material.color.setHex(h.userData.flash > 0 ? 0xe8a920 : 0x0c0907); }
  }
}

// ============================================================ состояния игры
function resetRun() {
  game.timeLeft = GAME_TIME; game.elapsed = 0; game.score = 0; game.shownScore = 0; game.combo = 0;
  game.newRecord = false; game.flash = 0; game.beatIdx = 0; game.fallbackBeat = 0; game.lastLane = 0;
  Object.assign(stats, { hits: 0, golds: 0, deflects: 0, bombs: 0, expired: 0, maxCombo: 0, rtSum: 0, rtN: 0 });
  clearTargets(false);
  sfx.bpm = 108;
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
  sfx.stopMusic();
  clearTargets(false);
  recenter();
  menuPanel.redraw();
  menuPanel.mesh.visible = true;
  resultPanel.mesh.visible = hudPanel.mesh.visible = false;
  showBig('');
}

function startCountdown() {
  sfx.unlock();
  resetRun();
  recenter();
  state = 'countdown';
  game.countdown = COUNTDOWN;
  game.lastCount = -1;
  menuPanel.mesh.visible = resultPanel.mesh.visible = false;
  hudPanel.mesh.visible = true;
  hudDirty = true;
}

function startPlaying() {
  state = 'playing';
  showBig('ГО!', MUSTARD);
  setTimeout(() => { if (state === 'playing') showBig(''); }, 600);
  sfx.go();
  sfx.startMusic();
}

function endGame() {
  state = 'ending';
  game.timeLeft = 0;
  game.endTimer = 1.5;
  sfx.stopMusic();
  sfx.timeUp();
  clearTargets(true);
  showBig('ВРЕМЯ!', '#ff7a66');
  hudDirty = true;
}

function showResults() {
  game.newRecord = game.score > game.best;
  if (game.newRecord) {
    game.best = game.score;
    try { localStorage.setItem(BEST_KEY, String(game.best)); } catch (e) { /* ignore */ }
  }
  state = 'results';
  showBig('');
  hudPanel.mesh.visible = false;
  recenter();
  resultPanel.redraw();
  resultPanel.mesh.visible = true;
  sfx.fanfare(game.newRecord || game.score >= 3000);
}

// ============================================================ меню: указка
function activePanel() {
  if (state === 'menu') return menuPanel;
  if (state === 'results') return resultPanel;
  return null;
}

function fire(rc, controller) {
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
  }
  panel.setHover(hoverBtn);
}

// ============================================================ главный цикл
let hudDirty = true, hudT = 0, lastHud = '';
let xrFrames = -1;

function updateGame(dt) {
  if (state === 'countdown') {
    game.countdown -= dt;
    const n = Math.ceil(game.countdown);
    if (n !== game.lastCount && n > 0) { game.lastCount = n; showBig(String(n), PAPER); sfx.tick(); }
    if (game.countdown <= 0) startPlaying();
  } else if (state === 'playing') {
    game.elapsed += dt;
    game.timeLeft = Math.max(0, GAME_TIME - game.elapsed);
    const d = difficulty();
    sfx.update(d);
    const audioBeats = sfx.music && sfx.ctx && sfx.ctx.state === 'running';
    let beats = audioBeats ? sfx.consumeBeats() : 0;
    if (!audioBeats) { // нет звука — темп держим таймером
      game.fallbackBeat += dt;
      const bd = 60 / bpmNow();
      while (game.fallbackBeat >= bd) { game.fallbackBeat -= bd; beats++; }
    }
    for (let i = 0; i < beats; i++) onBeat();
    if (game.timeLeft <= 0) endGame();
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
  const sig = `${game.timeLeft.toFixed(1)}|${Math.round(game.shownScore)}|${game.combo}|${game.flash > 0.01 ? 1 : 0}`;
  if (sig !== lastHud && hudT > 0.045) { lastHud = sig; hudT = 0; hudPanel.redraw(); }
}

let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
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
  updateTools(dt);
  updateTargets(dt);
  finishToolFrame();
  updatePointers();
  updateParticles(dt);
  updatePopups(dt);
  updateHud(dt);
  renderer.render(scene, camera);
});

// ============================================================ ввод (только отладка)
if (DEBUG) {
  renderer.domElement.addEventListener('pointermove', (e) => {
    mouse.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    mouse.inside = true;
  });
  renderer.domElement.addEventListener('pointerdown', (e) => {
    sfx.unlock();
    mouse.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    camera.updateMatrixWorld(true);
    rcMouse.setFromCamera(mouse.ndc, camera);
    fire(rcMouse, null);
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyR' && state !== 'countdown') startCountdown();
    else if (e.code === 'Escape' && state !== 'menu') showMenu();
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
  for (const c of controllers) { const u = c.userData; u.reticle.visible = false; c.visible = false; u.connected = false; u.hasPrev = false; }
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
layout();
showMenu();
document.getElementById('loading').remove();

// Отладочный доступ (используется автотестом, на игру не влияет)
window.__game = {
  get state() { return state; },
  get score() { return game.score; },
  get combo() { return game.combo; },
  stats, game, targets, camera, controllers, content, renderer,
  setDominant, startCountdown, showMenu, spawnTarget, onBeat,
  pose(hand, p, q) { const c = controllers.find((x) => x.userData.hand === hand); c.userData.debugPose = { p: p.clone(), q: q.clone() }; },
};
