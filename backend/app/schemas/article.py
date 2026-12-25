import re
from datetime import datetime
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_serializer, model_validator


class RSSSource(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    name: str
    url: HttpUrl
    category: str
    created_by: UUID | None = None
    last_fetched_at: datetime | None = None


class AIAnalysis(BaseModel):
    is_hardcore: bool = Field(description="Whether the article is recommended or discarded")
    reason: str = Field(
        description="A one-sentence explanation of why it was recommended or discarded"
    )
    actionable_takeaway: str | None = Field(
        default="", description="The actionable value extracted (can be empty if discarded)"
    )
    tinkering_index: int = Field(
        ge=1, le=5, description="Tinkering index (1-5) indicating technical complexity"
    )
    content_type: str | None = Field(
        default=None,
        description="Content type: tutorial, guide, news, reference, project, opinion",
    )


# Summaries written from a title alone give themselves away by hedging.
_GUESS = re.compile(
    r"可能(會|是|在|將|探討|涉及|包含|介紹|著重|討論|提供|缺乏|與|不足|需要尋找)|似乎|推測|猜測|根據標題|從標題"
    r"|(文章|內容|摘要)(可能|並未提供|沒有提供|未提供)|由於(缺乏|沒有|未提供)|無法(確定|得知|判斷)"
)


# Until this day the model was given the title and nothing else.
_TITLE_ONLY_BEFORE = "2026-05-18"


def current_guide(guide: dict | None) -> dict | None:
    """The reading guide, unless it is from before its points had to be found in the text."""
    return guide if guide and (guide.get("quotes") or guide.get("basis") == "summary") else None


def trusted_summary(
    summary: str | None, published_at: datetime | str | None, guide: dict | None
) -> str | None:
    """The summary, or None when it was made up from the title."""
    if (guide or {}).get("verdict"):
        return summary  # written after reading the article
    day = str(published_at or "")[:10]
    if (day and day < _TITLE_ONLY_BEFORE) or (summary and _GUESS.search(summary)):
        return None
    return summary


class ArticleSchema(BaseModel):
    """文章資料模型（更新以匹配 Supabase 結構）"""

    # 基本資訊
    id: UUID | None = None  # 新增：文章 UUID（從資料庫查詢時使用）
    title: str = Field(..., max_length=2000)
    url: HttpUrl
    raw_url: str | None = Field(None, exclude=True)  # RSS 原始連結，僅供去重
    image_url: HttpUrl | None = None  # 新增：文章縮圖/封面圖片 URL

    # 來源資訊（重新命名）
    feed_id: UUID  # 新增：關聯到 feeds 表
    feed_name: str  # 重新命名自 source_name
    category: str  # 重新命名自 source_category

    # 時間資訊
    published_at: datetime | None = None  # 新增：文章發布時間
    created_at: datetime = Field(default_factory=datetime.utcnow)  # 新增：系統建立時間

    # AI 分析結果
    tinkering_index: int | None = Field(None, ge=1, le=5)  # 移至頂層
    ai_summary: str | None = Field(None, max_length=5000)  # 新增：AI 摘要
    actionable_takeaway: str | None = None  # 1秒技術精華
    ai_analysis: AIAnalysis | None = None  # 保留：完整 AI 分析
    content_type: str | None = None  # 內容類型：tutorial/guide/news/reference/project/opinion

    # 向量嵌入
    embedding: list[float] | None = None  # 新增：用於語義搜尋

    # 文章內容（僅在處理流程中使用，不存 DB）
    content_preview: str | None = None  # RSS description 或爬取的文章內容

    # 全文與 AI 導讀（見 app/services/article_reader.py）
    content: str | None = None
    reading_guide: dict | None = None

    # 移除的欄位：
    # - content_preview: 不再需要，使用 ai_summary 替代
    # - raw_data: 不再需要，資料庫結構化儲存


class ArticlePageResult(BaseModel):
    page_id: str
    page_url: str
    title: str
    category: str
    tinkering_index: int


class ReadingListItem(BaseModel):
    article_id: UUID | None = None  # 文章 UUID（更新自 page_id）
    page_id: str | None = None  # 舊欄位名稱（向後相容）
    title: str  # 文章標題
    url: HttpUrl  # 文章 URL
    category: str  # 分類（重新命名自 source_category）
    status: str = "Unread"  # 閱讀狀態（Unread, Read, Archived）
    rating: int | None = None  # 評分（1–5，未評分為 None）
    added_at: datetime | None = None  # 新增時間
    updated_at: datetime | None = None  # 更新時間
    source: str = "web"  # 來源平台（discord, web）
    ai_summary: str | None = None  # AI 摘要
    actionable_takeaway: str | None = None  # 1秒核心技術精華


class BatchResult(BaseModel):
    """批次操作結果"""

    inserted_count: int = Field(description="成功插入的記錄數")
    updated_count: int = Field(description="成功更新的記錄數")
    failed_count: int = Field(description="失敗的記錄數")
    failed_articles: list[dict] = Field(default_factory=list, description="失敗的文章資訊（包含錯誤原因）")

    @property
    def total_processed(self) -> int:
        """總處理數量"""
        return self.inserted_count + self.updated_count + self.failed_count

    @property
    def success_rate(self) -> float:
        """成功率（0-1）"""
        if self.total_processed == 0:
            return 1.0
        return (self.inserted_count + self.updated_count) / self.total_processed


class Subscription(BaseModel):
    """使用者訂閱資訊"""

    feed_id: UUID
    name: str
    url: HttpUrl
    category: str
    subscribed_at: datetime
    notification_enabled: bool = True


class ArticleResponse(BaseModel):
    """文章回應（用於 API）"""

    id: UUID = Field(..., description="文章 UUID")
    title: str = Field(..., description="文章標題")
    url: HttpUrl = Field(..., description="文章 URL")
    image_url: HttpUrl | None = Field(None, description="文章縮圖 URL", serialization_alias="imageUrl")
    published_at: datetime | None = Field(
        None, description="發布時間", serialization_alias="publishedAt"
    )
    tinkering_index: int = Field(
        ..., ge=1, le=5, description="技術複雜度（1-5）", serialization_alias="tinkeringIndex"
    )
    ai_summary: str | None = Field(None, description="AI 摘要", serialization_alias="aiSummary")
    actionable_takeaway: str | None = Field(
        None, description="1秒核心技術精華", serialization_alias="actionableTakeaway"
    )

    reading_guide: dict | None = Field(
        None, description="AI 導讀", serialization_alias="readingGuide"
    )
    feed_name: str = Field(..., description="來源名稱", serialization_alias="feedName")
    category: str = Field(..., description="分類")
    is_in_reading_list: bool = Field(
        False, description="是否已加入閱讀清單", serialization_alias="isInReadingList"
    )
    read_status: str | None = Field(
        None, description="閱讀狀態 (unread/read)", serialization_alias="readStatus"
    )

    model_config = ConfigDict(populate_by_name=True, by_alias=True)

    @model_validator(mode="after")
    def _only_what_the_ai_read(self) -> "ArticleResponse":
        for name in ("ai_summary", "actionable_takeaway"):
            value = trusted_summary(getattr(self, name), self.published_at, self.reading_guide)
            setattr(self, name, value)
        self.reading_guide = current_guide(self.reading_guide)
        return self

    @field_serializer("published_at")
    def serialize_published_at(self, value: datetime | None, _info) -> str | None:
        """確保 published_at 序列化為 ISO 8601 格式（帶 Z 後綴）"""
        if value is None:
            return None
        # Ensure UTC timezone marker so browsers parse correctly
        if value.tzinfo is None:
            return value.isoformat() + "Z"
        return value.isoformat().replace("+00:00", "Z")


class ArticleListResponse(BaseModel):
    """文章列表回應（含分頁）"""

    articles: list[ArticleResponse] = Field(..., description="文章列表")
    page: int = Field(..., ge=1, description="當前頁碼")
    page_size: int = Field(..., ge=1, le=100, description="每頁文章數", serialization_alias="pageSize")
    total_count: int = Field(..., ge=0, description="總文章數", serialization_alias="totalCount")
    has_next_page: bool = Field(..., description="是否有下一頁", serialization_alias="hasNextPage")

    model_config = ConfigDict(populate_by_name=True, by_alias=True)
