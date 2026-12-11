# Running the project in VS Code (Windows)

## 1. Open the project
1. Unzip `space_debris_forecasting_full.zip`.
2. VS Code -> File -> Open Folder -> select the **`proj`** folder (the one containing `src/`, `scripts/`, `dashboard/`).
3. Open the terminal: Ctrl+` (PowerShell is fine).

## 2. Create and activate a virtual environment
```powershell
python -m venv venv
venv\Scripts\activate
```
If PowerShell blocks activation, run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then activate again.

Select the interpreter: Ctrl+Shift+P -> "Python: Select Interpreter" -> pick the one inside `venv`.
(This also removes the red "Import numpy could not be resolved" underlines.)

## 3. Install dependencies
```powershell
pip install -r requirements.txt
```
`torch` is large. For a first run you can skip it: remove the `torch` line from
`requirements.txt` and install it later, only when you reach step 8.

## 4. Unit tests (about 1 second)
```powershell
pytest tests/
```
Expected: `4 passed`.

## 5. Offline smoke test (synthetic data, no internet or accounts)
Run in this order:
```powershell
python scripts/run_backtest.py --mode synthetic --n-per-class 6 --days 60
python scripts/screen_conjunctions.py --mode synthetic --n-per-class 6
python scripts/make_figures.py
```
Outputs are written to `results/` (CSV files) and `results/figures/` (PNG plots).

## 6. Dashboard
```powershell
streamlit run dashboard/app.py
```
It opens at http://localhost:8501. Stop it with Ctrl+C in the terminal.
The "ML comparison" tab shows "Run scripts/train_ml.py" until step 8 is done. That is expected.

## 7. Real data (Space-Track account required, free)
Register at https://www.space-track.org, then in PowerShell:
```powershell
$env:SPACETRACK_USER="your-email@example.com"
$env:SPACETRACK_PASS="your-password"   # never commit real credentials
python scripts/fetch_data.py --n-per-class 15 --days 90
python scripts/run_backtest.py --mode real --workers 4
python scripts/screen_conjunctions.py --mode real --days 7
python scripts/make_figures.py
```
The fetch is rate limited and slow. Let it finish. The `export ...` lines in the
README are bash syntax and do not work in PowerShell.

## 8. ML comparison (needs torch)
```powershell
python scripts/train_ml.py --cell gru
```
Then refresh the dashboard's "ML comparison" tab.

## Status of each step
| Step | Tested? |
|---|---|
| 4 unit tests, 5 synthetic backtest/conjunctions/figures, 6 dashboard | Run and passing |
| 7 real-data fetch and backtest | Never run (needs network and your Space-Track login) |
| 8 `train_ml.py` | Never run (torch could not be installed in the test environment) |

If a step errors, copy the full traceback and the exact command you ran.

## 9. New website (Orbit Watch)
```powershell
python scripts/export_web_data.py      # results + latest TLEs -> web/data.json
python web/server.py                   # http://localhost:8000
```
The "Fetch live" button in the Data tab downloads current TLEs from CelesTrak through the local server
(cached 2 h). You can also drop any CelesTrak .tle/.txt file onto the page.
