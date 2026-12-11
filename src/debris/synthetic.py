"""Synthetic catalog for offline smoke-tests. NOT for reporting results.

Truth = SGP4 with drag (bstar). Observations = truth + Gaussian noise at irregular epochs,
mimicking TLE-epoch states. No per-epoch Satrec, so the 'sgp4' baseline is unavailable here.
"""
import numpy as np
from sgp4.api import Satrec, WGS72
from .data import Track
from .dynamics import RE
from .frames import rtn_matrix

_SPECS = {   # a_km range, ecc range, inc range, bstar scale, gap range (days)
    "LEO": ((6900, 7500), (0.0005, 0.02), (30, 90), 1e-4, (0.4, 1.5)),
    "SSO": ((6980, 7250), (0.0005, 0.01), (97.4, 98.8), 5e-5, (0.4, 1.5)),
    "MEO": ((26500, 26600), (0.001, 0.02), (54, 56), 0.0, (0.7, 2.0)),
    "GEO": ((42160, 42170), (0.0001, 0.003), (0, 10), 0.0, (0.7, 2.0)),
    "HEO": ((26550, 26580), (0.72, 0.75), (63.0, 64.0), 1e-5, (0.7, 2.0)),
}


def make_satrec(norad, a_km, ecc, inc, raan, argp, m, bstar, epoch_jd):
    sat = Satrec()
    no = np.sqrt(398600.8 / a_km**3) * 60.0  # rad/min
    sat.sgp4init(WGS72, "i", norad, epoch_jd - 2433281.5, bstar, 0.0, 0.0, ecc,
                 np.radians(argp), np.radians(inc), np.radians(m), no, np.radians(raan))
    return sat


def make_catalog(n_per_class=3, seed=0, epoch_jd=2461000.5, with_demo_pair=True):
    rng = np.random.default_rng(seed)
    cat, nid = [], 90000
    for cls, (ar, er, ir, bs, _) in _SPECS.items():
        for k in range(n_per_class):
            nid += 1
            a = rng.uniform(*ar)
            b = bs * np.exp(rng.normal(0, 0.5)) * np.exp(-(a - RE - 400) / 300) * 3 if bs > 0 else 0.0
            sat = make_satrec(nid, a, rng.uniform(*er), rng.uniform(*ir), rng.uniform(0, 360),
                              rng.uniform(0, 360), rng.uniform(0, 360), b, epoch_jd)
            cat.append((nid, f"SYN-{cls}-{k}", cls, sat))
    if with_demo_pair:   # two LEO objects on crossing orbits, nearly co-located at epoch
        for nid2, name, inc, m in [(99001, "DEMO-A", 70.0, 10.0), (99002, "DEMO-B", 73.0, 10.02)]:
            cat.append((nid2, name, "LEO", make_satrec(nid2, 7100.0, 0.001, inc, 40.0, 0.0, m, 5e-5, epoch_jd)))
    return cat


def make_tracks(n_per_class=3, days=40, seed=0, sig_r=(0.05, 1.0, 0.1), sig_v=(1e-5, 1e-5, 1e-5)):
    rng = np.random.default_rng(seed + 1)
    tracks = []
    for nid, name, cls, sat in make_catalog(n_per_class, seed, with_demo_pair=False):
        gap = _SPECS[cls][4]
        jd0 = sat.jdsatepoch + sat.jdsatepochF
        t = jd0 + np.concatenate([[0.0], np.cumsum(rng.uniform(*gap, size=int(days / gap[0]) + 5))])
        t = t[t <= jd0 + days]
        X = []
        for jd in t:
            i = np.floor(jd)
            e, r, v = sat.sgp4(i, jd - i)
            r, v = np.array(r), np.array(v)
            M = rtn_matrix(r, v)     # RTN-structured errors (TLE errors are mostly in-track)
            X.append(np.r_[r + M.T @ (rng.normal(0, 1, 3) * sig_r), v + M.T @ (rng.normal(0, 1, 3) * sig_v)])
        tracks.append(Track(nid, name, cls, t, np.array(X), None))
    return tracks
