"""Export results + latest TLEs (+ research_extras output) into web/data.json for the Orbit Watch website.

    python scripts/export_web_data.py

Reads data/catalog.csv, data/tle_history/*.tle and results/*.csv; writes web/data.json.
Run it again after fetch_data.py / run_backtest.py / train_ml.py / screen_conjunctions.py.
"""
import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RES, DATA, OUT = ROOT / "results", ROOT / "data", ROOT / "web" / "data.json"


def latest_tle(path: Path):
    lines = [l.rstrip() for l in path.read_text().splitlines() if l.strip()]
    pairs = [(lines[i], lines[i + 1]) for i in range(len(lines) - 1)
             if lines[i].startswith("1 ") and lines[i + 1].startswith("2 ")]
    return pairs[-1] if pairs else None, len(pairs)


def records(name, cols=None, rnd=4):
    p = RES / name
    if not p.exists():
        return []
    df = pd.read_csv(p)
    if cols:
        df = df[[c for c in cols if c in df.columns]]
    return json.loads(df.round(rnd).to_json(orient="records"))


def main():
    cat = pd.read_csv(DATA / "catalog.csv")
    objs = []
    for r in cat.itertuples():
        f = DATA / "tle_history" / f"{r.norad}.tle"
        if not f.exists():
            continue
        tle, n = latest_tle(f)
        if tle:
            objs.append(dict(id=int(r.norad), name=str(r.name), cls=str(r.orbit_class),
                             l1=tle[0], l2=tle[1], ntle=n))

    bt_rows = 0
    if (RES / "backtest.csv").exists():
        with open(RES / "backtest.csv") as fh:
            bt_rows = sum(1 for _ in fh) - 1

    out = dict(
        generated=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        objects=objs,
        summary=records("summary.csv", ["orbit_class", "method", "horizon_nom", "n", "median_3d",
                                        "p90_3d", "med_abs_R", "med_abs_T", "med_abs_N"]),
        ml=records("ml_summary.csv", ["orbit_class", "method", "horizon_nom", "n", "median_3d", "p90_3d"]),
        conjunctions=records("conjunctions.csv", rnd=10),
        sigma=records("sigma.csv", ["orbit_class", "comp", "a", "b"], rnd=6),
        backtest_rows=bt_rows,
        research=json.loads((RES / "research" / "research.json").read_text()) if (RES / "research" / "research.json").exists() else None,
    )
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {OUT} ({OUT.stat().st_size/1024:.1f} KB, {len(objs)} objects)")


if __name__ == "__main__":
    main()
