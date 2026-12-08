import { useEffect, useRef, useState } from "react";

// Small canvas renders of the village (plan §9): the minimap beside the live
// map, and the before/after thumbnails in the Since-last-time strip. Also the
// palette and terrain drawing both canvases share. Colours come from the
// --ds-* tokens (re-read when the theme flips), so there is no raw colour.

export type MiniObject = { id: string; x: number; y: number; ready?: boolean; kind?: string | null };
export type MiniDot = { id: string; x: number; y: number };
export type MiniMap = { w?: number; h?: number };

export const DEFAULT_W = 64;
export const DEFAULT_H = 40;
/** Character colours, in roster order. The cast cards use the same vars. */
export const CHARACTER_SERIES = ["--ds-chart-3", "--ds-chart-5", "--ds-chart-4", "--ds-chart-6"];

export type Palette = {
  bg: string; surface: string; raised: string; border: string; text: string; muted: string;
  subtle: string; accent: string; danger: string; warning: string; success: string;
  water: string; wood: string; sand: string; stone: string; clay: string; series: string[];
};

export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const tok = (name: string) => css.getPropertyValue(name).trim() || "currentColor";
  return { bg: tok("--ds-canvas"), surface: tok("--ds-surface"), raised: tok("--ds-raised"),
    border: tok("--ds-border"), text: tok("--ds-text"), muted: tok("--ds-text-muted"),
    subtle: tok("--ds-text-subtle"), accent: tok("--ds-accent"), danger: tok("--ds-danger"),
    warning: tok("--ds-warning"), success: tok("--ds-success"), water: tok("--ds-chart-1"),
    wood: tok("--ds-chart-2"), sand: tok("--ds-chart-3"), stone: tok("--ds-chart-8"),
    clay: tok("--ds-chart-4"), series: CHARACTER_SERIES.map(tok) };
}

/** Bumps when the console theme changes, so canvases re-read their colours. */
export function useThemeVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setV((n) => n + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => obs.disconnect();
  }, []);
  return v;
}

// One letter per tile (village/mapdata.py): the tint and its strength.
const TERRAIN: Record<string, [keyof Palette, number]> = {
  G: ["wood", 0.07], W: ["wood", 0.22], H: ["stone", 0.2], S: ["water", 0.55], P: ["water", 0.45], R: ["wood", 0.45],
  A: ["sand", 0.18], D: ["clay", 0.6], N: ["clay", 0.3], K: ["stone", 0.4], Q: ["stone", 0.2],
  T: ["stone", 0.5], F: ["wood", 0.12], B: ["clay", 0.6],
};

export const MATERIAL_COLOR: Record<string, keyof Palette> = {
  wood: "wood", reeds: "wood", rope: "sand", stone: "stone", seeds: "sand", clay: "clay",
};

/** The fixed terrain drawn once at `tile` px per tile; blit it scaled. */
export function terrainImage(terrain: string[] | undefined, pal: Palette, tile: number): HTMLCanvasElement | null {
  if (!terrain || terrain.length === 0 || typeof document === "undefined") return null;
  const h = terrain.length, w = terrain[0].length;
  const c = document.createElement("canvas");
  c.width = w * tile; c.height = h * tile;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, c.width, c.height);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const code = terrain[y][x];
      const tint = TERRAIN[code];
      if (!tint) continue;
      ctx.globalAlpha = tint[1];
      ctx.fillStyle = pal[tint[0]] as string;
      ctx.fillRect(x * tile, y * tile, tile, tile);
      if (code === "W" && tile >= 6 && ((x * 7 + y * 11) * 13) % 9 < 4) {   // trees, scattered
        const jx = ((x * 31 + y * 17) % 5) / 10, jy = ((x * 13 + y * 29) % 5) / 10;
        ctx.globalAlpha = 0.5;
        ctx.beginPath(); ctx.arc((x + 0.25 + jx) * tile, (y + 0.25 + jy) * tile, tile * 0.3, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
  return c;
}

export type MiniRenderProps = {
  label: string; map?: MiniMap; terrain?: string[]; objects?: MiniObject[]; characters?: MiniDot[];
  /** show only a square of radius r tiles around (x, y) */
  crop?: { x: number; y: number; r: number };
  /** the main camera's view, in tiles */
  viewport?: { x: number; y: number; w: number; h: number } | null;
  highlight?: { x: number; y: number } | null;
  onPick?: (x: number, y: number) => void;
  width?: number; height?: number; className?: string;
};

export default function MiniRender({ label, map, terrain, objects = [], characters = [], crop,
  viewport, highlight, onPick, width = 160, height = 100, className }: MiniRenderProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useThemeVersion();
  const mw = map?.w ?? DEFAULT_W, mh = map?.h ?? DEFAULT_H;
  const box = crop
    ? { x0: crop.x - crop.r, y0: crop.y - crop.r * (height / width), w: crop.r * 2, h: crop.r * 2 * (height / width) }
    : { x0: 0, y0: 0, w: mw, h: mh };

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pal = readPalette(canvas);
    const s = Math.min(width / box.w, height / box.h);
    const ox = (width - box.w * s) / 2 - box.x0 * s, oy = (height - box.h * s) / 2 - box.y0 * s;
    const X = (x: number) => ox + x * s, Y = (y: number) => oy + y * s;
    ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, width, height);
    const img = terrainImage(terrain, pal, 4);
    if (img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(img, X(0), Y(0), mw * s, mh * s); }
    for (const o of objects) {
      const r = Math.max(2, s * (crop ? 0.45 : 0.6));
      ctx.fillStyle = o.ready ? pal.raised : pal.surface;
      ctx.fillRect(X(o.x + 0.5) - r, Y(o.y + 0.5) - r, r * 2, r * 2);
      ctx.strokeStyle = o.ready ? pal.accent : pal.muted; ctx.lineWidth = 1;
      ctx.strokeRect(X(o.x + 0.5) - r, Y(o.y + 0.5) - r, r * 2, r * 2);
    }
    characters.forEach((c, i) => {
      ctx.fillStyle = pal.series[i % pal.series.length];
      ctx.beginPath(); ctx.arc(X(c.x + 0.5), Y(c.y + 0.5), Math.max(2.5, s * 0.5), 0, Math.PI * 2); ctx.fill();
    });
    if (highlight) {
      ctx.strokeStyle = pal.accent; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(X(highlight.x + 0.5), Y(highlight.y + 0.5), Math.max(6, s * 1.4), 0, Math.PI * 2); ctx.stroke();
    }
    if (viewport) {
      ctx.strokeStyle = pal.text; ctx.lineWidth = 1.5;
      ctx.strokeRect(X(viewport.x - viewport.w / 2), Y(viewport.y - viewport.h / 2), viewport.w * s, viewport.h * s);
    }
    ctx.strokeStyle = pal.border; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  });   // cheap: redraw on every render (props change at a few Hz at most)

  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onPick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const s = Math.min(rect.width / box.w, rect.height / box.h);
    const ox = (rect.width - box.w * s) / 2 - box.x0 * s, oy = (rect.height - box.h * s) / 2 - box.y0 * s;
    onPick(Math.round((e.clientX - rect.left - ox) / s), Math.round((e.clientY - rect.top - oy) / s));
  };

  return <canvas ref={ref} onClick={pick} role="img" aria-label={label} data-theme-v={theme}
                 style={{ width, height }} className={className ?? "village-mini"} />;
}
