"""Handle standalone discovery instructions, never model output or conversation history."""

import asyncio
import logging
import re
import unicodedata
from datetime import UTC, datetime
from typing import Any

from pydantic import ValidationError

from app.services.discovery import (
    TOPICS,
    TOPICS_EN,
    Instruction,
    Kind,
    MemoryLimit,
    forget,
    memories,
    remember,
)

logger = logging.getLogger(__name__)

_LABELS = {
    "interest": ("長期興趣", "Interest"),
    "background": ("背景", "Background"),
    "focus": ("最近在做（30 天）", "Working on (30 days)"),
    "watch": ("追蹤發布", "Watching releases"),
    "open_source": ("追蹤開源", "Watching for open sourcing"),
    "avoid": ("不推薦", "Exclude"),
    "topic": ("主題", "Topic"),
}
_SHOW = re.compile(
    r"你(?:還)?記得我(?:的哪些興趣|什麼|喜歡什麼)|我喜歡什麼|(?:查看|列出)(?:我的)?探索記憶"
    r"|what do you remember about me|show my (?:discovery )?(?:memory|interests)",
    re.I,
)
_FORGET = re.compile(r"(?:(?:請)?(?:幫我)?(?:忘記|忘掉|取消追蹤|停止追蹤)|forget |stop tracking )\s*(.+)", re.I)
_PATTERNS: list[tuple[Kind, str]] = [
    (
        "avoid",
        r"(?:不要再?推(?:薦|送)?(?:給我)?|別再?推(?:薦|送)?|我不想(?:再)?看到?|stop recommending |don['’]t recommend )(.+)",
    ),
    ("open_source", r"(?:等)?(.+?)(?:開源|釋出原始碼)(?:的時候|時|後|了)?[，, ]*(?:再)?(?:通知|告訴|提醒)我"),
    (
        "open_source",
        r"(?:notify|tell|alert) me when (.+?) (?:is open[- ]sourced|goes open[- ]source)",
    ),
    ("watch", r"(?:等)?(.+?)(?:有新版本|推出新版|發布|發佈|推出|上線)(?:的時候|時|後|了)?[，, ]*(?:再)?(?:通知|告訴|提醒)我"),
    ("watch", r"(?:幫我)?追蹤\s*(.+?)(?:的)?(?:新版本|發布|發佈|更新)"),
    ("watch", r"(?:幫我)?追蹤\s+(.+)"),
    (
        "watch",
        r"(?:notify|tell|alert) me when (.+?) (?:is released|ships|launches)|(?:track|watch) (.+?) releases?",
    ),
    (
        "focus",
        r"(?:我)?(?:最近|目前|現在)(?:正)?在(?:做|研究|學習?|開發|使用|用)\s*(.+)|我在做\s*(.+)|i(?: am|['’]m) (?:currently )?working on (.+)",
    ),
    ("background", r"(?:記住我是|remember (?:that )?i(?: am|['’]m) (?:an? )?)(.+)"),
    ("interest", r"我對(.+?)(?:很|有點)?感興趣|我對(.+?)(?:很)?有興趣"),
    (
        "interest",
        r"(?:我想多看(?:到)?|多推(?:薦)?(?:給我)?|我喜歡|記住(?:我喜歡|我想看)?|remember (?:that i like )?|i like |i(?: am|['’]m) interested in |show me more (?:about )?)(.+)",
    ),
]

_QUESTION = re.compile(
    r"[?？\n。；;]|如何|怎麼|為什麼|什麼|[嗎呢]$|哪[些裡個種邊一]|是否|該不該|能否|可不可以|有沒有|幫我找|幫我查|(?:有|請|幫我)推薦"
    r"|(?:^|\s)(?:how|why|what|where|which|whether|when did|can you|could you|should I)\b",
    re.I,
)
_OTHER_REQUEST = re.compile(
    r"[，,]|不要|不喜歡|忘記|推給|通知|推播|推送|訂閱|勿擾|密碼|password|secret|\btoken\b"
    r"|api[_ -]?key|\b(?:notifications?|subscriptions?|reminders?|me|this|that|it)\b",
    re.I,
)


def parse_instruction(text: str) -> list[Instruction]:
    """Match the whole turn. A question or a mixed request belongs to normal QA."""
    if len(text) > 320 or _QUESTION.search(text):
        return []
    for kind, pattern in _PATTERNS:
        match = re.fullmatch(pattern, text, re.I)
        if not match:
            continue
        value = next(group.strip() for group in match.groups() if group)
        if _OTHER_REQUEST.search(value) or (kind == "focus" and value.startswith("的")):
            return []
        terms = re.split(r"、|以及|\s+(?:and|和|與)\s+", value, flags=re.I)
        if len(terms) > 8:
            return []
        try:
            return [Instruction(kind=kind, term=term) for term in terms]
        except ValidationError:
            return []
    return []


def is_memory_turn(query: str) -> bool:
    """Keep explicit instructions out of the separate, inferred DM profile."""
    text = query.strip().rstrip("。.!！")
    return bool(
        _SHOW.fullmatch(text.rstrip("?？")) or _FORGET.fullmatch(text) or parse_instruction(text)
    )


def describe(item: Instruction, zh: bool = True) -> str:
    label = _LABELS[item.kind][0 if zh else 1]
    term = (TOPICS if zh else TOPICS_EN)[item.term] if item.kind == "topic" else item.term
    return f"{label}: {term}"


async def discovery_reply(client: Any, user_id: str, query: str) -> tuple[str, str] | None:
    text = query.strip().rstrip("。.!！")
    zh = bool(re.search(r"[\u3400-\u9fff]", text))
    show = _SHOW.fullmatch(text.rstrip("?？"))
    remove = _FORGET.fullmatch(text) if not _QUESTION.search(text) else None
    if remove and _OTHER_REQUEST.search(remove[1]):
        return None
    items = parse_instruction(text)
    if not (show or remove or items):
        return None

    try:
        if show or remove:
            stored = await asyncio.to_thread(memories, client, user_id, datetime.now(UTC))
            if show:
                summary = " · ".join(describe(item, zh) for item in stored)
                return "other", summary or ("還沒有探索記憶。" if zh else "No discovery memories yet.")
            assert remove
            target = " ".join(unicodedata.normalize("NFKC", remove[1]).split()).casefold()
            for item in stored:
                names = [item.term]
                if item.kind == "topic":
                    names.extend([TOPICS[item.term], TOPICS_EN[item.term]])
                if name := next((name for name in names if name.casefold() == target), None):
                    await asyncio.to_thread(forget, client, user_id, item.id)
                    return "preference", (
                        f"已移除「{name}」的探索記憶。" if zh else f"Removed {name} from discovery."
                    )
            return "other", "找不到這項探索記憶。" if zh else "That discovery memory was not found."

        await asyncio.to_thread(remember, client, user_id, items, "chat")
        summary = " · ".join(describe(item, zh) for item in items)
        note = "可在「今天」修改。" if zh else "Edit this on Today."
        if items[0].kind in ("watch", "open_source"):
            note = (
                "會留意訂閱來源，依 Discord 通知和勿擾設定提醒。"
                if zh
                else "I’ll watch your subscriptions and respect Discord and quiet hours settings."
            )
        return "preference", f"{summary}。{note}" if zh else f"{summary}. {note}"
    except MemoryLimit:
        return "other", "探索記憶已滿，請先移除舊項目。" if zh else "Remove an old memory first."
    except Exception:
        logger.warning("Discovery memory request failed")
        return "other", "無法確認探索記憶，請稍後再試。" if zh else "Could not verify memory. Try again."
