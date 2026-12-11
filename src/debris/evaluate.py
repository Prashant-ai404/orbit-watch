"""Rolling-origin backtest of filters (and the raw-SGP4 baseline) with RTN error decomposition.

Protocol (per object):
  * Observations z_i = TEME state of TLE_i evaluated at its own epoch (pseudo-measurement).
  * At origin i the filter has assimilated z_0..z_i. For each nominal horizon h we take the
    later TLE_j with epoch closest to t_i+h (within `tol_days`) as reference truth z_j.
  * Prediction of z_j: filter forecast from the posterior at i, or SGP4 of TLE_i (baseline).
  * Error = truth - prediction, rotated into RTN at the truth state.
Caveat: z_j carries its own ~1 km TLE error, so results are a floor-limited *consistency*
metric, not error against independent tracking data.
"""
from collections import deque
import numpy as np
import pandas as pd

from .data import Track, sgp4_state
from .filters import make_filter, meas_cov
from .frames import kepler_elements, rtn_matrix

DEFAULT_CFG = dict(
    horizons=(1, 3, 7), warmup=3, tol_days=0.5, K=5, filters=("kf", "ekf", "ukf"),
    sig_r=(0.05, 1.0, 0.1), sig_v=(1e-5, 1e-5, 1e-5),   # RTN 1-sigma [km], [km/s]
     q_acc=1e-14, q_B=2.6e-15, B0=5e-5, sig_B0=5e-5, ml_source="ekf",
)


def run_track(track: Track, cfg=None):
    cfg = {**DEFAULT_CFG, **(cfg or {})}
    names, K = list(cfg["filters"]), cfg["K"]
    ts = (track.jd - track.jd[0]) * 86400.0
    src = cfg["ml_source"] if cfg["ml_source"] in names else names[0]
    B0 = track.sats[0].bstar if track.sats else None
    filt = {n: make_filter(n, track.x[0], cfg, track.jd[0], B0) for n in names}
    buf, rows = deque(maxlen=K), []

    for i in range(1, len(ts)):
        z, dt = track.x[i], ts[i] - ts[i - 1]
        for n in list(filt):
            f = filt[n]
            try:
                f.predict(dt)
                if not np.all(np.isfinite(f.x)):
                    raise FloatingPointError
                inn = z - f.x[:6]
                if n == src:
                    buf.append([dt / 86400.0, *(rtn_matrix(f.x[:3], f.x[3:6]) @ inn[:3])])
                f.update(z, meas_cov(z, cfg))
            except Exception:  # filter diverged / integrator failed -> drop it for this object
                del filt[n]
        if i < cfg["warmup"] or not filt:
            continue
        seq = np.zeros((K, 4))
        if buf:
            seq[K - len(buf):] = np.array(buf)
        a, e, inc = kepler_elements(z)
        for h in cfg["horizons"]:
            j = i + 1 + int(np.argmin(np.abs(ts[i + 1:] - (ts[i] + h * 86400.0)))) if i + 1 < len(ts) else None
            if j is None or abs(ts[j] - ts[i] - h * 86400.0) > cfg["tol_days"] * 86400.0:
                continue
            truth, dtj = track.x[j], ts[j] - ts[i]
            Rm = rtn_matrix(truth[:3], truth[3:6])
            preds = {}
            for n, f in filt.items():
                try:
                    preds[n] = (f.forecast(dtj), f.x[6] if len(f.x) > 6 else np.nan)
                except Exception:
                    pass
            if track.sats is not None:
                p = sgp4_state(track.sats[i], track.jd[j])
                if p is not None:
                    preds["sgp4"] = (p, np.nan)
            for n, (p, B) in preds.items():
                err = Rm @ (truth[:3] - p[:3])
                if not np.all(np.isfinite(err)):
                    continue
                rows.append(dict(
                    norad=track.norad, orbit_class=track.orbit_class, method=n,
                    origin_jd=track.jd[i], horizon_nom=h, horizon_d=dtj / 86400.0,
                    eR=err[0], eT=err[1], eN=err[2], err3d=float(np.linalg.norm(err)),
                    a=a, ecc=e, inc=inc, B=B, **{f"s{k}": v for k, v in enumerate(seq.ravel())}))
    return rows


def run_all(tracks, cfg=None, workers=1):
    if workers > 1:
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(workers) as ex:
            res = list(ex.map(run_track, tracks, [cfg] * len(tracks)))
    else:
        res = [run_track(t, cfg) for t in tracks]
    return pd.DataFrame([r for rr in res for r in rr])


def summarize(df):
    g = df.groupby(["orbit_class", "method", "horizon_nom"])
    out = g.agg(n=("err3d", "size"), median_3d=("err3d", "median"),
                p90_3d=("err3d", lambda s: s.quantile(0.9)), mean_3d=("err3d", "mean"),
                med_abs_R=("eR", lambda s: s.abs().median()),
                med_abs_T=("eT", lambda s: s.abs().median()),
                med_abs_N=("eN", lambda s: s.abs().median())).reset_index()
    return out


def fit_sigma(df, method="sgp4"):
    """Per-class linear 1-sigma growth model sigma_c(h) = a + b*h from |error| 68th percentiles."""
    if method not in set(df.method):
        method = "ekf"
    d = df[df.method == method]
    rows = []
    for cls, dc in d.groupby("orbit_class"):
        for comp in ("eR", "eT", "eN"):
            hs, ss = [], []
            for h, dh in dc.groupby("horizon_nom"):
                hs.append(h); ss.append(dh[comp].abs().quantile(0.68))
            b, a = np.polyfit(hs, ss, 1) if len(hs) > 1 else (0.0, ss[0])
            rows.append(dict(orbit_class=cls, comp=comp, a=max(a, 0.1), b=max(b, 0.0), method=method))
    return pd.DataFrame(rows)
