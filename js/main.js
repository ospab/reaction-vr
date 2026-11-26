import * as THREE from 'three';
import { VRButton } from '../vendor/VRButton.js';
import { Sfx } from './audio.js';
import { Panel, rrect, txt, drawButton, drawBackground, FONT } from './panel.js';

// ============================================================ настройки
const GAME_TIME = 30;       // секунд игры
const COUNTDOWN = 3;        // секунд обратного отсчёта
const EYE_DEFAULT = 1.6;    // высота глаз на десктопе
const BEST_KEY = 'reaction-vr-best';

const INK = '#231f20', PAPER = '#f1e6cf', RED = '#d6402f', MUSTARD = '#e8a920', GREEN = '#2f6f62', MUTED = '#6b6152';
const COL = { good: 0xd6402f, gold: 0xe8a920, bomb: 0x231f20 };
const CSS = { good: RED, gold: MUSTARD, bomb: '#ff7a66', white: PAPER, dim: MUTED };

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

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

// Всё интерактивное (панели, цели) живёт в `content`: при старте группа поворачивается
// по взгляду игрока, чтобы меню и мишени всегда оказывались прямо перед ним.
const content = new THREE.Group();
scene.add(content);

// ---------- окружение: небольшой тир с деревянным полом ----------
const envPulse = [];
const ROOM_R = 11;

function wallTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d9c9a5'; g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(120,95,60,0.10)';
  for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 32, 150);       // выцветшие полосы обоев
  g.fillStyle = '#2f5f52'; g.fillRect(0, 150, 256, 106);             // панель
  g.fillStyle = '#231f20'; g.fillRect(0, 144, 256, 8);               // молдинг
  g.fillStyle = '#e8a920'; g.fillRect(0, 152, 256, 3);
  g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 3;
  for (let x = 0; x < 256; x += 64) { g.strokeRect(x + 8, 172, 48, 70); }  // филёнки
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

// доски пола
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

// подвесные лампы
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

// ============================================================ звук
const sfx = new Sfx();

// ============================================================ состояние игры
let state = 'menu'; // menu | countdown | playing | ending | results
let clockT = 0;     // игровое время, сек
let eyeY = EYE_DEFAULT;

const game = {
  timeLeft: GAME_TIME,
  elapsed: 0,
  score: 0,
  shownScore: 0,
  combo: 0,
  spawnTimer: 0,
  countdown: COUNTDOWN,
  lastCount: -1,
  endTimer: 0,
  flash: 0,
  best: 0,
  newRecord: false,
};
const stats = { shots: 0, hits: 0, bombs: 0, expired: 0, maxCombo: 0, rtSum: 0, golds: 0 };

try { game.best = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { /* ignore */ }

const multOf = (combo) => Math.min(3, 1 + 0.5 * Math.floor(combo / 5));

/** Сложность 0..1 растёт за время игры. */
function difficulty() { return clamp(game.elapsed / GAME_TIME, 0, 1); }

// ============================================================ цели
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
const geoTorus = new THREE.TorusGeometry(1, 0.03, 6, 48);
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
const ringMats = {
  good: new THREE.MeshBasicMaterial({ color: 0xf1e6cf, transparent: true, opacity: 0.9 }),
  gold: new THREE.MeshBasicMaterial({ color: 0xe8a920, transparent: true, opacity: 0.95 }),
  bomb: new THREE.MeshBasicMaterial({ color: 0xd6402f, transparent: true, opacity: 0.95 }),
};

const targets = [];
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpM = new THREE.Matrix4();

class Target {
  constructor(type, az, y, dist, radius, life, azVel) {
    this.type = type;
    this.az = az;
    this.y = y;
    this.dist = dist;
    this.radius = radius;
    this.life = life;
    this.azVel = azVel;
    this.spawnT = clockT;
    this.seed = Math.random() * 6;
    this.hover = false;
    this.hs = 1; // плавный масштаб при наведении
    this.localPos = new THREE.Vector3();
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
      const d = new THREE.Mesh(geoDisc, matDisc[type]);
      this.body.add(sh, d);
    }
    this.group.add(this.body);
    this.ring = new THREE.Mesh(geoTorus, ringMats[type]);
    this.group.add(this.ring);
    this.hitRadius = radius * (type === 'bomb' ? 1.1 : type === 'gold' ? 1.45 : 1.3);
    content.add(this.group);
    this.place();
  }

  place() {
    this.localPos.set(Math.sin(this.az) * this.dist, this.y, -Math.cos(this.az) * this.dist);
    this.group.position.copy(this.localPos);
    this.group.rotation.y = Math.atan2(-this.localPos.x, -this.localPos.z);
    this.worldPos.copy(this.localPos).applyMatrix4(content.matrixWorld);
  }

  dispose() {
    content.remove(this.group);
  }
}

function spawnTarget() {
  const d = difficulty();
  const elapsed = game.elapsed;
  const life = lerp(2.3, 0.95, d);
  const radius = lerp(0.21, 0.15, d);

  let type = 'good';
  const r = Math.random();
  if (elapsed > 3 && r < lerp(0.1, 0.22, d)) type = 'bomb';
  else if (elapsed > 2 && r > 0.89) type = 'gold';
  const rad = type === 'gold' ? radius * 0.85 : radius;

  // подбираем позицию без наложения на другие цели
  let pos = null;
  for (let i = 0; i < 14 && !pos; i++) {
    const az = (Math.random() * 2 - 1) * 0.8;                      // ±46°
    const y = eyeY + lerp(-0.5, 0.65, Math.random());
    const dist = lerp(2.6, 3.4, Math.random());
    const p = new THREE.Vector3(Math.sin(az) * dist, y, -Math.cos(az) * dist);
    if (targets.every((t) => t.localPos.distanceTo(p) > (t.radius + rad) * 2.3 + 0.1)) pos = { az, y, dist };
  }
  if (!pos) return false;

  const moving = elapsed > 8 && Math.random() < d * 0.8;
  const azVel = moving ? (Math.random() < 0.5 ? -1 : 1) * lerp(0.12, 0.5, d) * (0.6 + Math.random() * 0.6) : 0;
  const t = new Target(type, pos.az, pos.y, pos.dist, rad, life, azVel);
  targets.push(t);
  return true;
}

function removeTarget(t) {
  const i = targets.indexOf(t);
  if (i >= 0) targets.splice(i, 1);
  t.dispose();
}

function clearTargets(withBurst) {
  for (const t of [...targets]) {
    if (withBurst) burst(t.worldPos, COL[t.type] === 0x231f20 ? 0x555050 : COL[t.type], 8, 1.2);
    removeTarget(t);
  }
}

const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };

function updateTargets(dt) {
  for (const t of [...targets]) {
    const age = clockT - t.spawnT;
    const p = age / t.life;
    if (state === 'playing' && p >= 1) { expireTarget(t); continue; }

    if (t.azVel) {
      t.az += t.azVel * dt;
      if (Math.abs(t.az) > 0.85) { t.az = clamp(t.az, -0.85, 0.85); t.azVel *= -1; }
    }
    t.place();

    t.hs += ((t.hover ? 1.15 : 1) - t.hs) * Math.min(1, dt * 18);
    const pop = easeOutBack(clamp(age / 0.18, 0, 1));
    t.group.scale.setScalar(t.radius * pop * t.hs);

    // кольцо-таймер: сжимается к цели — видно, сколько осталось времени
    t.ring.scale.setScalar(lerp(2.2, 1.25, clamp(p, 0, 1)));
    if (t.type === 'bomb') {
      t.body.rotation.z = Math.sin(clockT * 5 + t.seed) * 0.12;
      t.spark.scale.setScalar(0.8 + 0.5 * Math.abs(Math.sin(clockT * 22 + t.seed)));
    } else if (t.type === 'gold') t.body.rotation.z = Math.sin(clockT * 3 + t.seed) * 0.1;
  }
}

// ============================================================ эффекты
// --- конфетти-обрывки (один Points-объект, кольцевой буфер) ---
const P_N = 400;
const pPos = new Float32Array(P_N * 3);
const pCol = new Float32Array(P_N * 3);
const pVel = new Float32Array(P_N * 3);
const pLife = new Float32Array(P_N);
let pHead = 0;
for (let i = 0; i < P_N; i++) pPos[i * 3 + 1] = -100;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.055, vertexColors: true }));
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

function shockwave() { /* убрано: лишний «эффектный» слой */ }
function updateWaves() {}

// --- всплывающий текст ---
const popups = [];
function popup(localPos, text, color = CSS.white, size = 0.28) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.font = `900 96px ${FONT}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 16; g.strokeStyle = '#231f20'; g.lineJoin = 'round';
  g.strokeText(text, 256, 84);
  g.fillStyle = color;
  g.fillText(text, 256, 84);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, toneMapped: false }));
  spr.renderOrder = 10;
  spr.position.copy(localPos);
  spr.position.z += 0.25; // чуть ближе к игроку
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
    p.spr.position.y = p.y0 + 0.45 * (1 - Math.pow(1 - k, 2));
    const s = p.size * (0.7 + 0.3 * easeOutBack(clamp(p.t / 0.15, 0, 1)));
    p.spr.scale.set(s * 3.2, s, 1);
    p.spr.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
  }
}

// --- вспышка экрана (только на десктопе: в VR резкие вспышки некомфортны) ---
const flashEl = document.getElementById('flash');
function screenFlash(color) {
  if (renderer.xr.isPresenting) { game.flash = 1; return; } // в VR подсвечиваем только HUD
  flashEl.style.background = color;
  flashEl.style.transition = 'none';
  flashEl.style.opacity = '1';
  requestAnimationFrame(() => { flashEl.style.transition = 'opacity .45s'; flashEl.style.opacity = '0'; });
  game.flash = 1;
}

// ============================================================ UI-панели
function drawDiscIcon(c, x, y, r, kind) {
  if (kind === 'bomb') {
    c.fillStyle = INK; c.beginPath(); c.arc(x, y + 4, r * 0.85, 0, Math.PI * 2); c.fill();
    c.fillStyle = INK; c.fillRect(x - 6, y - r * 0.95, 12, 12);
    c.strokeStyle = '#b08a55'; c.lineWidth = 4; c.beginPath(); c.moveTo(x, y - r * 0.95); c.lineTo(x + 10, y - r * 1.25); c.stroke();
    c.fillStyle = '#ff9a2a'; c.beginPath(); c.arc(x + 12, y - r * 1.3, 5, 0, Math.PI * 2); c.fill();
    return;
  }
  const rings = kind === 'gold' ? [INK, MUSTARD, PAPER, MUSTARD, INK] : [INK, PAPER, RED, PAPER, RED, INK];
  rings.forEach((col, i) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r * (1 - i / rings.length), 0, Math.PI * 2); c.fill(); });
}

const menuPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  txt(c, 'РЕАКЦИЯ', 70, 105, 104, INK, 'left', '900');
  // штамп
  c.save(); c.translate(W - 190, 95); c.rotate(-0.1);
  c.strokeStyle = RED; c.lineWidth = 6; c.strokeRect(-95, -42, 190, 84);
  txt(c, '30 СЕК', 0, 2, 50, RED, 'center', '900');
  c.restore();
  txt(c, 'Сбивай мишени, пока не вышло время.', 72, 178, 30, MUTED, 'left', '500');
  c.fillStyle = INK; c.fillRect(70, 208, W - 140 - 18, 5);

  const rows = [
    ['good', 'Мишень', '100 очков и бонус за скорость'],
    ['gold', 'Золотая', '300 очков, появляется редко'],
    ['bomb', 'Бомба', 'минус 150, не стрелять'],
  ];
  rows.forEach(([kind, a, b], i) => {
    const y = 270 + i * 68;
    drawDiscIcon(c, 105, y, 26, kind);
    txt(c, a, 165, y, 40, INK, 'left', '900');
    c.font = `900 40px ${FONT}`;
    const w = c.measureText(a).width;
    txt(c, b, 165 + w + 22, y, 34, INK, 'left', '400');
  });

  txt(c, 'Промах −10 · пропущенная мишень −20 · серия попаданий умножает очки до ×3', 72, 468, 26, MUTED, 'left', '500');
  txt(c, renderer.xr.isPresenting
    ? 'Целься лучом контроллера, курок — выстрел.'
    : 'Наведи мышь на мишень и нажми левую кнопку.', 72, 512, 32, INK, 'left', '700');

  const b = { id: 'start', x: 72, y: 565, w: 420, h: 105, label: 'СТАРТ', onClick: startCountdown };
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === 'start');

  txt(c, `Рекорд: ${game.best}`, W - 90, 598, 40, INK, 'right', '900');
  txt(c, 'Стойте на месте — камера не двигается.', W - 90, 645, 24, MUTED, 'right', '500');
});

const resultPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W;
  drawBackground(c, W, P.H);
  txt(c, 'ВРЕМЯ ВЫШЛО', 70, 90, 70, INK, 'left', '900');
  c.fillStyle = INK; c.fillRect(70, 140, W - 140 - 18, 5);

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

  const acc = stats.shots ? Math.round((stats.hits / stats.shots) * 100) : 0;
  const avg = stats.hits ? Math.round((stats.rtSum / stats.hits) * 1000) : 0;
  const rows = [
    ['Попаданий', `${stats.hits}`], ['Точность', `${acc}%`], ['Средняя реакция', stats.hits ? `${avg} мс` : '—'],
    ['Лучшая серия', `${stats.maxCombo}`], ['Бомб задето', `${stats.bombs}`], ['Пропущено', `${stats.expired}`],
  ];
  rows.forEach(([l, v], i) => {
    const y = 205 + i * 62;
    txt(c, l, 700, y, 31, INK, 'left', '400');
    txt(c, v, W - 90, y, 36, INK, 'right', '900');
    c.fillStyle = 'rgba(35,31,32,0.35)'; c.fillRect(700, y + 30, W - 90 - 700, 2);
  });

  const b = { id: 'restart', x: W - 90 - 420, y: 590, w: 420, h: 105, label: 'РЕСТАРТ', onClick: startCountdown };
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === 'restart');
  txt(c, renderer.xr.isPresenting ? 'Курок — ещё раз' : 'или нажми R', 74, 650, 28, MUTED, 'left', '500');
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

// деревянная стойка перед игроком — «рубеж»
const counter = new THREE.Group();
{
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.9, 0.5), new THREE.MeshLambertMaterial({ color: 0x6b4a30 }));
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.06, 0.6), new THREE.MeshLambertMaterial({ color: 0x8a6240 }));
  top.position.y = 0.48;
  counter.add(body, top);
  content.add(counter);
}

function layout() {
  counter.position.set(0, eyeY - 0.55 - 0.48, -0.75);
  menuPanel.mesh.position.set(0, eyeY, -2.3);
  resultPanel.mesh.position.set(0, eyeY, -2.3);
  hudPanel.mesh.position.set(0, eyeY + 1.0, -3.2);
  bigPanel.mesh.position.set(0, eyeY + 0.05, -2.4);
  content.updateMatrixWorld(true);
}

function ratingOf(s) {
  if (s < 1000) return 'Новичок';
  if (s < 2500) return 'Стрелок';
  if (s < 5000) return 'Мастер реакции';
  return 'Легенда';
}

// ============================================================ управление: указатели
const raycaster = new THREE.Raycaster();
raycaster.far = 40;
const mouse = { ndc: new THREE.Vector2(), inside: false };
const rcMouse = new THREE.Raycaster();

const controllers = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  c.userData = { index: i, connected: false, input: null, hudHover: false };

  const beamGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 1, 6);
  beamGeo.rotateX(-Math.PI / 2); beamGeo.translate(0, 0, -0.5);
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xf1e6cf, transparent: true, opacity: 0.5, depthWrite: false }));
  beam.scale.z = 4;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x3a3532 }));
  handle.position.z = 0.04;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  c.add(beam, handle, tip);
  c.userData.beam = beam;
  c.visible = false;

  const reticle = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xe8a920, depthTest: false }));
  reticle.renderOrder = 20;
  reticle.visible = false;
  scene.add(reticle);
  c.userData.reticle = reticle;

  c.addEventListener('connected', (e) => { c.userData.connected = true; c.userData.input = e.data; c.visible = true; });
  c.addEventListener('disconnected', () => { c.userData.connected = false; c.userData.input = null; c.visible = false; c.userData.reticle.visible = false; });
  c.addEventListener('selectstart', () => {
    sfx.unlock();
    setRayFromController(c, raycaster);
    fire(raycaster, c);
  });
  scene.add(c);
  return c;
});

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

function activePanel() {
  if (state === 'menu') return menuPanel;
  if (state === 'results') return resultPanel;
  return null;
}

/** Ближайшая цель вдоль луча (по сферам попадания). */
function pickTarget(rc) {
  let best = null, bestD = Infinity;
  const sph = new THREE.Sphere();
  for (const t of targets) {
    if (clockT - t.spawnT < 0.05) continue;
    sph.center.copy(t.worldPos); sph.radius = t.hitRadius;
    const hit = rc.ray.intersectSphere(sph, tmpV2);
    if (hit) {
      const d = hit.distanceTo(rc.ray.origin);
      if (d < bestD) { bestD = d; best = t; }
    }
  }
  return best ? { target: best, dist: bestD } : null;
}

function fire(rc, controller) {
  if (state === 'menu' || state === 'results') {
    const panel = activePanel();
    const p = panel && panel.pick(rc);
    if (p && p.button) {
      sfx.click();
      haptic(controller, 0.6, 50);
      p.button.onClick();
    }
    return;
  }
  if (state !== 'playing') return;
  stats.shots++;
  const hit = pickTarget(rc);
  if (hit) onHit(hit.target, controller);
  else onMissShot(rc, controller);
}

// ============================================================ игровая логика
function addScore(delta) {
  game.score = Math.max(0, game.score + delta);
}

function onHit(t, controller) {
  const rt = clockT - t.spawnT;
  const pan = clamp(t.localPos.x / 3, -1, 1);
  const wp = t.worldPos.clone();
  const lp = t.localPos.clone();
  removeTarget(t);

  if (t.type === 'bomb') {
    stats.bombs++;
    addScore(-150);
    game.combo = 0;
    sfx.bomb(pan);
    burst(wp, 0x555050, 30, 3);
    shockwave(wp, COL.bomb);
    popup(lp, '−150', CSS.bomb, 0.34);
    screenFlash('rgba(214,64,47,0.35)');
    haptic(controller, 1, 160);
    return;
  }

  stats.hits++;
  stats.rtSum += rt;
  game.combo++;
  stats.maxCombo = Math.max(stats.maxCombo, game.combo);
  const base = t.type === 'gold' ? 300 : 100;
  // бонус за скорость: до +100, если среагировал за ~0.3 с
  const bonus = Math.round(100 * clamp(1 - (rt - 0.3) / Math.max(0.2, t.life * 0.7 - 0.3), 0, 1));
  const mult = multOf(game.combo);
  const pts = Math.round((base + bonus) * mult);
  addScore(pts);

  if (t.type === 'gold') { stats.golds++; sfx.gold(pan); burst(wp, COL.gold, 36, 3); shockwave(wp, COL.gold); }
  else { sfx.hit(game.combo - 1, pan); burst(wp, COL.good, 20, 2.2); shockwave(wp, COL.good); }

  popup(lp, `+${pts}`, t.type === 'gold' ? MUSTARD : PAPER, 0.3);
  if (bonus >= 70) popup(lp.clone().add(new THREE.Vector3(0, -0.28, 0)), 'БЫСТРО!', '#b9e0a6', 0.2);

  if (game.combo % 5 === 0) {
    sfx.comboUp(game.combo / 5);
    popup(new THREE.Vector3(0, eyeY - 0.8, -2.9), `СЕРИЯ ×${game.combo}`, MUSTARD, 0.42);
  }
  haptic(controller, t.type === 'gold' ? 0.9 : 0.55, t.type === 'gold' ? 90 : 40);
}

function onMissShot(rc, controller) {
  addScore(-10);
  game.combo = 0;
  sfx.miss();
  const p = rc.ray.at(3.0, new THREE.Vector3());
  burst(p, 0x8a8070, 4, 0.8);
  const lp = content.worldToLocal(p.clone());
  popup(lp, '−10', '#ff7a66', 0.2);
  haptic(controller, 0.2, 25);
}

function expireTarget(t) {
  const wp = t.worldPos.clone(), lp = t.localPos.clone();
  removeTarget(t);
  burst(wp, 0x8a8070, 5, 0.8);
  if (t.type === 'good') {
    stats.expired++;
    addScore(-20);
    game.combo = 0;
    sfx.expire();
    popup(lp, '−20', '#ff7a66', 0.22);
  }
}

function resetRun() {
  game.timeLeft = GAME_TIME; game.elapsed = 0; game.score = 0; game.shownScore = 0; game.combo = 0;
  game.spawnTimer = 0.4; game.newRecord = false; game.flash = 0;
  Object.assign(stats, { shots: 0, hits: 0, bombs: 0, expired: 0, maxCombo: 0, rtSum: 0, golds: 0 });
  clearTargets(false);
}

/** Разворачивает контент по взгляду игрока и подстраивает высоту под рост / сидячую позу. */
function recenter() {
  if (renderer.xr.isPresenting) {
    camera.updateMatrixWorld(true);
    camera.getWorldPosition(tmpV);
    eyeY = clamp(tmpV.y, 0.8, 2.1);
    camera.getWorldDirection(tmpV2);
    if (Math.hypot(tmpV2.x, tmpV2.z) > 0.2) content.rotation.y = Math.atan2(-tmpV2.x, -tmpV2.z);
  } else {
    eyeY = EYE_DEFAULT;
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
  sfx.fanfare(game.newRecord || game.score >= 2500);
}

// ============================================================ главный цикл
let hudDirty = true;
let hudT = 0;
let lastHud = '';
let xrFrames = -1; // кадры после входа в VR (для повторного центрирования)

function updateGame(dt) {
  if (state === 'countdown') {
    game.countdown -= dt;
    const n = Math.ceil(game.countdown);
    if (n !== game.lastCount && n > 0) {
      game.lastCount = n;
      showBig(String(n), PAPER);
      sfx.tick();
    }
    if (game.countdown <= 0) startPlaying();
  } else if (state === 'playing') {
    game.elapsed += dt;
    game.timeLeft = Math.max(0, GAME_TIME - game.elapsed);
    const d = difficulty();

    game.spawnTimer -= dt;
    const maxAlive = Math.min(5, 3 + Math.floor(d * 3));
    if (game.spawnTimer <= 0) {
      if (targets.length < maxAlive && spawnTarget()) {
        const interval = lerp(0.9, 0.4, d);
        game.spawnTimer = interval * (0.75 + Math.random() * 0.5);
      } else game.spawnTimer = 0.08;
    }
    sfx.update(d);
    if (game.timeLeft <= 0) endGame();
  } else if (state === 'ending') {
    game.endTimer -= dt;
    if (game.endTimer <= 0) showResults();
  }
}

function updatePointers(dt) {
  for (const t of targets) t.hover = false;
  const panel = activePanel();
  let hoverBtn = null;
  const presenting = renderer.xr.isPresenting;

  const probe = (rc) => {
    if (state === 'playing') {
      const h = pickTarget(rc);
      if (h) { h.target.hover = true; return { dist: h.dist }; }
    } else if (panel) {
      const p = panel.pick(rc);
      if (p) { if (p.button) hoverBtn = p.button.id; return { dist: p.distance, button: !!p.button }; }
    }
    return null;
  };

  if (presenting) {
    for (const c of controllers) {
      const u = c.userData;
      if (!u.connected) continue;
      setRayFromController(c, raycaster);
      const r = probe(raycaster);
      const len = r ? r.dist : 5;
      u.beam.scale.z = len;
      u.beam.material.color.setHex(r ? 0xe8a920 : 0xf1e6cf);
      u.beam.material.opacity = r ? 0.85 : 0.45;
      u.reticle.visible = !!r;
      if (r) raycaster.ray.at(len, u.reticle.position);
    }
  } else if (mouse.inside) {
    rcMouse.setFromCamera(mouse.ndc, camera);
    probe(rcMouse);
  }
  if (panel) {
    panel.setHover(hoverBtn);
    renderer.domElement.style.cursor = hoverBtn ? 'pointer' : 'crosshair';
  } else renderer.domElement.style.cursor = 'crosshair';
}

function updateHud(dt) {
  if (!hudPanel.mesh.visible) return;
  // плавный «счётчик» очков
  const diff = game.score - game.shownScore;
  if (Math.abs(diff) > 0.5) game.shownScore += diff * Math.min(1, dt * 12); else game.shownScore = game.score;
  game.flash = Math.max(0, game.flash - dt * 2.5);
  hudT += dt;
  const sig = `${game.timeLeft.toFixed(1)}|${Math.round(game.shownScore)}|${game.combo}|${game.flash > 0.01 ? 1 : 0}`;
  if (sig !== lastHud && hudT > 0.045) { lastHud = sig; hudT = 0; hudPanel.redraw(); }
}

function updateEnv() {
  const p = sfx.pulse();
  for (const m of envPulse) {
    if (m.emissive) m.emissiveIntensity = 0.45 + p * 0.9;
    else if (m.opacity !== undefined) m.opacity = 0.5 + p * 0.4;
  }
}

let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  clockT += dt;

  if (xrFrames >= 0) {
    xrFrames++;
    if (xrFrames === 12) { // поза головы уже известна — центрируем меню по взгляду
      recenter();
      menuPanel.redraw();
    }
  }

  updateGame(dt);
  updatePointers(dt);
  updateTargets(dt);
  updateParticles(dt);
  updateWaves(dt);
  updatePopups(dt);
  updateHud(dt);
  updateEnv();
  renderer.render(scene, camera);
});

// ============================================================ ввод на десктопе
renderer.domElement.addEventListener('pointermove', (e) => {
  mouse.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  mouse.inside = true;
});
renderer.domElement.addEventListener('pointerleave', () => { mouse.inside = false; });
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (renderer.xr.isPresenting) return;
  sfx.unlock();
  mouse.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  mouse.inside = true;
  camera.updateMatrixWorld(true);
  rcMouse.setFromCamera(mouse.ndc, camera);
  fire(rcMouse, null);
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' || (e.code === 'Space' && (state === 'menu' || state === 'results'))) {
    e.preventDefault();
    if (state !== 'countdown') startCountdown();
  } else if (e.code === 'Escape' && state !== 'menu') showMenu();
});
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
  if (state === 'playing' || state === 'countdown' || state === 'ending') showMenu();
  else { recenter(); menuPanel.redraw(); resultPanel.redraw(); }
});
renderer.xr.addEventListener('sessionend', () => {
  document.body.classList.remove('in-vr');
  xrFrames = -1;
  camera.position.set(0, EYE_DEFAULT, 0);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  for (const c of controllers) { c.userData.reticle.visible = false; c.visible = false; c.userData.connected = false; }
  if (state === 'playing' || state === 'countdown' || state === 'ending') showMenu();
  else { recenter(); menuPanel.redraw(); resultPanel.redraw(); }
});

const vrSlot = document.getElementById('vr-slot');
const vrNote = document.getElementById('vr-note');
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    if (ok) {
      const btn = VRButton.createButton(renderer);
      vrSlot.appendChild(btn);
      // русские подписи вместо английских
      const tr = () => {
        const m = { 'ENTER VR': 'ВОЙТИ В VR', 'EXIT VR': 'ВЫЙТИ ИЗ VR' };
        if (m[btn.textContent]) btn.textContent = m[btn.textContent];
      };
      new MutationObserver(tr).observe(btn, { childList: true, characterData: true, subtree: true });
      tr();
      vrNote.textContent = 'Режим VR доступен. Без шлема — играйте мышью.';
    } else vrNote.textContent = 'VR-режим на этом устройстве недоступен — играйте мышью.';
  }).catch(() => { vrNote.textContent = 'VR-режим недоступен — играйте мышью.'; });
} else {
  vrNote.textContent = 'WebXR недоступен (нужен HTTPS и браузер шлема) — играйте мышью.';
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
  fire: (rc, c) => fire(rc, c),
  startCountdown,
};
