// Particle bursts, floating score popups and screen shake.

export class FX {
  constructor() {
    this.parts = [];
    this.popups = [];
    this.shake = 0;
    this.sx = 0;
    this.sy = 0;
  }

  burst(x, y, color, n = 16, speed = 320) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      const life = 0.25 + Math.random() * 0.35;
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, color, size: 1.5 + Math.random() * 2 });
    }
    if (this.parts.length > 600) this.parts.splice(0, this.parts.length - 600);
  }

  popup(x, y, text, color) {
    this.popups.push({ x, y, text, color, life: 0.9 });
  }

  kick(amount) { this.shake = Math.max(this.shake, amount); }

  update(dt) {
    for (const p of this.parts) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 1 - 3 * dt; p.vy = p.vy * (1 - 3 * dt) + 400 * dt;
      p.life -= dt;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    for (const t of this.popups) { t.y -= 50 * dt; t.life -= dt; }
    this.popups = this.popups.filter((t) => t.life > 0);
    this.shake = Math.max(0, this.shake - dt * 40);
    this.sx = (Math.random() * 2 - 1) * this.shake;
    this.sy = (Math.random() * 2 - 1) * this.shake;
  }

  draw(c) {
    c.lineCap = 'round';
    for (const p of this.parts) {
      const k = p.life / p.max;
      c.globalAlpha = k;
      c.strokeStyle = p.color;
      c.lineWidth = p.size;
      c.beginPath();
      c.moveTo(p.x, p.y);
      c.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
}
