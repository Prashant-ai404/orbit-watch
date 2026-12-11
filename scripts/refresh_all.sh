#!/usr/bin/env bash
# Re-run the whole pipeline on a fresh TLE window and rebuild the website data.
#   export SPACETRACK_USER="you@example.com" SPACETRACK_PASS="your-password"
#   bash scripts/refresh_all.sh            (about 30-90 min, mostly Space-Track rate limits + backtest)
# Copy results/ somewhere first if you want to keep the previous run.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SPACETRACK_USER:?set SPACETRACK_USER first}"; : "${SPACETRACK_PASS:?set SPACETRACK_PASS first}"
PY=${PYTHON:-python}
$PY scripts/fetch_data.py --n-per-class 15 --days 90
$PY scripts/run_backtest.py --mode real --workers "${WORKERS:-4}"
$PY scripts/train_ml.py --cell gru
$PY scripts/screen_conjunctions.py --mode real --days 7
$PY scripts/make_figures.py
$PY scripts/research_extras.py
$PY scripts/export_forecasts.py --workers "${WORKERS:-4}"
$PY scripts/make_benchmark.py
$PY scripts/export_web_data.py
echo "Done. Start the site with: $PY web/server.py"
