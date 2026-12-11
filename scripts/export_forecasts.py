"""Run the EKF / UKF over each object's full TLE history and export their 7-day forecasts for the
website's "compare forecasts" view.

    python scripts/export_forecasts.py --workers 4

The forecasts are stored as RTN offsets from the SGP4 propagation of the latest TLE, every 3 h.
The offsets change slowly, so the browser can interpolate them and add them to its own live SGP4
position (storing raw positions every 3 h would be useless for LEO, whose period is ~100 min).
Output: web/forecasts.json
"""
import argparse
import json
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import _path
from debris.data import load_tracks, sgp4_state
from debris.evaluate import DEFAULT_CFG
from debris.filters import make_filter, meas_cov
from debris.frames import rtn_matrix

STEP_H, DAYS = 3, 7


def run(track):
    cfg = DEFAULT_CFG
    ts = (track.jd - track.jd[0]) * 86400.0
    B0 = track.sats[0].bstar
    filt = {n: make_filter(n, track.x[0], cfg, track.jd[0], B0) for n in ("ekf", "ukf")}
    for i in range(1, len(ts)):
        z, dt = track.x[i], ts[i] - ts[i - 1]
        for n in list(filt):
            try:
                filt[n].predict(dt)
                if not np.all(np.isfinite(filt[n].x)):
                    raise FloatingPointError
                filt[n].update(z, meas_cov(z, cfg))
            except Exception:
                del filt[n]
    jd0, last = track.jd[-1], track.sats[-1]
    out = {"id": int(track.norad), "jd0": float(jd0), "step_h": STEP_H}
    for n, f in filt.items():
        offs = []
        for k in range(DAYS * 24 // STEP_H + 1):
            dt = k * STEP_H * 3600.0
            p = sgp4_state(last, jd0 + dt / 86400.0)
            try:
                q = f.forecast(dt)
            except Exception:
                break
            if p is None or not np.all(np.isfinite(q)):
                break
            offs.append([round(float(v), 3) for v in rtn_matrix(p[:3], p[3:6]) @ (q[:3] - p[:3])])
        out[n] = offs
        if n == "ekf" and len(f.x) > 6:
            out["bstar_ekf"] = float(f.x[6])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    tracks = load_tracks(_path.ROOT / "data")
    with ProcessPoolExecutor(a.workers) as ex:
        res = list(ex.map(run, tracks))
    p = _path.ROOT / "web" / "forecasts.json"
    p.write_text(json.dumps({str(r["id"]): r for r in res}, separators=(",", ":")))
    print(f"wrote {p} ({p.stat().st_size / 1024:.0f} KB, {len(res)} objects)")


if __name__ == "__main__":
    main()
