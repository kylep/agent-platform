"""Weather (plan §3 Rain, design "Rain is announced ahead of time").

The world already runs the rain clock (notice → rain → stop, soaking, drying,
rain wear) and the pond cycle; this module decides *when* it rains. At the
first tick of each session it schedules one shower from the world's own seeded
generator (`world.rng`, part of the snapshot), so replay gives the same weather.
The world announces it `rules.rain_notice_s` ahead.

Rules respected: the pond level / stones-washing-ashore cycle runs only when
`rules.water_cycle == "on"` (it is a world clock, gated there); with it off the
stone pile refills on its timer instead. Rain is not part of the water cycle
and falls either way. Nothing here runs while the world is frozen.
"""
from .contract import TICK_HZ

SHOWERS_PER_SESSION = 1
MIN_SESSION_S = 10 * 60          # shorter (test) sessions stay dry
START_FRACTION = (0.2, 0.6)      # when in the session the shower starts
DURATION_S = (60, 150)


def rand(w) -> int:
    """The world's deterministic generator (31-bit LCG on `world.rng`)."""
    w.rng = (w.rng * 1103515245 + 12345) % (1 << 31)
    return w.rng


def uniform(w, lo: float, hi: float) -> float:
    return lo + (hi - lo) * (rand(w) / float(1 << 31))


def plan_session(w) -> dict | None:
    """Schedule this session's shower; returns {in_s, duration_s} or None."""
    end = w.session.get("end_tick")
    if end is None or w.rain["start_at"] is not None or w.rain["raining"]:
        return None
    length_s = (end - w.tick) / TICK_HZ
    if length_s < MIN_SESSION_S:
        return None
    in_s = int(length_s * uniform(w, *START_FRACTION))
    duration_s = int(uniform(w, *DURATION_S))
    w.schedule_rain(in_s, duration_s)
    return {"in_s": in_s, "duration_s": duration_s}


def system(w) -> None:
    if w.mode != "live" or "_wx" in w.session:
        return
    w.session["_wx"] = True
    for _ in range(SHOWERS_PER_SESSION):
        plan_session(w)


def forecast(w) -> dict:
    """Public weather for the planner delta and the page."""
    r = w.rain
    out = {"raining": bool(r["raining"])}
    if not r["raining"] and r["start_at"] is not None and r["noticed"]:
        out["rain_coming"] = True        # a flag, not a countdown: it doesn't change every wait
    if w.rules.get("water_cycle") == "on":
        from .materials import POND_CYCLE
        out["pond"] = ("low", "middling", "high")[POND_CYCLE[w.pond["idx"]]]
    return out


def install(w) -> None:
    if system not in w.systems:
        w.systems.append(system)
