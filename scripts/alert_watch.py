"""Collision alert watcher: screen watched satellites against debris groups and alert on close approaches.

    python scripts/alert_watch.py --watch 25544,29268 --groups cosmos-2251-debris,fengyun-1c-debris \
        --days 1 --threshold-km 5

Run it on a schedule (cron / Task Scheduler / a GitHub Actions cron), e.g. every 6 hours:
    0 */6 * * *  cd /path/to/proj && venv/bin/python scripts/alert_watch.py --watch 29268 >> alerts.log

Alerts are printed, appended to results/alerts.csv, and e-mailed if these environment variables are set:
    SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASS, ALERT_TO (comma-separated)
Pc uses the backtest sigma(age) model (results/sigma.csv) and is indicative only.
"""
import argparse
import os
import smtplib
from email.message import EmailMessage
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from sgp4.api import Satrec, jday

import _path
from debris.conjunction import screen
from debris.data import classify_orbit, parse_tles

GP = "https://celestrak.org/NORAD/elements/gp.php"
CACHE = _path.ROOT / "web" / ".tle_cache"


def fetch(params, name):
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"alert_{name}.tle"
    import time
    if f.exists() and time.time() - f.stat().st_mtime < 7200:   # CelesTrak: at most every 2 h
        return f.read_text()
    r = requests.get(GP, params={**params, "FORMAT": "tle"}, timeout=60)
    r.raise_for_status()
    f.write_text(r.text)
    return r.text


def send_mail(subject, body):
    host, to = os.environ.get("SMTP_HOST"), os.environ.get("ALERT_TO")
    if not host or not to:
        return False
    msg = EmailMessage()
    msg["Subject"], msg["From"], msg["To"] = subject, os.environ.get("SMTP_USER", "orbit-watch"), to
    msg.set_content(body)
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", 587))) as s:
        s.starttls()
        if os.environ.get("SMTP_USER"):
            s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"])
        s.send_message(msg)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--watch", required=True, help="comma-separated NORAD ids to protect")
    ap.add_argument("--groups", default="cosmos-2251-debris,iridium-33-debris,fengyun-1c-debris,cosmos-1408-debris")
    ap.add_argument("--days", type=float, default=1.0)
    ap.add_argument("--threshold-km", type=float, default=5.0)
    a = ap.parse_args()

    objs = {}
    for nid in a.watch.split(","):
        for nm, l1, l2 in parse_tles(fetch({"CATNR": nid.strip()}, f"cat{nid.strip()}")):
            objs[int(l1[2:7])] = (nm or nid, l1, l2, True)
    for g in a.groups.split(","):
        for nm, l1, l2 in parse_tles(fetch({"GROUP": g.strip()}, g.strip())):
            objs.setdefault(int(l1[2:7]), (nm, l1, l2, False))
    ids = list(objs)
    sats = [Satrec.twoline2rv(objs[i][1], objs[i][2]) for i in ids]
    classes = [classify_orbit(s) for s in sats]
    watched = {i for i in ids if objs[i][3]}
    print(f"{len(watched)} watched, {len(ids)} objects total")

    now = pd.Timestamp.utcnow()
    jd, fr = jday(now.year, now.month, now.day, now.hour, now.minute, now.second)
    sigma = pd.read_csv(_path.ROOT / "results" / "sigma.csv")
    df, _, _ = screen(sats, ids, classes, sigma, jd + fr, days=a.days, step_s=30.0, report_km=max(50.0, a.threshold_km))
    if df.empty:
        print("no close approaches"); return
    df = df[(df.id1.isin(watched) | df.id2.isin(watched)) & (df.miss_km <= a.threshold_km)]
    if df.empty:
        print(f"no approach under {a.threshold_km} km for watched objects"); return
    df = df.assign(name1=[objs[i][0] for i in df.id1], name2=[objs[i][0] for i in df.id2],
                   tca_utc=[pd.Timestamp((t - 2440587.5) * 86400, unit="s") for t in df.tca_jd], run_utc=now)
    out = _path.ROOT / "results" / "alerts.csv"
    df.to_csv(out, mode="a", header=not out.exists(), index=False)
    lines = [f"{r.tca_utc:%Y-%m-%d %H:%M} UTC  {r.name1} x {r.name2}  miss {r.miss_km:.2f} km  "
             f"v_rel {r.rel_speed_kms:.1f} km/s  Pc~{r.pc_indicative:.1e}  {r.risk}" for r in df.itertuples()]
    body = "\n".join(lines)
    print(body)
    if send_mail(f"[Orbit Watch] {len(df)} close approach(es) under {a.threshold_km} km", body):
        print("e-mail sent")


if __name__ == "__main__":
    main()
