"""Canonical article URLs, so one post never enters the database twice."""

from urllib.parse import urlsplit, urlunsplit

# The same Medium publication is syndicated under both hosts.
_HOST_ALIASES = {"netflixtechblog.medium.com": "netflixtechblog.com"}

# Only fragments known to be feed markers: others can identify distinct
# entries (e.g. martinfowler.com/fragments/...#StaticCodeAnalysis).
_FEED_FRAGMENTS = {"atom-everything"}


def _is_tracking_param(param: str) -> bool:
    name, _, value = param.partition("=")
    return name.startswith("utm_") or (name == "source" and value.startswith("rss"))


def canonicalize_article_url(url: str) -> str:
    """Drop feed/tracking decorations that vary between fetches of one article."""
    parts = urlsplit(url)
    query = "&".join(p for p in parts.query.split("&") if p and not _is_tracking_param(p))
    return urlunsplit(
        (
            parts.scheme,
            _HOST_ALIASES.get(parts.netloc.lower(), parts.netloc),
            parts.path,
            query,
            "" if parts.fragment in _FEED_FRAGMENTS else parts.fragment,
        )
    )
