"""Asking somebody else's server for something, patiently.

Every catalogue and image service the bake uses is shared, free and now and then down for minutes.
A bake of many blocks makes hundreds of these requests, so one 504 must not end it. (2026-12-26:
one from USGS's product catalogue ended the first block of a Beltway bake after 40 seconds; the
same request a moment later was answered at once.)
"""
from __future__ import annotations

import time

import requests

#: who asks: the program's kind, not whose it is
AGENT = "map-bake/1.0"
#: ten seconds, twenty, forty, then a minute at a time: about seven minutes of outage passes
TRIES = 9


def new_session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = AGENT
    return s


def ask(session, method: str, url: str, *, tries: int = TRIES, json_body: bool = False, **kw):
    """One answer from `url`: a 5xx, a 429 or a broken connection is asked again; any other 4xx is
    returned for the caller to judge. With `json_body`, a 200 that is not JSON (an error page from a
    busy server) counts as no answer too, and is asked again."""
    last: Exception | None = None
    for attempt in range(tries):
        try:
            r = getattr(session, method)(url, **kw)
            if r.status_code < 500 and r.status_code != 429:
                if json_body and r.status_code < 400:
                    r.json()
                return r
            last = RuntimeError(f"HTTP {r.status_code}")
        except (OSError, ValueError) as exc:  # a dropped line, a timeout, a page that is not JSON
            last = exc
        if attempt + 1 < tries:
            wait = min(60, 10 * 2**attempt)
            print(f"  net     {url.split('/')[2]}: {type(last).__name__} {str(last)[:120]}; asking again in {wait}s", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"{url}: {last}")


def ask_json(session, method: str, url: str, **kw):
    """The JSON at `url`; a 4xx raises."""
    r = ask(session, method, url, json_body=True, **kw)
    r.raise_for_status()
    return r.json()
