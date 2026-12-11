"""Orbit Watch local server (standard library only).

    python web/server.py            -> http://localhost:8000

Serves the website in this folder and adds one endpoint that fetches *current* TLEs:

    GET /api/tle?group=cosmos-2251-debris     (any CelesTrak GP group name)
    GET /api/search?q=ISS,25544,KOMPSAT      (names: partial match; numbers: NORAD catalogue id)
    GET /api/fresh?ids=25544,29268           (current TLEs for these ids; the site calls this on load)

Responses are cached on disk for 2 hours: CelesTrak updates GP data a few times a day and
asks clients not to download the same data more often than that.
"""
import argparse
import os
import re
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE / ".tle_cache"
GP = "https://celestrak.org/NORAD/elements/gp.php?{key}={val}&FORMAT=tle"
MAX_AGE_S = 2 * 3600


def get_group(group: str) -> bytes:
    if not re.fullmatch(r"[A-Za-z0-9\-_.]{1,40}", group):
        raise ValueError("bad group name")
    return celestrak("GROUP", group)


def search(q: str) -> bytes:
    """Comma-separated terms; digits -> CATNR (exact id), text -> NAME (partial match)."""
    out, errors, tried = [], [], 0
    for term in [t.strip() for t in q.split(",") if t.strip()][:8]:
        if not re.fullmatch(r"[A-Za-z0-9 \-_.()/+]{2,40}", term):
            continue
        tried += 1
        try:
            out.append(celestrak("CATNR" if term.isdigit() else "NAME", term))
        except RuntimeError:                                 # CelesTrak answered "no GP data found"
            pass
        except Exception as e:                               # noqa: BLE001  network / HTTP failure
            errors.append(str(e))
    if tried and len(errors) == tried:
        raise ConnectionError(f"CelesTrak unreachable: {errors[0]}")
    return b"\n".join(out)


def fresh(ids: str) -> bytes:
    """Current TLEs for a list of NORAD ids (the website's project catalogue), 6 requests at a time."""
    from concurrent.futures import ThreadPoolExecutor
    nums = [i for i in ids.split(",") if i.strip().isdigit()][:200]
    def one(i):
        try:
            return celestrak("CATNR", i.strip()), None
        except RuntimeError:                                 # no GP data (e.g. decayed object)
            return b"", None
        except Exception as e:                               # noqa: BLE001
            return b"", str(e)
    if nums:                                   # probe once: fail fast if CelesTrak is unreachable from this host
        first, err = one(nums[0])
        if err:
            raise ConnectionError(f"CelesTrak unreachable: {err}")
    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(one, nums))
    errs = [e for _, e in res if e]
    if nums and len(errs) == len(nums):
        raise ConnectionError(f"CelesTrak unreachable: {errs[0]}")
    return b"\n".join(b for b, _ in res if b)


def celestrak(key: str, val: str) -> bytes:
    CACHE.mkdir(exist_ok=True)
    f = CACHE / (re.sub(r"[^A-Za-z0-9]+", "_", f"{key}_{val}") + ".tle")
    if f.exists() and time.time() - f.stat().st_mtime < MAX_AGE_S:
        return f.read_bytes()
    req = urllib.request.Request(GP.format(key=key, val=urllib.parse.quote(val)),
                                 headers={"User-Agent": "OrbitWatch/1.0 (research dashboard)"})
    with urllib.request.urlopen(req, timeout=20) as r:
        body = r.read()
    if b"\n1 " not in body and not body.startswith(b"1 "):
        if f.exists():                       # CelesTrak answered with an error page: keep old data
            return f.read_bytes()
        raise RuntimeError(body[:200].decode(errors="replace"))
    f.write_bytes(body)
    return body


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(HERE), **kw)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path in ("/api/tle", "/api/search", "/api/fresh"):
            qs = urllib.parse.parse_qs(u.query)
            try:
                if u.path == "/api/tle":
                    body = get_group(qs.get("group", ["cosmos-2251-debris"])[0])
                elif u.path == "/api/fresh":
                    body = fresh(qs.get("ids", [""])[0])
                else:
                    body = search(qs.get("q", [""])[0])
                code = 200
            except Exception as e:                    # noqa: BLE001
                body, code = f"error: {e}".encode(), 502
            self.send_response(code)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8000)))
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"), help="0.0.0.0 when deployed")
    a = ap.parse_args()
    print(f"Orbit Watch on http://localhost:{a.port}  (Ctrl+C to stop)")
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()
