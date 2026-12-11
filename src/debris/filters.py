"""Linear KF, EKF and UKF for TLE-derived pseudo-measurements of the full state.

Measurement model is z = [r, v] + noise (H is linear), so the measurement update
is the same for all three; the filters differ in the *prediction* step:
  LinearKF : constant-coefficient harmonic model r'' = -n^2 r (n from vis-viva), 6-state
  EKF      : SGP4 flow map (sgp4model.flow), covariance via finite-difference Jacobian, 7-state (+bstar)
  UKF      : unscented transform through the same SGP4 flow map, 7-state
`forecast(dt)` propagates the posterior *mean* only (fast, no covariance).
"""
import copy
import numpy as np
from .dynamics import MU
from .sgp4model import flow
from .frames import rtn_matrix


def meas_cov(z, cfg):
    """6x6 measurement covariance with RTN-structured position/velocity errors (rotated to TEME)."""
    M = rtn_matrix(np.asarray(z[:3], float), np.asarray(z[3:6], float))
    C = np.zeros((6, 6))
    C[:3, :3] = M.T @ np.diag(np.square(cfg["sig_r"])) @ M
    C[3:, 3:] = M.T @ np.diag(np.square(cfg["sig_v"])) @ M
    return C


def _q6(dt, q):
    I = np.eye(3)
    return q * np.block([[dt**3 / 3 * I, dt**2 / 2 * I], [dt**2 / 2 * I, dt * I]])


class _Base:
    def copy(self):
        return copy.deepcopy(self)

    def _post(self):
        pass

    def update(self, z, R):
        n = len(self.x)
        H = np.zeros((6, n))
        H[:, :6] = np.eye(6)
        S = H @ self.P @ H.T + R
        K = np.linalg.solve(S, H @ self.P).T
        self.x = self.x + K @ (z - H @ self.x)
        IKH = np.eye(n) - K @ H
        self.P = IKH @ self.P @ IKH.T + K @ R @ K.T
        self.P = 0.5 * (self.P + self.P.T)
        self._post()


class LinearKF(_Base):
    def __init__(self, z0, P0, q_acc, **_):
        self.x = np.asarray(z0, float).copy()
        self.P = P0.copy()
        self.q = q_acc
        self._post()

    def update(self, z, R):
        super().update(z, R)
        self._set_n(z)            # mean motion from the *measurement* (posterior can be inconsistent)

    def _post(self):
        self._set_n(self.x)

    def _set_n(self, x):
        r, v = x[:3], x[3:6]
        inv_a = 2.0 / np.linalg.norm(r) - v @ v / MU
        a = 1.0 / inv_a if inv_a > 0 else np.linalg.norm(r)
        self.n = np.sqrt(MU / a**3)

    def _F(self, dt):
        c, s, n, I = np.cos(self.n * dt), np.sin(self.n * dt), self.n, np.eye(3)
        return np.block([[c * I, s / n * I], [-n * s * I, c * I]])

    def forecast(self, dt):
        return self._F(dt) @ self.x

    def predict(self, dt):
        F = self._F(dt)
        self.x = F @ self.x
        self.P = F @ self.P @ F.T + _q6(dt, self.q)
        self.P = 0.5 * (self.P + self.P.T)


class _NonlinearBase(_Base):
    """7-state filter [r, v, bstar] with SGP4 as the process model (see sgp4model.py)."""
    STEP = np.array([1e-2] * 3 + [1e-5] * 3 + [1e-7])

    def __init__(self, x0, P0, q_acc, q_B, jd0):
        self.x = np.asarray(x0, float).copy()
        self.P = P0.copy()
        self.q, self.qB, self.jd = q_acc, q_B, jd0

    def _Q(self, dt):
        Q = np.zeros((7, 7))
        Q[:6, :6] = _q6(dt, self.q)
        Q[6, 6] = self.qB * dt
        return Q

    def forecast(self, dt):
        return flow(self.x, self.jd, dt)[:6]


class EKF(_NonlinearBase):
    def predict(self, dt):
        x1 = flow(self.x, self.jd, dt)
        Phi = np.empty((7, 7))
        for k in range(7):
            xp = self.x.copy()
            xp[k] += self.STEP[k]
            Phi[:, k] = (flow(xp, self.jd, dt) - x1) / self.STEP[k]
        self.x, self.jd = x1, self.jd + dt / 86400.0
        self.P = Phi @ self.P @ Phi.T + self._Q(dt)
        self.P = 0.5 * (self.P + self.P.T)


class UKF(_NonlinearBase):
    alpha, beta, kappa = 1.0, 2.0, 0.0

    def _weights(self, n):
        lam = self.alpha**2 * (n + self.kappa) - n
        wm = np.full(2 * n + 1, 1.0 / (2 * (n + lam)))
        wc = wm.copy()
        wm[0] = lam / (n + lam)
        wc[0] = wm[0] + (1 - self.alpha**2 + self.beta)
        return wm, wc, lam

    def predict(self, dt):
        n = len(self.x)
        wm, wc, lam = self._weights(n)
        w, V = np.linalg.eigh(0.5 * (self.P + self.P.T))
        S = V * np.sqrt(np.clip(w, 0.0, None) * (n + lam))
        pts = np.vstack([self.x, self.x + S.T, self.x - S.T])
        prop = np.array([flow(p, self.jd, dt) for p in pts])
        xm = wm @ prop
        d = prop - xm
        self.x, self.jd = xm, self.jd + dt / 86400.0
        self.P = (wc[:, None] * d).T @ d + self._Q(dt)
        self.P = 0.5 * (self.P + self.P.T)


def make_filter(name, z0, cfg, jd0=0.0, B0=None):
    P6 = meas_cov(z0, cfg)
    if name == "kf":
        return LinearKF(z0, P6, cfg["q_acc"])
    B0 = cfg["B0"] if B0 is None else B0
    x0 = np.r_[z0, B0]
    P0 = np.zeros((7, 7))
    P0[:6, :6] = P6
    P0[6, 6] = max(cfg["sig_B0"], 0.5 * abs(B0)) ** 2
    cls = {"ekf": EKF, "ukf": UKF}[name]
    return cls(x0, P0, cfg["q_acc"], cfg["q_B"], jd0)
