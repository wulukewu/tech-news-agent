"""
Notification Settings Service

This module provides the NotificationSettingsService class for managing
user notification preferences and settings.

Requirements: Notification management, user preferences
"""

from datetime import time
from typing import Any, Optional
from uuid import UUID

from app.core.errors import ErrorCode, ValidationError
from app.core.logger import get_logger
from app.schemas.notification import (
    NotificationSettings,
    QuietHours,
    UpdateNotificationSettingsRequest,
)
from app.services.base import BaseService
from app.services.supabase_service import SupabaseService

logger = get_logger(__name__)


class NotificationSettingsService(BaseService):
    """
    Service for managing user notification settings.

    This service handles:
    - Retrieving user notification preferences
    - Updating notification settings
    - Managing feed-specific notification settings
    """

    def __init__(self, supabase_service: SupabaseService):
        """
        Initialize the NotificationSettingsService.

        Args:
            supabase_service: Supabase service for database operations
        """
        super().__init__()
        self.supabase_service = supabase_service
        self.logger = get_logger(f"{__name__}.NotificationSettingsService")

    async def get_notification_settings(self, user_id: UUID) -> NotificationSettings:
        """
        Get user's notification settings.

        Args:
            user_id: UUID of the user

        Returns:
            NotificationSettings: User's notification preferences

        Raises:
            ServiceError: If database operation fails
        """
        try:
            self.logger.info("Getting notification settings", user_id=str(user_id))

            # Get user's data from database
            user_data = await self._get_user_data(user_id)
            discord_id = user_data.get("discord_id")

            if not discord_id:
                # Return default settings if user not found
                return self._get_default_settings()

            # Get all settings from the new personalized preferences table
            try:
                from app.repositories.user_notification_preferences import (
                    UserNotificationPreferencesRepository,
                )

                prefs_repo = UserNotificationPreferencesRepository(self.supabase_service.client)
                preferences = await prefs_repo.get_by_user_id(user_id)

                if preferences:
                    # Use settings from preferences table
                    dm_enabled = preferences.dm_enabled
                    frequency = preferences.frequency
                    # Audit fix (2026-12-02): min_tinkering_index is persisted in
                    # the preferences row's metadata JSONB instead of being a
                    # hardcoded default, so updates round-trip honestly.
                    min_tinkering_index = self._min_tinkering_from_metadata(preferences)
                    quiet_hours_enabled = False  # Default unless user_quiet_hours says otherwise
                    quiet_hours_start = "22:00"  # Default
                    quiet_hours_end = "08:00"  # Default
                else:
                    # Use defaults if no preferences exist
                    dm_enabled = True
                    frequency = "weekly"
                    min_tinkering_index = 3
                    quiet_hours_enabled = False
                    quiet_hours_start = "22:00"
                    quiet_hours_end = "08:00"

            except Exception as prefs_error:
                self.logger.warning(
                    "Failed to get preferences, using defaults",
                    user_id=str(user_id),
                    error=str(prefs_error),
                )
                # Use defaults on error
                dm_enabled = True
                frequency = "weekly"
                min_tinkering_index = 3
                quiet_hours_enabled = False
                quiet_hours_start = "22:00"
                quiet_hours_end = "08:00"

            # Read real quiet-hours state (audit fix: was hardcoded disabled)
            stored_quiet_hours = await self._read_stored_quiet_hours(user_id)
            if stored_quiet_hours is not None:
                quiet_hours_enabled, quiet_hours_start, quiet_hours_end = stored_quiet_hours

            # Create settings based on actual database data
            settings = NotificationSettings(
                enabled=True,  # Global toggle - always enabled for now
                dm_enabled=dm_enabled,
                email_enabled=False,  # Not implemented yet
                frequency=frequency,
                quiet_hours=QuietHours(
                    enabled=quiet_hours_enabled, start=quiet_hours_start, end=quiet_hours_end
                ),
                min_tinkering_index=min_tinkering_index,
                feed_settings=[],
                channels=["dm", "in-app"] if dm_enabled else ["in-app"],
            )

            self.logger.info(
                "Retrieved notification settings", user_id=str(user_id), dm_enabled=dm_enabled
            )
            return settings

        except Exception as e:
            self._handle_error(
                e,
                "Failed to get notification settings",
                error_code=ErrorCode.INTERNAL_ERROR,
                context={"user_id": str(user_id)},
            )

    async def update_notification_settings(
        self, user_id: UUID, updates: UpdateNotificationSettingsRequest
    ) -> NotificationSettings:
        """
        Update user's notification settings.

        Args:
            user_id: UUID of the user
            updates: Settings to update

        Returns:
            NotificationSettings: Updated notification settings

        Raises:
            ServiceError: If database operation fails
        """
        try:
            self.logger.info("Updating notification settings", user_id=str(user_id))

            # Get user's Discord ID
            user_data = await self._get_user_data(user_id)
            discord_id = user_data.get("discord_id")

            if not discord_id:
                raise ValidationError(
                    "User not found",
                    error_code=ErrorCode.RESOURCE_NOT_FOUND,
                    details={"user_id": str(user_id)},
                )

            # Update DM notification setting in the personalized preferences table
            # This ensures consistency with the Discord interface
            if updates.dm_enabled is not None:
                await self._update_dm_enabled_in_preferences(user_id, updates.dm_enabled)

            # Update frequency in preferences table if provided
            failed_fields: list[str] = []
            if updates.frequency is not None:
                try:
                    from app.repositories.user_notification_preferences import (
                        UserNotificationPreferencesRepository,
                    )

                    prefs_repo = UserNotificationPreferencesRepository(self.supabase_service.client)

                    # Get or create preferences
                    preferences = await prefs_repo.get_by_user_id(user_id)
                    if not preferences:
                        preferences = await prefs_repo.create_default_for_user(user_id)

                    # Update frequency
                    await prefs_repo.update_by_user_id(user_id, {"frequency": updates.frequency})

                    self.logger.info(
                        "Updated frequency in preferences",
                        user_id=str(user_id),
                        frequency=updates.frequency,
                    )
                except Exception as freq_error:
                    # Audit fix (2026-12-02): report the failure instead of
                    # swallowing it while still returning 200.
                    self.logger.error(
                        "Failed to update frequency in preferences",
                        user_id=str(user_id),
                        error=str(freq_error),
                    )
                    failed_fields.append("frequency")

            # Audit fix (2026-12-02): quiet_hours now persists through
            # QuietHoursService (user_quiet_hours table) and min_tinkering_index
            # persists into preferences metadata — previously both were only
            # logged and acknowledged with HTTP 200 ("fake success").
            if updates.quiet_hours is not None:
                try:
                    await self._persist_quiet_hours(user_id, updates.quiet_hours)
                except Exception as qh_error:
                    self.logger.error(
                        "Failed to persist quiet hours",
                        user_id=str(user_id),
                        error=str(qh_error),
                    )
                    failed_fields.append("quiet_hours")

            if updates.min_tinkering_index is not None:
                try:
                    await self._persist_min_tinkering_index(user_id, updates.min_tinkering_index)
                except Exception as mti_error:
                    self.logger.error(
                        "Failed to persist min_tinkering_index",
                        user_id=str(user_id),
                        error=str(mti_error),
                    )
                    failed_fields.append("min_tinkering_index")

            if failed_fields:
                from app.core.errors import ServiceError

                raise ServiceError(
                    "Some notification settings could not be saved",
                    error_code=ErrorCode.INTERNAL_ERROR,
                    details={"failed_fields": failed_fields},
                )

            # Return updated settings
            updated_settings = await self.get_notification_settings(user_id)

            self.logger.info("Updated notification settings", user_id=str(user_id))
            return updated_settings

        except ValidationError:
            raise
        except Exception as e:
            self._handle_error(
                e,
                "Failed to update notification settings",
                error_code=ErrorCode.INTERNAL_ERROR,
                context={"user_id": str(user_id)},
            )

    async def send_test_notification(self, user_id: UUID) -> None:
        """
        Send a test notification to the user.

        Args:
            user_id: UUID of the user

        Raises:
            ServiceError: If operation fails
        """
        try:
            self.logger.info("Sending test notification", user_id=str(user_id))

            # Get user's Discord ID
            user_data = await self._get_user_data(user_id)
            discord_id = user_data.get("discord_id")

            if not discord_id:
                raise ValidationError(
                    "User not found",
                    error_code=ErrorCode.RESOURCE_NOT_FOUND,
                    details={"user_id": str(user_id)},
                )

            # Check if DM notifications are enabled using the new preferences system
            dm_enabled = await self._get_dm_enabled_from_preferences(user_id)

            if not dm_enabled:
                raise ValidationError(
                    "DM notifications are disabled",
                    error_code=ErrorCode.VALIDATION_BUSINESS_RULE,
                    details={"user_id": str(user_id)},
                )

            # Actually send the test notification via Discord
            from app.bot.client import bot
            from app.core.errors import ServiceError
            from app.services.notification_service import NotificationService

            notification_service = NotificationService(
                bot=bot, supabase_service=self.supabase_service
            )

            test_message = "🧪 **測試通知**\n\n這是一個測試通知，用來確認您的通知設定正常運作。\n\n如果您收到這條消息，表示通知功能已正確配置！✅"

            success = await notification_service.send_discord_dm(user_id, test_message)

            if success:
                self.logger.info(
                    "Test notification sent successfully",
                    user_id=str(user_id),
                    discord_id=discord_id,
                )
            else:
                raise ServiceError(
                    "Failed to send test notification via Discord",
                    error_code=ErrorCode.EXTERNAL_DISCORD_ERROR,
                    details={"user_id": str(user_id), "discord_id": discord_id},
                )

        except ValidationError:
            raise
        except Exception as e:
            self._handle_error(
                e,
                "Failed to send test notification",
                error_code=ErrorCode.INTERNAL_ERROR,
                context={"user_id": str(user_id)},
            )

    # Private helper methods

    @staticmethod
    def _min_tinkering_from_metadata(preferences: Any) -> int:
        """Extract min_tinkering_index from preferences.metadata, default 3."""
        try:
            metadata = getattr(preferences, "metadata", None) or {}
            if isinstance(metadata, str):
                import json as _json

                metadata = _json.loads(metadata)
            value = metadata.get("min_tinkering_index")
            if isinstance(value, int) and 1 <= value <= 5:
                return value
        except Exception:
            pass
        return 3

    async def _read_stored_quiet_hours(self, user_id: UUID) -> Optional[tuple[bool, str, str]]:
        """Read persisted quiet hours; returns (enabled, start, end) or None.

        Read failures are logged but never crash settings retrieval — we fall
        back to disabled defaults exactly like the pre-fix behavior did.
        """
        try:
            from app.services.quiet_hours_service import QuietHoursService

            qh_service = QuietHoursService(self.supabase_service)
            stored = await qh_service.get_quiet_hours(user_id)
            if stored is None:
                return None
            return (
                bool(stored.enabled),
                stored.start_time.strftime("%H:%M"),
                stored.end_time.strftime("%H:%M"),
            )
        except Exception as e:
            self.logger.warning(
                "Failed to read stored quiet hours; using defaults",
                user_id=str(user_id),
                error=str(e),
            )
            return None

    async def _persist_quiet_hours(self, user_id: UUID, quiet_hours: "QuietHours") -> None:
        """Persist quiet hours via the dedicated service/table."""
        from datetime import datetime

        from app.services.quiet_hours_service import QuietHoursService

        def _parse(value: str) -> time:
            for fmt in ("%H:%M:%S", "%H:%M"):
                try:
                    return datetime.strptime(value, fmt).time()
                except ValueError:
                    continue
            raise ValidationError(
                f"Invalid quiet-hours time format: {value!r} (expected HH:mm)",
                error_code=ErrorCode.VALIDATION_INVALID_FORMAT,
            )

        qh_service = QuietHoursService(self.supabase_service)
        await qh_service.update_quiet_hours(
            user_id=user_id,
            start_time=_parse(quiet_hours.start),
            end_time=_parse(quiet_hours.end),
            enabled=quiet_hours.enabled,
            timezone="Asia/Taipei",
        )

    async def _persist_min_tinkering_index(self, user_id: UUID, value: int) -> None:
        """Merge min_tinkering_index into the preferences row's metadata JSONB."""
        from app.repositories.user_notification_preferences import (
            UserNotificationPreferencesRepository,
        )

        prefs_repo = UserNotificationPreferencesRepository(self.supabase_service.client)

        preferences = await prefs_repo.get_by_user_id(user_id)
        if not preferences:
            preferences = await prefs_repo.create_default_for_user(user_id)

        metadata: dict = {}
        raw_meta = getattr(preferences, "metadata", None)
        if isinstance(raw_meta, dict):
            metadata = dict(raw_meta)
        elif isinstance(raw_meta, str) and raw_meta.strip():
            import json as _json

            try:
                metadata = _json.loads(raw_meta)
            except Exception:
                metadata = {}

        metadata["min_tinkering_index"] = int(value)
        await prefs_repo.update_by_user_id(user_id, {"metadata": metadata})
        self.logger.info(
            "Persisted min_tinkering_index into preferences metadata",
            user_id=str(user_id),
            min_tinkering_index=value,
        )

    async def _get_user_data(self, user_id: UUID) -> dict:
        """Get user data from database."""
        try:
            # Query the users table to get basic user data
            # Note: notification preferences are now in user_notification_preferences table
            response = (
                self.supabase_service.client.table("users")
                .select("id, discord_id")
                .eq("id", str(user_id))
                .execute()
            )

            if not response.data:
                self.logger.warning("User not found in database", user_id=str(user_id))
                return {}

            user_data = response.data[0]
            return {
                "id": user_data["id"],
                "discord_id": user_data["discord_id"],
            }
        except Exception as e:
            self.logger.warning("Failed to get user data", user_id=str(user_id), error=str(e))
            return {}

    def _get_default_settings(self) -> NotificationSettings:
        """Get default notification settings."""
        return NotificationSettings(
            enabled=True,  # Global toggle - always enabled for now
            dm_enabled=True,
            email_enabled=False,
            frequency="immediate",
            quiet_hours=QuietHours(enabled=False, start="22:00", end="08:00"),
            min_tinkering_index=3,
            feed_settings=[],
            channels=["dm", "in-app"],
        )

    async def _get_dm_enabled_from_preferences(self, user_id: UUID) -> bool:
        """
        Get DM enabled status from user_notification_preferences table.

        This ensures consistency with the Discord interface and the new
        personalized notification system.
        """
        try:
            # Try to get from personalized preferences first
            response = (
                self.supabase_service.client.table("user_notification_preferences")
                .select("dm_enabled")
                .eq("user_id", str(user_id))
                .execute()
            )

            if response.data:
                return response.data[0].get("dm_enabled", True)

            # If no personalized preferences exist, check legacy field and create defaults
            user_data = await self._get_user_data(user_id)
            legacy_dm_enabled = user_data.get("dm_notifications_enabled", True)

            # Create default preferences with legacy value
            await self._create_default_preferences_with_legacy_value(user_id, legacy_dm_enabled)

            return legacy_dm_enabled

        except Exception as e:
            self.logger.warning(
                "Failed to get DM enabled from preferences, using default",
                user_id=str(user_id),
                error=str(e),
            )
            return True

    async def _update_dm_enabled_in_preferences(self, user_id: UUID, dm_enabled: bool) -> None:
        """
        Update DM enabled status in user_notification_preferences table.

        This ensures consistency with the Discord interface and the new
        personalized notification system.
        """
        try:
            # Check if preferences exist
            response = (
                self.supabase_service.client.table("user_notification_preferences")
                .select("id")
                .eq("user_id", str(user_id))
                .execute()
            )

            if response.data:
                # Update existing preferences
                update_response = (
                    self.supabase_service.client.table("user_notification_preferences")
                    .update({"dm_enabled": dm_enabled, "updated_at": "now()"})
                    .eq("user_id", str(user_id))
                    .execute()
                )

                if not update_response.data:
                    self.logger.warning("No preferences updated", user_id=str(user_id))
                else:
                    self.logger.info(
                        "Updated DM enabled in preferences",
                        user_id=str(user_id),
                        dm_enabled=dm_enabled,
                    )
            else:
                # Create default preferences with the specified DM enabled value
                await self._create_default_preferences_with_legacy_value(user_id, dm_enabled)

        except Exception as e:
            self.logger.error(
                "Failed to update DM enabled in preferences",
                user_id=str(user_id),
                dm_enabled=dm_enabled,
                error=str(e),
            )
            raise

    async def _create_default_preferences_with_legacy_value(
        self, user_id: UUID, dm_enabled: bool
    ) -> None:
        """
        Create default notification preferences with specified DM enabled value.

        This helps migrate from the legacy system to the new personalized system.
        """
        try:
            insert_data = {
                "user_id": str(user_id),
                "frequency": "weekly",
                "notification_time": "18:00:00",
                "timezone": "Asia/Taipei",
                "dm_enabled": dm_enabled,
                "email_enabled": False,
            }

            response = (
                self.supabase_service.client.table("user_notification_preferences")
                .insert(insert_data)
                .execute()
            )

            if response.data:
                self.logger.info(
                    "Created default preferences with legacy DM value",
                    user_id=str(user_id),
                    dm_enabled=dm_enabled,
                )
            else:
                self.logger.warning("Failed to create default preferences", user_id=str(user_id))

        except Exception as e:
            self.logger.error(
                "Failed to create default preferences",
                user_id=str(user_id),
                dm_enabled=dm_enabled,
                error=str(e),
            )
            # Don't raise here to avoid breaking the flow
