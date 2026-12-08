import { useEffect, useRef, useState } from "react";
import { faceFor } from "../../lib/face";
import { DEFAULT_H, DEFAULT_W, MATERIAL_COLOR, readPalette, terrainImage, useThemeVersion,
  type Palette } from "./MiniRender";

// The village map: a 2D top-down tile canvas (plan §9). Colours are read from
// the --ds-* tokens (and re-read when the theme flips), so there is no raw
// colour here and both themes work. Positions arrive at ~2 Hz; each
// character is tweened toward its latest position every animation frame, and
// so is the camera toward the `view` the page's director (Camera.ts) picks.
//
// Over each character: the now line (or the blocked reason, or a thinking
// sign), a speech bubble while it is talking, and its next 3 steps when the
// camera is close enough to read them.

export type VStep = { op: string; target?: string | null; say?: string | null; state?: string | null };
export type VCharacter = {
  id: string; name?: string; face?: string | { emoji?: string }; x: number; y: number;
  now?: string; say?: string; blocked_reason?: string | null; thinking?: boolean;
  steps?: VStep[]; owner?: string | null; wish?: string | null; kind?: string;
};
export type VObject = { id: string; kind?: string | null; name?: string | null; x: number; y: number;
  ready?: boolean; filled?: number; size?: number; owner?: string | null };
export type VSource = { id: string; kind?: string | null; material?: string | null; x: number; y: number;
  amount?: number | null };
export type VMap = { w?: number; h?: number };
export type CameraView = { x: number; y: number; zoom: number };

export type MapCanvasProps = {
  map?: VMap; terrain?: string[]; characters: VCharacter[]; residents?: VCharacter[];
  objects?: VObject[]; sources?: VSource[]; places?: Record<string, number[]> | null;
  /** Object ids to ring in the accent colour (the replay's "new things"). */
  outlined?: string[];
  /** where the camera looks (tiles) and how close (1 = whole map). Overrides follow/whole. */
  view?: CameraView | null;
  /** an object to ring while the camera is zoomed on it */
  zoomOn?: string | null;
  follow?: string | null; whole?: boolean;
  /** recent speech per character id */
  speech?: Record<string, string>;
  onPick?: (id: string | null) => void;
  /** a fixed backing size; without it the canvas fills its container */
  width?: number; height?: number;
};

export function faceOf(c: { id: string; name?: string | null; face?: VCharacter["face"] }): string {
  const f = c.face;
  const glyph = typeof f === "string" ? f : f?.emoji;
  return glyph || faceFor(c.name || c.id).emoji;
}

export function stepText(s: VStep): string {
  const target = s.target ? ` ${String(s.target).replace(/_/g, " ")}` : "";
  return `${s.op.replace(/_/g, " ")}${target}`;
}

function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    if ((cur + " " + word).trim().length > max && cur) { out.push(cur); cur = word; }
    else cur = (cur + " " + word).trim();
    if (out.length === lines) break;
  }
  if (out.length < lines && cur) out.push(cur);
  if (out.length === lines && out.join(" ").length < text.length) out[lines - 1] = out[lines - 1].replace(/.?$/, "…");
  return out;
}

function pill(ctx: CanvasRenderingContext2D, pal: Palette, text: string, x: number, y: number,
              color: string, font: string) {
  ctx.font = font;
  const w = ctx.measureText(text).width + 10;
  ctx.globalAlpha = 0.88; ctx.fillStyle = pal.surface;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 9, w, 18, 9); ctx.fill();
  ctx.globalAlpha = 1; ctx.fillStyle = color; ctx.fillText(text, x, y + 0.5);
}

function bubble(ctx: CanvasRenderingContext2D, pal: Palette, text: string, x: number, bottom: number) {
  ctx.font = "13px sans-serif";
  const lines = wrap(`“${text}”`, 30, 3);
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
  const h = lines.length * 16 + 10;
  const top = bottom - h - 8;
  ctx.fillStyle = pal.raised; ctx.strokeStyle = pal.text; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x - w / 2, top, w, h, 8);
  ctx.moveTo(x - 6, top + h); ctx.lineTo(x, top + h + 8); ctx.lineTo(x + 6, top + h);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = pal.text;
  lines.forEach((l, i) => ctx.fillText(l, x, top + 13 + i * 16));
}

export default function MapCanvas({ map, terrain, characters, residents = [], objects = [],
  sources = [], places, outlined = [], view = null, zoomOn = null, follow = null, whole = true, speech,
  onPick, width, height }: MapCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const theme = useThemeVersion();
  const [size, setSize] = useState({ w: width ?? 960, h: height ?? 600 });
  const live = useRef({ characters, residents, objects, sources, places, outlined, view, zoomOn,
                        follow, whole, map, speech, onPick });
  live.current = { characters, residents, objects, sources, places, outlined, view, zoomOn, follow,
                   whole, map, speech, onPick };
  const pos = useRef(new Map<string, { x: number; y: number }>());
  const camera = useRef({ x: DEFAULT_W / 2, y: DEFAULT_H / 2, scale: 0 });

  useEffect(() => {
    if (width && height) { setSize({ w: width, h: height }); return; }
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const w = Math.max(240, Math.round(el.clientWidth));
      setSize({ w, h: Math.round(Math.min(640, Math.max(300, w * 0.62))) });
    };
    fit();
    const obs = new ResizeObserver(fit);
    obs.observe(el);
    return () => obs.disconnect();
  }, [width, height]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { w: W, h: H } = size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    const pal = readPalette(canvas);
    const ground = terrainImage(terrain, pal, 8);
    const order = new Map(characters.map((c, i) => [c.id, i]));
    let raf = 0;
    const draw = (t: number) => {
      const L = live.current;
      const mw = L.map?.w ?? DEFAULT_W, mh = L.map?.h ?? DEFAULT_H;
      const cam = camera.current;
      const fit = Math.min(W / mw, H / mh);
      const followed = L.follow ? pos.current.get(L.follow) : undefined;
      const target = L.view
        ? { x: L.view.x + 0.5, y: L.view.y + 0.5, scale: fit * L.view.zoom }
        : L.whole || !followed
          ? { x: mw / 2, y: mh / 2, scale: fit }
          : { x: followed.x + 0.5, y: followed.y + 0.5, scale: fit * 2.5 };
      if (!cam.scale) Object.assign(cam, target);
      cam.x += (target.x - cam.x) * 0.08; cam.y += (target.y - cam.y) * 0.08;
      cam.scale += (target.scale - cam.scale) * 0.08;
      // never show past the map's edges when zoomed in
      const halfW = W / 2 / cam.scale, halfH = H / 2 / cam.scale;
      const cx = halfW * 2 >= mw ? mw / 2 : Math.min(Math.max(cam.x, halfW), mw - halfW);
      const cy = halfH * 2 >= mh ? mh / 2 : Math.min(Math.max(cam.y, halfH), mh - halfH);
      const s = cam.scale;
      const X = (x: number) => W / 2 + (x - cx) * s;
      const Y = (y: number) => H / 2 + (y - cy) * s;
      (canvas as HTMLCanvasElement & { _view?: unknown })._view = { cx, cy, s, W, H };

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
      if (ground) { ctx.imageSmoothingEnabled = false; ctx.drawImage(ground, X(0), Y(0), mw * s, mh * s); }
      ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.strokeRect(X(0), Y(0), mw * s, mh * s);
      ctx.textAlign = "center"; ctx.textBaseline = "middle";

      if (L.places && s >= 9) {
        ctx.font = "italic 12px sans-serif"; ctx.fillStyle = pal.muted;
        for (const [name, p] of Object.entries(L.places)) {
          if (name === "bridge_site" || !Array.isArray(p)) continue;
          ctx.fillText(name.replace(/_/g, " "), X(p[0] + 0.5), Y(p[1] + 0.5) - s * 1.2);
        }
      }
      for (const src of L.sources ?? []) {
        const key = MATERIAL_COLOR[src.material ?? ""] ?? "stone";
        ctx.fillStyle = pal[key] as string; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(X(src.x + 0.5), Y(src.y + 0.5), Math.max(2, s * 0.22), 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      for (const o of L.objects ?? []) {
        const r = s * 0.45, ox = X(o.x + 0.5), oy = Y(o.y + 0.5);
        ctx.fillStyle = o.ready ? pal.raised : pal.surface;
        ctx.fillRect(ox - r, oy - r, r * 2, r * 2);
        ctx.strokeStyle = o.ready ? pal.accent : pal.muted; ctx.lineWidth = o.ready ? 2 : 1;
        if (!o.ready) ctx.setLineDash([3, 3]);
        ctx.strokeRect(ox - r, oy - r, r * 2, r * 2);
        ctx.setLineDash([]);
        if (!o.ready && o.size) {                       // progress: pieces fitted / needed
          const frac = Math.min(1, (o.filled ?? 0) / o.size);
          ctx.fillStyle = pal.accent;
          ctx.fillRect(ox - r, oy + r + 2, r * 2 * frac, Math.max(2, s * 0.1));
        }
        const crowded = L.characters.some((c) => Math.abs(c.x - o.x) <= 2 && Math.abs(c.y - o.y) <= 2);
        if (s >= 14 && o.name && (!crowded || o.id === L.zoomOn)) {
          ctx.font = "11px sans-serif"; ctx.fillStyle = pal.muted;
          ctx.fillText(o.name.slice(0, 28), ox, oy + r + 12);
        }
        if (L.outlined.includes(o.id)) {
          ctx.strokeStyle = pal.accent; ctx.lineWidth = 3;
          ctx.strokeRect(ox - r * 2, oy - r * 2, r * 4, r * 4);
        }
        if (o.id === L.zoomOn) {
          const pulse = 1 + 0.15 * Math.sin(t / 150);
          ctx.strokeStyle = pal.accent; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(ox, oy, r * 2.2 * pulse, 0, Math.PI * 2); ctx.stroke();
        }
      }
      for (const rsd of L.residents ?? []) {
        const i = order.get(rsd.owner ?? "") ?? 3;
        const p = tween(rsd);
        ctx.fillStyle = pal.series[i % pal.series.length]; ctx.globalAlpha = 0.75;
        ctx.beginPath(); ctx.arc(X(p.x + 0.5), Y(p.y + 0.5), Math.max(3, s * 0.25), 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
      }
      L.characters.forEach((c) => {
        const i = order.get(c.id) ?? 0;
        const p = tween(c);
        const px = X(p.x + 0.5), py = Y(p.y + 0.5), r = Math.max(10, Math.min(22, s * 0.55));
        const color = pal.series[i % pal.series.length];
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
        if (c.id === L.follow) {
          ctx.strokeStyle = pal.text; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(px, py, r + 3, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.font = `${Math.round(r * 1.15)}px sans-serif`; ctx.fillStyle = pal.text;
        ctx.fillText(faceOf(c), px, py + 1);
        ctx.font = "bold 12px sans-serif"; ctx.fillStyle = pal.text;
        ctx.fillText(c.name || c.id, px, py + r + 10);

        let top = py - r - 12;
        if (c.blocked_reason) pill(ctx, pal, `blocked: ${c.blocked_reason}`.slice(0, 44), px, top, pal.danger, "12px sans-serif");
        else if (c.thinking) pill(ctx, pal, `thinking${".".repeat(1 + Math.floor(t / 400) % 3)}`, px, top, pal.muted, "italic 12px sans-serif");
        else if (c.now) pill(ctx, pal, c.now.slice(0, 44), px, top, pal.text, "12px sans-serif");
        else top += 12;
        const said = L.speech?.[c.id];
        if (said) bubble(ctx, pal, said, px, top - 10);

        if (s >= 22 || c.id === L.follow) {
          ctx.font = "11px sans-serif"; ctx.fillStyle = pal.subtle;
          (c.steps ?? []).slice(0, 3).forEach((st, j) =>
            ctx.fillText(`${j + 1}. ${stepText(st)}`.slice(0, 36), px, py + r + 25 + j * 13));
        }
      });
      raf = requestAnimationFrame(draw);
    };
    const tween = (c: { id: string; x: number; y: number }) => {
      const p = pos.current.get(c.id) ?? { x: c.x, y: c.y };
      p.x += (c.x - p.x) * 0.12; p.y += (c.y - p.y) * 0.12;
      pos.current.set(c.id, p);
      return p;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // characters' identity order is re-read when the roster changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, terrain, theme, characters.map((c) => c.id).join(",")]);

  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const v = (e.currentTarget as HTMLCanvasElement & { _view?: { cx: number; cy: number; s: number; W: number; H: number } })._view;
    if (!v) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * v.W;
    const sy = ((e.clientY - rect.top) / rect.height) * v.H;
    let hit: string | null = null;
    for (const c of live.current.characters) {
      const p = pos.current.get(c.id) ?? c;
      const dx = v.W / 2 + (p.x + 0.5 - v.cx) * v.s - sx;
      const dy = v.H / 2 + (p.y + 0.5 - v.cy) * v.s - sy;
      if (Math.hypot(dx, dy) <= Math.max(16, v.s * 0.7)) hit = c.id;
    }
    live.current.onPick?.(hit);
  };

  return (
    <div ref={wrapRef} className="village-map">
      <canvas ref={ref} onClick={pick} role="img" aria-label="Village map"
              style={{ width: size.w, height: size.h }}
              className="block max-w-full rounded-lg border border-border bg-canvas" />
    </div>
  );
}
