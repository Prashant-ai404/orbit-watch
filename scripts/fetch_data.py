"""Download TLE history for a sample of objects across orbit classes (real-data mode).

  export SPACETRACK_USER=you@example.com SPACETRACK_PASS=...
  python scripts/fetch_data.py --n-per-class 15 --days 90

Writes data/catalog.csv and data/tle_history/<norad>.tle. Space-Track terms prohibit
redistributing the raw data, so data/ is git-ignored.
"""
import argparse
import datetime as dt
import pandas as pd
import _path
from debris.data import SpaceTrack, save_history, select_objects

ap = argparse.ArgumentParser()
ap.add_argument("--n-per-class", type=int, default=15)
ap.add_argument("--days", type=int, default=90)
ap.add_argument("--end", default=None, help="YYYY-MM-DD (default today)")
ap.add_argument("--seed", type=int, default=0)
a = ap.parse_args()

end = dt.date.fromisoformat(a.end) if a.end else dt.date.today()
start = end - dt.timedelta(days=a.days)
objs = select_objects(n_per_class=a.n_per_class, seed=a.seed)
print(f"selected {len(objs)} objects:", pd.DataFrame(objs).orbit_class.value_counts().to_dict())
st = SpaceTrack()
out = _path.ROOT / "data"
for k, o in enumerate(objs, 1):
    p = out / "tle_history" / f"{o['norad']}.tle"
    if p.exists():
        continue
    pairs = st.history(o["norad"], start.isoformat(), end.isoformat())
    save_history(p, pairs)
    print(f"[{k}/{len(objs)}] {o['norad']} {o['name']} ({o['orbit_class']}): {len(pairs)} TLEs")
pd.DataFrame(objs).to_csv(out / "catalog.csv", index=False)
