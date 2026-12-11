import sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from debris.frames import rtn_matrix
from debris.sgp4model import flow
from debris.synthetic import make_catalog, make_tracks
from debris.evaluate import run_track
from debris.conjunction import pc_isotropic


def test_rtn_orthonormal():
    M = rtn_matrix(np.array([7000.0, 0, 0]), np.array([0, 7.5, 1.0]))
    assert np.allclose(M @ M.T, np.eye(3))
    assert np.allclose(np.linalg.det(M), 1.0)


def test_flow_reproduces_sgp4():
    for _, _, _, sat in make_catalog(1, with_demo_pair=False):
        jd0 = sat.jdsatepoch + sat.jdsatepochF
        _, r, v = sat.sgp4_tsince(0.0)
        _, r1, _ = sat.sgp4_tsince(3 * 1440.0)
        xf = flow(np.r_[r, v, sat.bstar], jd0, 3 * 86400.0)
        assert np.linalg.norm(xf[:3] - np.array(r1)) < 0.01


def test_backtest_runs_and_ekf_beats_linear_kf():
    trk = [t for t in make_tracks(1, 25) if t.orbit_class == "GEO"][0]
    rows = run_track(trk, {"filters": ("kf", "ekf")})
    assert rows
    import pandas as pd
    d = pd.DataFrame(rows).groupby("method").err3d.median()
    assert d["ekf"] < d["kf"]


def test_pc_monotone_in_miss():
    assert pc_isotropic(0.1, 1.0) > pc_isotropic(3.0, 1.0)
