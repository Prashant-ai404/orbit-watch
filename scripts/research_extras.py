"""Extra research analyses on results/backtest.csv (no new downloads needed).

    python scripts/research_extras.py            # all parts, ~5-15 min on a laptop CPU
    python scripts/research_extras.py --no-torch # skip GRU/Transformer training

Writes results/research/*.csv, results/figures/research_*.png and results/research/FINDINGS.md

Parts
  A  residual correction of the *SGP4* forecast (Ridge, gradient boosting, GRU, Transformer)
  B  learned uncertainty: 90% error quantile (gradient boosting) vs per-class empirical q90
  C  TLE age vs screening: when can the indicative Pc still reach MEDIUM / HIGH?
  D  cross-breakup transfer: train on one debris cloud, test on another
  E  grouped permutation importance (what drives the in-track error?)
  F  orbital decay rates from TLE history (semi-major-axis trend per object)
All splits are temporal (60 / 15 / 25 % by origin epoch), the same as src/debris/ml.py.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

import _path
from debris.data import load_history
from debris.ml import temporal_split

RES = _path.ROOT / "results"
OUT = RES / "research"
FIG = RES / "figures"
MU, RE = 398600.4418, 6378.137
KEY = ["norad", "origin_jd", "horizon_nom"]
SEQ = [f"s{k}" for k in range(20)]


def load():
    bt = pd.read_csv(RES / "backtest.csv")
    cat = pd.read_csv(_path.ROOT / "data" / "catalog.csv")
    ekf = bt[bt.method == "ekf"]
    sg = bt[bt.method == "sgp4"].drop(columns="B").merge(ekf[KEY + ["B"]], on=KEY, how="left")
    sg = sg.dropna(subset=["B", "a"]).merge(cat[["norad", "name"]], on="norad", how="left").reset_index(drop=True)
    ekf = ekf.dropna(subset=["B", "a"]).merge(cat[["norad", "name"]], on="norad", how="left").reset_index(drop=True)
    return bt, sg, ekf


def features(df):
    X = pd.DataFrame(index=df.index)
    h = df.horizon_d
    X["horizon"] = h
    X["h2"] = h**2
    X["a"] = df.a
    X["alt"] = df.a - RE
    X["ecc"], X["inc"] = df.ecc, df.inc
    X["n_rev_day"] = np.sqrt(MU / df.a**3) * 86400 / (2 * np.pi)
    X["B"] = df.B * 1e4
    X["hB"] = h * df.B * 1e4               # drag acts ~ linearly in time on along-track drift
    X["h2B"] = h**2 * df.B * 1e4
    X["hn"] = h * X.n_rev_day
    for c in SEQ:
        X[c] = df[c]
    X["last_gap"] = df.s16
    X["inn_T_mean"] = df[["s2", "s6", "s10", "s14", "s18"]].mean(axis=1)
    X["inn_T_trend"] = df.s18 - df.s2
    for c in ("LEO", "SSO", "MEO", "GEO", "HEO"):
        X[f"cls_{c}"] = (df.orbit_class == c).astype(float)
    return X


GROUPS = {
    "Forecast horizon": ["horizon", "h2"],
    "Orbit geometry (a, e, i, n)": ["a", "alt", "ecc", "inc", "n_rev_day", "hn"] + [f"cls_{c}" for c in ("LEO", "SSO", "MEO", "GEO", "HEO")],
    "Drag (B* and its interactions)": ["B", "hB", "h2B"],
    "Recent EKF innovations": SEQ + ["inn_T_mean", "inn_T_trend"],
    "TLE update gap": ["last_gap"],
}


def corrected_err(df, pred):
    e = df[["eR", "eT", "eN"]].to_numpy() - pred
    return np.linalg.norm(e, axis=1)


def fit_residual(Xtr, Ytr, kind):
    from sklearn.ensemble import HistGradientBoostingRegressor
    from sklearn.linear_model import RidgeCV
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    models = []
    for k in range(3):
        if kind == "ridge":
            m = make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(-3, 3, 13)))
        else:
            m = HistGradientBoostingRegressor(loss="absolute_error", max_iter=400, learning_rate=0.05,
                                              max_leaf_nodes=31, min_samples_leaf=40, random_state=0)
        models.append(m.fit(Xtr, Ytr[:, k]))
    return models


def predict(models, X):
    return np.column_stack([m.predict(X) for m in models])


def med_table(df, err, method):
    d = df[["orbit_class", "horizon_nom"]].copy()
    d["err3d"] = err
    g = d.groupby(["orbit_class", "horizon_nom"]).err3d
    return g.median().rename("median_3d").to_frame().join(g.quantile(0.9).rename("p90_3d")).join(g.size().rename("n")).reset_index().assign(method=method)


# ----------------------------------------------------------------------------- A
def part_a(sg, ekf, use_torch):
    tr, va, te = temporal_split(sg)
    X, Y = features(sg), sg[["eR", "eT", "eN"]].to_numpy()
    trv = tr | va
    rows = [med_table(sg[te], sg.err3d[te].to_numpy(), "SGP4 (raw)")]
    models = {}
    for kind, label in (("ridge", "SGP4 + Ridge"), ("gbm", "SGP4 + gradient boosting")):
        models[kind] = fit_residual(X[trv], Y[trv], kind)
        rows.append(med_table(sg[te], corrected_err(sg[te], predict(models[kind], X[te])), label))
    etr, eva, ete = temporal_split(ekf)
    rows.append(med_table(ekf[ete], ekf.err3d[ete].to_numpy(), "EKF (raw)"))
    mg = fit_residual(features(ekf)[etr | eva], ekf[["eR", "eT", "eN"]].to_numpy()[etr | eva], "gbm")
    rows.append(med_table(ekf[ete], corrected_err(ekf[ete], predict(mg, features(ekf)[ete])), "EKF + gradient boosting"))
    info = {}
    if use_torch:
        from debris.ml import train_and_eval
        for cell in ("gru", "transformer"):
            out, base_te, inf = train_and_eval(sg.assign(method="sgp4"), cell=cell)
            rows.append(med_table(out, out.err3d.to_numpy(), f"SGP4 + {cell.upper() if cell == 'gru' else 'Transformer'}"))
            info[f"sgp4+{cell}"] = inf
        out, _, inf = train_and_eval(ekf.assign(method="ekf"), cell="transformer")
        rows.append(med_table(out, out.err3d.to_numpy(), "EKF + Transformer"))
        info["ekf+transformer"] = inf
    res = pd.concat(rows, ignore_index=True)
    res.to_csv(OUT / "residual_models.csv", index=False)
    return res, models["gbm"], (X, Y, tr, va, te), info


# ----------------------------------------------------------------------------- B
def part_b(sg, X, tr, va, te):
    from sklearn.ensemble import HistGradientBoostingRegressor
    trv = tr | va
    y = np.log(sg.err3d.clip(lower=1e-3))
    q90 = HistGradientBoostingRegressor(loss="quantile", quantile=0.9, max_iter=400, learning_rate=0.05,
                                        min_samples_leaf=40, random_state=0).fit(X[trv], y[trv])
    pred = np.exp(q90.predict(X[te]))
    base = sg[trv].groupby(["orbit_class", "horizon_nom"]).err3d.quantile(0.9).rename("q90_base")
    d = sg[te][["orbit_class", "horizon_nom", "err3d"]].join(base, on=["orbit_class", "horizon_nom"])
    d["q90_model"] = pred

    def pinball(q, e, a=0.9):
        return np.mean(np.maximum(a * (e - q), (a - 1) * (e - q)))
    out = []
    for (c, h), g in d.groupby(["orbit_class", "horizon_nom"]):
        out.append(dict(orbit_class=c, horizon_nom=h, n=len(g),
                        coverage_base=(g.err3d <= g.q90_base).mean(), coverage_model=(g.err3d <= g.q90_model).mean(),
                        median_width_base=g.q90_base.median(), median_width_model=g.q90_model.median(),
                        pinball_base=pinball(g.q90_base, g.err3d), pinball_model=pinball(g.q90_model, g.err3d)))
    res = pd.DataFrame(out)
    res.to_csv(OUT / "uncertainty_quantile.csv", index=False)
    return res


# ----------------------------------------------------------------------------- C
def part_c():
    sig = pd.read_csv(RES / "sigma.csv")
    ages = np.linspace(0, 60, 601)
    rows, curves = [], {}
    for c, g in sig.groupby("orbit_class"):
        comp = {r.comp: (r.a, r.b) for r in g.itertuples()}
        s_eff = np.maximum(np.sqrt(sum((a + b * ages) ** 2 for a, b in comp.values())) / np.sqrt(3), 0.5)
        s_pair = np.sqrt(2) * s_eff                       # two objects of the same class
        pc_max = 0.01**2 / (2 * s_pair**2)                # Pc at zero miss distance, HBR = 10 m
        curves[c] = dict(age=ages[::10].round(2).tolist(), sigma_pair=s_pair[::10].round(3).tolist())
        rows.append(dict(orbit_class=c, sigma_pair_at_1d=float(np.interp(1, ages, s_pair)),
                         sigma_pair_at_7d=float(np.interp(7, ages, s_pair)),
                         max_age_days_for_MEDIUM=float(ages[pc_max > 1e-6].max()) if (pc_max > 1e-6).any() else 0.0,
                         HIGH_reachable_by_Pc=bool((pc_max > 1e-4).any())))
    res = pd.DataFrame(rows)
    res.to_csv(OUT / "tle_age_screening.csv", index=False)
    return res, curves


# ----------------------------------------------------------------------------- D
def part_d(sg, X, Y, tr, va, te):
    clouds = {"Cosmos 2251": sg.name.str.contains("COSMOS 2251", na=False),
              "Fengyun-1C": sg.name.str.contains("FENGYUN 1C", na=False)}
    trv = tr | va
    rows = []
    for src, ms in clouds.items():
        m = fit_residual(X[trv & ms], Y[trv & ms], "gbm")
        for dst, md in clouds.items():
            sel = te & md
            raw = sg.err3d[sel].median()
            cor = np.median(corrected_err(sg[sel], predict(m, X[sel])))
            rows.append(dict(train_on=src, test_on=dst, n_test=int(sel.sum()), raw_median_km=raw,
                             corrected_median_km=cor, change_pct=100 * (cor / raw - 1)))
    res = pd.DataFrame(rows)
    res.to_csv(OUT / "breakup_transfer.csv", index=False)
    return res


# ----------------------------------------------------------------------------- E
def part_e(sg, gbm, X, te, n=6000, reps=3):
    rng = np.random.default_rng(0)
    idx = np.flatnonzero(te.to_numpy())
    idx = rng.choice(idx, min(n, len(idx)), replace=False)
    Xs, y = X.iloc[idx].copy(), sg.eT.to_numpy()[idx]
    base = np.mean(np.abs(y - gbm[1].predict(Xs)))
    rows = []
    for g, cols in GROUPS.items():
        inc = []
        for _ in range(reps):
            Xp = Xs.copy()
            perm = rng.permutation(len(Xp))
            Xp[cols] = Xp[cols].to_numpy()[perm]
            inc.append(np.mean(np.abs(y - gbm[1].predict(Xp))) - base)
        rows.append(dict(feature_group=g, mae_increase_km=float(np.mean(inc)), base_mae_km=base))
    res = pd.DataFrame(rows).sort_values("mae_increase_km", ascending=False)
    res.to_csv(OUT / "importance_intrack.csv", index=False)
    return res


# ----------------------------------------------------------------------------- F
def part_f():
    from sgp4.api import Satrec
    cat = pd.read_csv(_path.ROOT / "data" / "catalog.csv")
    rows = []
    for r in cat.itertuples():
        p = _path.ROOT / "data" / "tle_history" / f"{r.norad}.tle"
        if not p.exists():
            continue
        jd, a, bs = [], [], []
        for l1, l2 in load_history(p):
            s = Satrec.twoline2rv(l1, l2)
            n = s.no_kozai / 60.0
            jd.append(s.jdsatepoch + s.jdsatepochF); a.append((MU / n**2) ** (1 / 3)); bs.append(s.bstar)
        jd, a = np.array(jd), np.array(a)
        if len(jd) < 8 or np.ptp(jd) < 10:
            continue
        slope = np.polyfit(jd - jd[0], a, 1)[0] * 365.25
        rows.append(dict(norad=r.norad, name=r.name, orbit_class=r.orbit_class, n_tle=len(jd), span_days=float(np.ptp(jd)),
                         mean_alt_km=float(a.mean() - RE), da_dt_km_per_year=float(slope), bstar_median=float(np.median(bs))))
    res = pd.DataFrame(rows)
    res.to_csv(OUT / "decay_rates.csv", index=False)
    return res


# ----------------------------------------------------------------------------- figures + findings
def figures(A, B, Cc, E):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({"figure.dpi": 130, "axes.grid": True, "grid.alpha": .3})
    a7 = A[A.horizon_nom == 7]
    methods = [m for m in ["SGP4 (raw)", "SGP4 + Ridge", "SGP4 + gradient boosting", "SGP4 + GRU", "SGP4 + Transformer", "EKF (raw)", "EKF + gradient boosting", "EKF + Transformer"] if m in set(a7.method)]
    classes = sorted(a7.orbit_class.unique())
    fig, ax = plt.subplots(figsize=(11, 4.2))
    w = 0.8 / len(methods)
    for k, m in enumerate(methods):
        v = [a7[(a7.method == m) & (a7.orbit_class == c)].median_3d.squeeze() for c in classes]
        ax.bar(np.arange(len(classes)) + k * w, v, w, label=m)
    ax.set_xticks(np.arange(len(classes)) + w * (len(methods) - 1) / 2, classes)
    ax.set_yscale("log"); ax.set_ylabel("median 3-D error at 7 d [km]"); ax.legend(fontsize=8, ncol=2)
    ax.set_title("Residual correction on held-out test period (7-day horizon)")
    fig.tight_layout(); fig.savefig(FIG / "research_residual_7d.png"); plt.close(fig)

    fig, ax = plt.subplots(figsize=(6.5, 4))
    for c, cv in Cc.items():
        ax.plot(cv["age"], cv["sigma_pair"], label=c)
    ax.axhline(7.07, ls="--", c="k", lw=1); ax.text(1, 7.6, "Pc can reach MEDIUM (1e-6) only below this line", fontsize=8)
    ax.axhline(0.707, ls=":", c="k", lw=1); ax.text(1, 0.76, "HIGH (1e-4) needs σ below this", fontsize=8)
    ax.set_yscale("log"); ax.set_xlabel("TLE age [days]"); ax.set_ylabel("combined σ of a pair [km]"); ax.legend()
    ax.set_title("TLE age vs. what the indicative Pc can still flag")
    fig.tight_layout(); fig.savefig(FIG / "research_tle_age.png"); plt.close(fig)

    fig, ax = plt.subplots(figsize=(6.5, 3.4))
    ax.barh(E.feature_group[::-1], E.mae_increase_km[::-1], color="#2f9be0")
    ax.set_xlabel("increase in in-track MAE when shuffled [km]"); ax.set_title("What drives the in-track error (gradient boosting, SGP4 base)")
    fig.tight_layout(); fig.savefig(FIG / "research_importance.png"); plt.close(fig)

    fig, ax = plt.subplots(figsize=(7, 3.6))
    lab = B.orbit_class + " " + B.horizon_nom.astype(str) + "d"
    x = np.arange(len(B))
    ax.bar(x - .2, B.coverage_base, .4, label="per-class empirical q90"); ax.bar(x + .2, B.coverage_model, .4, label="gradient-boosting q90")
    ax.axhline(.9, c="k", ls="--", lw=1); ax.set_xticks(x, lab, rotation=60, fontsize=8); ax.set_ylim(0.5, 1)
    ax.set_ylabel("test coverage"); ax.legend(fontsize=8); ax.set_title("Is the 90% error bound honest on the future period?")
    fig.tight_layout(); fig.savefig(FIG / "research_quantile.png"); plt.close(fig)


def findings(A, B, C, D, E, F, info):
    def m(meth, c, h=7):
        r = A[(A.method == meth) & (A.orbit_class == c) & (A.horizon_nom == h)]
        return float(r.median_3d.iloc[0]) if len(r) else np.nan
    classes = sorted(A.orbit_class.unique())
    lines = ["# Research findings (auto-generated by scripts/research_extras.py)", "",
             "All numbers are on the held-out *future* test period (last 25 % of forecast origins).", "",
             "## A. Correcting the best model (SGP4) instead of the EKF", "",
             "| class | " + " | ".join(sorted(set(A.method), key=list(A.method.unique()).index)) + " |",
             "|---|" + "---|" * A.method.nunique()]
    for c in classes:
        lines.append(f"| {c} 7 d | " + " | ".join(f"{m(x, c):.2f}" for x in A.method.unique()) + " |")
    best = {c: min(A.method.unique(), key=lambda x: m(x, c)) for c in classes}
    lines += ["", "Best 7-day method per class: " + ", ".join(f"{c}: {b}" for c, b in best.items()), ""]
    if info:
        lines.append("Neural training info: " + json.dumps(info))
    lines += ["", "## B. Learned 90 % error bound", "",
              f"Mean test coverage: empirical-q90 {B.coverage_base.mean():.3f}, gradient-boosting q90 {B.coverage_model.mean():.3f} (target 0.90).",
              f"Mean pinball loss: empirical {B.pinball_base.mean():.3f} km, model {B.pinball_model.mean():.3f} km (lower is better).", "",
              "## C. TLE age and probability dilution", "",
              "With HBR = 10 m, Pc at zero miss is HBR²/(2σ²). HIGH (1e-4) needs a pair σ below 0.71 km; MEDIUM (1e-6) below 7.1 km.", ""]
    for r in C.itertuples():
        lines.append(f"- {r.orbit_class}: pair σ {r.sigma_pair_at_1d:.2f} km at 1 d, {r.sigma_pair_at_7d:.1f} km at 7 d; "
                     f"MEDIUM reachable only while TLEs are younger than {r.max_age_days_for_MEDIUM:.1f} d; HIGH by Pc {'possible' if r.HIGH_reachable_by_Pc else 'never (σ floor 0.5 km)'}.")
    lines += ["", "So with this σ model HIGH can only be triggered by the miss-distance rule (< 200 m), never by Pc. Fresh TLEs or real covariances are required.", "",
              "## D. Cross-breakup transfer (gradient boosting on SGP4, median 3-D error over all horizons)", "",
              D.round(3).to_markdown(index=False) if hasattr(D, "to_markdown") else D.round(3).to_string(index=False), "",
              "## E. What drives the in-track error", "", E.round(3).to_string(index=False), "",
              "## F. Orbital decay (semi-major-axis trend)", "",
              F.sort_values("da_dt_km_per_year").head(8).round(3).to_string(index=False), "",
              "Re-entry dates need decay messages or a drag model with space-weather input; the trend above is a screening indicator only."]
    (OUT / "FINDINGS.md").write_text("\n".join(lines))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-torch", action="store_true")
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True); FIG.mkdir(parents=True, exist_ok=True)
    bt, sg, ekf = load()
    print(f"sgp4 rows {len(sg)}, ekf rows {len(ekf)}")
    A, gbm, (X, Y, tr, va, te), info = part_a(sg, ekf, not a.no_torch); print("A done")
    B = part_b(sg, X, tr, va, te); print("B done")
    C, curves = part_c(); print("C done")
    D = part_d(sg, X, Y, tr, va, te); print("D done")
    E = part_e(sg, gbm, X, te); print("E done")
    F = part_f(); print("F done")
    figures(A, B, curves, E)
    findings(A, B, C, D, E, F, info)
    json.dump(dict(residual=A.round(4).to_dict("records"), quantile=B.round(4).to_dict("records"),
                   age=C.round(4).to_dict("records"), age_curves=curves, transfer=D.round(4).to_dict("records"),
                   importance=E.round(4).to_dict("records"), decay=F.round(4).to_dict("records")),
              open(OUT / "research.json", "w"))
    print((OUT / "FINDINGS.md").read_text())


if __name__ == "__main__":
    main()
