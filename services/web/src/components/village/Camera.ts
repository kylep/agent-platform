// The Live page's camera director (plan §9). Pure: the page feeds it the
// world it can see, each narrative event, and a clock; it answers where the
// camera looks, how close, and a one-line caption saying why. Nothing here
// touches the DOM, so the rules are cheap to reason about and to test.
//
// Rules:
// - "Follow a project" is the default: the camera rides with the character
//   building the busiest project.
// - A shot lasts at least MIN_SHOT_MS. When the followed project goes quiet
//   for STALL_MS, a caption says so and the camera cuts to another project
//   that is moving.
// - piece_placed / object_first_ready / object_first_use for the FOLLOWED
//   project zoom in briefly on the object; the same events for any other
//   project only raise a notice, the camera does not move. At most one
//   close-up starts per ZOOM_EVERY_MS; events during a close-up do not extend it.
// - Only progress counts as a project's activity (pieces placed, build steps
//   done, materials picked up or put down by its builder); being blocked,
//   failing, talking or chatter do not, so a stuck project reads as stalled.
// - Clicking a character follows it; "Whole village" shows everything; a
//   minimap click looks at a spot.

export type CamMode = "project" | "character" | "whole" | "place";

export type CamEvent = {
  seq: number; kind: string; actor: string | null; public_text: string | null;
  subjects?: string[]; data?: Record<string, unknown>;
};
export type CamCharacter = { id: string; name?: string | null; x: number; y: number;
  blocked_reason?: string | null };
export type CamObject = { id: string; x: number; y: number; name?: string | null; kind?: string | null };
export type CamProject = { id: string; owner?: string | null; caption?: string | null;
  state?: string | null; object_id?: string | null };
export type CamWorld = { w: number; h: number; characters: CamCharacter[];
  objects: CamObject[]; projects: CamProject[] };

export type CameraState = {
  mode: CamMode;
  /** project id, character id, or null (whole / place) */
  target: string | null;
  /** where the camera looks, in tiles, and how close (1 = whole map fits) */
  x: number; y: number; zoom: number;
  /** a brief close-up on an object, until `zoomUntil` */
  zoomOn: string | null; zoomUntil: number;
  /** when the last close-up started (rate limit) */
  lastZoomAt: number;
  shotStart: number;
  caption: string;
  notice: string | null; noticeUntil: number;
};

export const MIN_SHOT_MS = 20_000;
export const STALL_MS = 30_000;
export const ZOOM_MS = 4_000;
export const ZOOM_EVERY_MS = 15_000;
export const NOTICE_MS = 6_000;
export const FOLLOW_ZOOM = 1.8;
export const CLOSE_ZOOM = 3.6;

export const ZOOM_KINDS = new Set(["piece_placed", "object_first_ready", "object_first_use"]);

const nameOf = (w: CamWorld, id: string | null | undefined) =>
  w.characters.find((c) => c.id === id)?.name || id || "someone";

export function projectLabel(w: CamWorld, p: CamProject): string {
  const obj = w.objects.find((o) => o.id === p.object_id);
  const what = p.caption || obj?.name || obj?.kind || "a project";
  return `${nameOf(w, p.owner)}'s ${what}`;
}

/** The object an event is about, if any. */
export function eventObject(ev: CamEvent): string | null {
  const o = ev.data?.object;
  if (typeof o === "string") return o;
  return ev.subjects?.find((s) => typeof s === "string") ?? null;
}

/** Events that move a project forward through its object. */
const OBJECT_PROGRESS = new Set(["piece_placed", "object_first_ready", "object_repaired"]);
/** Builder work that moves the builder's project forward. */
const BUILDER_PROGRESS = new Set(["pickup", "drop"]);
/** step_done ops that are building work (village/contract.py STEP_OPS). */
export const BUILD_STEP_OPS = new Set(["pickup", "carry_to", "drop", "place", "repair"]);

/** Projects an event moves FORWARD. Only progress counts: blocked, failed,
 * speech and chatter never do. */
export function projectsTouched(ev: CamEvent, w: CamWorld): string[] {
  const out = new Set<string>();
  if (ev.kind === "project_started" && typeof ev.data?.project === "string") out.add(ev.data.project);
  if (OBJECT_PROGRESS.has(ev.kind)) {
    const obj = typeof ev.data?.object === "string" ? ev.data.object : null;
    for (const p of w.projects) if (obj && p.object_id === obj) out.add(p.id);
  }
  const builderWork = BUILDER_PROGRESS.has(ev.kind)
    || (ev.kind === "step_done" && !ev.data?.habit && BUILD_STEP_OPS.has(String(ev.data?.op ?? "")));
  if (builderWork && ev.actor) {
    for (const p of w.projects) if (p.owner === ev.actor && building(p)) out.add(p.id);
  }
  return [...out];
}

const building = (p: CamProject) => !p.state || p.state === "building";

function focusOf(w: CamWorld, cam: CameraState): { x: number; y: number } | null {
  if (cam.mode === "whole") return { x: w.w / 2, y: w.h / 2 };
  if (cam.mode === "place") return { x: cam.x, y: cam.y };
  if (cam.mode === "character") {
    const c = w.characters.find((k) => k.id === cam.target);
    return c ? { x: c.x, y: c.y } : null;
  }
  const p = w.projects.find((k) => k.id === cam.target);
  if (!p) return null;
  const owner = w.characters.find((c) => c.id === p.owner);
  if (owner) return { x: owner.x, y: owner.y };
  const obj = w.objects.find((o) => o.id === p.object_id);
  return obj ? { x: obj.x, y: obj.y } : null;
}

/** The busiest building project, by last activity; ties go to list order. */
export function busiestProject(w: CamWorld, activity: Map<string, number>,
                               except: string | null = null): CamProject | null {
  const open = w.projects.filter((p) => building(p) && p.id !== except);
  if (open.length === 0) return null;
  return open.reduce((best, p) =>
    (activity.get(p.id) ?? 0) > (activity.get(best.id) ?? 0) ? p : best, open[0]);
}

export function wholeVillage(w: CamWorld, now: number, caption = "Watching the whole village."): CameraState {
  return { mode: "whole", target: null, x: w.w / 2, y: w.h / 2, zoom: 1, zoomOn: null,
           zoomUntil: 0, lastZoomAt: -Infinity, shotStart: now, caption, notice: null, noticeUntil: 0 };
}

/** A new shot, carrying over the close-up rate limit from the one before. */
export function keepLimit(prev: CameraState | null, next: CameraState): CameraState {
  return prev ? { ...next, lastZoomAt: prev.lastZoomAt } : next;
}

export function followProject(w: CamWorld, p: CamProject, now: number, caption?: string): CameraState {
  const base = wholeVillage(w, now);
  const cam: CameraState = { ...base, mode: "project", target: p.id, zoom: FOLLOW_ZOOM,
                             caption: caption ?? `Following ${projectLabel(w, p)}.` };
  const f = focusOf(w, cam);
  return f ? { ...cam, ...f } : cam;
}

export function followCharacter(w: CamWorld, id: string, now: number): CameraState {
  const c = w.characters.find((k) => k.id === id);
  return { ...wholeVillage(w, now), mode: "character", target: id, zoom: FOLLOW_ZOOM,
           x: c?.x ?? w.w / 2, y: c?.y ?? w.h / 2, caption: `Following ${nameOf(w, id)}.` };
}

export function lookAt(w: CamWorld, x: number, y: number, now: number): CameraState {
  return { ...wholeVillage(w, now), mode: "place", x, y, zoom: FOLLOW_ZOOM,
           caption: "Looking around. Pick a character or a project to follow." };
}

/** The default camera: follow the busiest project, or show everyone. */
export function initialCamera(w: CamWorld, activity: Map<string, number>, now: number): CameraState {
  const p = busiestProject(w, activity);
  return p ? followProject(w, p, now)
           : wholeVillage(w, now, "Nobody is building yet, so the camera shows everyone.");
}

/** A narrative event arrived. Only the followed project's build moments move the camera. */
export function cameraOnEvent(cam: CameraState, ev: CamEvent, w: CamWorld, now: number): CameraState {
  if (!ZOOM_KINDS.has(ev.kind)) return cam;
  const objId = eventObject(ev);
  const obj = w.objects.find((o) => o.id === objId);
  const proj = w.projects.find((p) => p.object_id === objId);
  const ours = (cam.mode === "project" && proj?.id === cam.target)
    || (cam.mode === "character" && ev.actor === cam.target);
  if (ours && obj) {
    // hold a running close-up as it is; start a new one at most every ZOOM_EVERY_MS
    if (cam.zoomOn && now < cam.zoomUntil) return cam;
    if (now - cam.lastZoomAt < ZOOM_EVERY_MS) return cam;
    return { ...cam, zoomOn: obj.id, zoomUntil: now + ZOOM_MS, lastZoomAt: now,
             x: obj.x, y: obj.y, zoom: CLOSE_ZOOM };
  }
  if (ours || ev.kind === "piece_placed") return cam;   // too frequent to announce
  return { ...cam, notice: ev.public_text || "Something happened elsewhere.",
           noticeUntil: now + NOTICE_MS };
}

/** Advance the camera: track the subject, end close-ups, cut away from stalls. */
export function cameraTick(cam: CameraState, w: CamWorld, activity: Map<string, number>,
                           now: number): CameraState {
  let next = cam;
  if (next.notice && now >= next.noticeUntil) next = { ...next, notice: null };
  if (next.zoomOn && now < next.zoomUntil) return next;           // hold the close-up
  if (next.zoomOn) next = { ...next, zoomOn: null, zoomUntil: 0 };

  if (next.mode === "project") {
    const p = w.projects.find((k) => k.id === next.target);
    const shotLong = now - next.shotStart >= MIN_SHOT_MS;
    if (!p || !building(p)) {
      if (!shotLong && p) return settle(next, w);
      const other = busiestProject(w, activity, next.target);
      const done = p ? `${projectLabel(w, p)} is finished.` : "That project is gone.";
      return keepLimit(next, other
        ? followProject(w, other, now, `${done} Now following ${projectLabel(w, other)}.`)
        : wholeVillage(w, now, `${done} Watching the whole village.`));
    }
    const last = activity.get(p.id) ?? next.shotStart;
    if (shotLong && now - last >= STALL_MS) {
      const other = busiestProject(w, activity, p.id);
      const fresh = other && now - (activity.get(other.id) ?? 0) < STALL_MS;
      if (other && fresh) {
        const why = w.characters.find((c) => c.id === p.owner)?.blocked_reason;
        const stalled = `${projectLabel(w, p)} has stalled${why ? ` (${why})` : ""}.`;
        return keepLimit(next, followProject(w, other, now, `${stalled} Cutting to ${projectLabel(w, other)}.`));
      }
    }
  }
  return settle(next, w);
}

function settle(cam: CameraState, w: CamWorld): CameraState {
  const f = focusOf(w, cam);
  const zoom = cam.mode === "whole" ? 1 : FOLLOW_ZOOM;
  if (!f) return { ...cam, zoom };
  if (f.x === cam.x && f.y === cam.y && zoom === cam.zoom) return cam;
  return { ...cam, ...f, zoom };
}

/** The compact, stable form the page exposes as `data-camera` (tests read it). */
export function cameraAttr(cam: CameraState): string {
  return JSON.stringify({ mode: cam.mode, target: cam.target, zoomOn: cam.zoomOn,
                          zoom: Math.round(cam.zoom * 10) / 10,
                          x: Math.round(cam.x * 10) / 10, y: Math.round(cam.y * 10) / 10 });
}
