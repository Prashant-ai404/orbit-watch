# AI-Based Space Debris Trajectory Forecasting Using SGP4 Propagation and Kalman Filtering
*Draft skeleton. Sections 1-5 are written from the implemented design; fill Section 6 from `results/summary.csv`, `ml_summary.csv`, `conjunctions.csv`. Do not use numbers from the synthetic smoke test.*

## Abstract
[150-200 words: problem, approach (SGP4 process model + KF/EKF/UKF + residual GRU), evaluation protocol (rolling-origin, RTN, 1/3/7 d, five orbit classes, N objects), key quantitative findings, conjunction-screening outcome, main limitation (TLE-derived reference).]

## 1. Introduction
Orbital debris growth raises collision risk (Kessler & Cour-Palais, 1978); the 2009 Iridium 33/Cosmos 2251 collision is the canonical example (Kelso, 2009). Public catalogue data are TLEs propagated with SGP4 (Hoots & Roehrich, 1980; Vallado et al., 2006), whose error grows with TLE age and is dominated by the in-track component. This project asks whether sequential filtering of TLE-derived states, and a learned residual correction, improve short-horizon forecasts relative to raw SGP4, and how that changes conjunction screening.
**Research questions.** RQ1: Do EKF/UKF improve over a linear KF and raw SGP4? RQ2: Does a GRU/LSTM residual add value over the EKF alone? RQ3: How do errors vary by orbit class and horizon? RQ4: What does calibrated TLE-level uncertainty imply for conjunction flagging?

## 2. Background
SGP4/SDP4 and mean elements; TEME frame; RTN decomposition; Kalman filter, EKF, UKF (Kalman, 1960; Julier & Uhlmann, 2004); recurrent networks (Hochreiter & Schmidhuber, 1997; Cho et al., 2014); hybrid physics+ML for orbit prediction [add literature survey: ML-augmented SGP4 papers]; conjunction assessment and Pc (Foster & Estes, 1992).

## 3. Data
- Source: Space-Track `gp_history` (window: [dates]), object selection from CelesTrak groups (LEO debris: Cosmos-2251, Iridium-33, Fengyun-1C, Cosmos-1408; SSO: resource; MEO: GPS; GEO; HEO: Molniya), N per class = [ ].
- Cleaning: duplicate epochs < 2 h dropped, SGP4 error states dropped, objects with < 8 TLEs excluded. Table: objects and TLE counts per class.
- Orbit classes: HEO e>0.25; GEO period 1300-1600 min; MEO alt>2000 km; SSO 96-102.5 deg inc, alt<1000 km; else LEO.
- Space-Track terms: raw data not redistributed.

## 4. Methods
### 4.1 Pseudo-measurements and ground-truth protocol
z_i = SGP4(TLE_i, epoch_i) in TEME. Origin i, horizon h: truth = z_j with epoch closest to t_i+h (tolerance 0.5 d). Limitation: truth carries TLE error (~1 km); metrics are floor-limited forecast-consistency measures, not accuracy against radar/laser tracking. [Optional: validate on LAGEOS/GPS precise ephemerides for a subset.]
### 4.2 SGP4 process model
State x=[r, v, B*]. Flow f(x,t,dt): Gauss-Newton fit of mean elements (equinoctial variables) such that SGP4 at epoch reproduces r,v; then SGP4 propagation by dt. Motivation: numerical J2 integration from SGP4 states drifted by hundreds of km/day because SGP4 states are not osculating states of a simple force model.
### 4.3 Filters
- **Linear KF**: 6-state, r''=-n^2 r closed-form F(dt), white-noise-acceleration Q.
- **EKF**: 7-state, Phi by forward finite differences of f, Q = white-noise acceleration (q_acc) + B* random walk (q_B).
- **UKF**: alpha=1, beta=2, kappa=0, 15 sigma points through f.
- Measurement: z=[r,v]+noise, R RTN-structured [sigma_r=(0.05,1.0,0.1) km, sigma_v=1e-5 km/s] (tuned in Section 5.2).
- Forecast: propagate posterior mean through f.
### 4.4 Residual GRU/LSTM
Inputs: last K=5 EKF innovations (dt, iR, iT, iN) + static features (horizon, a, e, i, B*). Target: RTN forecast error of EKF. Huber loss, Adam, early stopping. Temporal split 60/15/25 by origin epoch. [Add ridge/GBM baseline.]
### 4.5 Conjunction screening
7-day SGP4 grid at 30 s, local minima of pair distance < 300 km refined to TCA (bounded scalar minimisation). sigma(age) = (a + b*age) per RTN component and class from backtest 68th-percentile errors; sigma_eff = ||sigma_RTN||/sqrt(3); Pc = HBR^2/(2 sigma^2) exp(-d^2/(2 sigma^2)) with combined sigma and HBR=10 m. Risk: HIGH Pc>1e-4 or d<200 m; MEDIUM Pc>1e-6 or d<1 km. Indicative only.

## 5. Experimental design
### 5.1 Backtest
Rolling origins after 3 warm-up TLEs; horizons 1, 3, 7 d; metrics: median / P90 / mean of 3-D error; median |R|,|T|,|N|; per orbit class and method; methods: SGP4-latest-TLE, KF, EKF, UKF, EKF+GRU, EKF+LSTM.
### 5.2 Tuning (Weeks 4-6)
[Describe how sigma_r, sigma_v, q_acc, q_B were chosen: grid or innovation-based (NIS ~ chi-square 6 dof); tune on the first 50% of time only.]
### 5.3 Statistical treatment
[Paired comparison across objects (Wilcoxon signed-rank on per-object medians); bootstrap CIs over objects, since samples within an object are correlated.]

## 6. Results  *(to fill)*
6.1 Filter comparison (Table: median/P90 3-D error by class x method x horizon). 6.2 RTN breakdown (expect in-track dominance). 6.3 Filter consistency (NIS). 6.4 ML vs no ML on the held-out future period. 6.5 Conjunction screening (counts by risk level, false-alarm discussion, comparison with Space-Track CDM/SOCRATES if obtained). Figures: `results/figures/*.png`, dashboard screenshots.

## 7. Discussion
Interpretation per class (drag-dominated LEO vs. luni-solar-dominated GEO/HEO); why EKF and UKF are expected to be near-identical here (linear measurement, near-linear prediction over 1-7 d); whether ML helps; effect of reference-truth noise; solar-activity dependence [check the period's F10.7].

## 8. Limitations
TLE-derived reference; single time window (solar-activity regime); object sample; no covariance in TLEs so Pc is indicative; maneuvering objects (active satellites) violate the process model; drag parameter B* absorbs unmodelled effects.

## 9. Conclusion and future work
[Findings vs RQ1-RQ4.] Future: precise-ephemeris validation, CDM covariances, learned drag/atmosphere corrections, maneuver detection.

## References
- Cho, K. et al. (2014). Learning phrase representations using RNN encoder-decoder for statistical machine translation. EMNLP.
- Foster, J. L., & Estes, H. S. (1992). A parametric analysis of orbital debris collision probability and maneuver rate for space vehicles. NASA JSC-25898.
- Hochreiter, S., & Schmidhuber, J. (1997). Long short-term memory. Neural Computation, 9(8).
- Hoots, F. R., & Roehrich, R. L. (1980). Models for propagation of NORAD element sets. Spacetrack Report No. 3.
- Julier, S. J., & Uhlmann, J. K. (2004). Unscented filtering and nonlinear estimation. Proc. IEEE, 92(3).
- Kalman, R. E. (1960). A new approach to linear filtering and prediction problems. J. Basic Eng., 82(1).
- Kelso, T. S. (2009). Analysis of the Iridium 33-Cosmos 2251 collision. AAS 09-368.
- Kessler, D. J., & Cour-Palais, B. G. (1978). Collision frequency of artificial satellites. J. Geophys. Res., 83(A6).
- Vallado, D. A., Crawford, P., Hujsak, R., & Kelso, T. S. (2006). Revisiting Spacetrack Report #3. AIAA 2006-6753.
*(Verify citation details before submission.)*
