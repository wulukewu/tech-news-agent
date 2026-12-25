"""One technical depth score (1-5) from the three aspects the model rates."""

from typing import Any


def _rating(value: Any) -> int:
    try:
        return max(1, min(5, int(value)))
    except (TypeError, ValueError):
        return 1


def depth_index(content_type: str, practical: Any, theoretical: Any, actionability: Any) -> int:
    practical, theoretical, actionability = map(_rating, (practical, theoretical, actionability))
    if content_type in ("news", "opinion"):
        practical = min(2, practical)

    if content_type in ("tutorial", "project"):
        score = 0.5 * practical + 0.3 * theoretical + 0.2 * actionability
    elif content_type in ("guide", "reference"):
        score = 0.3 * practical + 0.4 * theoretical + 0.3 * actionability
    else:
        score = 0.1 * practical + 0.6 * theoretical + 0.3 * actionability
    return max(1, min(5, int(score + 0.5)))
