"""Outbound URL guard — shared trust boundary for external fetches.

Audit fix (2026-12-02): RSS fetching, feed preview and the web scraper hit
user-controlled URLs server-side with only scheme checks. This module provides
one classifier used by all outbound HTTP fetch entry points:

- scheme allow-list: http/https only
- credential embedding rejected (user:pass@host)
- hostname resolved; every resolved address must be public/global
  (loopback, private ranges, link-local, ULA IPv6, multicast etc. blocked)

Known limitation (documented in docs/improvements/python-final-p0-recovery-2026-12.md):
TOCTOU DNS rebinding between resolution and request is out of scope here;
fetch-level protections remain responsible for redirects.
"""

from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlparse


@dataclass(frozen=True)
class UrlVerdict:
    """Result of classifying an outbound URL."""

    allowed: bool
    reason: str = ""
    host: str = ""


def _is_public_ip(ip: ipaddress._BaseAddress) -> bool:
    # All scoped/non-global buckets count as internal targets.
    if not ip.is_global:
        return False
    # Belt-and-braces: some stacks classify oddly for rare ranges.
    try:
        return (
            not ip.is_loopback
            and not ip.is_private
            and not ip.is_link_local
            and not ip.is_multicast
            and not ip.is_reserved
            and not ip.is_unspecified
        )
    except Exception:  # pragma: no cover - defensive
        return False


def classify_target(url: str, *, resolve_dns: bool = True, timeout: float = 3.0) -> UrlVerdict:
    """Classify whether `url` is acceptable for a server-side fetch."""
    try:
        parsed = urlparse(str(url))
    except Exception as exc:  # malformed beyond recovery
        return UrlVerdict(False, f"unparseable url: {exc}")

    if parsed.scheme not in ("http", "https"):
        return UrlVerdict(False, f"scheme {parsed.scheme!r} not allowed")
    if not parsed.hostname:
        return UrlVerdict(False, "missing hostname")

    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError:
        return UrlVerdict(False, "invalid port")
    if not (0 < port < 65536):
        return UrlVerdict(False, f"port {port} out of range")

    host = parsed.hostname
    if "@" in (parsed.netloc or ""):
        return UrlVerdict(False, "embedded credentials rejected", host=host)

    # Literal IP fast path
    try:
        literal = ipaddress.ip_address(host)
        if not _is_public_ip(literal):
            return UrlVerdict(
                False,
                f"non-public IP target {host}",
                host=host,
            )
        return UrlVerdict(True, "", host=host)
    except ValueError:
        pass

    # .local and friends never leave the machine usefully
    labels = host.lower().rstrip(".").split(".")
    tld = labels[-1] if labels and labels != [""] else ""
    if tld in {"local", "internal", "home", "lan", "intranet"} or host.lower() == "localhost":
        return UrlVerdict(False, "internal-only hostname", host=host)

    if not resolve_dns:
        return UrlVerdict(True, "dns resolution skipped", host=host)

    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        return UrlVerdict(False, f"dns resolution failed: {exc}", host=host)

    addresses = []
    for family, _, _, _, sockaddr in infos:
        try:
            addr = ipaddress.ip_address(sockaddr[0])
        except ValueError:  # pragma: no cover
            continue
        addresses.append(addr)
        if not _is_public_ip(addr):
            return UrlVerdict(
                False,
                f"{host} resolves to non-public address {addr}",
                host=host,
            )

    if not addresses:
        return UrlVerdict(False, "no resolvable addresses", host=host)

    return UrlVerdict(True, "", host=host)


def safe_fetch_url(url: str) -> str | None:
    """Return the URL when safe, else None (callers log/skip accordingly)."""
    verdict = classify_target(url)
    return url if verdict.allowed else None
