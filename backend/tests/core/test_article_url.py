import pytest

from app.core.article_url import canonicalize_article_url


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (
            "https://simonwillison.net/2026/Aug/5/x/#atom-everything",
            "https://simonwillison.net/2026/Aug/5/x/",
        ),
        (
            "https://netflixtechblog.medium.com/post-68e747e53371?source=rss-c3aeaf49d8a4------2",
            "https://netflixtechblog.com/post-68e747e53371",
        ),
        ("https://e.com/a?id=7&utm_source=rss&utm_medium=feed", "https://e.com/a?id=7"),
        ("https://e.com/a?source=print", "https://e.com/a?source=print"),
        ("https://martinfowler.com/f.html#Entry", "https://martinfowler.com/f.html#Entry"),
        ("https://e.com/a?q=a%20b&x=", "https://e.com/a?q=a%20b&x="),
    ],
)
def test_canonicalize(raw, expected):
    assert canonicalize_article_url(raw) == expected
    assert canonicalize_article_url(expected) == expected
