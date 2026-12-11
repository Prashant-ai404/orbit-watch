# Orbit Watch: start here (Mac)

Do one step at a time. Paste **one line at a time**. If you ever see `[200~` or `bquote>`, press **Ctrl + C** and type the line again.

## Step 1: unzip and open the folder
Unzip `orbit_watch_project_v4.zip` in Downloads. You get a folder called `proj`. Open a new Terminal window:
```zsh
unset zle_bracketed_paste
cd ~/Downloads/Orbit_Watch
pyenv local 3.12.8
python --version
```
You should see `Python 3.12.8`.

## Step 2: install the packages (once)
```zsh
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```
It ends with `Successfully installed ...`. The pip "new release" notice is harmless.

## Step 3: open the website
```zsh
python web/server.py
```
Open http://localhost:8000. After a few seconds a pop-up says the TLEs were updated from CelesTrak.
Stop the server with **Ctrl + C**.

## Step 4 (optional): fresh research results
Leave the website running and open a new Terminal tab (Cmd + T):
```zsh
unset zle_bracketed_paste
cd ~/Downloads/Orbit_Watch
source venv/bin/activate
export SPACETRACK_USER="aishakyaai@gmail.com"
export SPACETRACK_PASS="Orbitavangers11"
echo $SPACETRACK_USER
```
If your email is printed:
```zsh
bash scripts/refresh_all.sh
```
30-90 minutes; it ends with `Done.` Reload the browser page to see the new numbers.

## Every time after today
```zsh
cd ~/Downloads/proj
source venv/bin/activate
python web/server.py
```

## Notes
- Mac commands use `export NAME="value"` and `source venv/bin/activate`. The `$env:` and `venv\Scripts\activate` lines in RUN_IN_VSCODE.md are for Windows only.
- Never commit or share your Space-Track password.
- Putting the site online: see DEPLOY.md.
