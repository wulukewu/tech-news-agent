"""Decide, without asking a model, what kind of message this is.

Most messages are questions. Sending each one to a model first, only to learn
that it is a question, used half of the daily allowance.
"""

import re

# Anything that may be a setting, a stated preference, small talk or a question
# about this app goes to the dispatcher model, which knows the available actions.
_NEEDS_DISPATCHER = re.compile(
    r"訂閱|通知|推播|推送|提醒|時區|勿擾|取消|關閉|開啟|設定"
    r"|我(不)?喜歡|我(比較)?偏好|我(不)?想(多|少)?看|感興趣|沒興趣|希望(多|少)|記住|記得我"
    r"|你(是誰|能|可以|會)|妳(是誰|能|可以|會)|功能|怎麼用|謝謝|感謝|哈哈|早安|晚安|你好|您好|嗨|哈囉"
    r"|\b(un)?subscri|\bnotif|\btime ?zone\b|\bi (dis)?like\b|\bi prefer\b|\binterested in\b"
    r"|\bwho are you\b|\bwhat can you\b|\bhelp\b|\bthanks?\b|^\s*(hi|hello|hey)\b",
    re.IGNORECASE,
)

_REFERS_BACK = re.compile(
    r"第\s*[一二三四五六七八九十\d]+\s*(篇|個|則|點|項|條)"
    r"|[這那](一)?(篇|幾篇|些文章|個研究|項研究)|上(一)?篇|剛剛|剛才|上面|前面(提到|說)|前者|後者"
    r"|(講|說|解釋|介紹)?(更)?詳細(一)?(點|些)|多說(一)?(點|些)|繼續(說|講)?$|舉(個)?例"
    r"|^\s*(那|所以|但|還有|然後|另外|為什麼(?!\w{6}))"
    r"|^\s*(so|then|but|and|why)\b"
    r"|\b(first|second|third|fourth|fifth|last) (one|article|item|story)\b"
    r"|\b(this|that|the) (article|post|paper|study)\b|\btell me more\b|\bmore detail|\bgo on\b",
    re.IGNORECASE,
)

_RECENT = re.compile(r"最近|最新|今天|今日|昨天|本週|這週|近期|\b(recent|latest|today|this week|new)\b", re.I)
_FILLER = re.compile(
    r"最近|最新|今天|今日|昨天|本週|這週|近期|我的?|訂閱|來源|有(什麼|哪些|沒有)?|什麼|哪些|哪|值得|注意|關注|看|讀"
    r"|文章|新聞|消息|資訊|重點|重要|整理|摘要|總結|幫|給|請|告訴|一下|推薦|挑|選|篇|幾|的|了|嗎|呢|和|與|是|在|出"
    r"|[一二三四五六七八九十\d]+|[^\w]|_"
    r"|\b(what|whats|is|are|the|my|me|in|from|recent|latest|today|this|week|new|news|articles?|feeds?|sources?"
    r"|subscriptions?|summari[sz]e|any|for|of|show|give|top|read|worth|should|i|important|happening|s)\b",
    re.IGNORECASE,
)

# Written by the web app's "deep analysis" button and quick prompts
_NAMED_ARTICLE = re.compile(r"《(.+)》|(?:這篇文章|this article)\s*[:：]\s*(.+)$", re.IGNORECASE)


def named_article(query: str) -> str | None:
    """The title, when the message names one article."""
    match = _NAMED_ARTICLE.search(query)
    return (match[1] or match[2]).strip() if match else None


_OWN_STACK = re.compile(
    r"我(們)?(現在|目前|正)?在?用的|我(們)?的(環境|技術|系統|伺服器|主機|專案|服務|工具)"
    r"|(跟|和|與)我(們)?(有關|相關|有什麼關係)|影響(到)?我"
    r"|\b(my|our) (stack|setup|environment|servers?|tools|projects?)\b|\b(what|things) i use\b"
    r"|\baffects? me\b",
    re.IGNORECASE,
)
_CHANGES = re.compile(
    r"最近|最新|今天|本週|這週|近期|更新|升級|漏洞|影響|有關|相關|有什麼關係|注意|停止支援|過期"
    r"|\b(recent|latest|new|today|this week|updates?|upgrade|vulnerabilit|affects?|eol|attention)",
    re.IGNORECASE,
)


def concerns_user(query: str) -> bool:
    """Asks what something means for the user's own technologies."""
    return bool(_OWN_STACK.search(query))


def about_own_stack(query: str) -> bool:
    """Asks what changed for the technologies the user runs, not about one article."""
    return bool(
        _OWN_STACK.search(query)
        and _CHANGES.search(query)
        and not named_article(query)
        and not refers_back(query)
    )


def is_overview(query: str) -> bool:
    """Asks what is new in general, e.g. "我訂閱的來源最近有什麼重點？"."""
    return bool(_RECENT.search(query) or "訂閱" in query) and len(_FILLER.sub("", query)) <= 2


_OTHER_ARTICLES = re.compile(
    r"(其他|其它|別的|另外|更多|類似|相關)的?\s*(文章|新聞|報導|消息|來源)|(找|搜尋|推薦|列出).{0,20}(文章|新聞|報導|消息)"
    r"|(最近|最新|今天|本週|這週).{0,20}(文章|新聞|報導|消息)"
    r"|\b(other|more|similar|related|recent|latest) (articles?|news|stories|posts)\b"
    r"|\b(find|search|recommend)\b.*\b(articles?|news|stories|posts)\b",
    re.IGNORECASE,
)
_POINTS_HERE = re.compile(
    r"^\s*(那|所以)?(這|它|他們|它們)|^\s*(does|do|will|would|is|how)?\s*(this|it|they)\b", re.I
)


def asks_for_others(query: str) -> bool:
    """Wants a new search, even in a conversation about one article."""
    return bool(_OTHER_ARTICLES.search(query))


_NEWS_ABOUT = re.compile(
    r"最近|最新|近期|更新|升級|新版|新功能|改了|發布|推出|怎麼樣了"
    r"|\b(recent|latest|new|news|updates?|release[ds]?|changed|what about|how about)\b",
    re.IGNORECASE,
)


def names_something_else(query: str, text: str) -> bool:
    """Asks for news about a product or person that `text` never mentions.

    A name alone is not enough: "does this work with my CSV?" is still about the article.

    In a Chinese question every Latin word is a name; in an English one, capitals
    after the first word are.
    """
    chinese = any("\u4e00" <= ch <= "\u9fff" for ch in query)
    names = re.findall(
        r"[A-Za-z][A-Za-z0-9.+#-]{2,}" if chinese else r"(?<=\s)[A-Z][\w.+#-]{2,}", query
    )
    return bool(names and _NEWS_ABOUT.search(query)) and not any(
        name.rstrip(".").lower() in text.lower() for name in names
    )


def points_here(query: str) -> bool:
    """Starts with "this" or "it", so it is about what is being discussed."""
    return bool(_POINTS_HERE.search(query))


def refers_back(query: str) -> bool:
    """Points at something in the previous answer, or is too short to stand alone."""
    if named_article(query):
        return False
    return bool(_REFERS_BACK.search(query)) or len(query.strip(" ?？!！。")) <= 4


_ORDINALS = {c: i for i, c in enumerate("一二三四五六七八九十", start=1)} | {
    word: i for i, word in enumerate(("first", "second", "third", "fourth", "fifth"), start=1)
}


def referred_numbers(query: str) -> list[int]:
    """One-based positions as written, including positions outside the current batch."""
    matches = re.findall(
        r"第\s*([一二三四五六七八九十]|\d+)\s*(?:篇|個|則|點|項|條|和|與|、)"
        r"|\b(first|second|third|fourth|fifth) (?:one|article|item|story|and)\b",
        query,
        re.IGNORECASE,
    )
    return [_ORDINALS.get(word.lower()) or int(word) for cn, en in matches if (word := cn or en)]


def referred_index(query: str, count: int) -> int | None:
    """Position of the single earlier article a follow-up is about, if that is clear."""
    numbers = referred_numbers(query)
    if len(numbers) > 1:
        return None
    if numbers:
        number = numbers[0]
        return number - 1 if 1 <= number <= count else None
    return 0 if count == 1 else None


def needs_dispatcher(query: str) -> bool:
    if named_article(query) or is_overview(query):
        return False
    return bool(_NEEDS_DISPATCHER.search(query))
