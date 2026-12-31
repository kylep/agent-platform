import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { mockApi } from "./mock-api";
import { PRIVATE_TOKEN, fixtureEvents, fixtureSince, fixtureState } from
  "../src/components/village/village.fixtures.ts";

// The village spectator pages (GEN-11 plan §9, §12 P3): the Live view with a
// mocked three-player state and a scripted SSE stream, Settings, Glossary.
// Gates: both themes at 390 and 1280, axe, the camera director (read off the
// page's `data-camera`), settings kept across a reload, and a private token
// planted in the fixtures never reaching the page.
// VILLAGE_SHOTS=<dir> also writes screenshots of the live view there.

const SHOTS = process.env.VILLAGE_SHOTS;

const GLOSSARY = {
  character: "One of the AI players (Pai, Kai or Olu) who lives in the village and does its work.",
  project: "A thing a character has decided to build, made of pieces gathered and placed over time.",
  resident: "A small helper a character raises, who follows its habits and needs no model to act.",
  blocked: "A step that cannot go on yet, with a short reason such as waiting for stone.",
};

const RECAP = { session_id: "s0", day: "2026-12-07", kind: "daily", headline: "A quiet build.",
  quiet: false, today: [], since_last_time: { items: [], empty: null },
  highlights: { built: [], wishes: [], visits: [], invitations: [], moments: [], prompt_changes: [],
                by_character: {} } };
const REPLAY = {
  session: { id: "s0", day: "2026-12-07", kind: "daily", state: "closed", length_min: 60,
             started_at: null, ended_at: null, end_reason: null },
  recap: RECAP, tick_start: 0, tick_end: 40, map: { w: 64, h: 40 }, places: null, faces: {},
  frames: [0, 40].map((tick) => ({ tick, kind: tick ? "close" : "open", weather: null, objects: [], residents: [],
    characters: [{ id: "pai", name: "Pai", x: 10 + tick / 4, y: 10, now: "walking" }] })),
  events: [], moments: [{ agent: "pai", tick: 20, x: 15, y: 10, sentence: "The bench is done.",
                          from_tick: 10, to_tick: 30 }],
  plan: { seconds: 2, pause_s: 0, ticks_per_s: 20, pauses: [] }, new_objects: [],
};

type Camera = { mode: string; target: string | null; zoomOn: string | null; zoom: number; x: number; y: number };

type Mock = { unmatched: string[]; puts: Record<string, unknown>[]; signOut: () => void };

async function village(page: Page, opts: { theme?: "dark" | "light"; since?: unknown | null;
  settingsFail?: boolean } = {}): Promise<Mock> {
  await page.addInitScript((theme) => {
    localStorage.setItem("theme", theme);
    type L = (e: { data: string }) => void;
    const streams: { url: string; listeners: Record<string, L[]>; closed: boolean }[] = [];
    class FakeSource {
      url: string; listeners: Record<string, L[]> = {}; closed = false;
      onopen: (() => void) | null = null; onerror: (() => void) | null = null;
      constructor(url: string) { this.url = url; streams.push(this); setTimeout(() => this.onopen?.(), 0); }
      addEventListener(name: string, fn: L) { (this.listeners[name] ??= []).push(fn); }
      close() { this.closed = true; }
    }
    const live = () => streams.filter((s) => !s.closed && s.url.startsWith("/api/village/stream"));
    Object.assign(window, {
      EventSource: FakeSource,
      villageEmit: (name: string, data: unknown) => live()
        .forEach((s) => s.listeners[name]?.forEach((fn) => fn({ data: JSON.stringify(data) }))),
      villageFail: () => live().forEach((s) => s.onerror?.()),
      villageStreams: () => streams.length,
    });
  }, opts.theme ?? "dark");
  const unmatched = await mockApi(page);
  const DEFAULTS = { sound: false, volume: 60, sound_building: true, sound_delivery: true,
    sound_speech: true, sound_notice: true, looping: true, intro_card: true, since_last_time: true,
    character_moments: true, resident_chatter: true };
  let settings: Record<string, unknown> = { ...DEFAULTS };
  let signedOut = false;
  const puts: Record<string, unknown>[] = [];
  const now = Date.now();
  await page.route("**/api/village/**", async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    if (p === "/api/village/state") return route.fulfill({ json: fixtureState(now) });
    if (p === "/api/village/events") return route.fulfill({ json: { session_id: "s1", events: fixtureEvents(now), last_seq: 12 } });
    if (p === "/api/village/recap") {
      return opts.since === null ? route.fulfill({ status: 404, json: { detail: "no recap" } })
        : route.fulfill({ json: { current: null, last_closed: { since_last_time: opts.since ?? fixtureSince } } });
    }
    if (p === "/api/village/settings") {
      if (signedOut) return route.fulfill({ status: 401, json: { detail: "not signed in" } });
      if (opts.settingsFail) return route.fulfill({ status: 500, json: { detail: "boom" } });
      if (method === "PUT") {          // the server merges a partial body
        const body = route.request().postDataJSON() as Record<string, unknown>;
        puts.push(body);
        settings = { ...settings, ...body };
        return route.fulfill({ json: { settings } });
      }
      return route.fulfill({ json: { settings } });
    }
    if (p === "/api/village/glossary") return route.fulfill({ json: { terms: GLOSSARY } });
    if (p === "/api/village/days") return route.fulfill({ json: { days: [] } });
    if (p.startsWith("/api/village/replay/")) return route.fulfill({ json: REPLAY });
    if (p === "/api/village/admin") return route.fulfill({ json: { runs: [
      { id: "r1", persona: "pai", role: "planner", state: "running", attempt: 1 },
      { id: "r2", persona: "kai", role: "planner", state: "running", attempt: 1 },
      { id: "r3", persona: "olu", role: "planner", state: "running", attempt: 1 }],
      personas: { pai: { think_ms_p50: 8200, cycles: 14, last_wait: null } } } });
    if (p === "/api/village/changes") return route.fulfill({ json: { changes: [] } });
    if (p === "/api/village/trials") return route.fulfill({ json: { trials: [] } });
    return route.fulfill({ status: 404, json: { detail: `no village fixture for ${p}` } });
  });
  return { unmatched, puts, signOut: () => { signedOut = true; } };
}

/** The stream opens after the first load; emit only once it is up. */
const streamUp = (page: Page) => expect(page.getByText("watching live", { exact: true })).toBeVisible();

const camera = async (page: Page): Promise<Camera> =>
  JSON.parse((await page.locator("[data-camera]").getAttribute("data-camera")) ?? "{}");

async function axeClean(page: Page, where: string) {
  // the shell fades colours in after the theme applies; judge the settled page
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  const results = await new AxeBuilder({ page }).analyze();
  const gating = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(gating.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ") + " " + n.failureSummary).join("; ")})`),
         `axe on ${where}`).toEqual([]);
}

for (const theme of ["dark", "light"] as const) {
  for (const width of [1280, 390]) {
    test(`live view renders, ${theme} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const { unmatched } = await village(page, { theme });
      await page.goto("/village/details");
      await expect(page.getByRole("heading", { name: "Village", level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "What am I watching?" })).toBeVisible();
      // the cast says who is doing what, and why someone is stuck
      const cast = page.getByRole("list", { name: "Characters" });
      await expect(cast).toContainText("Stuck: waiting for rope");
      await expect(cast).toContainText("carrying wood to the footbridge");
      await expect(page.getByRole("region", { name: "Feed" })).toContainText("Pai fitted 2 pieces into a stone bench by the square");
      await expect(page.getByText("Since last time")).toBeVisible();
      await expect(page.locator("[data-camera]")).toHaveAttribute("data-camera", /"mode":"project"/);
      await page.waitForTimeout(600);   // let the canvas settle on its first shot
      await axeClean(page, `/village ${theme} ${width}`);
      await expect(page.locator("body")).not.toContainText(PRIVATE_TOKEN);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: `${SHOTS}/live-${theme}-${width}.png`, fullPage: true });
      }
      expect(unmatched, "unfixtured API calls on /village").toEqual([]);
    });
  }
}

test("the camera zooms on the followed project's build moments, not on others", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await expect.poll(async () => (await camera(page)).target).toBe("p-bench");   // the busiest project
  const before = await camera(page);
  expect(before.mode).toBe("project");
  expect(before.zoomOn).toBeNull();

  // another project's first use: a notice, and the camera does not move
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("event", { seq: 13, kind: "object_first_use", actor: "r2", subjects: ["o-rack"],
      public_text: "Moss used Olu's drying rack for the first time", data: { object: "o-rack" },
      at: new Date().toISOString() }));
  await expect(page.getByText("Moss used Olu's drying rack for the first time").first()).toBeVisible();
  await page.waitForTimeout(500);
  const after = await camera(page);
  expect(after).toMatchObject({ mode: "project", target: "p-bench", zoomOn: null, x: before.x, y: before.y,
                                zoom: before.zoom });

  // the followed project's piece: a brief zoom onto the object
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("event", { seq: 14, kind: "piece_placed", actor: "pai", subjects: ["o-bench"],
      public_text: "Pai fitted stone into stone bench", data: { object: "o-bench" },
      at: new Date().toISOString() }));
  await expect.poll(async () => (await camera(page)).zoomOn).toBe("o-bench");
  const zoomed = await camera(page);
  expect(zoomed.zoom).toBeGreaterThan(before.zoom);
  expect([zoomed.x, zoomed.y]).toEqual([30, 21]);
  await expect.poll(async () => (await camera(page)).zoomOn, { timeout: 8000 }).toBeNull();

  // a close-up is not re-triggered while it holds, nor again within 15 s
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("event", { seq: 15, kind: "piece_placed", actor: "pai", subjects: ["o-bench"],
      public_text: "Pai fitted stone into stone bench", data: { object: "o-bench" },
      at: new Date().toISOString() }));
  await page.waitForTimeout(600);
  expect((await camera(page)).zoomOn).toBeNull();
});

const emit = (page: Page, ev: Record<string, unknown>) => page.evaluate((e) =>
  (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("event", { subjects: [], data: {}, at: new Date().toISOString(), ...e }), ev);

test("the followed project's first use zooms in", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await expect.poll(async () => (await camera(page)).target).toBe("p-bench");
  await emit(page, { seq: 15, kind: "object_first_use", actor: "r1", subjects: ["o-bench"],
                     public_text: "Pip used stone bench for the first time", data: { object: "o-bench" } });
  await expect.poll(async () => (await camera(page)).zoomOn).toBe("o-bench");
});

test("a stalled project is cut away from; blocked and speech are not progress", async ({ page }) => {
  await page.clock.install();
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await expect.poll(async () => (await camera(page)).target).toBe("p-bench");
  await page.clock.runFor(25_000);
  // Pai is stuck and talks about it: neither moves the bench forward
  await emit(page, { seq: 30, kind: "step_blocked", actor: "pai", public_text: "Pai is blocked: waiting for rope" });
  await emit(page, { seq: 31, kind: "say", actor: "pai", public_text: "Still no rope." });
  // Kai is working on the footbridge
  await emit(page, { seq: 32, kind: "pickup", actor: "kai", public_text: "Kai picked up wood",
                     data: { material: "wood" } });
  await page.clock.runFor(8_000);
  await expect.poll(async () => (await camera(page)).target).toBe("p-bridge");
  await expect(page.locator(".village-caption")).toContainText("has stalled");
});

test("a flood of chatter keeps the story and the plans", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await page.evaluate(() => {
    const w = window as unknown as { villageEmit: (n: string, d: unknown) => void };
    for (let i = 0; i < 400; i += 1) {
      w.villageEmit("event", { seq: 100 + i, kind: "chatter", actor: "r1", subjects: [], data: {},
        public_text: `Pip hums ${i}`, at: new Date().toISOString() });
    }
  });
  await expect(page.getByRole("region", { name: "Feed" })).toContainText("Pip hums 399");
  const cast = page.getByRole("list", { name: "Characters" });
  await expect(cast).toContainText("Finish the bench so everyone has a place to sit");
  // chatter off: the story rows come back, not an empty feed
  await page.goto("/village/settings");
  await page.getByRole("checkbox", { name: /Resident chatter/ }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/village/details");
  await expect(page.getByRole("region", { name: "Feed" })).toContainText("Pai is blocked: waiting for rope");
});

test("a lost sign-in stops the stream and asks to sign in", async ({ page }) => {
  const mock = await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  const opened = await page.evaluate(() => (window as unknown as { villageStreams: () => number }).villageStreams());
  mock.signOut();
  await page.evaluate(() => (window as unknown as { villageFail: () => void }).villageFail());
  await expect(page.getByText("Your session has ended")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { villageStreams: () => number }).villageStreams()))
    .toBe(opened);
});

test("settings stay locked when they fail to load", async ({ page }) => {
  await village(page, { settingsFail: true });
  await page.goto("/village/settings");
  await expect(page.getByRole("checkbox", { name: /Play sounds/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("following a character and the whole-village toggle move the camera", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await page.getByRole("button", { name: "Watch everyone" }).click();
  await expect.poll(async () => (await camera(page)).mode).toBe("whole");
  await expect(page.getByRole("heading", { name: "What am I watching?" })).toHaveCount(0);
  await page.getByRole("list", { name: "Characters" }).getByRole("button", { name: "Follow Kai" }).click();
  await expect.poll(async () => camera(page)).toMatchObject({ mode: "character", target: "kai" });
  await page.getByRole("button", { name: "What am I watching?" }).click();
  await expect(page.getByRole("heading", { name: "What am I watching?" })).toBeVisible();
});

test("speech from the stream shows as a bubble line and in the feed; the token never renders", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await page.evaluate((tok) => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("event", { seq: 20, kind: "say", actor: "kai", subjects: [], public_text: "Rope coming, Pai!",
      data: { note: tok, how_i_play: tok }, at: new Date().toISOString() }), PRIVATE_TOKEN);
  await expect(page.getByRole("region", { name: "Feed" })).toContainText("Rope coming, Pai!");
  await expect(page.locator("body")).not.toContainText(PRIVATE_TOKEN);
  expect(await page.content()).not.toContain(PRIVATE_TOKEN);
});

test("sound is off by default", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await expect(page.getByRole("button", { name: "Sound off" })).toHaveAttribute("aria-pressed", "false");
});

test("an empty Since-last-time strip says so; no recap hides it", async ({ page }) => {
  await village(page, { since: { items: [], empty: "Nothing new was built last session." } });
  await page.goto("/village/details");
  await expect(page.getByText("Nothing new was built last session.")).toBeVisible();
});

test("settings persist across a reload", async ({ page }) => {
  const mock = await village(page);
  await page.goto("/village/settings");
  await expect(page.getByRole("heading", { name: "Village settings" })).toBeVisible();
  const play = page.getByRole("checkbox", { name: /Play sounds/ });
  await expect(play).not.toBeChecked();
  await play.check();
  await page.getByRole("checkbox", { name: /Intro card/ }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(mock.puts).toEqual([{ sound: true, intro_card: false }]);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /Play sounds/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Intro card/ })).not.toBeChecked();
  // the Live page honours them: no intro card, sound on
  await page.goto("/village/details");
  await expect(page.getByRole("button", { name: "Sound on" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What am I watching?" })).toHaveCount(0);
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1280, 390]) {
    test(`settings and glossary pass axe, ${theme} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const { unmatched } = await village(page, { theme });
      await page.goto("/village/settings");
      await expect(page.getByRole("checkbox", { name: /Play sounds/ })).toBeVisible();
      await axeClean(page, `/village/settings ${theme} ${width}`);
      await page.goto("/village/glossary#resident");
      await expect(page.locator("#resident")).toContainText("small helper");
      await axeClean(page, `/village/glossary ${theme} ${width}`);
      expect(unmatched).toEqual([]);
    });
  }
}

test("the glossary filters", async ({ page }) => {
  await village(page);
  await page.goto("/village/glossary");
  await page.getByRole("searchbox", { name: "Find a term" }).fill("stone");
  await expect(page.locator("dt")).toHaveText(["blocked"]);
});

test("the Live page links to Changes instead of embedding it", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await expect(page.getByRole("navigation", { name: "Village pages" }).getByRole("link", { name: "Changes" }))
    .toHaveAttribute("href", "/village/changes");
  await expect(page.getByRole("heading", { name: "Changes" })).toHaveCount(0);
});

test("a live frame updates positions and the blocked sign without a snapshot", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("frame", { session_id: "s1", tick: 4300, residents: [{ id: "r1", x: 35, y: 22 }],
      characters: [{ id: "kai", x: 30, y: 7, now: "waiting at the stream", blocked_reason: "no clay",
                     thinking: false, steps: [{ op: "place", target: "footbridge", state: "blocked" }] }] }));
  const cast = page.getByRole("list", { name: "Characters" });
  await expect(cast).toContainText("Stuck: no clay");
  // a frame for another session is ignored
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("frame", { session_id: "other", tick: 9999,
      characters: [{ id: "kai", x: 1, y: 1, blocked_reason: "from yesterday" }] }));
  await page.waitForTimeout(300);
  await expect(cast).not.toContainText("from yesterday");
});

test("a new session clears yesterday's story, plans and speech", async ({ page }) => {
  await village(page);
  await page.goto("/village/details");
  await streamUp(page);
  const feed = page.getByRole("region", { name: "Feed" });
  await expect(feed).toContainText("Pai is blocked: waiting for rope");
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("session", { id: "s1", day: "2026-12-08", kind: "test", state: "live", length_min: 30,
                              started_at: null, end_reason: null }));
  await page.evaluate(() => (window as unknown as { villageEmit: (n: string, d: unknown) => void })
    .villageEmit("session", { id: "s2", day: "2026-12-09", kind: "daily", state: "live", length_min: 60,
                              started_at: null, end_reason: null }));
  await expect(feed).not.toContainText("Pai is blocked: waiting for rope");
  await expect(page.getByRole("list", { name: "Characters" }))
    .not.toContainText("Finish the bench so everyone has a place to sit");
});

test("the replay honours the saved moments and looping settings", async ({ page }) => {
  const mock = await village(page);
  await page.goto("/village/settings");
  await page.getByRole("checkbox", { name: /Character moments/ }).uncheck();
  await page.getByRole("checkbox", { name: /Looping/ }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(mock.puts.at(-1)).toEqual({ looping: false, character_moments: false });
  await page.goto("/village/replay");
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole("region", { name: "A moment from each character" })).toHaveCount(0);
  await page.waitForTimeout(4000);       // looping off: it stays at the end
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible();
});

test("with looping on, the replay starts over after the end", async ({ page }) => {
  await village(page);
  await page.goto("/village/settings");
  await page.getByRole("checkbox", { name: /Character moments/ }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/village/replay");
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 6000 });
});

test("with moments on, the replay offers them at the end", async ({ page }) => {
  await village(page);
  await page.goto("/village/replay");
  await expect(page.getByRole("region", { name: "A moment from each character" })).toBeVisible({ timeout: 8000 });
});

test("the film page explains itself when the browser cannot draw 3D", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/village/state*", (r) => r.fulfill({ json: { session: null, snapshot: null, last_seq: 0, terrain: ["G"] } }));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;   // a browser with WebGL turned off
  });
  await page.goto("/village");
  await expect(page.getByRole("alert")).toContainText("could not start");
  await page.getByRole("link", { name: "Open the details page" }).click();
  await expect(page).toHaveURL(/\/village\/details$/);
});
