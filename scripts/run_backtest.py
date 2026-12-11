"""Run the filter backtest and write results/backtest.csv, summary.csv, sigma.csv.

  python scripts/run_backtest.py --mode synthetic --n-per-class 3 --days 40   # offline smoke test
  python scripts/run_backtest.py --mode real --workers 8                      # after fetch_data.py

Everything runs inside main() behind the __main__ guard: on Windows, worker processes
re-import this file, and without the guard each worker would try to start more workers.
"""
import argparse
import time
from pathlib import Path

import _path
from debris.evaluate import DEFAULT_CFG, fit_sigma, run_all, summarize


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["synthetic", "real"], default="synthetic")
    ap.add_argument("--n-per-class", type=int, default=3, help="synthetic only")
    ap.add_argument("--days", type=int, default=40, help="synthetic only")
    ap.add_argument("--workers", type=int, default=1)
    ap.add_argument("--filters", default="kf,ekf,ukf")
    ap.add_argument("--out", default=str(_path.ROOT / "results"))
    a = ap.parse_args()

    if a.mode == "synthetic":
        from debris.synthetic import make_tracks
        tracks = make_tracks(a.n_per_class, a.days)
    else:
        from debris.data import load_tracks
        tracks = load_tracks(_path.ROOT / "data")
    print(f"{len(tracks)} tracks")
    t0 = time.time()
    df = run_all(tracks, {"filters": tuple(a.filters.split(","))}, workers=a.workers)
    print(f"backtest: {len(df)} rows in {time.time() - t0:.0f}s")
    out = Path(a.out)
    out.mkdir(exist_ok=True, parents=True)
    df.to_csv(out / "backtest.csv", index=False)
    summarize(df).to_csv(out / "summary.csv", index=False)
    fit_sigma(df).to_csv(out / "sigma.csv", index=False)
    print(summarize(df).round(2).to_string())


if __name__ == "__main__":
    main()