import * as THREE from 'three';

export const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export function rrect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export function txt(c, s, x, y, size, color, align = 'center', weight = '700') {
  c.font = `${weight} ${size}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.fillText(s, x, y);
}

export function drawButton(c, b, hover) {
  c.save();
  const size = b.font || Math.round(b.h * 0.55);
  c.fillStyle = 'rgba(0,0,0,0.45)';
  c.fillRect(b.x + 8, b.y + 8, b.w, b.h);
  // b.toggle: переключатель — выбранный залит горчичным, невыбранный бумажный
  let fill = b.toggle ? (b.selected ? '#e8a920' : '#f1e6cf') : '#e8a920';
  let ink = '#231f20';
  if (hover) { fill = b.toggle && !b.selected ? '#e3d3a8' : '#d6402f'; if (fill === '#d6402f') ink = '#f1e6cf'; }
  c.fillStyle = fill;
  c.fillRect(b.x, b.y, b.w, b.h);
  c.lineWidth = 6;
  c.strokeStyle = '#231f20';
  c.strokeRect(b.x, b.y, b.w, b.h);
  txt(c, b.label, b.x + b.w / 2, b.y + b.h / 2 + 3, size, ink, 'center', '900');
  c.restore();
}

export function drawBackground(c, W, H, border = '#231f20') {
  c.fillStyle = 'rgba(0,0,0,0.45)';           // жёсткая смещённая тень, как у бумажной карточки
  c.fillRect(22, 22, W - 18, H - 18);
  c.fillStyle = '#f1e6cf';
  c.fillRect(4, 4, W - 22, H - 22);
  c.lineWidth = 8;
  c.strokeStyle = border;
  c.strokeRect(8, 8, W - 30, H - 30);
}

/**
 * Плоская панель с текстурой из canvas. Кнопки — прямоугольники в пикселях canvas,
 * попадание определяется по UV-координатам луча.
 */
export class Panel {
  constructor(w, h, ppm, draw) {
    this.w = w;
    this.h = h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(w * ppm);
    this.canvas.height = Math.round(h * ppm);
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, toneMapped: false, depthWrite: false })
    );
    this.buttons = [];
    this.hoverId = null;
    this.draw = draw;
    this.redraw();
  }

  get W() { return this.canvas.width; }
  get H() { return this.canvas.height; }

  redraw() {
    this.buttons = [];
    this.ctx.clearRect(0, 0, this.W, this.H);
    this.draw(this.ctx, this);
    this.tex.needsUpdate = true;
  }

  setHover(id) {
    if (id !== this.hoverId) {
      this.hoverId = id;
      this.redraw();
    }
  }

  /** Возвращает {button|null, point, distance} или null, если луч не попал в панель. */
  pick(raycaster) {
    if (!this.mesh.visible) return null;
    const hit = raycaster.intersectObject(this.mesh, false)[0];
    if (!hit || !hit.uv) return null;
    const x = hit.uv.x * this.W;
    const y = (1 - hit.uv.y) * this.H;
    const pad = 14; // небольшой допуск — удобнее целиться в VR
    const button = this.buttons.find(
      (b) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad
    ) || null;
    return { button, point: hit.point, distance: hit.distance };
  }

  dispose() {
    this.tex.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
