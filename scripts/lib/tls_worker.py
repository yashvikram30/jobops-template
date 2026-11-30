#!/usr/bin/env python3
"""
TLS-fingerprint worker for the Node scouts (curl_cffi, same approach as
github.com/your-handle/example-scraper branch `curl-cffi`: impersonate a real Chrome
TLS + HTTP/2 fingerprint instead of Node's own, which several job boards 403 on).

Protocol: one JSON object per line on stdin, one JSON object per line on stdout.
  in : {"id": 1, "url": "...", "method": "GET", "headers": {}, "body": "...", "timeout": 20,
        "redirect": true, "impersonate": "chrome"}
  out: {"id": 1, "status": 200, "url": "<final>", "headers": {"content-type": "..."}, "body": "..."}
       {"id": 1, "error": "..."}                         (transport failure, no HTTP status)

Requests run on a small thread pool, one curl_cffi Session per thread (Sessions are not shared).
Install: pip3 install -r scripts/requirements-tls.txt
"""
import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

try:
    from curl_cffi import requests as curl_requests
except ImportError:
    sys.stdout.write(json.dumps({"id": 0, "fatal": "curl_cffi not installed"}) + "\n")
    sys.stdout.flush()
    sys.exit(3)

LOCAL = threading.local()
OUT_LOCK = threading.Lock()


def session(impersonate: str):
    sessions = getattr(LOCAL, "sessions", None)
    if sessions is None:
        sessions = LOCAL.sessions = {}
    if impersonate not in sessions:
        sessions[impersonate] = curl_requests.Session(impersonate=impersonate)
    return sessions[impersonate]


def handle(req: dict) -> dict:
    rid = req.get("id")
    try:
        method = (req.get("method") or "GET").upper()
        r = session(req.get("impersonate") or "chrome").request(
            method,
            req["url"],
            headers=req.get("headers") or None,
            data=req.get("body"),
            timeout=req.get("timeout") or 20,
            allow_redirects=bool(req.get("redirect", True)),
        )
        return {
            "id": rid,
            "status": r.status_code,
            "url": str(r.url),
            "headers": {k.lower(): v for k, v in r.headers.items()},
            "body": r.content.decode("utf-8", "replace"),
        }
    except Exception as e:  # transport-level failure: DNS, TLS, timeout
        return {"id": rid, "error": f"{type(e).__name__}: {e}"}


def main() -> None:
    pool = ThreadPoolExecutor(max_workers=6)

    def run(line: str) -> None:
        try:
            res = handle(json.loads(line))
        except Exception as e:
            res = {"id": None, "error": f"bad request: {e}"}
        with OUT_LOCK:
            sys.stdout.write(json.dumps(res) + "\n")
            sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if line:
            pool.submit(run, line)
    pool.shutdown(wait=True)


if __name__ == "__main__":
    main()
