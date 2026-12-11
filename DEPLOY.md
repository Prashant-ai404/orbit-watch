# Putting Orbit Watch online

The site is `web/` plus `web/server.py` (standard library only), so any host that runs Python or Docker works.

## Option A: Render.com (free, easiest)
1. Create an empty repository on github.com (e.g. `orbit-watch`, no README). Then in Terminal, inside this folder:
   ```bash
   git init
   git add .
   git commit -m "Orbit Watch"
   git branch -M main
   git remote add origin https://github.com/<your-username>/orbit-watch.git
   git push -u origin main
   ```
   `.gitignore` keeps out `data/`, `results/`, `venv/` and the TLE cache; the site only needs `web/`.
2. On render.com, sign in with GitHub: **New + → Blueprint**, choose the repo, **Apply**. `render.yaml` builds the Dockerfile.
3. The site is live at `https://orbit-watch-xxxx.onrender.com`. "Fetch live" and live satellite search work there.
   Free instances sleep after inactivity; the first visit then takes ~30 s.

## Option B: any Linux server (e.g. a university VM)
```bash
HOST=0.0.0.0 PORT=8000 python3 web/server.py
```
Put nginx or Caddy in front for HTTPS.

## Option C: static only (GitHub Pages / Netlify)
Upload the `web/` folder. Everything works except "Fetch live" and live search (no server for the
CelesTrak proxy); visitors can still drop TLE files.

## Keeping data fresh
On load the site asks the server for current TLEs of the project objects (`/api/fresh`), so the live
map and passes use today's orbits automatically. To refresh the research results too, run
`bash scripts/refresh_all.sh` (needs Space-Track login), then commit and push; Render redeploys.
CelesTrak asks for at most one download of the same data every 2 hours; the server caches for exactly that.
Re-run the research pipeline and `python scripts/export_web_data.py` to refresh the results sections,
then redeploy.
