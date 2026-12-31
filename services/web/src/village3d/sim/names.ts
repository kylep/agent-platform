// What a caption tells the artists: which known build it is, and what an
// invented one is about. The list mirrors village/lively.py (CENTREPIECES,
// IDEAS, ANYONE, PRIZES).
const DESIGNS = new Set(`lantern_tower long_supper_table wishing_well music_stand star_pole
  job_board workbench wish_box tool_rack mending_stool workshop_lantern paint_shed parcel_shelf thank_you_wall sharpening_wheel
  tiny_house tiny_well tiny_mill tiny_market_stall tiny_bell_tower tiny_inn tiny_bakery tiny_library tiny_town_hall tiny_boathouse
  lookout_post rain_gauge star_chart_table wind_sock sundial sample_shelf
  little_signpost picnic_seat reading_nook
  blue_driftglass old_brass_bell striped_shell fallen_star`.split(/\s+/));
const SMALL = new Set("a an the of by for in on at to and or with from is it its near over under beside".split(" "));

export function designOf(caption: string | null | undefined): string | null {
  const t = (caption ?? "").trim().toLowerCase();
  if (/^a flag\b/.test(t)) return "flag";
  const id = t.replace(/^(a|an|the) /, "").replace(/[ -]+/g, "_");
  return DESIGNS.has(id) ? id : null;
}
export const themeOf = (caption: string | null | undefined): "tiny" | "flag" | null =>
  /^a flag\b/i.test(caption ?? "") ? "flag" : /^(an? )?tiny\b/i.test(caption ?? "") ? "tiny" : null;
export const wordsOf = (caption: string | null | undefined): string[] =>
  ((caption ?? "").toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => w.length > 1 && !SMALL.has(w)).slice(0, 8);
