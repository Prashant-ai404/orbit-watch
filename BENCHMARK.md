# Debris-forecast benchmark (TLE-consistency)

A reproducible benchmark for short-horizon orbit forecasting from public TLE histories.

* **Objects**: `benchmark/manifest.csv` - 60 objects, 15 each in LEO (debris), SSO, MEO (GPS), GEO, with the exact TLE window.
* **Data**: not redistributed (Space-Track terms). Re-download with `scripts/fetch_data.py` for the same ids and window.
* **Protocol**: rolling forecast origins after 3 warm-up TLEs; horizons 1/3/7 days; truth = the later TLE nearest origin+h (±0.5 d); errors in RTN.
* **Split**: temporal, boundaries in `benchmark/splits.json`. Train on origins up to `train_end`, tune up to `val_end`, report on the rest.
* **Baselines**: `benchmark/baselines.csv` - SGP4, linear KF, EKF, UKF, EKF+GRU and the residual models from `scripts/research_extras.py`.
* **Metric**: median and P90 of the 3-D error per orbit class and horizon. Report per-object paired tests (Wilcoxon) where claiming an improvement.
* **Known limitation**: the truth is itself a TLE (~1 km error floor) and shares SGP4's processing, which favours the SGP4 baseline. State this when citing.
