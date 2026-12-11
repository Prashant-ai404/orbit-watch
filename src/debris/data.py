"""TLE acquisition (CelesTrak current sets, Space-Track history), orbit classification,
and conversion of TLE histories into 'tracks' of TEME pseudo-observations."""
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional

import numpy as np
from sgp4.api import Satrec

from .dynamics import MU, RE

CELESTRAK = "https://celestrak.org/NORAD/elements/gp.php?GROUP={g}&FORMAT=tle"
DEFAULT_GROUPS = [
    "cosmos-2251-debris", "iridium-33-debris", "fengyun-1c-debris", "cosmos-1408-debris",  # LEO debris
    "resource",   # mostly sun-synchronous
    "gps-ops",    # MEO
    "geo",        # GEO
    "molniya",    # HEO
]


@dataclass
class Track:
    norad: int
    name: str
    orbit_class: str
    jd: np.ndarray            # TLE epochs (UTC Julian date), ascending
    x: np.ndarray             # (N,6) TEME state at each TLE's own epoch [km, km/s]
    sats: Optional[list]      # Satrec per epoch (None for synthetic data)
    tles: Optional[list] = None   # (line1, line2) per epoch, kept so the track can be pickled

    # Satrec objects cannot be pickled, so sending a Track to a worker process (needed on
    # Windows, which spawns workers) would fail. Ship the TLE text instead and rebuild the
    # Satrec objects on the receiving side.
    def __getstate__(self):
        state = dict(self.__dict__)
        if self.tles is not None:
            state["sats"] = None
        return state

    def __setstate__(self, state):
        self.__dict__.update(state)
        if self.sats is None and self.tles is not None:
            self.sats = [Satrec.twoline2rv(l1, l2) for l1, l2 in self.tles]


def parse_tles(text: str):
    """Parse 2-line or 3-line TLE text -> list of (name, l1, l2)."""
    lines = [l.rstrip() for l in text.splitlines() if l.strip()]
    out, i = [], 0
    while i < len(lines):
        if lines[i].startswith("1 ") and i + 1 < len(lines) and lines[i + 1].startswith("2 "):
            out.append(("", lines[i], lines[i + 1]))
            i += 2
        elif i + 2 < len(lines) and lines[i + 1].startswith("1 ") and lines[i + 2].startswith("2 "):
            out.append((lines[i].strip(), lines[i + 1], lines[i + 2]))
            i += 3
        else:
            i += 1
    return out


def classify_orbit(sat: Satrec) -> str:
    n = sat.no_kozai / 60.0
    a = (MU / n**2) ** (1 / 3)
    period_min = 2 * np.pi / sat.no_kozai
    inc = np.degrees(sat.inclo)
    alt = a - RE
    if sat.ecco > 0.25:
        return "HEO"
    if 1300 <= period_min <= 1600 and sat.ecco < 0.1:
        return "GEO"
    if alt > 2000:
        return "MEO"
    if 96.0 <= inc <= 102.5 and alt < 1000:
        return "SSO"
    return "LEO"


def fetch_group(group: str) -> str:
    import requests
    r = requests.get(CELESTRAK.format(g=group), timeout=60)
    r.raise_for_status()
    return r.text


def select_objects(groups=None, n_per_class=10, seed=0):
    """Return list of dicts {norad,name,orbit_class} sampled per orbit class."""
    rng = np.random.default_rng(seed)
    pool = {}
    for g in groups or DEFAULT_GROUPS:
        try:
            txt = fetch_group(g)
        except Exception as e:  # noqa
            print(f"[warn] group {g}: {e}")
            continue
        for name, l1, l2 in parse_tles(txt):
            sat = Satrec.twoline2rv(l1, l2)
            pool.setdefault(classify_orbit(sat), {})[sat.satnum] = name or str(sat.satnum)
    picked = []
    for cls, d in pool.items():
        ids = sorted(d)
        take = rng.choice(ids, size=min(n_per_class, len(ids)), replace=False)
        picked += [{"norad": int(i), "name": d[int(i)], "orbit_class": cls} for i in take]
    return picked


class SpaceTrack:
    """Minimal Space-Track client (respect their limits: <30 req/min, <300 req/hr)."""
    BASE = "https://www.space-track.org"

    def __init__(self, user=None, password=None):
        import requests
        self.s = requests.Session()
        user = user or os.environ["SPACETRACK_USER"]
        password = password or os.environ["SPACETRACK_PASS"]
        r = self.s.post(f"{self.BASE}/ajaxauth/login", data={"identity": user, "password": password})
        r.raise_for_status()
        if "Failed" in r.text:
            raise RuntimeError("Space-Track login failed")

    def history(self, norad: int, start: str, end: str):
        q = (f"{self.BASE}/basicspacedata/query/class/gp_history/NORAD_CAT_ID/{norad}"
             f"/EPOCH/{start}--{end}/orderby/EPOCH asc/format/json")
        r = self.s.get(q, timeout=120)
        r.raise_for_status()
        time.sleep(2.5)
        return [(d["TLE_LINE1"], d["TLE_LINE2"]) for d in r.json()]


def save_history(path: Path, pairs):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(f"{a}\n{b}" for a, b in pairs) + "\n")


def load_history(path: Path):
    return [(l1, l2) for _, l1, l2 in parse_tles(path.read_text())]


def tles_to_track(norad, name, orbit_class, pairs, min_gap_hours=2.0, min_obs=8) -> Optional[Track]:
    sats = [(Satrec.twoline2rv(l1, l2), l1, l2) for l1, l2 in pairs]
    sats.sort(key=lambda t: t[0].jdsatepoch + t[0].jdsatepochF)
    keep, keep_tles, xs, jds = [], [], [], []
    for s, l1, l2 in sats:
        jd = s.jdsatepoch + s.jdsatepochF
        if jds and (jd - jds[-1]) * 24 < min_gap_hours:
            continue
        e, r, v = s.sgp4(s.jdsatepoch, s.jdsatepochF)
        if e != 0:
            continue
        keep.append(s); keep_tles.append((l1, l2)); jds.append(jd); xs.append(np.r_[r, v])
    if len(keep) < min_obs:
        return None
    return Track(norad, name, orbit_class, np.array(jds), np.array(xs), keep, keep_tles)


def sgp4_state(sat: Satrec, jd: float):
    i = np.floor(jd)
    e, r, v = sat.sgp4(i, jd - i)
    return (np.r_[r, v] if e == 0 else None)


def load_tracks(data_dir: Path) -> List[Track]:
    import pandas as pd
    cat = pd.read_csv(data_dir / "catalog.csv")
    tracks = []
    for row in cat.itertuples():
        p = data_dir / "tle_history" / f"{row.norad}.tle"
        if not p.exists():
            continue
        t = tles_to_track(row.norad, row.name, row.orbit_class, load_history(p))
        if t is not None:
            tracks.append(t)
    return tracks