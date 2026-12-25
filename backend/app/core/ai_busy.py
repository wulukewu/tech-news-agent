"""Raised when no model can answer right now, with the time it will take."""

from app.core.errors import ExternalServiceError
from app.core.groq_client import groq_budget


class AIBusyError(ExternalServiceError):
    def __init__(self, original_error: Exception | None = None) -> None:
        self.retry_after_s = groq_budget.wait_seconds()
        super().__init__(
            message=busy_message(self.retry_after_s),
            details={"retry_after_seconds": self.retry_after_s},
            original_error=original_error,
        )


def busy_message(seconds: int) -> str:
    if seconds <= 60:
        return "AI 現在忙不過來，請過一分鐘再試。"
    return f"AI 的免費額度暫時用完了，大約 {round(seconds / 60)} 分鐘後恢復。"
