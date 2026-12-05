// Table geometry for "Neon Nebula". Logical table space is 600 x 1100.
// The view adds an 80px HUD band above the table (VH = 1180, TY = 80).

export const VW = 600;
export const VH = 1180;
export const TY = 80;

export const COLORS = {
  bg: '#05010f',
  mag: '#ff2bd6',
  cyan: '#00f0ff',
  lime: '#a6ff00',
  amber: '#ffb800',
  violet: '#8a5cff',
  white: '#ffffff',
};
const C = COLORS;

function ellipseArc(cx, cy, rx, ry, a0, a1, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}

export function buildTable() {
  const walls = []; // physics segments (capsules)
  const paths = []; // render polylines

  const add = (pts, o = {}) => {
    const color = o.color ?? C.violet;
    const r = o.r ?? 3;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[i + 1];
      const w = { ax, ay, bx, by, r, e: o.e ?? 0.45, kind: o.kind ?? 'wall', ref: o.ref };
      if (o.oneWay) {
        // collide only from the left-hand side of a->b
        const nx = -(by - ay), ny = bx - ax, l = Math.hypot(nx, ny);
        w.oneWay = true; w.nx = nx / l; w.ny = ny / l;
      }
      walls.push(w);
    }
    if (!o.hidden) paths.push({ pts, color, w: o.lw ?? 3, kind: o.kind ?? 'wall' });
  };

  // Outer shell with an elliptical top
  const arc = ellipseArc(300, 230, 280, 200, Math.PI, 2 * Math.PI, 56);
  const outline = [[20, 1100], ...arc, [580, 1100]];
  add([[20, 1120], ...arc, [580, 1120]], { color: C.violet, r: 4, lw: 4 });

  // Plunger lane wall and one-way gate at its top
  add([[540, 1120], [540, 290]], { color: C.violet, r: 3 });
  add([[582, 236], [534, 290]], { color: C.cyan, oneWay: true, kind: 'gate', r: 3, lw: 2.5 });

  // Orbit inner walls
  add([[75, 480], [75, 260]], { color: C.amber, r: 4 });
  add([[485, 480], [485, 260]], { color: C.amber, r: 4 });

  // Orbit exit deflectors
  add([[20, 540], [62, 590]], { color: C.amber, e: 0.55 });
  add([[540, 540], [498, 590]], { color: C.amber, e: 0.55 });
  // filler between mini flipper pivot and lane wall
  add([[540, 606], [516, 633]], { color: C.amber, e: 0.4 });

  // Inlane / outlane guides
  add([[65, 690], [65, 840], [180, 980]], { color: C.cyan });
  add([[495, 690], [495, 840], [380, 980]], { color: C.cyan });

  // Top rollover lane posts
  for (const x of [190, 250, 310, 370]) add([[x, 95], [x, 145]], { color: C.lime, r: 4 });

  // Slingshots (drawn separately; physics only here)
  const slings = [
    // lower edge B->C runs parallel to the inlane guide, 38px clear of it
    { a: [106, 740], b: [106, 830], c: [163, 900], flashAt: -9 },
    { a: [454, 740], b: [454, 830], c: [397, 900], flashAt: -9 },
  ];
  slings.forEach((s, i) => {
    add([s.a, s.b, s.c], { hidden: true, e: 0.4 });
    add([s.a, s.c], { hidden: true, kind: 'sling', ref: i, e: 0.5 });
  });

  // N-E-O-N stand-up targets
  const targets = [190, 250, 310, 370].map((x, i) => ({
    x, y: 245, w: 24, letter: 'NEON'[i], lit: false, flashAt: -9,
  }));
  targets.forEach((t, i) =>
    // slightly peaked so a ball can't balance on top
    add([[t.x - t.w / 2, t.y + 3], [t.x, t.y - 3], [t.x + t.w / 2, t.y + 3]], { hidden: true, kind: 'target', ref: i, r: 5, e: 0.35 }),
  );

  const bumpers = [
    { x: 205, y: 370, r: 27, flashAt: -9 },
    { x: 355, y: 370, r: 27, flashAt: -9 },
    { x: 280, y: 460, r: 27, flashAt: -9 },
  ];

  const rollovers = [220, 280, 340].map((x) => ({ x, y: 120, lit: false }));

  const sensors = [
    ...rollovers.map((r, i) => ({ type: 'rollover', ref: i, x: r.x, y: r.y, r: 13, inside: false })),
    { type: 'orbit', side: 'L', x: 47, y: 400, r: 20, inside: false },
    { type: 'orbit', side: 'R', x: 512, y: 400, r: 20, inside: false },
    { type: 'spinner', x: 47, y: 320, r: 20, inside: false },
  ];

  const spinner = { x: 47, y: 320, angle: 0, spin: 0, acc: 0 };

  const flippers = [
    { side: 'L', x: 185, y: 990, len: 78, r1: 12, r2: 6, rest: 0.52, up: -0.52 },
    { side: 'R', x: 375, y: 990, len: 78, r1: 12, r2: 6, rest: Math.PI - 0.52, up: Math.PI + 0.52 },
    { side: 'R', x: 510, y: 640, len: 52, r1: 9, r2: 5, rest: Math.PI - 0.45, up: Math.PI + 0.4, mini: true },
  ];

  const plunger = { x: 560, restY: 1060, travel: 42, x0: 542, x1: 578 };

  return { walls, paths, outline, slings, targets, bumpers, rollovers, sensors, spinner, flippers, plunger };
}
