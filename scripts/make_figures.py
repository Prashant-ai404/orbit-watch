import argparse
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import _path

ap = argparse.ArgumentParser()
ap.add_argument("--out", default=str(_path.ROOT / "results"))
out = Path(ap.parse_args().out)
s = pd.read_csv(out / "summary.csv")
for extra in ("ml_summary.csv",):
    if (out / extra).exists():
        s = pd.concat([s, pd.read_csv(out / extra)])
(out / "figures").mkdir(exist_ok=True)
classes = sorted(s.orbit_class.unique())
fig, axs = plt.subplots(1, len(classes), figsize=(3.6 * len(classes), 3.4), sharey=True, squeeze=False)
for ax, c in zip(axs[0], classes):
    for m, d in s[s.orbit_class == c].groupby("method"):
        d = d.sort_values("horizon_nom")
        ax.plot(d.horizon_nom, d.median_3d, marker="o", label=m)
    ax.set_yscale("log"); ax.set_title(c); ax.set_xlabel("horizon [days]"); ax.grid(alpha=.3)
axs[0][0].set_ylabel("median 3-D error [km]"); axs[0][-1].legend(fontsize=7)
fig.tight_layout(); fig.savefig(out / "figures" / "error_vs_horizon.png", dpi=160)

b = pd.read_csv(out / "backtest.csv")
fig, ax = plt.subplots(figsize=(5, 3.4))
d = b[b.horizon_nom == b.horizon_nom.max()]
d.boxplot(column="eT", by="method", ax=ax, showfliers=False)
ax.set_title(f"In-track error, {int(b.horizon_nom.max())}-day horizon"); fig.suptitle("")
ax.set_ylabel("km"); fig.tight_layout(); fig.savefig(out / "figures" / "intrack_box.png", dpi=160)
print("figures ->", out / "figures")
