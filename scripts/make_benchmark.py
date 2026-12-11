"""Build a shareable benchmark manifest (no raw TLEs: Space-Track terms forbid redistribution).

    python scripts/make_benchmark.py

Writes benchmark/manifest.csv (objects, time windows, TLE counts), benchmark/splits.json (temporal
split boundaries used by every model) and benchmark/baselines.csv (median / P90 3-D error of each
method on the test period). Others re-download the same TLEs with scripts/fetch_data.py and the ids
and windows in the manifest, so results are comparable. See BENCHMARK.md.
"""
import json

import numpy as np
import pandas as pd
from sgp4.api import Satrec

import _path
from debris.data import load_history
from debris.ml import temporal_split

OUT = _path.ROOT / "benchmark"


def main():
    OUT.mkdir(exist_ok=True)
    cat = pd.read_csv(_path.ROOT / "data" / "catalog.csv")
    rows = []
    for r in cat.itertuples():
        p = _path.ROOT / "data" / "tle_history" / f"{r.norad}.tle"
        if not p.exists():
            continue
        jd = [s.jdsatepoch + s.jdsatepochF for s in (Satrec.twoline2rv(a, b) for a, b in load_history(p))]
        rows.append(dict(norad=r.norad, name=r.name, orbit_class=r.orbit_class, n_tle=len(jd),
                         first_epoch_utc=pd.Timestamp((min(jd) - 2440587.5) * 86400, unit="s").isoformat(),
                         last_epoch_utc=pd.Timestamp((max(jd) - 2440587.5) * 86400, unit="s").isoformat()))
    pd.DataFrame(rows).to_csv(OUT / "manifest.csv", index=False)

    bt = pd.read_csv(_path.ROOT / "results" / "backtest.csv")
    q = bt.origin_jd.quantile([0.6, 0.75]).to_numpy()
    to_iso = lambda j: pd.Timestamp((j - 2440587.5) * 86400, unit="s").isoformat()
    json.dump(dict(train_end_origin_utc=to_iso(q[0]), val_end_origin_utc=to_iso(q[1]),
                   horizons_days=[1, 3, 7], truth="later TLE closest to origin+h within +-0.5 d",
                   error_frame="RTN at truth state", warmup_tles=3), open(OUT / "splits.json", "w"), indent=2)
    te = bt[bt.origin_jd > q[1]]
    base = te.groupby(["orbit_class", "method", "horizon_nom"]).err3d.agg(
        n="size", median_3d="median", p90_3d=lambda s: s.quantile(0.9)).reset_index()
    rp = _path.ROOT / "results" / "research" / "residual_models.csv"
    if rp.exists():
        extra = pd.read_csv(rp).rename(columns={"method": "method"})
        base = pd.concat([base, extra[~extra.method.isin(["SGP4 (raw)", "EKF (raw)"])]], ignore_index=True)
    base.round(4).to_csv(OUT / "baselines.csv", index=False)
    print(f"benchmark: {len(rows)} objects, test origins after {to_iso(q[1])}")


if __name__ == "__main__":
    main()
