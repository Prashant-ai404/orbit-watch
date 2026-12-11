"""SGP4 as a *process model* for a Cartesian-state filter.

SGP4 output states are not true osculating states of any simple force model: they include a
subset of short-period terms. Propagating them with a numerical J2 integrator therefore drifts
by hundreds of km/day in-track. To stay consistent with the pseudo-measurements, the flow map is

    f(x, jd, dt):  Cartesian state (TEME) at epoch jd  --Newton fit-->  SGP4 mean elements
                   --sgp4_tsince(dt)-->  Cartesian state at jd+dt

State x = [r (km), v (km/s), bstar (1/earth radii)]; bstar is estimated as a drag parameter.
"""
import numpy as np
from sgp4.api import Satrec, WGS72

from .dynamics import MU

TWO_PI = 2 * np.pi


def osc_to_theta(x):
    """Osculating Cartesian -> [n (rad/min), e, i, raan, argp, M] (initial guess for the fit)."""
    r, v = np.asarray(x[:3], float), np.asarray(x[3:6], float)
    rn = np.linalg.norm(r)
    h = np.cross(r, v)
    hn = np.linalg.norm(h)
    inv_a = 2.0 / rn - v @ v / MU
    if inv_a <= 0:
        raise RuntimeError("unbound state")
    a = 1.0 / inv_a
    ev = np.cross(v, h) / MU - r / rn
    e = min(np.linalg.norm(ev), 0.99)
    inc = np.arccos(np.clip(h[2] / hn, -1, 1))
    nv = np.array([-h[1], h[0], 0.0])
    nn = np.linalg.norm(nv)
    raan = np.arctan2(nv[1], nv[0]) % TWO_PI if nn > 1e-9 else 0.0
    if e > 1e-8:
        if nn > 1e-9:
            argp = np.arccos(np.clip(nv @ ev / (nn * e), -1, 1))
            if ev[2] < 0:
                argp = TWO_PI - argp
        else:
            argp = np.arctan2(ev[1], ev[0]) % TWO_PI
        nu = np.arccos(np.clip(ev @ r / (e * rn), -1, 1))
        if r @ v < 0:
            nu = TWO_PI - nu
    else:
        argp = 0.0
        if nn > 1e-9:
            nu = np.arccos(np.clip(nv @ r / (nn * rn), -1, 1))
            if r[2] < 0:
                nu = TWO_PI - nu
        else:
            nu = np.arctan2(r[1], r[0]) % TWO_PI
    E = 2 * np.arctan2(np.sqrt(1 - e) * np.sin(nu / 2), np.sqrt(1 + e) * np.cos(nu / 2))
    M = (E - e * np.sin(E)) % TWO_PI
    return np.array([np.sqrt(MU / a**3) * 60.0, e, inc, raan, argp, M])


def _to_eq(th):
    """[n,e,i,raan,argp,M] -> non-singular [n, ex, ey, p, q, lam] (equinoctial-style)."""
    n, e, i, om, w, M = th
    return np.array([n, e * np.cos(w + om), e * np.sin(w + om),
                     np.sin(i / 2) * np.cos(om), np.sin(i / 2) * np.sin(om), om + w + M])


def _from_eq(q):
    n, ex, ey, p, qq, lam = q
    e = min(np.hypot(ex, ey), 0.99)
    varpi = np.arctan2(ey, ex)
    om = np.arctan2(qq, p)
    inc = 2 * np.arcsin(min(np.hypot(p, qq), 1.0))
    return np.array([n, e, inc, om % TWO_PI, (varpi - om) % TWO_PI, (lam - varpi) % TWO_PI])


def _sat(th, bstar, jd):
    s = Satrec()
    s.sgp4init(WGS72, "i", 1, jd - 2433281.5, bstar, 0.0, 0.0, th[1], th[4], th[2], th[5], th[0], th[3])
    return s


def _epoch_state_eq(q, bstar, jd):
    e, r, v = _sat(_from_eq(q), bstar, jd).sgp4_tsince(0.0)
    if e != 0:
        raise RuntimeError(f"sgp4 error {e}")
    return np.r_[r, np.asarray(v) * 1e3]          # velocity in m/s so residuals are comparable


def fit_theta(x6, bstar, jd, max_iter=20):
    """Gauss-Newton fit (in equinoctial variables) so SGP4 at epoch reproduces x6.
    Returns classical mean elements [n, e, i, raan, argp, M] for sgp4init."""
    target = np.r_[x6[:3], np.asarray(x6[3:6]) * 1e3]
    q = _to_eq(osc_to_theta(x6))
    y0 = _epoch_state_eq(q, bstar, jd)
    for _ in range(max_iter):
        res = target - y0
        if np.abs(res[:3]).max() < 1e-6 and np.abs(res[3:]).max() < 1e-6:
            return _from_eq(q)
        steps = np.array([1e-7 * q[0], 1e-7, 1e-7, 1e-7, 1e-7, 1e-7])
        J = np.empty((6, 6))
        for k in range(6):
            q2 = q.copy()
            q2[k] += steps[k]
            J[:, k] = (_epoch_state_eq(q2, bstar, jd) - y0) / steps[k]
        if not np.all(np.isfinite(J)):
            raise RuntimeError("non-finite Jacobian")
        d = np.linalg.lstsq(J, res, rcond=1e-10)[0]
        for _try in range(6):                       # backtrack if SGP4 rejects the trial
            try:
                y1 = _epoch_state_eq(q + d, bstar, jd)
                break
            except RuntimeError:
                d = 0.5 * d
        else:
            raise RuntimeError("element fit failed")
        q, y0 = q + d, y1
    raise RuntimeError("element fit did not converge")


def flow(x, jd, dt_s):
    """Propagate 7-state by dt_s seconds using SGP4 (epoch jd, UTC Julian date)."""
    x = np.asarray(x, float)
    if dt_s == 0.0:
        return x.copy()
    th = fit_theta(x[:6], x[6], jd)
    e, r, v = _sat(th, x[6], jd).sgp4_tsince(dt_s / 60.0)
    if e != 0:
        raise RuntimeError(f"sgp4 error {e}")
    return np.r_[r, v, x[6]]
