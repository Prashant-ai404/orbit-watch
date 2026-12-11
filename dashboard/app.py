"""Streamlit dashboard:  streamlit run dashboard/app.py   (reads ./results/*.csv)"""
from pathlib import Path
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

RES = Path(__file__).resolve().parents[1] / "results"
st.set_page_config(page_title="Debris trajectory forecasting", layout="wide")
st.title("Space-debris trajectory forecasting: SGP4 + Kalman filtering")

def load(name):
    p = RES / name
    return pd.read_csv(p) if p.exists() else None

bt, summ, ml, conj, snap = (load(n) for n in
                            ("backtest.csv", "summary.csv", "ml_summary.csv", "conjunctions.csv", "positions_snapshot.csv"))
if bt is None:
    st.error("results/backtest.csv not found - run scripts/run_backtest.py first.")
    st.stop()

t1, t2, t3, t4 = st.tabs(["Forecast accuracy", "Per-object", "ML comparison", "Conjunctions"])
with t1:
    classes = sorted(bt.orbit_class.unique())
    c = st.selectbox("Orbit class", classes)
    metric = st.radio("Metric", ["median_3d", "p90_3d", "med_abs_T", "med_abs_R", "med_abs_N"], horizontal=True)
    d = summ[summ.orbit_class == c]
    st.plotly_chart(px.line(d, x="horizon_nom", y=metric, color="method", markers=True, log_y=True,
                            labels={"horizon_nom": "horizon [days]", metric: "km"}), width="stretch")
    st.dataframe(d.round(2), width="stretch")
with t2:
    obj = st.selectbox("Object (NORAD id)", sorted(bt.norad.unique()))
    h = st.selectbox("Horizon [days]", sorted(bt.horizon_nom.unique()))
    d = bt[(bt.norad == obj) & (bt.horizon_nom == h)]
    st.plotly_chart(px.line(d, x="origin_jd", y="err3d", color="method", markers=True, log_y=True,
                            labels={"origin_jd": "forecast origin (JD)", "err3d": "3-D error [km]"}), width="stretch")
    st.plotly_chart(px.box(d.melt(id_vars="method", value_vars=["eR", "eT", "eN"]), x="variable", y="value",
                           color="method", labels={"value": "km", "variable": "RTN component"}), width="stretch")
with t3:
    if ml is None:
        st.info("Run scripts/train_ml.py to populate this tab.")
    else:
        st.plotly_chart(px.bar(ml, x="orbit_class", y="median_3d", color="method", barmode="group",
                               facet_col="horizon_nom", log_y=True, labels={"median_3d": "median 3-D error [km]"}),
                        width="stretch")
with t4:
    if conj is None or conj.empty:
        st.info("No conjunctions under the screening threshold (or screen_conjunctions.py not run).")
    else:
        lvl = st.multiselect("Risk", ["HIGH", "MEDIUM", "LOW"], default=["HIGH", "MEDIUM", "LOW"])
        d = conj[conj.risk.isin(lvl)]
        st.dataframe(d.round(5), width="stretch")
        st.plotly_chart(px.scatter(d, x="hours_from_start", y="miss_km", color="risk", size_max=12,
                                   hover_data=["id1", "id2", "pc_indicative"], log_y=True,
                                   color_discrete_map={"HIGH": "red", "MEDIUM": "orange", "LOW": "gray"}),
                        width="stretch")
    if snap is not None:
        fig = px.scatter_3d(snap, x="x", y="y", z="z", color="orbit_class", hover_name="id", opacity=.85)
        fig.update_traces(marker_size=3)
        st.plotly_chart(fig, width="stretch")
    st.caption("Pc values are indicative (isotropic Gaussian, sigma calibrated from backtest residuals); "
               "TLEs carry no covariance.")
