import * as THREE from 'three';
import { VRButton } from '../vendor/VRButton.js';
import { Sfx } from './audio.js';
import { Panel, rrect, txt, drawButton, drawBackground, FONT } from './panel.js';

// ============================================================ настройки
const GAME_TIME = 30;       // секунд игры
const COUNTDOWN = 3;        // секунд обратного отсчёта
const EYE_DEFAULT = 1.6;    // высота глаз на десктопе
const BEST_KEY = 'reaction-vr-best';

const COL = { good: 0x19e3ff, gold: 0xffc933, bomb: 0xff2e4d };
const CSS = { good: '#19e3ff', gold: '#ffc933', bomb: '#ff4d6a', white: '#ffffff', dim: '#9fb0d8' };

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
scene.background = new THREE.Color(0x04050e);
scene.fog = new THREE.FogExp2(0x04050e, 0.028);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 120);
camera.position.set(0, EYE_DEFAULT, 0);

scene.add(new THREE.HemisphereLight(0x9bb4ff, 0x14122a, 0.9));
const key = new THREE.DirectionalLight(0xffffff, 0.9);
key.position.set(1.5, 4, 3);
scene.add(key);

// Всё интерактивное (панели, цели) живёт в `content`: при старте группа поворачивается
// по взгляду игрока, чтобы меню и мишени всегда оказывались прямо перед ним.
const content = new THREE.Group();
scene.add(content);

// ---------- окружение (симметричное относительно игрока) ----------
const envPulse = []; // материалы, пульсирующие в такт музыке

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(22, 64),
  new THREE.MeshBasicMaterial({ color: 0x070b20, fog: true })
);
floor.rotation.x = -Math.PI / 2;
floor.renderOrder = -10;
floor.material.depthWrite = false; // пол рисуется первым и не мешает панелям/целям
scene.add(floor);

const grid = new THREE.GridHelper(44, 44, 0x1b6dff, 0x103a7c);
grid.position.y = 0.004;
grid.material.transparent = true;
grid.material.opacity = 0.75;
grid.material.depthWrite = false;
grid.renderOrder = -9;
scene.add(grid);

// кольцо-подсказка «стой здесь»
const standMat = new THREE.MeshBasicMaterial({ color: 0x19e3ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide });
const stand = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.7, 48), standMat);
stand.rotation.x = -Math.PI / 2;
stand.position.y = 0.01;
scene.add(stand);
envPulse.push(standMat);

// колонны по кругу
const pillarGeo = new THREE.BoxGeometry(0.35, 7, 0.35);
for (let i = 0; i < 28; i++) {
  const a = (i / 28) * Math.PI * 2;
  const hue = (i % 2 ? 0.55 : 0.82);
  const col = new THREE.Color().setHSL(hue, 1, 0.55);
  const m = new THREE.MeshStandardMaterial({ color: 0x0b0d22, emissive: col, emissiveIntensity: 0.5, roughness: 0.4 });
  const p = new THREE.Mesh(pillarGeo, m);
  p.position.set(Math.sin(a) * 13, 3.5, Math.cos(a) * 13);
  scene.add(p);
  envPulse.push(m);
}

// неоновые обручи над ареной
for (let i = 0; i < 3; i++) {
  const m = new THREE.MeshBasicMaterial({ color: i === 1 ? 0xff3df0 : 0x19e3ff, transparent: true, opacity: 0.55 });
  const r = new THREE.Mesh(new THREE.TorusGeometry(12.5, 0.05, 6, 96), m);
  r.rotation.x = Math.PI / 2;
  r.position.y = 1.2 + i * 2.6;
  scene.add(r);
  envPulse.push(m);
}

// звёзды
{
  const n = 700;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const e = Math.random() * 1.2 + 0.1;
    const r = 55;
    pos[i * 3] = Math.cos(a) * Math.cos(e) * r;
    pos[i * 3 + 1] = Math.sin(e) * r;
    pos[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfd4ff, size: 0.35, fog: false })));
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
const geoSphere = new THREE.SphereGeometry(1, 24, 16);
const geoOcta = new THREE.OctahedronGeometry(1, 0);
const geoTorus = new THREE.TorusGeometry(1, 0.035, 8, 48);
const geoDecal = new THREE.RingGeometry(0.38, 0.58, 32);
const geoDot = new THREE.CircleGeometry(0.2, 24);

// «колючий» шар для бомбы: вершины икосаэдра вытянуты наружу
const geoBomb = (() => {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const base = new THREE.IcosahedronGeometry(1, 0).attributes.position;
  const corners = [];
  for (let i = 0; i < base.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(base, i).normalize();
    if (!corners.some((c) => c.distanceTo(v) < 1e-3)) corners.push(v);
  }
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    if (corners.some((c) => c.distanceTo(n) < 1e-3)) v.multiplyScalar(1.55);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
})();

const matGood = new THREE.MeshStandardMaterial({ color: 0x0a7f9c, emissive: COL.good, emissiveIntensity: 0.85, roughness: 0.35, metalness: 0.1 });
const matGold = new THREE.MeshStandardMaterial({ color: 0xb8860b, emissive: 0xffb300, emissiveIntensity: 1.1, roughness: 0.25, metalness: 0.6 });
const matBomb = new THREE.MeshStandardMaterial({ color: 0x2a0008, emissive: 0xff1744, emissiveIntensity: 0.8, roughness: 0.5, flatShading: true });
const matWhite = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
const ringMats = {
  good: new THREE.MeshBasicMaterial({ color: COL.good, transparent: true, opacity: 0.85 }),
  gold: new THREE.MeshBasicMaterial({ color: COL.gold, transparent: true, opacity: 0.9 }),
  bomb: new THREE.MeshBasicMaterial({ color: COL.bomb, transparent: true, opacity: 0.85 }),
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
    this.hover = false;
    this.hs = 1; // плавный масштаб при наведении
    this.localPos = new THREE.Vector3();
    this.worldPos = new THREE.Vector3();

    this.group = new THREE.Group();
    if (type === 'good') {
      this.core = new THREE.Mesh(geoSphere, matGood);
      const d = new THREE.Mesh(geoDecal, matWhite); d.position.z = 1.005;
      const dot = new THREE.Mesh(geoDot, matWhite); dot.position.z = 1.005;
      this.group.add(this.core, d, dot);
    } else if (type === 'gold') {
      this.core = new THREE.Mesh(geoOcta, matGold);
      this.core.scale.set(1.15, 1.45, 1.15);
      this.group.add(this.core);
    } else {
      this.core = new THREE.Mesh(geoBomb, matBomb);
      this.core.scale.setScalar(0.8);
      this.group.add(this.core);
    }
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
    if (withBurst) burst(t.worldPos, COL[t.type], 10, 1.2);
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

    t.hs += ((t.hover ? 1.18 : 1) - t.hs) * Math.min(1, dt * 18);
    const pop = easeOutBack(clamp(age / 0.18, 0, 1));
    const pulse = 1 + (t.type === 'gold' ? 0.06 * Math.sin(clockT * 10) : 0);
    t.group.scale.setScalar(t.radius * pop * t.hs * pulse);

    // кольцо-таймер: сжимается к цели — видно, сколько осталось времени
    t.ring.scale.setScalar(lerp(2.4, 1.3, clamp(p, 0, 1)));
    t.core.rotation.y += dt * (t.type === 'good' ? 0.8 : 2.2);
    if (t.type === 'bomb') t.core.rotation.x += dt * 1.6;
  }
}

// ============================================================ эффекты
// --- частицы (один Points-объект, кольцевой буфер) ---
const P_N = 700;
const pPos = new Float32Array(P_N * 3);
const pCol = new Float32Array(P_N * 3);
const pVel = new Float32Array(P_N * 3);
const pLife = new Float32Array(P_N);
const pMax = new Float32Array(P_N);
const pBase = new Float32Array(P_N * 3);
let pHead = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.4, 'rgba(255,255,255,0.8)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const particles = new THREE.Points(
  pGeo,
  new THREE.PointsMaterial({ size: 0.09, map: dotTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
);
particles.frustumCulled = false;
scene.add(particles);
const tmpC = new THREE.Color();

function burst(worldPos, hex, count = 24, speed = 2) {
  tmpC.set(hex);
  for (let n = 0; n < count; n++) {
    const i = pHead; pHead = (pHead + 1) % P_N;
    pPos[i * 3] = worldPos.x; pPos[i * 3 + 1] = worldPos.y; pPos[i * 3 + 2] = worldPos.z;
    const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), s = speed * (0.4 + Math.random() * 0.9);
    pVel[i * 3] = Math.sin(ph) * Math.cos(th) * s;
    pVel[i * 3 + 1] = Math.cos(ph) * s;
    pVel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * s;
    pBase[i * 3] = tmpC.r; pBase[i * 3 + 1] = tmpC.g; pBase[i * 3 + 2] = tmpC.b;
    pMax[i] = pLife[i] = 0.45 + Math.random() * 0.4;
  }
}

function updateParticles(dt) {
  for (let i = 0; i < P_N; i++) {
    if (pLife[i] <= 0) { pCol[i * 3] = pCol[i * 3 + 1] = pCol[i * 3 + 2] = 0; continue; }
    pLife[i] -= dt;
    pVel[i * 3 + 1] -= 2.2 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    const k = clamp(pLife[i] / pMax[i], 0, 1);
    pCol[i * 3] = pBase[i * 3] * k; pCol[i * 3 + 1] = pBase[i * 3 + 1] * k; pCol[i * 3 + 2] = pBase[i * 3 + 2] * k;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}

// --- расширяющаяся ударная волна ---
const geoWave = new THREE.RingGeometry(0.8, 1, 40);
const waves = [];
function shockwave(worldPos, hex) {
  const m = new THREE.Mesh(geoWave, new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.position.copy(worldPos);
  m.lookAt(camera.position.x, worldPos.y, camera.position.z);
  m.scale.setScalar(0.1);
  scene.add(m);
  waves.push({ m, t: 0 });
}
function updateWaves(dt) {
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i];
    w.t += dt;
    const k = w.t / 0.4;
    if (k >= 1) { scene.remove(w.m); w.m.material.dispose(); waves.splice(i, 1); continue; }
    w.m.scale.setScalar(0.1 + k * 0.5);
    w.m.material.opacity = 0.9 * (1 - k);
  }
}

// --- всплывающий текст ---
const popups = [];
function popup(localPos, text, color = CSS.white, size = 0.28) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.font = `800 96px ${FONT}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 14; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.lineJoin = 'round';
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
  flashEl.style.background = `radial-gradient(ellipse at center, transparent 40%, ${color} 130%)`;
  flashEl.style.transition = 'none';
  flashEl.style.opacity = '0.9';
  requestAnimationFrame(() => { flashEl.style.transition = 'opacity .45s'; flashEl.style.opacity = '0'; });
  game.flash = 1;
}

// ============================================================ UI-панели
const menuPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W, H = P.H;
  drawBackground(c, W, H);
  const g = c.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
  g.addColorStop(0, '#19e3ff'); g.addColorStop(1, '#ff5cf4');
  txt(c, 'ТЕСТ НА РЕАКЦИЮ', W / 2, 100, 78, g);
  txt(c, `${GAME_TIME} секунд · чем быстрее реакция, тем больше очков`, W / 2, 160, 30, CSS.dim, 'center', '500');

  const rows = [
    [CSS.good, 'ЦЕЛИ', '+100 и бонус за скорость'],
    [CSS.gold, 'ЗОЛОТЫЕ', '+300 · появляются редко'],
    [CSS.bomb, 'БОМБЫ', '−150 · не трогай!'],
  ];
  rows.forEach(([col, a, b], i) => {
    const y = 245 + i * 66;
    c.save(); c.shadowColor = col; c.shadowBlur = 20; c.fillStyle = col;
    c.beginPath();
    if (i === 1) { c.moveTo(150, y - 22); c.lineTo(172, y); c.lineTo(150, y + 22); c.lineTo(128, y); }
    else if (i === 2) { for (let k = 0; k < 16; k++) { const r = k % 2 ? 14 : 24, an = k / 16 * Math.PI * 2; c.lineTo(150 + Math.cos(an) * r, y + Math.sin(an) * r); } }
    else c.arc(150, y, 21, 0, Math.PI * 2);
    c.fill(); c.restore();
    txt(c, a, 215, y, 40, col, 'left', '800');
    c.font = `800 40px ${FONT}`;
    const w = c.measureText(a).width;
    txt(c, b, 215 + w + 24, y, 36, CSS.white, 'left', '500');
  });

  txt(c, 'Промах −10 · пропущенная цель −20 · серия попаданий даёт множитель до ×3', W / 2, 455, 27, CSS.dim, 'center', '500');
  txt(c, renderer.xr.isPresenting
    ? 'Целься лучом контроллера, курок — выстрел'
    : 'Наведи мышь на цель и нажми левую кнопку', W / 2, 505, 34, CSS.white, 'center', '600');

  const b = { id: 'start', x: W / 2 - 220, y: 550, w: 440, h: 110, label: 'СТАРТ', onClick: startCountdown };
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === 'start');

  txt(c, `Рекорд: ${game.best}   ·   Стойте или сидите на месте — камера не двигается`, W / 2, 722, 25, CSS.dim, 'center', '500');
});

const resultPanel = new Panel(2.4, 1.5, 512, (c, P) => {
  const W = P.W, H = P.H;
  drawBackground(c, W, H, game.newRecord ? '#ffc933' : '#19e3ff');
  txt(c, 'ВРЕМЯ ВЫШЛО', W / 2, 82, 60, CSS.white);
  const rating = ratingOf(game.score);
  txt(c, rating, W / 2, 138, 40, CSS.gold, 'center', '800');
  txt(c, 'ОЧКИ', W / 2, 200, 26, CSS.dim, 'center', '600');
  c.save(); c.shadowColor = CSS.good; c.shadowBlur = 30;
  txt(c, String(game.score), W / 2, 275, 130, CSS.good, 'center', '800');
  c.restore();
  txt(c, game.newRecord ? '★ НОВЫЙ РЕКОРД! ★' : `Рекорд: ${game.best}`, W / 2, 352, 34, game.newRecord ? CSS.gold : CSS.dim, 'center', '800');

  const acc = stats.shots ? Math.round((stats.hits / stats.shots) * 100) : 0;
  const avg = stats.hits ? Math.round((stats.rtSum / stats.hits) * 1000) : 0;
  const cells = [
    [`${stats.hits}`, 'попаданий'], [`${acc}%`, 'точность'], [stats.hits ? `${avg} мс` : '—', 'ср. реакция'],
    [`${stats.maxCombo}`, 'лучшая серия'], [`${stats.bombs}`, 'бомб задето'], [`${stats.expired}`, 'пропущено'],
  ];
  cells.forEach(([v, l], i) => {
    const x = W * (0.2 + 0.3 * (i % 3)), y = 425 + Math.floor(i / 3) * 90;
    txt(c, v, x, y, 46, CSS.white, 'center', '800');
    txt(c, l, x, y + 38, 22, CSS.dim, 'center', '500');
  });

  const b = { id: 'restart', x: W / 2 - 220, y: 600, w: 440, h: 110, label: 'РЕСТАРТ', onClick: startCountdown };
  P.buttons.push(b);
  drawButton(c, b, P.hoverId === 'restart');
});

const hudPanel = new Panel(2.2, 0.55, 512, (c, P) => {
  const W = P.W, H = P.H;
  const danger = game.timeLeft <= 5 && state === 'playing';
  const border = game.flash > 0.01 ? '#ff4d6a' : danger ? '#ff4d6a' : '#19e3ff';
  drawBackground(c, W, H, border);
  const secs = Math.max(0, game.timeLeft);
  txt(c, 'ВРЕМЯ', W * 0.14, 70, 24, CSS.dim, 'center', '600');
  txt(c, secs.toFixed(1), W * 0.14, 130, 74, danger ? CSS.bomb : CSS.white, 'center', '800');
  txt(c, 'ОЧКИ', W * 0.5, 70, 24, CSS.dim, 'center', '600');
  txt(c, String(Math.round(game.shownScore)), W * 0.5, 130, 84, CSS.good, 'center', '800');
  const m = multOf(game.combo);
  txt(c, 'СЕРИЯ', W * 0.86, 70, 24, CSS.dim, 'center', '600');
  txt(c, game.combo > 0 ? `${game.combo}  ×${m % 1 ? m.toFixed(1) : m}` : '—', W * 0.86, 130, 60, game.combo >= 5 ? CSS.gold : CSS.white, 'center', '800');
  // полоса времени
  const bw = W - 120, bx = 60, by = H - 38;
  c.fillStyle = 'rgba(255,255,255,0.15)'; rrect(c, bx, by, bw, 14, 7); c.fill();
  const k = clamp(secs / GAME_TIME, 0, 1);
  if (k > 0.01) { c.fillStyle = danger ? '#ff4d6a' : '#19e3ff'; rrect(c, bx, by, Math.max(14, bw * k), 14, 7); c.fill(); }
});

const bigText = { text: '', color: CSS.white };
const bigPanel = new Panel(1.8, 0.9, 400, (c, P) => {
  const s = bigText.text;
  if (!s) return;
  c.save(); c.shadowColor = bigText.color; c.shadowBlur = 40;
  txt(c, s, P.W / 2, P.H / 2, s.length > 2 ? 150 : 300, bigText.color, 'center', '800');
  c.restore();
});
function showBig(text, color = CSS.white) { bigText.text = text; bigText.color = color; bigPanel.mesh.visible = !!text; bigPanel.redraw(); }

for (const p of [menuPanel, resultPanel, hudPanel, bigPanel]) content.add(p.mesh);
hudPanel.mesh.visible = bigPanel.mesh.visible = resultPanel.mesh.visible = false;

function layout() {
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
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0x19e3ff, transparent: true, opacity: 0.55, depthWrite: false }));
  beam.scale.z = 4;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x20254a, emissive: 0x19e3ff, emissiveIntensity: 0.4 }));
  handle.position.z = 0.04;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  c.add(beam, handle, tip);
  c.userData.beam = beam;
  c.visible = false;

  const reticle = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }));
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
    burst(wp, COL.bomb, 40, 3);
    shockwave(wp, COL.bomb);
    popup(lp, '−150', CSS.bomb, 0.34);
    screenFlash('rgba(255,40,70,0.9)');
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

  if (t.type === 'gold') { stats.golds++; sfx.gold(pan); burst(wp, COL.gold, 50, 3.2); shockwave(wp, COL.gold); }
  else { sfx.hit(game.combo - 1, pan); burst(wp, COL.good, 28, 2.2); shockwave(wp, COL.good); }

  popup(lp, `+${pts}`, t.type === 'gold' ? CSS.gold : CSS.white, 0.3);
  if (bonus >= 70) popup(lp.clone().add(new THREE.Vector3(0, -0.28, 0)), 'БЫСТРО!', '#7dffb0', 0.2);

  if (game.combo % 5 === 0) {
    sfx.comboUp(game.combo / 5);
    popup(new THREE.Vector3(0, eyeY + 0.75, -2.9), `СЕРИЯ ×${game.combo}!`, CSS.gold, 0.42);
  }
  haptic(controller, t.type === 'gold' ? 0.9 : 0.55, t.type === 'gold' ? 90 : 40);
}

function onMissShot(rc, controller) {
  addScore(-10);
  game.combo = 0;
  sfx.miss();
  const p = rc.ray.at(3.0, new THREE.Vector3());
  burst(p, 0x8892b8, 6, 0.8);
  const lp = content.worldToLocal(p.clone());
  popup(lp, '−10', '#ff8aa0', 0.2);
  haptic(controller, 0.2, 25);
}

function expireTarget(t) {
  const wp = t.worldPos.clone(), lp = t.localPos.clone();
  removeTarget(t);
  burst(wp, 0x667099, 8, 0.8);
  if (t.type === 'good') {
    stats.expired++;
    addScore(-20);
    game.combo = 0;
    sfx.expire();
    popup(lp, '−20', '#ff8aa0', 0.22);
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
  showBig('ГО!', '#7dffb0');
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
  showBig('ВРЕМЯ!', '#ff4d6a');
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
      showBig(String(n), CSS.good);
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
      u.beam.material.color.setHex(r ? 0x7dffb0 : 0x19e3ff);
      u.beam.material.opacity = r ? 0.9 : 0.5;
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
