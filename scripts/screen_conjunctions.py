"""Screen the catalog for conjunctions and flag risky pairs.

  python scripts/screen_conjunctions.py --mode synthetic
  python scripts/screen_conjunctions.py --mode real --days 7
Needs results/sigma.csv from run_backtest.py.
"""
import argparse
from pathlib import Path
import pandas as pd
import _path
from debris.conjunction import positions, screen

ap = argparse.ArgumentParser()
ap.add_argument("--mode", choices=["synthetic", "real"], default="synthetic")
ap.add_argument("--days", type=float, default=7.0)
ap.add_argument("--report-km", type=float, default=50.0)
ap.add_argument("--n-per-class", type=int, default=3, help="synthetic only")
ap.add_argument("--out", default=str(_path.ROOT / "results"))
a = ap.parse_args()
out = Path(a.out)
sigma = pd.read_csv(out / "sigma.csv")

if a.mode == "synthetic":
    from debris.synthetic import make_catalog
    cat = make_catalog(a.n_per_class)
    ids, names, classes, sats = zip(*cat)
    jd0 = sats[0].jdsatepoch + sats[0].jdsatepochF
else:
    from debris.data import load_history, classify_orbit
    from sgp4.api import Satrec
    cat = pd.read_csv(_path.ROOT / "data" / "catalog.csv")
    ids, classes, sats = [], [], []
    for r in cat.itertuples():
        p = _path.ROOT / "data" / "tle_history" / f"{r.norad}.tle"
        if p.exists() and p.stat().st_size:
            l1, l2 = load_history(p)[-1]          # latest TLE per object
            ids.append(r.norad); classes.append(r.orbit_class); sats.append(Satrec.twoline2rv(l1, l2))
    jd0 = max(s.jdsatepoch + s.jdsatepochF for s in sats)   # screen forward from newest epoch
print(f"screening {len(sats)} objects, {a.days} d")
df, tt, r = screen(list(sats), list(ids), list(classes), sigma, jd0, a.days, report_km=a.report_km)
df.to_csv(out / "conjunctions.csv", index=False)
print(df.head(15).round(4).to_string() if not df.empty else "no conjunctions under threshold")
snap = pd.DataFrame({"id": ids, "orbit_class": classes, "x": r[:, 0, 0], "y": r[:, 0, 1], "z": r[:, 0, 2]})
snap.to_csv(out / "positions_snapshot.csv", index=False)
