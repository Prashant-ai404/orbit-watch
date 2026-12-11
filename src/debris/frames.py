import numpy as np
from .dynamics import MU


def rtn_matrix(r, v):
    """Rows are the radial, transverse (in-track), normal (cross-track) unit vectors."""
    R = r / np.linalg.norm(r)
    h = np.cross(r, v)
    N = h / np.linalg.norm(h)
    T = np.cross(N, R)
    return np.vstack([R, T, N])


def kepler_elements(x):
    """Return (a_km, ecc, inc_deg) from a TEME state; NaN a if unbound."""
    r, v = np.asarray(x[:3], float), np.asarray(x[3:6], float)
    rn = np.linalg.norm(r)
    inv_a = 2.0 / rn - v @ v / MU
    a = 1.0 / inv_a if inv_a > 0 else np.nan
    h = np.cross(r, v)
    e = np.linalg.norm(np.cross(v, h) / MU - r / rn)
    inc = np.degrees(np.arccos(np.clip(h[2] / np.linalg.norm(h), -1, 1)))
    return a, e, inc
