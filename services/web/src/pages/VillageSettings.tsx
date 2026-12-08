import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api";
import { Banner } from "@ap/ui/banner";
import { Button } from "@ap/ui/button";
import { Input } from "@ap/ui/field";
import { useTitle } from "../lib/title";

// Village settings (plan §9): kept server side per viewer
// (GET/PUT /api/village/settings, `village_viewer_settings`). Sound is off
// until the viewer turns it on. Nothing can change until the saved settings
// have loaded, and a save sends only the keys that changed (the server merges).

export type ViewerSettings = {
  sound: boolean; volume: number;
  sound_building: boolean; sound_delivery: boolean; sound_speech: boolean; sound_notice: boolean;
  looping: boolean; intro_card: boolean; since_last_time: boolean;
  character_moments: boolean; resident_chatter: boolean;
};

export const DEFAULT_VIEWER_SETTINGS: ViewerSettings = {
  sound: false, volume: 60, sound_building: true, sound_delivery: true, sound_speech: true,
  sound_notice: true, looping: true, intro_card: true, since_last_time: true,
  character_moments: true, resident_chatter: true,
};

type Toggle = { key: keyof ViewerSettings; label: string; hint: string };

const SOUND: Toggle[] = [
  { key: "sound_building", label: "Building", hint: "A knock when a piece is fitted, a chime when something is finished." },
  { key: "sound_delivery", label: "Deliveries", hint: "A soft thud when materials are dropped off." },
  { key: "sound_speech", label: "Speech", hint: "Little blips when someone talks." },
  { key: "sound_notice", label: "Notices", hint: "A bell for rain, trouble and the session opening or closing." },
];
const SHOW: Toggle[] = [
  { key: "intro_card", label: "Intro card", hint: "Open the Live page with “What am I watching?”." },
  { key: "since_last_time", label: "Since last time", hint: "The strip of what the last session built." },
  { key: "character_moments", label: "Character moments", hint: "A moment from each character at the end of a replay." },
  { key: "resident_chatter", label: "Resident chatter", hint: "Residents' small talk in the feed." },
  { key: "looping", label: "Looping", hint: "Loop the replay between sessions." },
];

export default function VillageSettings() {
  useTitle("Village settings");
  const [s, setS] = useState<ViewerSettings | null>(null);
  const [saved, setSaved] = useState<ViewerSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api<{ settings: ViewerSettings }>("/api/village/settings")
      .then((r) => { const v = { ...DEFAULT_VIEWER_SETTINGS, ...r.settings }; setS(v); setSaved(v); })
      .catch((e) => { setError(apiErrorMessage(e, "Could not load your settings.")); setS(DEFAULT_VIEWER_SETTINGS); });
  }, []);

  const set = <K extends keyof ViewerSettings>(k: K, v: ViewerSettings[K]) => {
    setNotice(null);
    setS((cur) => (cur ? { ...cur, [k]: v } : cur));
  };

  const ready = saved !== null;

  const save = async () => {
    if (!s || !saved) return;
    const changed = Object.fromEntries(
      (Object.keys(s) as (keyof ViewerSettings)[]).filter((k) => s[k] !== saved[k]).map((k) => [k, s[k]]));
    try {
      const r = await api<{ settings: ViewerSettings }>("/api/village/settings",
        { method: "PUT", body: JSON.stringify(changed) });
      setSaved(r.settings ?? s); setError(null); setNotice("Saved.");
    } catch (e) { setError(apiErrorMessage(e, "Could not save your settings.")); }
  };

  const dirty = s && saved && JSON.stringify(s) !== JSON.stringify(saved);

  const row = (t: Toggle, disabled = false) => s && (
    <label key={t.key} className="village-setting">
      <Input type="checkbox" className="village-check" checked={Boolean(s[t.key])} disabled={disabled || !ready}
             onChange={(e) => set(t.key, e.target.checked as never)} />
      <span><span className="font-medium">{t.label}</span>
        <span className="block text-xs text-muted">{t.hint}</span></span>
    </label>
  );

  return (
    <div className="page">
      <p className="mb-1 text-sm"><Link to="/village">← Village</Link></p>
      <h1>Village settings</h1>
      {error && <Banner variant="danger">{error}</Banner>}
      {notice && <Banner variant="ok">{notice}</Banner>}
      {!s ? <p className="text-muted">Loading…</p> : (
        <div className="flex max-w-xl flex-col gap-6">
          <fieldset className="village-fieldset">
            <legend>Sound</legend>
            <label className="village-setting">
              <Input type="checkbox" className="village-check" checked={s.sound} disabled={!ready}
                     onChange={(e) => set("sound", e.target.checked)} />
              <span><span className="font-medium">Play sounds</span>
                <span className="block text-xs text-muted">Off by default. Sounds are made in the browser; nothing is downloaded.</span></span>
            </label>
            <label className="village-setting">
              <span className="w-28 font-medium">Volume {s.volume}</span>
              <Input type="range" min={0} max={100} step={5} value={s.volume} disabled={!s.sound || !ready}
                     aria-label="Master volume" className="village-range"
                     onChange={(e) => set("volume", Number(e.target.value))} />
            </label>
            {SOUND.map((t) => row(t, !s.sound))}
          </fieldset>
          <fieldset className="village-fieldset">
            <legend>On the page</legend>
            {SHOW.map((t) => row(t))}
          </fieldset>
          <div className="flex gap-2">
            <Button onClick={() => void save()} disabled={!dirty}>Save</Button>
            <Button variant="secondary" disabled={!dirty} onClick={() => { setS(saved); setNotice(null); }}>Reset</Button>
          </div>
        </div>
      )}
    </div>
  );
}
