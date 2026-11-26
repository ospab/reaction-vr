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
  c.shadowColor = hover ? '#7dffb0' : '#19e3ff';
  c.shadowBlur = hover ? 40 : 18;
  const g = c.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
  if (hover) { g.addColorStop(0, '#5dffa0'); g.addColorStop(1, '#10b86a'); }
  else { g.addColorStop(0, '#2fd0ff'); g.addColorStop(1, '#1368e8'); }
  c.fillStyle = g;
  rrect(c, b.x, b.y, b.w, b.h, 26);
  c.fill();
  c.shadowBlur = 0;
  c.lineWidth = 4;
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  rrect(c, b.x, b.y, b.w, b.h, 26);
  c.stroke();
  txt(c, b.label, b.x + b.w / 2, b.y + b.h / 2 + 3, 56, '#fff');
  c.restore();
}

export function drawBackground(c, W, H, accent = '#19e3ff') {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(10,14,48,0.93)');
  g.addColorStop(1, 'rgba(32,10,62,0.93)');
  c.fillStyle = g;
  rrect(c, 6, 6, W - 12, H - 12, 40);
  c.fill();
  c.save();
  c.shadowColor = accent;
  c.shadowBlur = 24;
  c.lineWidth = 5;
  c.strokeStyle = accent;
  rrect(c, 6, 6, W - 12, H - 12, 40);
  c.stroke();
  c.restore();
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
