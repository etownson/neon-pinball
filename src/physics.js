// Minimal 2D collision helpers. All functions resolve penetration and
// reflect the ball's velocity, returning hit info (normal, normal speed) or null.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function resolve(ball, nx, ny, pen, e, svx = 0, svy = 0) {
  ball.x += nx * pen;
  ball.y += ny * pen;
  const vn = (ball.vx - svx) * nx + (ball.vy - svy) * ny;
  if (vn < 0) {
    ball.vx -= (1 + e) * vn * nx;
    ball.vy -= (1 + e) * vn * ny;
  }
  return vn;
}

// Ball vs capsule (segment a-b with radius rad)
export function collideCapsule(ball, ax, ay, bx, by, rad, e) {
  const abx = bx - ax, aby = by - ay;
  const len2 = abx * abx + aby * aby || 1;
  const t = clamp(((ball.x - ax) * abx + (ball.y - ay) * aby) / len2, 0, 1);
  const qx = ax + abx * t, qy = ay + aby * t;
  const dx = ball.x - qx, dy = ball.y - qy;
  const R = ball.r + rad;
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return null;
  let d = Math.sqrt(d2), nx, ny;
  if (d < 1e-6) {
    nx = -aby; ny = abx;
    const l = Math.hypot(nx, ny) || 1;
    nx /= l; ny /= l; d = 0;
  } else { nx = dx / d; ny = dy / d; }
  const vn = resolve(ball, nx, ny, R - d, e);
  return { nx, ny, vn, t };
}

// Ball vs static circle
export function collideCircle(ball, cx, cy, cr, e) {
  const dx = ball.x - cx, dy = ball.y - cy;
  const R = ball.r + cr;
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return null;
  const d = Math.sqrt(d2) || 1e-6;
  const nx = dx / d, ny = dy / d;
  const vn = resolve(ball, nx, ny, R - d, e);
  return { nx, ny, vn };
}

// Ball vs rotating tapered flipper. Surface velocity = omega x r.
export function collideFlipper(ball, f, e) {
  const ca = Math.cos(f.angle), sa = Math.sin(f.angle);
  const abx = ca * f.len, aby = sa * f.len;
  const t = clamp(((ball.x - f.x) * abx + (ball.y - f.y) * aby) / (f.len * f.len), 0, 1);
  const qx = f.x + abx * t, qy = f.y + aby * t;
  const rad = f.r1 + (f.r2 - f.r1) * t;
  const dx = ball.x - qx, dy = ball.y - qy;
  const R = ball.r + rad;
  const d2 = dx * dx + dy * dy;
  if (d2 >= R * R) return null;
  let d = Math.sqrt(d2), nx, ny;
  if (d < 1e-6) { nx = -sa; ny = ca; d = 0; } else { nx = dx / d; ny = dy / d; }
  const svx = -f.omega * (qy - f.y);
  const svy = f.omega * (qx - f.x);
  const vn = resolve(ball, nx, ny, R - d, e, svx, svy);
  return { nx, ny, vn, t };
}
