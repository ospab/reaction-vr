import * as THREE from 'three';

// Патроны с настоящими размерами (мм): тела вращения по профилю гильзы и пули,
// латунь и медная оболочка с отражениями. Ось патрона — +Y, середина патрона в начале координат.
// neck: [начало ската, конец ската, радиус дульца] — для «бутылочных» гильз.

const CALIBRES = {
  '50ae': { rim: 6.5, groove: 5.7, base: 6.86, mouth: 6.65, caseLen: 32.6, bullet: 6.35, length: 40.9, meplat: 3.1 },
  '9x19': { rim: 4.98, groove: 4.4, base: 4.96, mouth: 4.8, caseLen: 19.15, bullet: 4.5, length: 29.7, meplat: 1.2 },
  '44mag': { rim: 6.55, groove: 5.9, base: 5.8, mouth: 5.75, caseLen: 32.6, bullet: 5.45, length: 41, meplat: 3.6 },
  '57x28': { rim: 3.9, groove: 3.4, base: 3.98, mouth: 3.15, caseLen: 28.8, bullet: 2.85, length: 40.5, meplat: 0.3, neck: [21, 24] },
  '556': { rim: 4.8, groove: 4.2, base: 4.8, mouth: 3.2, caseLen: 44.7, bullet: 2.85, length: 57.4, meplat: 0.3, neck: [36, 39.5] },
};

const brass = new THREE.MeshStandardMaterial({ color: 0xd2a94f, metalness: 0.95, roughness: 0.28 });
const copper = new THREE.MeshStandardMaterial({ color: 0xb8713f, metalness: 0.9, roughness: 0.33 });
const primer = new THREE.MeshStandardMaterial({ color: 0xc4c2b8, metalness: 0.95, roughness: 0.35 });
const soot = new THREE.MeshStandardMaterial({ color: 0x241c12, metalness: 0.4, roughness: 0.8, side: THREE.DoubleSide });

/** Карта окружения для металла: светлый «потолок», тёплые стены тира и лампы. */
export function useReflections(renderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x4a3a2c);
  const panel = (color, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  panel(0xfff2d8, 5, 5, 0, 6, 0);
  panel(0xd9c9a5, 12, 3, 0, 1, -6);
  panel(0xd9c9a5, 12, 3, 0, 1, 6);
  panel(0xffe7b0, 1.5, 4, -6, 2, 0);
  panel(0x2f5f52, 4, 4, 6, 0, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();
  for (const m of [brass, copper, primer, soot]) m.envMap = map;
}

const cache = new Map();
const lathe = (points) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r / 1000, y / 1000)), 20);
const disc = (r, y, up) => new THREE.CircleGeometry(r / 1000, 18).rotateX(up ? -Math.PI / 2 : Math.PI / 2).translate(0, y / 1000, 0);

function geometries(name) {
  if (cache.has(name)) return cache.get(name);
  const c = CALIBRES[name];
  const half = c.length / 2;
  const at = (list) => list.map(([r, y]) => [r, y - half]);
  const profile = [[0, 0], [c.rim - 0.4, 0], [c.rim, 0.35], [c.rim, 1.35], [c.groove, 1.65], [c.groove, 2.7], [c.base, 3.5]];
  if (c.neck) profile.push([c.base - 0.2, c.neck[0]], [c.mouth, c.neck[1]]);
  profile.push([c.mouth, c.caseLen - 0.15], [c.mouth - 0.15, c.caseLen]);
  const nose = c.length - c.caseLen;
  const slug = [[c.bullet, c.caseLen - 2], [c.bullet, c.caseLen + nose * 0.2]];
  for (let i = 1; i <= 6; i++) { // оживальная головная часть
    const k = i / 6;
    slug.push([c.meplat + (c.bullet - c.meplat) * Math.sqrt(1 - k * k), c.caseLen + nose * (0.2 + 0.8 * k)]);
  }
  slug.push([0, c.length]);
  const g = {
    shell: lathe(at(profile)),
    bullet: lathe(at(slug)),
    cap: disc(c.rim * 0.4, -(half + 0.05), false),
    hole: disc(c.mouth - 0.35, c.caseLen - half - 0.2, true),
  };
  cache.set(name, g);
  return g;
}

/** live — патрон с пулей, иначе стреляная гильза. */
export function buildCartridge(name, live) {
  const g = geometries(name);
  const out = new THREE.Group();
  out.add(new THREE.Mesh(g.shell, brass), new THREE.Mesh(g.cap, primer));
  out.add(live ? new THREE.Mesh(g.bullet, copper) : new THREE.Mesh(g.hole, soot));
  return out;
}
