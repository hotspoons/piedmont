"""Reading a stranger's website: an address out of map data, which anybody can edit.

WHERE IT MAY GO. http and https on their usual ports, to a public host name: never an IP address, a
bare name or an internal suffix. The name is resolved here and EVERY address it has must be public;
the connection is then made to the address that was checked, not to the name again, so an answer
that changes in between gains nothing. Each redirect is a new address and goes through all of it.

Behind a proxy ($HTTPS_PROXY) the proxy resolves names and this process may not be able to. Names are
still held to the rules above, but what they point at is then the proxy's to refuse.

MANNERS. robots.txt first (RFC 9309, wildcards too), one request at a time to a host with a pause
between them, short timeouts, a size limit counted after decompression, a generic User-Agent.
"""
from __future__ import annotations

import ipaddress
import os
import re
import socket
import ssl
import threading
import time
import urllib.request
from dataclasses import dataclass
from urllib.parse import quote, urljoin, urlsplit

import urllib3
from urllib3.connection import HTTPConnection, HTTPSConnection
from urllib3.connectionpool import HTTPConnectionPool, HTTPSConnectionPool

AGENT = "map-bake/1.0"
TOKEN = "map-bake"
CONNECT_S, READ_S, WHOLE_S = 8, 8, 20
REDIRECTS = 5
PAUSE_S = 0.5
#: a host that says "too many" is waited for, this long at most and this often, and then left for the run
BUSY_S, BUSY_TIMES = 60, 4
MAX_DELAY_S = 10
ROBOTS_BYTES = 512 << 10
_INTERNAL = {"local", "localhost", "internal", "intranet", "lan", "home", "corp", "arpa", "test", "example", "invalid", "onion", "svc", "cluster"}


class Refused(Exception):
    """Not asked, or not read: the address, its robots.txt or the answer breaks a rule. Asking again will not help."""


class Unreachable(Exception):
    """The host did not answer properly this time."""


class Busy(Unreachable):
    """The host asked for fewer requests than this. Nothing was learned; another run may ask again."""


@dataclass
class Page:
    url: str
    status: int
    type: str
    body: bytes
    wait: str = ""


def public_ip(text: str) -> bool:
    """Is this address on the open internet, also when it is an IPv4 one inside an IPv6 one?"""
    ip = ipaddress.ip_address(text.split("%")[0])
    if ip.version == 6:
        inner = ip.ipv4_mapped or ip.sixtofour or (ip.teredo[1] if ip.teredo else None)
        nat = ip in ipaddress.ip_network("64:ff9b::/96")
        if nat:
            inner = ipaddress.ip_address(int(ip) & 0xFFFFFFFF)
        if inner is not None and not public_ip(str(inner)):
            return False
        if nat or ip.ipv4_mapped:
            return True
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_unspecified or ip.is_loopback or ip.is_link_local)


def check_url(url: str) -> str:
    """The address in a plain form, or Refused."""
    try:
        u = urlsplit(url.strip())
        host = (u.hostname or "").rstrip(".").encode("idna").decode().lower()
        port = u.port
    except (UnicodeError, ValueError):
        raise Refused("not an address") from None
    if u.scheme not in ("http", "https"):
        raise Refused("not http")
    if u.username or u.password or port not in (None, 80 if u.scheme == "http" else 443):
        raise Refused("a port or a login in the address")
    labels = host.split(".")
    if len(labels) < 2 or labels[-1] in _INTERNAL or not re.fullmatch(r"[a-z][a-z0-9-]*", labels[-1]) or not all(re.fullmatch(r"[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?", p) for p in labels):
        raise Refused("not a public host name")
    path = quote(u.path or "/", safe="/%:@!$&'()*+,;=~-._")
    query = "?" + quote(u.query, safe="/%:@!$&'()*+,;=~-._?") if u.query else ""
    return f"{u.scheme}://{host}{path}{query}"


def resolve(host: str, port: int) -> list[tuple]:
    """Every address of a name, or Refused when any one of them is not public."""
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise Unreachable("no such host") from None
    if not found or not all(public_ip(a[4][0]) for a in found):
        raise Refused("not a public address")
    return found


def _connect(conn) -> socket.socket:
    last = None
    for family, kind, proto, _, addr in resolve(conn.host, conn.port)[:3]:
        s = socket.socket(family, kind, proto)
        try:
            s.settimeout(CONNECT_S)
            s.connect(addr)
            return s
        except OSError as exc:
            s.close()
            last = exc
    raise Unreachable(f"no connection ({last.__class__.__name__})")


class _Http(HTTPConnection):
    def _new_conn(self):
        return _connect(self)


class _Https(HTTPSConnection):
    def _new_conn(self):
        return _connect(self)


class _HttpPool(HTTPConnectionPool):
    ConnectionCls = _Http


class _HttpsPool(HTTPSConnectionPool):
    ConnectionCls = _Https


def _tls() -> ssl.SSLContext:
    own = os.environ.get("REQUESTS_CA_BUNDLE") or os.environ.get("SSL_CERT_FILE")
    if not own:
        import certifi

        own = certifi.where()
    return ssl.create_default_context(cafile=own)


class Robots:
    """One host's robots.txt: the longest rule that fits decides, and a tie is a yes."""

    def __init__(self, text: str):
        groups: list[tuple[list[str], list[tuple[bool, str]], list[float]]] = []
        fresh = False
        for line in text.splitlines()[:20000]:
            key, _, val = line.split("#", 1)[0].partition(":")
            key, val = key.strip().lower(), val.strip()
            if key == "user-agent":
                if not fresh:
                    groups.append(([], [], []))
                groups[-1][0].append(val.lower())
                fresh = True
                continue
            if not groups:
                continue
            if key in ("allow", "disallow"):
                fresh = False
                if val:
                    groups[-1][1].append((key == "allow", val))
            elif key == "crawl-delay":
                fresh = False
                try:
                    groups[-1][2].append(float(val))
                except ValueError:
                    pass
        mine = [g for g in groups if TOKEN in g[0]] or [g for g in groups if "*" in g[0]]
        self.rules = [r for g in mine for r in g[1]]
        self.delay = min(MAX_DELAY_S, max([d for g in mine for d in g[2] if d == d], default=0))

    def allows(self, path: str) -> bool:
        best = (-1, True)
        for yes, rule in self.rules:
            if len(rule) <= 500 and _fits(rule, path):
                best = max(best, (len(rule), yes))
        return best[1]


def _fits(rule: str, path: str) -> bool:
    """`*` is anything and a last `$` is the end. By hand: a pattern of many stars must not take for ever."""
    end = rule.endswith("$")
    parts = (rule[:-1] if end else rule).split("*")
    if not path.startswith(parts[0]):
        return False
    at = len(parts[0])
    if len(parts) == 1:
        return not end or at == len(path)
    for p in parts[1:-1]:
        at = path.find(p, at)
        if at < 0:
            return False
        at += len(p)
    return len(path) - len(parts[-1]) >= at and path.endswith(parts[-1]) if end else path.find(parts[-1], at) >= 0


class Web:
    """One run's requests. Safe to share between threads: a host is only ever asked one thing at a time."""

    def __init__(self, budget: int = 5000, pause: float = PAUSE_S):
        self.left, self.pause, self.made = budget, pause, 0
        self._lock = threading.Lock()
        self._hosts: dict[str, dict] = {}
        self._direct = urllib3.PoolManager(num_pools=32, ssl_context=_tls())
        self._direct.pool_classes_by_scheme = {"http": _HttpPool, "https": _HttpsPool}
        self._proxies: dict[str, urllib3.ProxyManager] = {}

    def _manager(self, scheme: str, host: str):
        proxy = urllib.request.getproxies().get(scheme)
        if not proxy or urllib.request.proxy_bypass(host):
            return self._direct
        with self._lock:
            if proxy not in self._proxies:
                self._proxies[proxy] = urllib3.ProxyManager(proxy, num_pools=32, ssl_context=_tls())
            return self._proxies[proxy]

    def _host(self, host: str) -> dict:
        with self._lock:
            return self._hosts.setdefault(host, {"lock": threading.Lock(), "last": 0.0, "robots": {}})

    def _once(self, url: str, most: int, accept: str, delay: float, state: dict) -> tuple[Page, str | None]:
        """One request, no redirects followed. The host's lock is held by the caller."""
        with self._lock:
            if self.left <= 0:
                raise Unreachable("the request budget for this run")
            self.left -= 1
            self.made += 1
        time.sleep(max(0.0, state["last"] + max(self.pause, delay) - time.monotonic()))
        u = urlsplit(url)
        end = time.monotonic() + WHOLE_S
        r = None
        try:
            r = self._manager(u.scheme, u.hostname).request(
                "GET", url, headers={"User-Agent": AGENT, "Accept": accept, "Accept-Encoding": "gzip, deflate"},
                redirect=False, retries=False, preload_content=False, timeout=urllib3.Timeout(connect=CONNECT_S, read=READ_S))
            to = r.headers.get("Location") if r.status in (301, 302, 303, 307, 308) else None
            body = bytearray()
            if to is None:
                for part in r.stream(65536, decode_content=True):
                    body += part
                    if len(body) > most:
                        raise Refused("too big")
                    if time.monotonic() > end:
                        raise Unreachable("too slow")
            return Page(url, r.status, r.headers.get("Content-Type", "").split(";")[0].strip().lower(), bytes(body), r.headers.get("Retry-After", "")), to
        except (urllib3.exceptions.HTTPError, OSError, ValueError) as exc:
            raise Unreachable(exc.__class__.__name__) from None
        finally:
            state["last"] = time.monotonic()
            if r is not None:
                r.close()

    def _robots(self, u, state: dict) -> Robots:
        """Called with the host's lock held. A host that cannot say what it allows is left alone."""
        had = state["robots"].get(u.scheme)
        if had is None:
            url = f"{u.scheme}://{u.netloc}/robots.txt"
            try:
                for _ in range(REDIRECTS):
                    page, to = self._once(url, ROBOTS_BYTES, "text/plain,*/*;q=0.1", 0, state)
                    if to is None:
                        break
                    url = check_url(urljoin(url, to))
                    # another host's file would need that host's lock while this one is held
                    if urlsplit(url).hostname.removeprefix("www.") != u.hostname.removeprefix("www."):
                        page = Page(url, 404, "", b"")
                        break
                if page.status >= 500 or page.status == 429:
                    had = Unreachable(f"robots.txt: HTTP {page.status}")
                else:
                    html = page.body.lstrip()[:1] == b"<"
                    had = Robots("" if page.status != 200 or html else page.body.decode("utf-8", "replace"))
            except (Refused, Unreachable) as exc:
                had = exc
            state["robots"][u.scheme] = had
        if isinstance(had, Exception):
            raise had
        return had

    def get(self, url: str, most: int, accept: str = "*/*", robots: bool = True) -> Page:
        """The answer at the end of its redirects. Raises Refused or Unreachable; a 404 is an answer.

        `robots=False` is for a documented API, which is there to be called by programs."""
        for _ in range(REDIRECTS + 1):
            url = check_url(url)
            u = urlsplit(url)
            state = self._host(u.hostname)
            with state["lock"]:
                rules = self._robots(u, state) if robots else None
                if rules and not rules.allows(u.path + (f"?{u.query}" if u.query else "")):
                    raise Refused("robots.txt")
                if state.get("shut"):
                    raise Busy("too many requests")
                for i in range(BUSY_TIMES + 1):
                    page, to = self._once(url, most, accept, max(rules.delay if rules else 0, state.get("slow", 0)), state)
                    if page.status != 429:
                        break
                    after = int(page.wait) if page.wait.isdigit() else 10
                    if i == BUSY_TIMES or after > BUSY_S:
                        state["shut"] = True
                        raise Busy("too many requests")
                    state["slow"] = min(MAX_DELAY_S, max(2, state.get("slow", 0) * 2))
                    time.sleep(after)
            if to is None:
                return page
            url = urljoin(url, to)
        raise Refused("too many redirects")
