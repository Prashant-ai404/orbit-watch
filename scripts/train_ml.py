"""Train the residual GRU/LSTM on backtest output and compare with the plain EKF on a held-out
*future* period. Writes results/ml_summary.csv (same schema as summary.csv).

  python scripts/train_ml.py --cell gru
"""
import argparse
from pathlib import Path
import pandas as pd
import _path
from debris.evaluate import summarize
from debris.ml import train_and_eval

ap = argparse.ArgumentParser()
ap.add_argument("--cell", choices=["gru", "lstm", "transformer"], default="gru")
ap.add_argument("--base", default="ekf", help="ekf, ukf or sgp4 (residual on top of that forecast)")
ap.add_argument("--out", default=str(_path.ROOT / "results"))
a = ap.parse_args()
out = Path(a.out)
bt = pd.read_csv(out / "backtest.csv")
base = bt[bt.method == a.base].copy()
if base.B.isna().all():   # sgp4 rows carry no B*: borrow the EKF estimate at the same origin/horizon
    key = ["norad", "origin_jd", "horizon_nom"]
    base = base.drop(columns="B").merge(bt[bt.method == "ekf"][key + ["B"]], on=key, how="left")
corrected, base_te, info = train_and_eval(base, cell=a.cell)
print(info)
both = pd.concat([base_te.assign(method=f"{a.base} (test period)"), corrected])
s = summarize(both)
s.to_csv(out / ("ml_summary.csv" if (a.base, a.cell) == ("ekf", "gru") else f"ml_summary_{a.base}_{a.cell}.csv"), index=False)
print(s.round(2).to_string())
