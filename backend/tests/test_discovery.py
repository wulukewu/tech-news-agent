"""Discovery behavior at the chat, ranking and delivery boundaries."""

from collections import Counter
from datetime import UTC, datetime, time, timedelta
from unittest.mock import AsyncMock, MagicMock, patch
from urllib.parse import urlencode
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.services import discovery, today_picks
from app.services import dm_notification_service as dm
from app.services.discovery import Discovery, Feedback, Instruction, Memory
from app.services.discovery_chat import discovery_reply, parse_instruction
from app.services.discovery_stage import StageFocus, current_stage
from app.services.today_picks import choose, get_today_picks
from tests.test_today_picks import NOW, client_with, row


def memory(kind, term):
    return Memory(id=uuid4(), origin="web", kind=kind, term=term)


def rank(rows, *items, feedback=(), learning=True, **kwargs):
    profile = Discovery(memories=list(items), feedback=list(feedback), learning_enabled=learning)
    return choose(rows, [], [], Counter(), NOW, discovery=profile, **kwargs)


@pytest.mark.parametrize(
    "text,kind,term",
    [
        ("我最近在研究 Kubernetes", "focus", "Kubernetes"),
        ("最近在學習 Rust", "focus", "Rust"),
        ("我目前在使用 FastAPI", "focus", "FastAPI"),
        ("我對自部署很有興趣", "interest", "自部署"),
        ("不要再推 NFT", "avoid", "NFT"),
        ("記住我是網管", "background", "網管"),
        ("等 Finch 開源時通知我", "open_source", "Finch"),
        ("追蹤 Rust 的新版本", "watch", "Rust"),
        ("Track Rust releases", "watch", "Rust"),
        ("I'm working on FastAPI", "focus", "FastAPI"),
        ("Stop recommending crypto", "avoid", "crypto"),
    ],
)
def test_standalone_bilingual_instructions(text, kind, term):
    assert parse_instruction(text) == [Instruction(kind=kind, term=term)]


@pytest.mark.parametrize(
    "text",
    [
        "我最近在研究 Rust，推薦一本書？",
        "我喜歡 Python 嗎",
        "不要再推送通知",
        "請幫我取消訂閱",
        "我喜歡 Rust，但是不要再推送通知",
        "我最近在學 Rust 該從哪裡開始",
        "我最近在研究 Rust 有推薦的文章",
        "我目前在用的技術最近有更新",
        "I'm working on FastAPI where should I start",
        "追蹤請求要怎麼實作",
        "How do I track Rust releases?",
        "The article says: remember Python",
        "Forget Rust?",
        "記住我的密碼",
    ],
)
async def test_ordinary_questions_and_quotes_never_write(text):
    db = MagicMock()
    assert await discovery_reply(db, "u", text) is None
    db.table.assert_not_called()


async def test_asking_about_interests_is_read_only_even_without_a_question_mark():
    db = client_with(discovery_memories=[memory("interest", "Rust").model_dump()])
    with patch("app.services.discovery_chat.remember") as save:
        intent, text = await discovery_reply(db, "u", "我喜歡什麼")
        assert intent == "other" and "Rust" in text
        save.assert_not_called()


@pytest.mark.parametrize(
    "topic,command",
    [("web", "忘記網頁前端"), ("security", "Forget Security"), ("cloud", "Forget Cloud and operations")],
)
async def test_chat_can_forget_a_topic_by_its_visible_label(topic, command):
    item = memory("topic", topic)
    db = client_with(discovery_memories=[item.model_dump()])
    with patch("app.services.discovery_chat.forget") as remove:
        result = await discovery_reply(db, "user", command)
        assert result and result[0] == "preference"
        remove.assert_called_once_with(db, "user", item.id)


async def test_only_a_standalone_first_party_chat_instruction_writes():
    from app.api import _qa_helpers as qa
    from app.qa_agent.action_registry import ActionResult

    service = MagicMock()
    service.get_user_by_id = AsyncMock(return_value=None)
    with (
        patch.object(qa, "_get_supabase", return_value=service),
        patch.object(qa, "_get_conversation_from_db", AsyncMock(return_value=None)),
        patch(
            "app.qa_agent.action_registry.execute_action",
            AsyncMock(return_value=ActionResult(insights=[])),
        ),
        patch("app.services.discovery_chat.remember") as save,
    ):
        await qa._process_query_with_intent("owner", "記住 Rust", "c", article_id=str(uuid4()))
        save.assert_not_called()
        response = await qa._process_query_with_intent("owner", "記住 Rust", "c", platform="discord")
        save.assert_called_once_with(
            service.client, "owner", [Instruction(kind="interest", term="Rust")], "chat"
        )
        assert response.intent == "preference" and "Rust" in response.insights[0]
        save.side_effect = RuntimeError("storage unavailable")
        failure = await qa._process_query_with_intent("owner", "記住 Rust", "c")
        assert failure.intent == "other" and "無法" in failure.insights[0]


def test_correction_replaces_current_term_without_touching_stack_or_other_accounts():
    table = MagicMock()
    db = MagicMock()
    db.table.return_value = table
    table.select.return_value.eq.return_value.order.return_value.execute.return_value.data = []
    discovery.remember(
        db,
        "owner",
        [Instruction(kind="interest", term="Rust"), Instruction(kind="avoid", term="rust")],
        "web",
    )
    [change] = table.upsert.call_args.args[0]
    assert change["user_id"] == "owner" and change["kind"] == "avoid"
    assert change["expires_at"] is None
    assert {call.args[0] for call in db.table.call_args_list} == {"discovery_memories"}
    discovery.forget(db, "caller", uuid4())
    table.delete.return_value.eq.assert_called_once_with("user_id", "caller")


def test_memory_api_rejects_client_identity_and_unsubscribed_votes():
    from app.api.auth import get_current_user
    from app.main import app

    client = TestClient(app)
    app.dependency_overrides[get_current_user] = lambda: {"user_id": "caller"}
    try:
        with patch("app.api.discovery.SupabaseService") as service:
            service.return_value.client = client_with()
            res = client.post(
                "/api/discovery/memories",
                json={"user_id": "someone-else", "items": [{"term": "AI", "kind": "topic"}]},
            )
            assert res.status_code == 422
            assert (
                client.put(
                    f"/api/discovery/feedback/{uuid4()}", json={"reaction": "more"}
                ).status_code
                == 404
            )
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def test_expired_focus_is_not_treated_as_a_long_term_interest():
    expired = memory("focus", "Rust")
    expired.expires_at = NOW - timedelta(seconds=1)
    permanent = memory("interest", "Python")
    db = client_with(discovery_memories=[item.model_dump() for item in [expired, permanent]])
    assert discovery.memories(db, "user", NOW) == [permanent]


def test_match_article_across_sources_but_never_match_an_excluded_one():
    github = row("My AI agent", "Official Updates")
    simon = row("Datasette plugins", "AI & Machine Learning")
    simon["ai_summary"] = "支援 Python 3.11"
    blocked = row("Rust AI agent", "Other")
    picks = rank(
        [row("Trust in software", "Other"), blocked, github, simon],
        memory("topic", "ai"),
        memory("topic", "code"),
        memory("avoid", "Rust"),
    )
    assert {article["id"] for article, _ in picks} == {
        github["id"],
        simon["id"],
        picks[-1][0]["id"],
    }
    assert [why.kind if why else None for _, why in picks] == ["topic", "topic", None]
    assert picks[-1][0]["title"] == "Trust in software"


def test_watch_requires_an_actual_announcement_and_a_readable_point():
    articles = [
        row("Will Finch go open source?"),
        row("Introducing Finch"),
        row("Finch plans to go open source"),
        row("Finch is now open source"),
        row("Finch open-sourced yesterday"),
        row("Finch is now open source in Europe"),
    ]
    articles[4]["ai_summary"] = "根據標題推測"
    hits = rank(
        articles,
        memory("open_source", "Finch"),
        for_digest=True,
        watch_ids={r["id"] for r in articles[:-1]},
    )
    assert [(r["title"], why.kind) for r, why in hits] == [
        ("Finch is now open source", "open_source")
    ]
    assert not rank(
        articles,
        memory("interest", "Finch"),
        for_digest=True,
        watch_ids={r["id"] for r in articles},
    )
    assert not rank([row("Weekly chatter", depth=1)], for_digest=True)


@pytest.mark.parametrize(
    "title",
    [
        "Rust 1.80 performance tips",
        "Will Rust 1.80 launch?",
        "Rust 1.80 release candidate",
        "Rust 1.80 release postponed",
        "Announcing a new editor for Rust",
        "Acme open-sources an IDE for Rust",
        "Introducing Rust support in Finch",
        "Introducing Rust 1.90 support in Foo",
    ],
)
def test_watch_does_not_interrupt_for_tips_plans_or_other_products(title):
    article = row(title)
    assert not rank([article], memory("watch", "Rust"), for_digest=True, watch_ids={article["id"]})


def test_watch_groups_short_release_headlines_but_keeps_distinct_versions():
    first, duplicate, newer = row("Go 1.24"), row("Announcing Go 1.24"), row("Go 1.25 is out")
    articles = [first, duplicate, newer]
    watch = memory("watch", "Go")
    sent = {first["id"]}
    [(article, reason)] = rank(
        articles, watch, for_digest=True, done=sent, watch_ids={duplicate["id"], newer["id"]}
    )
    assert article["id"] == newer["id"] and reason.kind == "watch"
    assert not rank([first, duplicate], watch, for_digest=True, done=sent)
    watch.updated_at = NOW
    assert not rank(
        [dict(newer, created_at=(NOW - timedelta(hours=1)).isoformat())],
        watch,
        for_digest=True,
        watch_ids={newer["id"]},
    )


def test_manual_events_do_not_cluster_separate_versions_despite_same_embedding():
    from app.services.event_aggregation import aggregate_and_rank

    articles = [
        dict(row(f"Announcing Rust {version}"), embedding=[0.3, 0.8])
        for version in ("1.91", "1.90")
    ]
    assert len(aggregate_and_rank(articles, min_score=0)["events"]) == 2


def test_muting_the_source_of_a_delivered_story_does_not_resend_its_sibling():
    delivered = row("Announcing Rust 1.90")
    duplicate = row("Rust 1.90 is out")
    newer = row("Rust 1.91 is out")
    db = client_with(
        user_subscriptions=[{"feed_id": duplicate["feed_id"]}, {"feed_id": newer["feed_id"]}],
        articles=[duplicate, newer],
        dm_sent_articles=[
            {"article_id": delivered["id"], "articles": delivered, "notification_type": "watch"}
        ],
    )
    with patch.object(today_picks, "_now", return_value=NOW):
        assert [str(p.id) for p in get_today_picks(db, "u", for_digest=True).articles] == [
            newer["id"]
        ]


def test_no_implicit_learning_when_paused_but_explicit_instructions_still_work():
    rows = [row("Linux kernel", "Systems"), row("Rust lifetimes", "Lang", hours=12)]
    profile = Discovery(memories=[memory("interest", "Rust")], learning_enabled=False)
    picks = choose(rows, [], [], Counter({"Systems": 10}), NOW, profile)
    assert [reason.kind if reason else None for _, reason in picks] == ["interest", None]
    db = client_with(
        user_subscriptions=[{"feed_id": "f"}],
        articles=rows,
        preference_model=[{"learning_enabled": False}],
    )
    for reaction in ("more", "less"):
        with pytest.raises(discovery.LearningPaused):
            discovery.react(db, "u", rows[0]["id"], reaction)
    assert discovery.react(db, "u", rows[0]["id"], "skip")
    assert discovery.react(db, "u", rows[0]["id"], None)


async def test_learning_uses_skills_from_first_unfinished_generated_stage():
    from app.qa_agent.learning_path.progress_tracker import ProgressTracker

    path = {
        "path_data": {
            "total_hours": 3,
            "stages": [
                {"order": 2, "name": "async", "skills": ["asyncio"], "estimated_hours": 1},
                {"order": 1, "name": "basics", "skills": ["Python"], "estimated_hours": 1},
                {"order": 3, "name": "projects", "skills": ["FastAPI"], "estimated_hours": 1},
            ],
        },
        "learning_stages": [{"id": "first", "stage_order": 1}],
    }
    progress = [
        {"stage_id": "first", "article_id": "a", "status": "completed"},
        {"stage_order": 2, "article_id": "b", "status": "in_progress"},
        {"stage_order": 2, "article_id": "c", "status": "skipped"},
    ]
    db = client_with(learning_paths=[path], learning_progress=progress)
    assert current_stage(db, "u", "goal") == ("async", ["asyncio"], {"a", "c"})
    tracker = ProgressTracker(MagicMock(client=db))
    report = await tracker.get_progress_report("u", "goal")
    assert tracker.current_stage_of(report) == 2
    assert [s.articles_completed for s in report.stages] == [1, 0, 0]
    assert report.stages[1].status.value == "in_progress"


def test_learning_stage_is_selected_before_the_per_source_limit():
    release = row("Announcing Finch 2.0", feed="f")
    completed = row("An asyncio tutorial", feed="f")
    next_up = row("Testing with asyncio", feed="f")
    stage = StageFocus("Async IO", ["asyncio"], {completed["id"]})
    articles = [release, completed, next_up]
    assert rank(articles, for_digest=True)[0][0]["id"] == release["id"]
    assert [r["id"] for r, _ in rank(articles, for_digest=True, stage=stage)] == [next_up["id"]]


def test_learn_from_distinct_votes_but_not_skips_or_silence():
    articles = [row("Regular", "News"), row("Model", "AI", hours=12)]
    votes = [
        Feedback(article_id=uuid4(), title="x", category="AI", reaction="more") for _ in range(2)
    ]
    skips = [Feedback(article_id=uuid4(), title="x", category="News", reaction="skip")]
    assert rank(articles, feedback=skips)[0][0]["title"] == "Regular"
    assert rank(articles, feedback=votes[:1])[0][1] is None
    a, why = rank(articles, feedback=votes)[0]
    assert (a["title"], why.kind, why.count) == ("Model", "feedback", 2)
    assert rank(articles, feedback=votes, learning=False)[0][0]["title"] == "Regular"


def test_make_room_for_one_guided_discovery_and_group_corroborating_feeds():
    related = [row(f"Rust {name}", name) for name in ("CLI", "Wasm", "I/O", "HTTP", "FFI")]
    surprise = row("Making a synth", "Audio", guide={"verdict": "Try this", "quotes": ["line"]})
    selected = rank([*related, surprise], memory("interest", "Rust"))
    assert len(selected) == 5 and selected[-1][1].kind == "explore"
    first, second = row("A reusable workflow for CI"), row("A reusable workflow for CI")
    [(_, reason)] = rank([first, second])
    assert (reason.kind, reason.count) == ("coverage", 2)
    assert not rank([first, second], done={first["id"]}, for_digest=True)


def test_delivery_link_obeys_ledger_order_even_after_reading():
    a, b = row("A"), row("B")
    sent = [b["id"], a["id"]]
    db = client_with(
        user_subscriptions=[{"feed_id": "f"}],
        articles=[a, b],
        reading_list=[{"article_id": a["id"], "status": "Read"}],
        dm_sent_articles=[{"article_id": i} for i in sent],
    )
    with patch.object(today_picks, "_now", return_value=NOW):
        result = get_today_picks(db, "user", digest_ids=sent)
        assert [str(p.id) for p in result.articles] == sent
        assert (
            get_today_picks(
                client_with(user_subscriptions=[{"feed_id": "f"}]), "other", digest_ids=sent
            ).articles
            == []
        )


@pytest.mark.parametrize("path", ["/today", "/app/today"])
async def test_reply_to_digest_uses_original_positions_and_checks_the_callers_ledger(path):
    from app.bot.cogs.dm_conversation_listener import _digest_subject

    a, b = row("Unsubscribed"), row("Second story")
    link = f"https://example.com{path}?" + urlencode({"digest": [a["id"], b["id"]]}, doseq=True)
    bot = MagicMock()
    original = MagicMock(author=bot.user, components=[MagicMock(children=[MagicMock(url=link)])])
    message = MagicMock(reference=MagicMock(resolved=original), content="第二篇怎麼用？")
    db = client_with(
        user_subscriptions=[{"feed_id": b["feed_id"]}],
        articles=[b],
        dm_sent_articles=[{"article_id": b["id"]}],
    )
    service = MagicMock(client=db)
    assert await _digest_subject(message, bot, service, "owner") == b["id"]
    message.content = "第一篇和第二篇有何差別"
    with pytest.raises(ValueError):
        await _digest_subject(message, bot, service, "owner")
    message.content = "第一篇怎麼用？"
    with pytest.raises(ValueError):
        await _digest_subject(message, bot, service, "owner")
    message.content = "第二篇怎麼用？"
    service.client = client_with(user_subscriptions=[{"feed_id": b["feed_id"]}], articles=[b])
    with pytest.raises(ValueError):
        await _digest_subject(message, bot, service, "other")
    original.author = MagicMock()
    assert await _digest_subject(message, bot, service, "other") is None


async def test_hourly_reader_covers_weekly_cooldown_even_if_no_guides_are_ready():
    from app.tasks import _jobs
    from app.tasks import proactive_recommendation as job

    db = client_with(users=[{"discord_id": "123", "proactive_dm_frequency_hours": 164}])
    with (
        patch.object(_jobs, "SupabaseService"),
        patch("app.services.article_reader.read_recent_articles", AsyncMock(return_value=0)),
        patch.object(job, "SupabaseService", return_value=MagicMock(client=db)),
        patch("app.bot.client.bot"),
        patch.object(job.DMNotificationService, "send_personalized_digest", AsyncMock()) as retry,
    ):
        await _jobs.read_articles_job()
        retry.assert_awaited_once_with("123", watch_days=8)


async def test_overnight_quiet_hours_belong_to_the_starting_weekday():
    from app.services.quiet_hours_service import QuietHoursSettings

    uid = uuid4()
    service = dm.QuietHoursService(MagicMock())
    hours = QuietHoursSettings(uid, time(22), time(8), timezone="Asia/Taipei", weekdays=[1])
    # 02:00 on Tuesday in Taipei falls inside Monday's interval.
    check = datetime(2026, 12, 21, 18, tzinfo=UTC)
    with patch.object(service, "get_quiet_hours", AsyncMock(return_value=hours)):
        assert (await service.is_in_quiet_hours(uid, check, strict=True))[0]
        assert not (await service.is_in_quiet_hours(uid, check - timedelta(days=1)))[0]
        assert await service.get_next_notification_time(uid, check) == datetime(2026, 12, 22)


async def test_pausing_on_first_visit_is_persisted_and_failure_is_not_confirmed():
    from fastapi import HTTPException

    from app.api import proactive_learning as api
    from app.qa_agent.proactive_learning.preference_model import PreferenceModel

    db = MagicMock()
    model = PreferenceModel(MagicMock(client=db))
    with patch.object(api, "PreferenceModel", return_value=model):
        request = api.SettingsUpdateRequest(learning_enabled=False)
        await api.update_settings(request, {"user_id": "owner"})
        write = db.table.return_value.upsert
        changes = write.call_args.args[0]
        assert changes["learning_enabled"] is False and changes["user_id"] == "owner"
        assert (
            "category_weights" not in changes and write.call_args.kwargs["on_conflict"] == "user_id"
        )
        write.return_value.execute.side_effect = OSError("unavailable")
        with pytest.raises(HTTPException) as exc:
            await api.update_settings(request, {"user_id": "owner"})
        assert exc.value.status_code == 503


async def test_paused_profile_excludes_inferred_data_and_blocks_learning_events():
    from app.api import proactive_learning as api
    from app.bot.cogs.news_commands import NewsCommands

    db = client_with(
        preference_model=[
            {
                "learning_enabled": False,
                "preference_summary": "old inferred summary",
                "category_weights": '{"Science": 0.8}',
            }
        ],
        discovery_memories=[memory("interest", "Rust").model_dump()],
    )
    service = MagicMock(client=db, get_user_by_discord_id=AsyncMock(return_value={"id": "owner"}))
    commands = NewsCommands(MagicMock(), service, MagicMock())
    interaction = MagicMock(response=AsyncMock(), followup=AsyncMock())
    await commands.my_profile.callback(commands, interaction)
    fields = str(interaction.followup.send.await_args.kwargs["embed"].to_dict())
    assert "Rust" in fields and "學習已關閉" in fields
    assert "old inferred summary" not in fields and "Science" not in fields
    with patch.object(api, "BehaviorAnalyzer") as analyzer:
        analyzer.return_value.supabase = service
        await api.record_behavior_event(
            api.BehaviorEventRequest(event_type="read"), {"user_id": "owner"}
        )
        analyzer.return_value.record_event.assert_not_called()


@pytest.mark.parametrize(
    "global_dm,dm_enabled,frequency",
    [(False, True, "daily"), (True, False, "weekly"), (True, True, "disabled")],
)
async def test_either_switch_can_silence_delivery(global_dm, dm_enabled, frequency):
    service = MagicMock(
        client=client_with(
            users=[{"dm_notifications_enabled": global_dm}],
            user_notification_preferences=[
                {"dm_enabled": dm_enabled, "frequency": frequency, "tech_depth_enabled": False}
            ],
        )
    )
    assert (await dm.delivery_settings(service, uuid4()))[0] == "disabled"


async def test_silent_during_quiet_hours_or_on_lookup_failure():
    service = MagicMock(client=client_with(users=[{"dm_notifications_enabled": True}]))
    with patch.object(
        dm.QuietHoursService, "is_in_quiet_hours", AsyncMock(return_value=(True, None))
    ) as quiet:
        assert (await dm.delivery_settings(service, uuid4()))[0] == "disabled"
        quiet.side_effect = RuntimeError("offline")
        with pytest.raises(RuntimeError):
            await dm.delivery_settings(service, uuid4())
