# AI-Based Space Debris Trajectory Forecasting: SGP4 + Kalman Filtering (+ GRU/LSTM)

Pipeline: TLE history -> TEME pseudo-observations -> linear KF / EKF / UKF -> residual GRU/LSTM ->
rolling-origin backtest in RTN -> conjunction screening -> dashboard.

## Layout
```
src/debris/
  data.py         CelesTrak/Space-Track access, orbit-class labelling, TLE -> Track
  sgp4model.py    SGP4 as the filter process model (Cartesian state -> mean-element fit -> SGP4 flow)
  filters.py      LinearKF (harmonic baseline), EKF, UKF (7-state: r, v, bstar)
  evaluate.py     rolling-origin backtest, RTN errors, summaries, sigma(h) calibration
  ml.py           residual GRU/LSTM on top of EKF forecasts (temporal split)
  conjunction.py  30 s grid screening + TCA refinement + indicative Pc
  synthetic.py    offline smoke-test catalogue (NOT for reported results)
scripts/          fetch_data, run_backtest, train_ml, screen_conjunctions, make_figures
dashboard/app.py  Streamlit dashboard (analysis)
web/              Orbit Watch website (EN/KO): 3D real-time globe, live satellite search, safety checks,
                  EKF/UKF forecast ghosts, ground track, density shells, alerts, research results
  server.py       stdlib server + /api/tle CelesTrak proxy (2 h cache)
tests/            pytest smoke tests
REPORT_DRAFT.md   report skeleton with methods written out
```

## Quick start
```bash
pip install -r requirements.txt

# 0) offline smoke test (synthetic catalogue, ~1 min on one core)
python scripts/run_backtest.py --mode synthetic --n-per-class 6 --days 60
python scripts/screen_conjunctions.py --mode synthetic --n-per-class 6
python scripts/make_figures.py
streamlit run dashboard/app.py
python scripts/export_web_data.py && python web/server.py   # website at http://localhost:8000

# 1) real data
export SPACETRACK_USER=... SPACETRACK_PASS=...
python scripts/fetch_data.py --n-per-class 15 --days 90     # ~75 objects; respects rate limits (slow)
python scripts/run_backtest.py --mode real --workers 8
python scripts/train_ml.py --cell gru      # or --cell lstm
python scripts/screen_conjunctions.py --mode real --days 7
python scripts/make_figures.py
```

## Design decisions you should know about
1. **Ground truth.** SGP4(TLE_i) at its own epoch is a pseudo-measurement. At origin i the filter has
   seen TLEs 0..i; the reference truth for horizon h is the *later* TLE whose epoch is closest to
   t_i+h (+-0.5 d). So truth is a later TLE state, not independent tracking data: results measure
   forecast consistency against future TLEs and are floored by TLE error (~1 km). Say this in the report.
   The baseline is SGP4 propagated from the latest TLE (unavailable in synthetic mode).
2. **Why SGP4 is the process model.** SGP4 output states are not osculating states of any simple force
   model; numerical J2 propagation of them drifted by hundreds of km/day (observed during development).
   `sgp4model.flow` fits mean elements to the Cartesian state (Gauss-Newton, equinoctial variables) and
   propagates with SGP4, so process model and measurements are consistent. bstar is a filter state (drag).
3. **Measurement noise is RTN-structured** (default position [0.05, 1.0, 0.1] km, velocity 1e-5 km/s per
   axis). Isotropic noise implies large semi-major-axis error and unrealistic in-track drift. **These
   values, and process noise `q_acc`, `q_B`, are the Week 4-6 tuning targets**; estimate them from
   TLE-to-TLE consistency on your real data (e.g. innovation statistics, NIS) rather than trusting defaults.
4. **Linear KF baseline** uses the harmonic model r'' = -n^2 r (n from vis-viva of the latest measurement).
   It is deliberately naive and fails within a fraction of an orbit for LEO/HEO; that is the point of the
   comparison, but do not oversell it.
5. **EKF vs UKF.** The measurement model is linear, and forecasts propagate the posterior mean, so the UKF
   differs from the EKF only through the covariance/mean prediction. Expect near-identical accuracy
   (observed on synthetic data); report that honestly, and consider comparing filter *consistency* (NIS/NEES)
   rather than only accuracy.
6. **ML** predicts the RTN error of the EKF forecast from the last K innovations plus horizon/orbit
   features. Split is temporal. Add a ridge/gradient-boosting baseline before claiming the recurrent net helps.
7. **Conjunctions.** TLEs have no covariance. sigma(age) comes from backtest residual growth per orbit
   class; Pc is an isotropic small-hard-body approximation and only a ranking heuristic. Expect many false alarms.

## Verification status
- Tested here: unit tests, synthetic backtest (all filters), conjunction screening, figures, `ml.py` data
  preparation.
- NOT tested here: real Space-Track/CelesTrak download (no network in the build sandbox), `torch` training
  (`train_ml.py`; torch could not be installed there), and the Streamlit dashboard UI (syntax-checked only).
  Expect small fixes when you first run these.

## Mapping to the 15-week plan
Weeks 1-3 data.py, sgp4model.py, LinearKF | 4-6 tune R/Q, EKF/UKF | 7-9 scale to 50-100 objects, ml.py |
10-11 evaluate.py (horizons 1/3/7 d, per class, RTN) | 12-13 conjunction.py, dashboard, report | 14-15 buffer.

## Research extensions (v2)
```bash
python scripts/research_extras.py          # residual models on SGP4, learned error bound, TLE-age study,
                                           # cross-breakup transfer, feature importance, decay rates
python scripts/train_ml.py --base sgp4 --cell transformer   # any of gru / lstm / transformer, base ekf / ukf / sgp4
python scripts/export_forecasts.py         # EKF/UKF 7-day forecasts for the website's compare view
python scripts/make_benchmark.py           # benchmark manifest, splits and baselines (see BENCHMARK.md)
python scripts/export_web_data.py          # refresh web/data.json after any of the above
python scripts/alert_watch.py --watch 29268 --threshold-km 5   # collision alerts (cron + optional e-mail)
```
Whole pipeline in one go: `bash scripts/refresh_all.sh`.
Findings: `results/research/FINDINGS.md`. Deployment: `DEPLOY.md` (Render, Docker, any server).
# orbit-watch
