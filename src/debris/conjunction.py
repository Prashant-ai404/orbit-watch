"""Conjunction screening on SGP4 trajectories with backtest-calibrated uncertainty.

TLEs carry no covariance. We build an *indicative* isotropic position sigma per object
from the empirical RTN error growth measured in the backtest (evaluate.fit_sigma), and
combine it with the miss distance in a small-hard-body 2-D Gaussian Pc approximation.
Treat Pc values as a ranking heuristic, not an operational probability.
"""
import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar
from sgp4.api import SatrecArray


def sigma_eff(sigma_table: pd.DataFrame, cls: str, age_days: float) -> float:
    t = sigma_table[sigma_table.orbit_class == cls]
    if t.empty:
        t = sigma_table
        vals = [t[t.comp == c].apply(lambda r: r.a + r.b * age_days, axis=1).mean() for c in ("eR", "eT", "eN")]
    else:
        vals = [float(t[t.comp == c].apply(lambda r: r.a + r.b * age_days, axis=1).iloc[0]) for c in ("eR", "eT", "eN")]
    return max(float(np.linalg.norm(vals) / np.sqrt(3)), 0.5)


def pc_isotropic(miss_km, sigma_km, hbr_km=0.01):
    s2 = sigma_km**2
    return float(hbr_km**2 / (2 * s2) * np.exp(-miss_km**2 / (2 * s2)))


def risk_level(pc, miss_km):
    if pc > 1e-4 or miss_km < 0.2:
        return "HIGH"
    if pc > 1e-6 or miss_km < 1.0:
        return "MEDIUM"
    return "LOW"


def _grid(jd0, days, step_s):
    tot = jd0 + np.arange(0, days * 86400.0 + step_s, step_s) / 86400.0
    jd = np.floor(tot)
    return jd, tot - jd


def positions(sats, jd0, days=7.0, step_s=30.0):
    jd, fr = _grid(jd0, days, step_s)
    e, r, _ = SatrecArray(sats).sgp4(jd, fr)
    r = np.where((e != 0)[..., None], np.nan, r)
    return jd + fr, r


def screen(sats, ids, classes, sigma_table, jd0, days=7.0, step_s=30.0, coarse_km=300.0,
           report_km=50.0, hbr_km=0.01, chunk=100):
    tt, r = positions(sats, jd0, days, step_s)
    n = len(sats)
    I, J = np.triu_indices(n, 1)
    out = []

    def dist(i, j, t):
        a = sats[i].sgp4(np.floor(t), t - np.floor(t))
        b = sats[j].sgp4(np.floor(t), t - np.floor(t))
        return np.linalg.norm(np.array(a[1]) - np.array(b[1])) if a[0] == 0 and b[0] == 0 else 1e9

    for s in range(0, len(I), chunk):
        ii, jj = I[s:s + chunk], J[s:s + chunk]
        d = np.nan_to_num(np.linalg.norm(r[ii] - r[jj], axis=2), nan=np.inf)
        dp = np.pad(d, ((0, 0), (1, 1)), constant_values=np.inf)
        mid = dp[:, 1:-1]
        lm = (mid <= dp[:, :-2]) & (mid <= dp[:, 2:]) & (mid < coarse_km)
        for c, k in zip(*np.nonzero(lm)):
            i, j = int(ii[c]), int(jj[c])
            t0 = tt[k]
            res = minimize_scalar(lambda x: dist(i, j, t0 + x / 86400.0), bounds=(-step_s, step_s),
                                  method="bounded", options={"xatol": 0.01})
            miss, tca = float(res.fun), t0 + res.x / 86400.0
            if miss > report_km:
                continue
            vi = np.array(sats[i].sgp4(np.floor(tca), tca - np.floor(tca))[2])
            vj = np.array(sats[j].sgp4(np.floor(tca), tca - np.floor(tca))[2])
            ages = [tca - (sats[m].jdsatepoch + sats[m].jdsatepochF) for m in (i, j)]
            sig = float(np.hypot(sigma_eff(sigma_table, classes[i], ages[0]),
                                 sigma_eff(sigma_table, classes[j], ages[1])))
            pc = pc_isotropic(miss, sig, hbr_km)
            out.append(dict(id1=ids[i], id2=ids[j], class1=classes[i], class2=classes[j], tca_jd=tca,
                            hours_from_start=(tca - jd0) * 24, miss_km=miss,
                            rel_speed_kms=float(np.linalg.norm(vi - vj)), sigma_km=sig,
                            pc_indicative=pc, risk=risk_level(pc, miss)))
    df = pd.DataFrame(out)
    if not df.empty:
        df = df.sort_values("pc_indicative", ascending=False).reset_index(drop=True)
    return df, tt, r
