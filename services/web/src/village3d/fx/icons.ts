// The picture alphabet: every icon and particle sprite, drawn once into one
// atlas. All pictures share a single style: chunky ink outline, flat colour,
// one soft shade at the lower right and one glint at the upper left.
//
// Each picture is drawn in a 100 x 100 box.
import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from "three";
import type { Icon } from "../types";
import { C, css } from "./palette";

export const ATLAS_GRID = 8;
const ATLAS_ROWS = 10;
const CELL = 256;
const INK_W = 6.4;

type Ctx = CanvasRenderingContext2D;
type Draw = (g: Pen) => void;

class Pen {
  readonly c: Ctx;
  constructor(c: Ctx) { this.c = c; }

  /** Outlined, shaded shape: the workhorse of the style. */
  shape(d: string | Path2D, fill: number, o: { w?: number; shade?: number; dx?: number; dy?: number; ink?: number } = {}) {
    const { c } = this;
    const p = typeof d === "string" ? new Path2D(d) : d;
    const w = o.w ?? INK_W;
    if (w > 0) {
      c.lineWidth = w * 2;
      c.strokeStyle = css(o.ink ?? C.ink);
      c.stroke(p);
    }
    c.save();
    c.clip(p);
    c.fillStyle = css(fill);
    c.fillRect(-50, -50, 200, 200);
    const shade = o.shade ?? 0.16;
    if (shade > 0) {
      // Everything outside a copy of the shape nudged up and left is shaded.
      const inv = new Path2D();
      inv.rect(-100, -100, 300, 300);
      inv.addPath(p, new DOMMatrix([1, 0, 0, 1, o.dx ?? -4.5, o.dy ?? -5]));
      c.fillStyle = css(C.plum, shade * 1.5);
      c.fill(inv, "evenodd");
    }
    c.restore();
  }
  flat(d: string | Path2D, fill: number, a = 1) {
    this.c.fillStyle = css(fill, a);
    this.c.fill(typeof d === "string" ? new Path2D(d) : d);
  }
  line(d: string | Path2D, col: number, w: number, a = 1) {
    this.c.lineWidth = w;
    this.c.strokeStyle = css(col, a);
    this.c.stroke(typeof d === "string" ? new Path2D(d) : d);
  }
  /** Outlined stroke, for things made of thick lines. */
  tube(d: string | Path2D, col: number, w: number, shade = true) {
    const p = typeof d === "string" ? new Path2D(d) : d;
    this.line(p, C.ink, w + INK_W * 2);
    this.line(p, col, w);
    if (shade) {
      this.c.save();
      this.c.translate(-w * 0.14, -w * 0.18);
      this.line(p, C.white, w * 0.26, 0.45);
      this.c.restore();
    }
  }
  glint(x: number, y: number, rx: number, ry: number, rot = -0.6, a = 0.85) {
    this.c.fillStyle = css(C.white, a);
    this.c.beginPath();
    this.c.ellipse(x, y, rx, ry, rot, 0, 7);
    this.c.fill();
  }
  spin(x: number, y: number, deg: number, fn: () => void) {
    this.c.save();
    this.c.translate(x, y);
    this.c.rotate((deg * Math.PI) / 180);
    this.c.translate(-x, -y);
    fn();
    this.c.restore();
  }
  at(x: number, y: number, s: number, fn: () => void) {
    this.c.save();
    this.c.translate(x, y);
    this.c.scale(s, s);
    fn();
    this.c.restore();
  }
}

const circle = (x: number, y: number, r: number, ry = r) => {
  const p = new Path2D();
  p.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
  return p;
};
const box = (x: number, y: number, w: number, h: number, r = 4) => {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  return p;
};
/** Rounded star polygon. */
const star = (cx: number, cy: number, n: number, R: number, r: number, round: number, rot = -90) => {
  const p = new Path2D();
  const pt = (i: number) => {
    const a = ((rot + (i * 180) / n) * Math.PI) / 180;
    const q = i % 2 ? r : R;
    return [cx + Math.cos(a) * q, cy + Math.sin(a) * q] as const;
  };
  const m = [(pt(0)[0] + pt(2 * n - 1)[0]) / 2, (pt(0)[1] + pt(2 * n - 1)[1]) / 2];
  p.moveTo(m[0], m[1]);
  for (let i = 0; i < 2 * n; i++) p.arcTo(...pt(i), ...pt(i + 1), i % 2 ? round * 0.5 : round);
  p.closePath();
  return p;
};

const HEART = "M50 86 C20 65 9 49 9 33 C9 19 20 11 31 11 C40 11 47 16 50 24 C53 16 60 11 69 11 C80 11 91 19 91 33 C91 49 80 65 50 86 Z";
const CLOUD = "M27 58 C14 58 8 49 9 40 C10 31 18 25 26 26 C29 14 40 7 52 9 C63 10 71 17 73 27 C84 26 92 33 92 43 C92 52 85 58 75 58 Z";
const LEAF = "M50 92 C18 74 14 38 50 8 C86 38 82 74 50 92 Z";
const DROP = "M50 8 C62 30 80 44 80 63 A30 29 0 0 1 20 63 C20 44 38 30 50 8 Z";

function face(g: Pen, col: number) {
  g.shape(circle(50, 52, 38), col);
  g.glint(33, 30, 9, 5);
}

const material: Record<"wood" | "reeds" | "stone" | "seeds" | "clay" | "rope", Draw> = {
  wood: (g) => g.spin(50, 50, -24, () => {
    g.shape("M60 26 L68 9 L80 13 L75 32 Z", C.bark);
    g.shape("M26 27 H80 C92 27 96 40 96 51 C96 63 92 75 80 75 H26 Z", C.bark, { dy: -10, dx: 0 });
    g.line("M54 41 H72 M64 53 H86 M50 64 H66", C.barkDark, 4.5);
    g.shape(circle(26, 51, 19, 24), C.woodLight);
    g.line(circle(26, 51, 11, 14.5), C.wood, 4.5);
    g.flat(circle(26, 51, 3.6, 5), C.wood);
  }),
  reeds: (g) => {
    g.shape("M50 94 C40 74 26 62 4 58 C16 74 32 88 46 95 Z", C.leaf);
    g.shape("M50 94 C60 74 74 62 96 58 C84 74 68 88 54 95 Z", C.leaf);
    g.tube("M50 90 V30", C.lime, 5.5, false);
    g.tube("M46 90 C42 74 33 62 23 50", C.lime, 5.5, false);
    g.tube("M54 90 C58 74 67 62 77 50", C.lime, 5.5, false);
    g.shape(box(40, 3, 20, 46, 10), C.clay);
    g.spin(20, 40, -32, () => g.shape(box(11, 18, 18, 38, 9), C.clay));
    g.spin(80, 40, 32, () => g.shape(box(71, 18, 18, 38, 9), C.clay));
    g.glint(46, 17, 2.8, 8, 0, 0.65);
  },
  stone: (g) => {
    g.shape("M14 80 C8 72 10 58 17 49 L30 26 C34 19 42 15 50 16 L66 20 C73 22 77 27 80 33 L91 60 C95 70 91 80 82 82 L26 86 C21 86 17 84 14 80 Z", C.stone, { shade: 0 });
    g.flat("M31 27 C35 20 42 16 50 17 L66 21 L57 41 L36 46 L20 47 Z", C.stoneLight);
    g.flat("M57 41 L66 21 C73 22 77 27 80 33 L91 60 C95 70 91 80 82 82 L64 83 Z", C.stoneDark, 0.75);
    g.line("M36 46 L57 41 L64 82", C.white, 2.6, 0.5);
    g.line("M31 62 L40 58 M38 70 L46 68", C.stoneDark, 4.4);
  },
  seeds: (g) => {
    const seed = (x: number, y: number, r: number, s: number) => {
      g.c.save();
      g.c.translate(x, y); g.c.rotate((r * Math.PI) / 180); g.c.scale(s, s);
      const p = new Path2D("M0 -26 C13 -12 18 2 14 13 C10 22 -10 22 -14 13 C-18 2 -13 -12 0 -26 Z");
      g.shape(p, C.cream, { w: INK_W / s });
      g.line("M0 -17 V13 M-8.5 -4 C-9.5 3 -9.5 8 -7.5 12 M8.5 -4 C9.5 3 9.5 8 7.5 12", C.cattail, 5);
      g.c.restore();
    };
    seed(29, 63, -34, 1.12);
    seed(72, 65, 32, 1.12);
    seed(50, 38, 4, 1.22);
  },
  clay: (g) => {
    g.line("M24 42 C4 40 4 66 22 68 M76 42 C96 40 96 66 78 68", C.ink, 7 + INK_W * 2);
    g.line("M24 42 C4 40 4 66 22 68 M76 42 C96 40 96 66 78 68", C.clay, 7);
    g.shape("M34 22 H66 C66 32 84 38 84 58 C84 76 74 90 66 93 H34 C26 90 16 76 16 58 C16 38 34 32 34 22 Z", C.clay);
    g.line("M19 53 L29 61 L39.5 53 L50 61 L60.5 53 L71 61 L81 53", C.woodLight, 5.5);
    g.shape(box(27, 8, 46, 15, 7), C.clayLight);
    g.glint(31, 42, 4, 7, 0.6);
  },
  rope: (g) => {
    const coil = (y: number) => {
      const p = circle(48, y, 32, 17);
      g.line(p, C.ink, 14 + INK_W * 2);
      g.line(p, C.straw, 14);
      const t = new Path2D();
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const [x, yy] = [48 + Math.cos(a) * 32, y + Math.sin(a) * 17];
        t.moveTo(x - 3.5, yy - 5); t.lineTo(x + 3.5, yy + 5);
      }
      g.line(t, C.bark, 3, 0.75);
    };
    g.tube("M74 66 C86 72 92 80 88 90", C.straw, 11, false);
    coil(65); coil(50); coil(35);
  },
};

const mark: Partial<Record<Icon, Draw>> = {
  heart: (g) => { g.shape(HEART, C.red); g.glint(28, 29, 9, 6, -0.7); },
  idea: (g) => {
    g.line("M50 -1 V5 M9 14 L14 19 M91 14 L86 19 M-1 46 H5 M95 46 H101", C.orange, 6.5);
    g.shape("M50 12 C70 12 82 26 82 42 C82 56 72 61 68 73 H32 C28 61 18 56 18 42 C18 26 30 12 50 12 Z", C.yellow);
    g.line("M42 70 V54 L36 46 M58 70 V54 L64 46 M42 54 H58", C.orange, 4.6);
    g.shape(box(33, 73, 34, 20, 7), C.stoneLight);
    g.line("M35 83 H65", C.stoneDark, 4);
    g.glint(33, 32, 6.5, 9, 0.6);
  },
  question: (g) => {
    const p = "M29 34 C29 19 38 11 51 11 C65 11 74 20 74 32 C74 48 53 47 52 65";
    g.tube(p, C.violet, 16);
    g.shape(circle(52, 87, 9.5), C.violet);
  },
  exclaim: (g) => {
    g.shape("M50 7 C60 7 64 14 63 23 L58 57 C57 65 43 65 42 57 L37 23 C36 14 40 7 50 7 Z", C.red);
    g.shape(circle(50, 84, 10.5), C.red);
    g.glint(44.5, 22, 3.2, 8, 0.1);
  },
  annoyed: (g) => {
    face(g, C.angry);
    g.line("M27 37 L43 46 M73 37 L57 46", C.ink, 7.5);
    g.flat(circle(37, 54, 5), C.ink);
    g.flat(circle(63, 54, 5), C.ink);
    g.line("M35 75 C42 66 58 66 65 75", C.ink, 7);
  },
  sweat: (g) => {
    face(g, C.yellow);
    g.line("M27 41 L40 36 M66 36 L77 43", C.ink, 5.6);
    g.flat(circle(36, 52, 5), C.ink);
    g.flat(circle(63, 52, 5), C.ink);
    g.line("M35 72 C39 66 43 66 47 71 C51 76 56 76 61 70", C.ink, 6);
    g.at(66, 0, 0.4, () => { g.shape(DROP, C.sky, { w: INK_W / 0.4 }); g.glint(38, 62, 6, 11, 0.2); });
  },
  note: (g) => {
    g.shape("M33 22 L84 9 V26 L43 36.5 V74 H33 Z M74 27 H84 V63 H74 Z", C.violet, { shade: 0 });
    g.shape(circle(29, 76, 16, 13), C.violet);
    g.shape(circle(70, 65, 16, 13), C.violet);
    g.flat("M33 22 L84 9 V26 L43 36.5 V70 H33 Z M74 27 H84 V60 H74 Z", C.violet);
    g.glint(23, 71, 5, 3); g.glint(64, 60, 5, 3);
    g.line("M40 25.5 L77 16", C.white, 3.6, 0.5);
  },
  sleep: (g) => {
    const z = (x: number, y: number, s: number, col: number) => {
      g.at(x, y, s, () => {
        const p = new Path2D("M0 0 H34 L4 40 H36");
        g.line(p, C.ink, 13 + (INK_W * 2) / s);
        g.line(p, col, 13);
      });
    };
    z(13, 40, 1.12, C.blue);
    z(62, 28, 0.68, C.blue);
    z(56, 4, 0.38, C.blue);
  },
  hourglass: (g) => {
    g.shape("M27 16 H73 C73 36 60 42 58 50 C60 58 73 64 73 84 H27 C27 64 40 58 42 50 C40 42 27 36 27 16 Z", C.splash, { shade: 0.08 });
    g.flat("M33.5 30 H66.5 C63 39 55 42 53 49 H47 C45 42 37 39 33.5 30 Z", C.orange);
    g.flat("M30 84 C31 74 42 72 50 63 C58 72 69 74 70 84 Z", C.orange);
    g.line("M50 48 V66", C.orange, 4);
    g.shape(box(18, 7, 64, 13, 6), C.wood);
    g.shape(box(18, 80, 64, 13, 6), C.wood);
  },
  check: (g) => g.tube("M17 54 L41 77 L84 25", C.green, 18),
  cross: (g) => g.tube("M24 24 L76 76 M76 24 L24 76", C.red, 18, false),
  chat: (g) => {
    g.shape("M28 13 H72 C86 13 94 22 94 36 V46 C94 60 86 69 72 69 H48 L27 88 C24 90 22 89 22 86 V68 C12 65 6 57 6 46 V36 C6 22 14 13 28 13 Z", C.sky);
    for (const x of [29, 50, 71]) g.flat(circle(x, 41, 6.6), C.white);
  },
  eye: (g) => {
    g.shape("M4 52 C20 24 36 17 50 17 C64 17 80 24 96 52 C80 78 64 85 50 85 C36 85 20 78 4 52 Z", C.white, { dy: 7, dx: 0, shade: 0.12 });
    g.flat(circle(50, 51, 24), C.teal);
    g.flat(circle(50, 51, 13), C.ink);
    g.glint(42, 41, 7, 6, 0, 1);
  },
  star: (g) => { g.shape(star(50, 54, 5, 50, 26, 9), C.gold); g.glint(39, 40, 5, 8, 0.6); },
  sun: (g) => {
    g.shape(star(50, 50, 9, 49, 34, 7), C.orange, { shade: 0 });
    g.shape(circle(50, 50, 25), C.yellow, { w: 0, dx: -4, dy: -4 });
    g.glint(41, 40, 6, 4);
  },
  gift: (g) => {
    g.shape("M50 30 C36 34 18 30 18 17 C18 6 34 4 42 13 C47 18 49 24 50 30 Z", C.gold);
    g.shape("M50 30 C64 34 82 30 82 17 C82 6 66 4 58 13 C53 18 51 24 50 30 Z", C.gold);
    g.shape(box(13, 46, 74, 46, 6), C.red);
    g.flat(box(41, 46, 18, 46, 0), C.gold);
    g.shape(box(7, 28, 86, 20, 6), C.coral);
    g.flat(box(41, 28, 18, 20, 0), C.yellow);
    g.glint(20, 35, 6, 3, 0);
  },
  prize: (g) => {
    g.shape("M27 22 H73 L93 45 L50 90 L7 45 Z", C.teal, { shade: 0 });
    g.flat("M27 22 H73 L66 45 H34 Z", C.splash, 0.85);
    g.flat("M7 45 L27 22 L34 45 Z", C.white, 0.35);
    g.flat("M34 45 H66 L50 90 Z", C.white, 0.28);
    g.flat("M66 45 H93 L50 90 Z", C.navy, 0.28);
    g.line("M9 45 H91 M27 23 L34 45 L50 88 L66 45 L73 23", C.ink, 3.4, 0.55);
    g.flat("M84 2 C85 12 88 15 98 16 C88 17 85 20 84 30 C83 20 80 17 70 16 C80 15 83 12 84 2 Z", C.gold);
  },
  party: (g) => {
    g.shape("M8 92 L31 38 C38 34 66 60 63 69 Z", C.violet);
    g.line("M20 66 L34 80 M27 49 L50 73", C.yellow, 6);
    g.shape("M31 38 C38 30 71 62 63 69 C57 73 27 45 31 38 Z", C.plum, { shade: 0 });
    g.line("M50 40 C44 28 60 26 54 10", C.pink, 6.5);
    g.line("M62 52 C74 58 78 44 92 50", C.sky, 6.5);
    g.flat(star(76, 24, 5, 14, 7, 3), C.gold);
    g.flat(circle(34, 18, 5), C.red); g.flat(circle(92, 72, 5), C.green); g.flat(circle(76, 74, 4.4), C.orange);
    g.flat(box(60, 3, 9, 9, 2), C.teal);
  },
  flag: (g) => {
    g.shape("M27 14 C42 4 54 22 72 13 C78 10 84 12 86 14 V52 C72 60 56 44 42 52 C36 55 31 55 27 53 Z", C.red);
    g.shape(box(18, 8, 11, 86, 5), C.wood);
    g.shape(circle(23.5, 10, 8), C.gold);
  },
};

const nature: Partial<Record<Icon, Draw>> = {
  carrot: (g) => g.spin(50, 50, 38, () => {
    g.shape("M46 32 C34 26 28 14 32 0 C42 4 47 12 49 22 Z", C.green);
    g.shape("M54 32 C66 26 72 14 68 0 C58 4 53 12 51 22 Z", C.green);
    g.shape("M50 30 C43 20 43 6 50 -6 C57 6 57 20 50 30 Z", C.lime);
    g.shape("M50 27 C66 24 75 34 72 48 C69 66 60 86 50 100 C40 86 31 66 28 48 C25 34 34 24 50 27 Z", C.orange);
    g.line("M31 46 H43 M69 60 H56 M37 71 H46", C.clay, 4.8);
    g.glint(37, 37, 3.4, 6, 0.3);
  }),
  sprout: (g) => {
    g.tube("M50 80 C50 66 50 58 50 44", C.lime, 8, false);
    g.shape("M50 48 C30 52 11 42 8 18 C32 14 50 26 50 48 Z", C.green);
    g.shape("M50 42 C50 22 66 8 93 11 C93 35 74 48 50 42 Z", C.lime);
    g.line("M19 25 C30 29 39 36 45 43 M83 19 C71 22 61 29 55 37", C.white, 3.6, 0.55);
    g.shape("M12 88 C16 74 32 70 50 70 C68 70 84 74 88 88 C88 93 84 94 80 94 H20 C16 94 12 93 12 88 Z", C.soil);
  },
  rain: (g) => {
    g.shape(CLOUD, C.stoneLight);
    g.glint(37, 24, 9, 5);
    const d = (x: number, y: number, s: number) => g.at(x, y, s, () => g.shape(DROP, C.blue, { w: INK_W / s, shade: 0.1 }));
    d(12, 64, 0.26); d(37, 70, 0.3); d(65, 64, 0.26);
  },
  tree: (g) => {
    g.shape("M42 62 H58 L62 93 C62 96 38 96 38 93 Z", C.bark);
    g.shape("M50 6 C63 5 72 13 73 23 C86 25 93 36 90 48 C88 60 78 67 67 66 C60 73 40 73 33 66 C22 67 12 60 10 48 C7 36 14 25 27 23 C28 13 37 5 50 6 Z", C.green);
    g.flat(circle(36, 28, 9), C.lime, 0.8);
    g.flat(circle(24, 44, 5.5), C.lime, 0.8);
    g.flat(circle(59, 19, 5), C.lime, 0.8);
    g.flat(circle(62, 46, 5.4), C.red); g.flat(circle(43, 55, 5.4), C.red); g.flat(circle(77, 38, 4.6), C.red);
  },
};

const plank = (g: Pen, x: number, y: number, w: number, h: number, col: number = C.wood, r = 4) => g.shape(box(x, y, w, h, r), col);

const built: Partial<Record<Icon, Draw>> = {
  hammer: (g) => g.spin(50, 50, 40, () => {
    plank(g, 42, 34, 16, 66, C.wood, 7);
    g.shape("M22 10 H70 C78 10 84 14 88 24 C82 22 76 24 74 38 H22 C17 38 15 35 15 31 V17 C15 13 17 10 22 10 Z", C.stone);
    g.line("M24 18 H62", C.white, 5, 0.6);
    g.line("M31 13 V36", C.stoneDark, 4.4);
  }),
  saw: (g) => g.spin(50, 50, -32, () => {
    g.shape("M36 30 L98 41 V58 L92 66 L86 58 L80 66 L74 58 L68 66 L62 58 L56 66 L50 58 L44 66 L36 60 Z", C.stoneLight);
    g.line("M44 39 L90 47", C.white, 4.4, 0.9);
    const h = new Path2D("M4 30 C4 22 12 19 20 20 L42 25 V68 L22 75 C12 77 4 73 4 64 Z");
    g.shape(h, C.orange);
    g.shape(box(14, 35, 14, 25, 7), C.white, { w: 5, shade: 0 });
  }),
  bench: (g) => {
    plank(g, 14, 22, 9, 42, C.bark); plank(g, 77, 22, 9, 42, C.bark);
    plank(g, 6, 20, 88, 12); plank(g, 6, 37, 88, 12);
    plank(g, 15, 66, 11, 26, C.bark); plank(g, 74, 66, 11, 26, C.bark);
    g.shape("M12 57 H88 L97 70 C98 73 96 74 94 74 H6 C4 74 2 73 3 70 Z", C.woodLight);
  },
  shelter: (g) => {
    g.shape("M18 46 H82 V90 H18 Z", C.paper);
    g.shape("M38 92 V68 C38 53 62 53 62 68 V92 Z", C.blue);
    g.flat(circle(55, 76, 2.8), C.yellow);
    g.shape("M50 6 C53 6 55 7 58 10 L95 46 C99 50 96 57 90 57 H10 C4 57 1 50 5 46 L42 10 C45 7 47 6 50 6 Z", C.red);
    g.line("M29 42 H42 M55 30 H64 M60 45 H74 M41 26 H47", C.white, 4.6, 0.45);
  },
  chest: (g) => {
    g.shape("M10 46 C10 24 20 14 34 14 H66 C80 14 90 24 90 46 Z", C.wood);
    g.shape("M10 46 H90 V80 C90 85 87 88 82 88 H18 C13 88 10 85 10 80 Z", C.bark);
    g.flat("M25 17 H36 V46 H25 Z M64 17 H75 V46 H64 Z M25 49 H36 V87 H25 Z M64 49 H75 V87 H64 Z", C.gold);
    g.line("M10 47 H90", C.ink, 6);
    g.shape(box(40, 38, 20, 24, 6), C.gold);
    g.flat(circle(50, 48, 3.6), C.ink); g.line("M50 49 V55", C.ink, 3.6);
  },
  handcart: (g) => {
    g.tube("M66 60 L95 34", C.bark, 7, false);
    g.shape(circle(30, 30, 12), C.stone); g.shape(circle(52, 28, 13), C.orange);
    g.shape("M8 34 H78 L71 66 H18 Z", C.wood);
    g.line("M15 49 H73", C.bark, 4.6);
    g.tube("M66 64 V88", C.bark, 6, false);
    g.shape(circle(35, 72, 20), C.bark);
    g.flat(circle(35, 72, 12.5), C.woodLight);
    g.line("M35 60 V84 M23 72 H47", C.bark, 5);
    g.flat(circle(35, 72, 5), C.ink);
  },
  drying_rack: (g) => {
    g.tube("M16 12 V92 M84 12 V92", C.bark, 7, false);
    g.tube("M6 18 H94", C.wood, 9, false);
    const bunch = (x: number, col: number) => {
      g.shape(`M${x - 5} 30 H${x + 5} C${x + 9} 46 ${x + 14} 62 ${x + 15} 76 L${x + 7} 71 L${x} 80 L${x - 7} 71 L${x - 15} 76 C${x - 14} 62 ${x - 9} 46 ${x - 5} 30 Z`, col);
      g.line(`M${x} 46 V64`, C.white, 4, 0.6);
      g.shape(box(x - 7.5, 25, 15, 10, 4), C.red, { w: 5 });
    };
    bunch(35, C.lime); bunch(66, C.straw);
  },
  garden_bed: (g) => {
    const s = (x: number, y: number, k: number) => g.at(x, y, k, () => {
      const w = INK_W / k;
      g.line("M50 90 V44", C.ink, 8 + w * 2); g.line("M50 90 V44", C.lime, 8);
      g.shape("M50 50 C30 54 11 44 8 20 C32 16 50 28 50 50 Z", C.green, { w });
      g.shape("M50 46 C50 24 66 10 93 13 C93 37 74 50 50 46 Z", C.lime, { w });
    });
    s(1, 13, 0.46); s(53, 13, 0.46); s(22, 3, 0.56);
    g.shape("M12 52 C24 44 76 44 88 52 V66 H12 Z", C.soil, { shade: 0 });
    plank(g, 5, 60, 90, 15); plank(g, 5, 76, 90, 15);
    plank(g, 8, 54, 12, 40, C.bark); plank(g, 80, 54, 12, 40, C.bark);
  },
  ornament: (g) => {
    g.tube("M50 46 V95", C.wood, 7, false);
    const cols = [C.red, C.yellow, C.sky, C.pink];
    for (let i = 0; i < 4; i++) g.spin(50, 41, i * 90 + 8, () => g.shape("M50 41 L50 3 C70 2 83 16 82 32 Z", cols[i]));
    g.shape(circle(50, 41, 7), C.white, { w: 5 });
  },
  footbridge: (g) => {
    g.flat("M2 76 C14 68 24 84 36 76 C48 68 58 84 70 76 C80 70 90 78 98 76 V90 C98 96 94 98 88 98 H12 C6 98 2 96 2 90 Z", C.sky);
    g.line("M12 88 C20 83 26 92 34 87 M58 90 C66 85 72 93 80 88", C.white, 4.4, 0.9);
    g.tube("M16 52 V26 M50 40 V14 M84 52 V26", C.bark, 7, false);
    g.tube("M8 34 C28 14 72 14 92 34", C.wood, 7, false);
    g.shape("M3 64 C24 34 76 34 97 64 V76 C97 79 93 80 90 77 C70 56 30 56 10 77 C7 80 3 79 3 76 Z", C.woodLight);
    g.line("M26 50 L29 61 M50 44 V56 M74 50 L71 61", C.bark, 4.4);
  },
  gate: (g) => {
    g.shape(box(4, 14, 14, 80, 6), C.bark); g.shape(box(82, 14, 14, 80, 6), C.bark);
    plank(g, 14, 42, 72, 11, C.wood); plank(g, 14, 70, 72, 11, C.wood);
    for (const [x, y] of [[25, 32], [43, 25], [61, 32]]) g.shape(`M${x} ${y + 9} L${x + 7} ${y} L${x + 14} ${y + 9} V90 H${x} Z`, C.white);
    g.shape(circle(67, 61, 4.4), C.gold, { w: 4 });
  },
};

export type Sprite =
  | "puff" | "glow" | "ring" | "rays" | "spark" | "star5" | "heartS" | "leafS" | "petal" | "rect" | "dot"
  | "drop" | "crown" | "shard" | "rainbow" | "noteS" | "zed" | "flagQ" | "flagV" | "flagX" | "steam" | "streamer" | "swirl"
  | "lantern" | "bird" | "shaft";

const radial = (g: Pen, stops: [number, number][], r = 48) => {
  const f = g.c.createRadialGradient(50, 50, 0, 50, 50, r);
  for (const [t, a] of stops) f.addColorStop(t, css(C.white, a));
  g.c.fillStyle = f;
  g.c.fillRect(0, 0, 100, 100);
};

// Particle sprites are drawn in white and grey and tinted per particle.
const sprites: Record<Sprite, Draw> = {
  puff: (g) => {
    const p = new Path2D();
    for (const [x, y, r] of [[50, 48, 30], [28, 58, 20], [72, 58, 20], [38, 34, 20], [64, 34, 19], [50, 68, 20]]) { p.moveTo(x + r, y); p.arc(x, y, r, 0, 7); }
    g.flat(p, C.white);
    g.c.save(); g.c.clip(p);
    const q = new Path2D();
    q.rect(-100, -100, 300, 300);
    q.addPath(circle(43, 38, 39));
    g.c.fillStyle = css(C.ink, 0.13); g.c.fill(q, "evenodd");
    g.c.restore();
  },
  steam: (g) => {
    const p = new Path2D();
    for (const [x, y, r] of [[34, 56, 24], [58, 44, 28], [74, 60, 18], [50, 66, 20]]) { p.moveTo(x + r, y); p.arc(x, y, r, 0, 7); }
    g.line(p, C.ink, 8, 0.45);
    g.flat(p, C.white);
    g.line("M44 46 C52 36 66 42 62 52 C59 58 51 55 54 49", C.ink, 4, 0.28);
  },
  glow: (g) => radial(g, [[0, 1], [0.2, 0.62], [0.5, 0.2], [0.8, 0.04], [1, 0]]),
  ring: (g) => radial(g, [[0, 0], [0.66, 0], [0.76, 0.22], [0.82, 1], [0.89, 1], [0.94, 0.2], [1, 0]]),
  rays: (g) => {
    const f = g.c.createRadialGradient(50, 50, 5, 50, 50, 48);
    f.addColorStop(0, css(C.white, 0.85)); f.addColorStop(0.35, css(C.white, 0.5)); f.addColorStop(1, css(C.white, 0));
    g.c.fillStyle = f;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2, w = i % 2 ? 0.075 : 0.13;
      g.c.beginPath(); g.c.moveTo(50, 50);
      g.c.lineTo(50 + Math.cos(a - w) * 50, 50 + Math.sin(a - w) * 50);
      g.c.lineTo(50 + Math.cos(a + w) * 50, 50 + Math.sin(a + w) * 50);
      g.c.fill();
    }
  },
  spark: (g) => g.flat("M50 3 C53 36 64 47 97 50 C64 53 53 64 50 97 C47 64 36 53 3 50 C36 47 47 36 50 3 Z", C.white),
  star5: (g) => { g.shape(star(50, 53, 5, 44, 23, 9), C.white, { w: 0, shade: 0.12 }); },
  heartS: (g) => { g.shape(HEART, C.white, { w: 0, shade: 0.14 }); g.glint(28, 29, 9, 6, -0.7); },
  leafS: (g) => { g.shape(LEAF, C.white, { w: 0, shade: 0, }); g.flat("M50 92 C86 74 82 38 50 8 Z", C.ink, 0.2); g.line("M50 20 V96", C.ink, 4, 0.35); },
  petal: (g) => { g.flat("M50 92 C14 66 18 30 38 14 C44 10 48 14 50 22 C52 14 56 10 62 14 C82 30 86 66 50 92 Z", C.white); g.flat("M50 88 C40 66 42 44 50 30 C58 44 60 66 50 88 Z", C.ink, 0.1); },
  rect: (g) => g.flat(box(22, 12, 56, 76, 6), C.white),
  dot: (g) => g.shape(circle(50, 50, 38), C.white, { w: 0, shade: 0.1 }),
  drop: (g) => { g.shape(DROP, C.white, { w: 0, shade: 0.1 }); g.glint(38, 62, 5, 10, 0.2); },
  crown: (g) => {
    // Beads thrown up in a fan from a low lip of water.
    g.flat("M20 90 C26 78 38 82 50 78 C62 82 74 78 80 90 C70 97 30 97 20 90 Z", C.white, 0.85);
    for (const [x, y, r] of [[12, 50, 8], [32, 28, 9.5], [52, 12, 7.5], [70, 32, 9.5], [89, 54, 7.5], [50, 50, 11]]) g.flat(circle(x, y, r), C.white);
  },
  shard: (g) => { g.shape("M12 60 L52 10 L90 44 L58 90 Z", C.white, { w: 0, shade: 0.2 }); },
  rainbow: (g) => {
    const cols = [C.red, C.orange, C.yellow, C.green, C.sky, C.violet];
    cols.forEach((col, i) => {
      const p = new Path2D();
      p.arc(50, 78, 45 - i * 3.3, Math.PI, 0);
      g.line(p, col, 3.5);
    });
    g.c.globalCompositeOperation = "destination-in";
    const f = g.c.createLinearGradient(0, 80, 0, 46);
    f.addColorStop(0, css(C.white, 0)); f.addColorStop(1, css(C.white, 1));
    g.c.fillStyle = f; g.c.fillRect(-10, -10, 120, 120);
    g.c.globalCompositeOperation = "source-over";
  },
  noteS: (g) => { g.flat("M36 14 L84 4 V22 L46 31 V74 H36 Z", C.white); g.flat(circle(30, 76, 17, 13), C.white); },
  zed: (g) => { const p = new Path2D("M26 24 H74 L28 76 H76"); g.line(p, C.ink, 26, 0.5); g.line(p, C.white, 15); },
  flagQ: (g) => { g.line("M31 34 C31 20 40 13 51 13 C64 13 72 22 72 32 C72 47 52 47 52 63", C.white, 15); g.flat(circle(52, 85, 9.5), C.white); },
  flagV: (g) => g.line("M17 54 L41 77 L84 25", C.white, 18),
  flagX: (g) => g.line("M26 26 L74 74 M74 26 L26 74", C.white, 16),
  streamer: (g) => { g.line("M22 6 C64 14 64 26 42 34 C20 42 26 54 52 60 C78 66 76 80 46 94", C.white, 12); },
  lantern: (g) => {
    // A paper sky lantern in its own pool of light.
    const f = g.c.createRadialGradient(50, 54, 6, 50, 54, 49);
    f.addColorStop(0, css(C.amber, 0.75)); f.addColorStop(0.5, css(C.amber, 0.26)); f.addColorStop(1, css(C.amber, 0));
    g.c.fillStyle = f; g.c.fillRect(0, 0, 100, 104);
    const p = new Path2D("M35 73 C24 56 24 32 38 25 C46 22 54 22 62 25 C76 32 76 56 65 73 Z");
    const h = g.c.createLinearGradient(0, 22, 0, 74);
    h.addColorStop(0, css(C.clayLight)); h.addColorStop(0.55, css(C.amber)); h.addColorStop(1, css(C.lemon));
    g.c.fillStyle = h; g.c.fill(p);
    g.line("M44 24 C38 40 38 58 43 73 M56 24 C62 40 62 58 57 73", C.clay, 1.8, 0.4);
    g.flat(circle(50, 66, 9, 7), C.white, 0.85);
    g.flat(box(36, 71, 28, 5, 2.5), C.clay);
  },
  bird: (g) => {
    g.flat("M50 60 C40 36 22 28 2 34 C20 38 32 50 42 68 Z M50 60 C60 36 78 28 98 34 C80 38 68 50 58 68 Z", C.white);
    g.flat("M50 46 C57 52 58 64 54 72 L58 84 L50 80 L42 84 L46 72 C42 64 43 52 50 46 Z", C.white);
    g.flat("M2 34 C10 31 16 31 22 33 C14 33 9 34 2 34 Z M98 34 C90 31 84 31 78 33 C86 33 91 34 98 34 Z", C.ink, 0.5);
  },
  shaft: (g) => {
    for (const [w, a] of [[34, 0.16], [22, 0.22], [11, 0.4]]) {
      const f = g.c.createLinearGradient(50 - w, 0, 50 + w, 0);
      f.addColorStop(0, css(C.white, 0)); f.addColorStop(0.5, css(C.white, a)); f.addColorStop(1, css(C.white, 0));
      g.c.fillStyle = f; g.c.fillRect(50 - w, 0, w * 2, 100);
    }
    g.c.globalCompositeOperation = "destination-in";
    const f = g.c.createLinearGradient(0, 100, 0, 0);
    f.addColorStop(0, css(C.white, 0)); f.addColorStop(0.08, css(C.white, 1)); f.addColorStop(0.4, css(C.white, 0.7)); f.addColorStop(1, css(C.white, 0));
    g.c.fillStyle = f; g.c.fillRect(-10, -10, 120, 120);
    g.c.globalCompositeOperation = "source-over";
  },
  swirl: (g) => { g.line("M54 50 C54 44 44 44 43 52 C42 64 62 66 66 50 C70 30 42 22 30 40 C16 62 36 88 62 82", C.white, 8.5); },
};

const ICONS = { ...material, ...mark, ...nature, ...built } as Record<Icon, Draw>;
export const ICON_NAMES = Object.keys(ICONS) as Icon[];
const NAMES: string[] = [...ICON_NAMES, ...Object.keys(sprites)];
const INDEX = new Map(NAMES.map((n, i) => [n, i]));

/** Cell number of a picture; an unknown name shows the star. */
export const cell = (name: Icon | Sprite): number => INDEX.get(name) ?? INDEX.get("star")!;

export function drawAtlas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CELL * ATLAS_GRID;
  canvas.height = CELL * ATLAS_ROWS;
  const c = canvas.getContext("2d")!;
  const pen = new Pen(c);
  NAMES.forEach((name, i) => {
    const sprite = name in sprites;
    c.save();
    c.beginPath();
    c.rect((i % ATLAS_GRID) * CELL, Math.floor(i / ATLAS_GRID) * CELL, CELL, CELL);
    c.clip();
    c.translate((i % ATLAS_GRID) * CELL, Math.floor(i / ATLAS_GRID) * CELL);
    const pad = sprite ? 0.05 : 0.12;
    c.scale(CELL / 100, CELL / 100);
    c.translate(pad * 100, pad * 100);
    c.scale(1 - 2 * pad, 1 - 2 * pad);
    c.lineJoin = c.lineCap = "round";
    (sprite ? sprites[name as Sprite] : ICONS[name as Icon])(pen);
    c.restore();
  });
  return canvas;
}

/**
 * The atlas is uploaded premultiplied and without a colour space, so edges
 * filter cleanly; ATLAS_GLSL turns a sample back into linear colour.
 */
export function atlasTexture(): CanvasTexture {
  const t = new CanvasTexture(drawAtlas());
  t.colorSpace = NoColorSpace;
  t.premultiplyAlpha = true;
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 4;
  return t;
}

export const ATLAS_GLSL = /* glsl */ `
  uniform sampler2D uAtlas;
  // uv runs 0..1 with v down the picture; returns linear colour, straight alpha.
  vec4 atlas(float cell, vec2 uv, float bias) {
    vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
    vec2 q = clamp(uv, 0.01, 0.99);
    vec2 o = vec2(mod(cell, ${ATLAS_GRID}.0), floor(cell / ${ATLAS_GRID}.0));
    vec4 s = texture2D(uAtlas, (o + q) / vec2(${ATLAS_GRID}.0, ${ATLAS_ROWS}.0), bias) * inside.x * inside.y;
    vec3 c = s.rgb / max(s.a, 1e-3);
    c *= c * (c * 0.305306 + 0.682171) + 0.012523; // sRGB to linear, close enough
    return vec4(c, s.a);
  }
  // The picture's silhouette, softened; for sticker edges and shadows.
  float blurred(float cell, vec2 uv, float r) {
    vec2 o = vec2(mod(cell, ${ATLAS_GRID}.0), floor(cell / ${ATLAS_GRID}.0));
    float a = 0.0;
    for (int i = 0; i < 8; i++) {
      float t = float(i) * 0.7854;
      vec2 q = uv + vec2(cos(t), sin(t)) * r;
      vec2 inside = step(vec2(0.0), q) * step(q, vec2(1.0));
      a += textureLod(uAtlas, (o + clamp(q, 0.02, 0.98)) / vec2(${ATLAS_GRID}.0, ${ATLAS_ROWS}.0), 2.5).a * inside.x * inside.y;
    }
    return a * 0.125;
  }
`;
