"""Match instructions against article evidence, not just a feed's category."""

import re
from collections.abc import Sequence
from typing import Any, TypeVar

from app.schemas.article import current_guide, trusted_summary
from app.services.discovery import Instruction

# Only use the broad taxonomy for the topic picker. A named technology or
# exclusion must match the article itself, even in a single-topic feed.
_TOPIC_TERMS = {
    "ai": r"AI|ML|LLMs?|machine learning|deep learning|agents?|GPT|inference|人工智慧|機器學習|大語言模型",
    "web": r"frontend|front.end|CSS|HTML|browsers?|React|Vue|JavaScript|TypeScript|前端|瀏覽器",
    "code": r"Python|Rust|Golang|Java|C\+\+|Ruby|JavaScript|TypeScript|compilers?|程式語言|編譯器",
    "cloud": r"cloud|DevOps|SRE|containers?|Docker|Kubernetes|K8s|CI/CD|雲端|維運|容器",
    "systems": r"distributed|databases?|system design|architecture|scaling|分散式|資料庫|系統設計|架構",
    "security": r"CVE|security|漏洞|資安|資訊安全|vulnerability|exploit",
    "tools": r"developer tools?|open.source|SDK|CLI|GitHub|開源|開發工具",
    "industry": r"engineering management|startup|leadership|industry|新創|產業|工程文化",
}
_TOPIC_CATEGORIES = {
    "ai": ("AI & Machine Learning", "Research & Academia"),
    "web": ("Web Development & Programming", "TypeScript & JavaScript Ecosystem"),
    "code": ("Core Programming Languages",),
    "cloud": ("Cloud Native, DevOps & SRE",),
    "systems": ("Architecture & System Design", "Engineering Blogs - Big Tech"),
    "security": ("Cybersecurity & InfoSec",),
    "tools": ("Official Documentation", "Official Updates", "Open Source & Developer Tools"),
    "industry": (
        "Tech Strategy & Engineering Management",
        "Individual Engineers & Thought Leaders",
        "Platform Aggregators",
    ),
}

_ALIASES = {
    "自架": ("自部署", "self-hosted", "self-hosting"),
    "自部署": ("自架", "self-hosted", "self-hosting"),
    "開源": ("open source", "open-source"),
    "網管": ("networking", "網路管理", "network management"),
    "自動化": ("automation", "automating"),
    "ai agent": ("AI agents", "AI 代理", "AI 助理"),
    "k8s": ("Kubernetes",),
    "kubernetes": ("K8s",),
    "golang": ("Go",),
}
_VERSION = r"v?\d+(?:\.\d+){0,3}"
# In “Introducing Rust support”, the announcement is about support, not Rust.
_SUBJECT_END = rf"(?=(?:\s*{_VERSION})?\s*(?:$|[:：,，!！。—–(（]|\.$))"
_OPENED = re.compile(
    rf"\b(?:open[- ]sourc(?:ing|ed|es)|releases? (?:the )?source code (?:of|for))\s+@{_SUBJECT_END}"
    r"|@\s+(?:(?:is|has been|was)\s+)?(?:now open[- ]source|open[- ]sourced|goes open[- ]source|releases? (?:its )?source code)\b"
    rf"|(?:宣布開源|正式開源|開源了)\s*@{_SUBJECT_END}|@\s*(?:正式開源|已開源|宣布開源|開源了|釋出原始碼|開放原始碼了)",
    re.I | re.ASCII,
)
_SHIPPED = re.compile(
    rf"(?:\b(?:announcing|introducing|launching|releasing|launches|releases|ships)\s+(?:the )?"
    rf"|(?:發布|發佈|推出|釋出)\s*)@{_SUBJECT_END}"
    rf"|@\s*(?:{_VERSION}\s*)?(?:is |has been )?(?:released|out now|now available|generally available"
    rf"|is out|GA|launches|launched|ships|release notes)\b"
    rf"|@\s*(?:{_VERSION}\s*)?(?:正式|已)?(?:發布|發佈|推出|上線|釋出|正式版)"
    rf"|^@\s+v?\d+\.\d+(?:\.\d+)*[!！.。]?$",
    re.I | re.ASCII,
)
_SPECULATION = re.compile(
    r"\b(?:rumou?rs?|might|may|not|upcoming|plans?|will|preview|expected|roadmap|beta|alpha|rc\d*|delayed|postponed|soon|candidate)\b"
    r"|[?？]|傳聞|尚未|將|預計|計畫|可能|預告|測試版|未來|不會|不再|尚無|延期|延後",
    re.I,
)

_RELEASE_HEADLINE = re.compile(
    r"(?:(?:announcing|introducing|發布|發佈|釋出)\s*)?"
    r"([\w+#.-]+(?: [\w+#.-]+){0,3})\s+v?(\d+(?:\.\d+){1,3})"
    r"(?:\s*(?:(?:is )?(?:out|released|now available)|正式發布|發布|發佈|釋出|release notes))?[!！。.]?",
    re.I,
)


def headline_key(title: str) -> str:
    """Treat short syndicated release headlines alike, keeping the actual version."""
    title = " ".join(title.casefold().split())
    if release := _RELEASE_HEADLINE.fullmatch(title):
        return f"{release[1]} {release[2]}"
    return title


def evidence(row: dict[str, Any]) -> str:
    guide = current_guide(row.get("reading_guide"))
    summary = trusted_summary(row.get("ai_summary"), row.get("published_at"), guide)
    point = trusted_summary(row.get("actionable_takeaway"), row.get("published_at"), guide)
    return " ".join(filter(None, [(guide or {}).get("verdict"), point, summary]))


def _contains(text: str, term: str) -> bool:
    # ASCII boundaries allow “試用Rust” but not “trust”. Preserve ambiguous short names.
    flags = re.ASCII if term in ("C", "R", "Go") else re.I | re.ASCII
    return bool(re.search(rf"(?<!\w){re.escape(term)}(?!\w)", text, flags))


def matches(item: Instruction, row: dict[str, Any], text: str) -> bool:
    term = item.term
    if item.kind == "topic":
        category = (row.get("feeds") or {}).get("category") or row.get("category")
        return category in _TOPIC_CATEGORIES[term] or bool(
            re.search(rf"(?<!\w)({_TOPIC_TERMS[term]})(?!\w)", text, re.I | re.ASCII)
        )
    if item.kind in ("watch", "open_source"):
        # A passing mention in a summary is too weak for a separate interruption.
        title = row["title"].strip()
        if _SPECULATION.search(title) or not _contains(title, term):
            return False
        # A version mentioned in tips or another project's release is not a launch.
        subject = re.sub(
            rf"(?<!\w){re.escape(term)}(?!\w)", "@", title.replace("@", " "), flags=re.I | re.ASCII
        )
        return bool(_OPENED.search(subject) or (item.kind == "watch" and _SHIPPED.search(subject)))
    return any(_contains(text, name) for name in (term, *_ALIASES.get(term.casefold(), ())))


T = TypeVar("T", bound=Instruction)


def match(items: Sequence[T], row: dict[str, Any]) -> T | None:
    """An explicit exclusion wins over every signal, including a watch."""
    text = f"{row['title']} {evidence(row)}"
    priority = ("avoid", "open_source", "watch", "focus", "interest", "background", "topic")
    return min(
        (item for item in items if matches(item, row, text)),
        key=lambda item: priority.index(item.kind),
        default=None,
    )
