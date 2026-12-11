"""Residual GRU / LSTM / Transformer that corrects a physics forecast (EKF or raw SGP4).

Input per sample (one filter forecast at one horizon):
  sequence : last K one-step innovations of the EKF, each [dt_days, iR, iT, iN] (km)
  static   : [horizon_d, a/1e4, e, inc/100, bstar*1e4]
Target   : RTN error of the EKF forecast (truth - prediction), 3 components (km)
Split is *temporal* (by origin epoch), never random, to avoid look-ahead leakage.
"""
import numpy as np
import pandas as pd

SEQ_COLS = None


def build_arrays(df, K=5):
    scols = [f"s{k}" for k in range(4 * K)]
    seq = np.array(df[scols].to_numpy(float), dtype=float, copy=True).reshape(-1, K, 4)   # writable copy (pandas 3 returns read-only views)
    seq[..., 1:] /= 5.0                                  # km -> ~unit scale
    static = np.c_[df.horizon_d, df.a / 1e4, df.ecc, df.inc / 100.0, df.B * 1e4]
    y = np.array(df[["eR", "eT", "eN"]].to_numpy(float), dtype=float, copy=True)
    return seq.astype(np.float32), static.astype(np.float32), y.astype(np.float32)


def temporal_split(df, train_frac=0.6, val_frac=0.15):
    q = df.origin_jd.quantile([train_frac, train_frac + val_frac]).to_numpy()
    return df.origin_jd <= q[0], (df.origin_jd > q[0]) & (df.origin_jd <= q[1]), df.origin_jd > q[1]


def train_and_eval(df, cell="gru", K=5, hidden=32, epochs=300, lr=3e-3, patience=30, seed=0):
    import torch
    import torch.nn as nn
    torch.manual_seed(seed)
    df = df.dropna(subset=["B", "a"]).reset_index(drop=True)
    tr, va, te = temporal_split(df)
    seq, st, y = build_arrays(df, K)
    st_mu, st_sd = st[tr].mean(0), st[tr].std(0) + 1e-6
    y_sd = y[tr].std(0) + 1e-6
    T = lambda a: torch.tensor(a)
    st_n, y_n = (st - st_mu) / st_sd, y / y_sd

    class Net(nn.Module):
        def __init__(s):
            super().__init__()
            if cell == "transformer":
                s.inp = nn.Linear(4, hidden)
                s.pos = nn.Parameter(torch.zeros(1, K, hidden))
                layer = nn.TransformerEncoderLayer(hidden, nhead=4, dim_feedforward=64, dropout=0.1, batch_first=True)
                s.enc = nn.TransformerEncoder(layer, num_layers=2)
            else:
                s.rnn = (nn.GRU if cell == "gru" else nn.LSTM)(4, hidden, batch_first=True)
            s.head = nn.Sequential(nn.Linear(hidden + st.shape[1], 64), nn.ReLU(), nn.Linear(64, 3))

        def forward(s, q, z):
            if cell == "transformer":
                o = s.enc(s.inp(q) + s.pos)
            else:
                o, _ = s.rnn(q)
            return s.head(torch.cat([o[:, -1], z], 1))

    net = Net()
    opt = torch.optim.Adam(net.parameters(), lr=lr, weight_decay=1e-4)
    loss_fn = nn.HuberLoss(delta=1.0)
    D = {k: (T(seq[m]), T(st_n[m]), T(y_n[m])) for k, m in (("tr", tr), ("va", va), ("te", te))}
    best, best_state, bad = np.inf, None, 0
    for ep in range(epochs):
        net.train()
        perm = torch.randperm(len(D["tr"][0]))
        for i in range(0, len(perm), 256):
            b = perm[i:i + 256]
            opt.zero_grad()
            loss = loss_fn(net(D["tr"][0][b], D["tr"][1][b]), D["tr"][2][b])
            loss.backward(); opt.step()
        net.eval()
        with torch.no_grad():
            v = loss_fn(net(D["va"][0], D["va"][1]), D["va"][2]).item()
        if v < best - 1e-5:
            best, bad = v, 0
            best_state = {k: t.clone() for k, t in net.state_dict().items()}
        else:
            bad += 1
            if bad >= patience:
                break
    net.load_state_dict(best_state)
    net.eval()
    with torch.no_grad():
        corr = net(D["te"][0], D["te"][1]).numpy() * y_sd
    out = df[te].copy()
    err = y[te] - corr
    base = str(df["method"].iloc[0]) if "method" in df else "ekf"
    out["method"] = f"{base}+{cell}"
    out["eR"], out["eT"], out["eN"] = err[:, 0], err[:, 1], err[:, 2]
    out["err3d"] = np.linalg.norm(err, axis=1)
    return out, df[te], dict(epochs=ep + 1, val_loss=best, n_train=int(tr.sum()), n_test=int(te.sum()))
