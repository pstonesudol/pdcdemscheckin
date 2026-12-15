from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from pdcdemscheckin.auth import hash_password, issue_session
from pdcdemscheckin.links import (
    DEFAULT_LINKS_TITLE,
    MAX_LINKS_PER_MEETING,
    SOCIAL_PLATFORMS,
    validate_address,
)
from pdcdemscheckin.models import (
    DEFAULT_ICON,
    ICON_NAMES,
    AuditEvent,
    Meeting,
    MeetingLink,
    MeetingStatus,
    Organizer,
    OrganizerRole,
    SiteSetting,
)

CSRF_TOKEN = "test-csrf-token"


def session_cookie(app, organizer):
    return {
        "pdc_session": issue_session(
            organizer,
            app.ctx.settings,
            csrf_token=CSRF_TOKEN,
        )
    }


def csrf_headers():
    return {"X-CSRF-Token": CSRF_TOKEN}


async def api(app, method, path, *, organizer=None, payload=None, csrf=False):
    kwargs = {}
    if payload is not None:
        kwargs["json"] = payload
    if organizer is not None:
        kwargs["cookies"] = session_cookie(app, organizer)
    if csrf:
        kwargs["headers"] = csrf_headers()
    _request, response = await app.asgi_client.request(method, path, **kwargs)
    return response


async def make_meeting(
    app,
    *,
    title="Test Meeting",
    starts_at=None,
    status=MeetingStatus.closed,
    links_title=None,
    links_subtitle=None,
):
    meeting = Meeting(
        title=title,
        starts_at=starts_at or datetime(2026, 9, 1, 23, 0, tzinfo=UTC),
        status=status,
        public_token=uuid4().hex,
        links_title=links_title,
        links_subtitle=links_subtitle,
    )
    async with app.ctx.db.session() as db:
        db.add(meeting)
        await db.flush()
    return meeting


async def make_link(
    app,
    meeting_id,
    *,
    title="Link",
    subtitle=None,
    url="https://example.com/link",
    icon=DEFAULT_ICON,
    position=0,
    hidden=False,
):
    link = MeetingLink(
        meeting_id=meeting_id,
        position=position,
        title=title,
        subtitle=subtitle,
        url=url,
        icon=icon,
        hidden=hidden,
    )
    async with app.ctx.db.session() as db:
        db.add(link)
        await db.flush()
    return link


async def add_link(app, organizer, meeting_id, **overrides):
    payload = {
        "title": "Agenda",
        "url": "https://example.com/agenda",
        **overrides,
    }
    return await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{meeting_id}/links",
        organizer=organizer,
        payload=payload,
        csrf=True,
    )


def test_address_accepts_supported_schemes_and_trims():
    assert validate_address("  https://example.com/path?q=1  ") == (
        "https://example.com/path?q=1"
    )
    assert validate_address("HTTP://Example.com/Path") == "http://Example.com/Path"
    assert validate_address("HtTpS://example.com") == "https://example.com"
    assert validate_address("mailto:person@example.com") == "mailto:person@example.com"
    assert validate_address("MAILTO:Person@Example.com") == "mailto:Person@Example.com"
    assert validate_address("https://example.com", require_https=True) == (
        "https://example.com"
    )


@pytest.mark.parametrize(
    "value",
    [
        "",
        "   ",
        "example.com",
        "ftp://example.com",
        "javascript:alert(1)",
        "data:text/html,hi",
        "tel:+15555550100",
        "http://",
        "https:///path",
        "http://user@example.com",
        "https://user:pass@example.com",
        "https://:pass@example.com",
        "https://@example.com",
        "https://example.com/a path",
        "https://example.com/\tpath",
        "https://example.com/\npath",
        "https://example.com/\x00path",
        "https://example.com/\x7fpath",
        "mailto:",
        "mailto:not-an-email",
        "mailto:person@",
        "mailto:person@example",
    ],
)
def test_address_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        validate_address(value)


@pytest.mark.parametrize("value", ["http://example.com", "mailto:person@example.com"])
def test_social_address_requires_https(value):
    with pytest.raises(ValueError):
        validate_address(value, require_https=True)


@pytest.mark.asyncio
async def test_link_length_limits(app, open_meeting, organizer):
    response = await add_link(app, organizer, open_meeting.id, title="a" * 80)
    assert response.status == 201
    response = await add_link(app, organizer, open_meeting.id, title="a" * 81)
    assert response.status == 422
    response = await add_link(app, organizer, open_meeting.id, title="")
    assert response.status == 422

    response = await add_link(app, organizer, open_meeting.id, subtitle="b" * 120)
    assert response.status == 201
    response = await add_link(app, organizer, open_meeting.id, subtitle="b" * 121)
    assert response.status == 422

    prefix = "https://example.com/"
    exact_url = prefix + "c" * (2048 - len(prefix))
    response = await add_link(app, organizer, open_meeting.id, url=exact_url)
    assert response.status == 201
    response = await add_link(app, organizer, open_meeting.id, url=exact_url + "c")
    assert response.status == 422


@pytest.mark.asyncio
async def test_meeting_and_site_setting_length_limits(app, open_meeting, organizer):
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": "a" * 80, "links_subtitle": "b" * 160},
        csrf=True,
    )
    assert response.status == 200
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": "a" * 81},
        csrf=True,
    )
    assert response.status == 422
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_subtitle": "b" * 161},
        csrf=True,
    )
    assert response.status == 422

    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"title": "t" * 80, "subtitle": "s" * 160},
        csrf=True,
    )
    assert response.status == 200
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"title": "t" * 81},
        csrf=True,
    )
    assert response.status == 422
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"subtitle": "s" * 161},
        csrf=True,
    )
    assert response.status == 422


@pytest.mark.asyncio
async def test_admin_meeting_responses_expose_raw_link_overrides(app, open_meeting, organizer):
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"title": "Site title", "subtitle": "Site subtitle"},
        csrf=True,
    )
    assert response.status == 200

    response = await api(
        app,
        "GET",
        "/api/v1/admin/meetings",
        organizer=organizer,
    )
    listed = next(item for item in response.json if item["id"] == str(open_meeting.id))
    assert listed["links_title"] is None
    assert listed["links_subtitle"] is None

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": "Meeting page", "links_subtitle": "Meeting subtitle"},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["links_title"] == "Meeting page"
    assert response.json["links_subtitle"] == "Meeting subtitle"

    response = await api(
        app,
        "GET",
        "/api/v1/admin/meetings",
        organizer=organizer,
    )
    listed = next(item for item in response.json if item["id"] == str(open_meeting.id))
    assert listed["links_title"] == "Meeting page"
    assert listed["links_subtitle"] == "Meeting subtitle"

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": None, "links_subtitle": None},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["links_title"] is None
    assert response.json["links_subtitle"] is None

    await make_link(app, open_meeting.id, title="Visible")
    preview = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert preview.status == 200
    assert preview.json["title"] == "Site title"
    assert preview.json["subtitle"] == "Site subtitle"


@pytest.mark.asyncio
async def test_icon_names_are_validated_and_default_to_link(app, open_meeting, organizer):
    async with app.ctx.db.session() as db:
        for name in ICON_NAMES:
            response = await add_link(
                app, organizer, open_meeting.id, title=f"Icon {name}", icon=name
            )
            assert response.status == 201
            assert response.json["icon"] == name
        assert DEFAULT_ICON == "link"
        response = await add_link(app, organizer, open_meeting.id, title="Default icon")
        assert response.status == 201
        assert response.json["icon"] == "link"
        response = await add_link(app, organizer, open_meeting.id, icon="unknown-icon")
        assert response.status == 422
        links = (await db.scalars(select(MeetingLink))).all()
        assert len(links) == len(ICON_NAMES) + 1


@pytest.mark.asyncio
@pytest.mark.parametrize("field", ["title", "url", "icon", "hidden"])
async def test_patch_link_rejects_explicit_nulls(app, open_meeting, organizer, field):
    link = await make_link(app, open_meeting.id, title="Original", position=0)
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/{link.id}",
        organizer=organizer,
        payload={field: None},
        csrf=True,
    )
    assert response.status == 422
    async with app.ctx.db.session() as db:
        stored = await db.get(MeetingLink, link.id)
        assert stored.title == "Original"
        assert stored.subtitle is None
        assert stored.url == "https://example.com/link"
        assert stored.icon == DEFAULT_ICON
        assert stored.hidden is False


@pytest.mark.asyncio
async def test_patch_link_allows_omitted_fields_and_null_subtitle(app, open_meeting, organizer):
    link = await make_link(
        app,
        open_meeting.id,
        title="Original",
        subtitle="Original subtitle",
        position=0,
    )
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/{link.id}",
        organizer=organizer,
        payload={"title": "Renamed"},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["title"] == "Renamed"
    assert response.json["subtitle"] == "Original subtitle"
    assert response.json["url"] == "https://example.com/link"
    assert response.json["icon"] == DEFAULT_ICON
    assert response.json["hidden"] is False

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/{link.id}",
        organizer=organizer,
        payload={"subtitle": None},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["subtitle"] is None


@pytest.mark.asyncio
async def test_link_address_validation_through_endpoint(app, open_meeting, organizer):
    for url in (
        "ftp://example.com",
        "https://user:pass@example.com",
        "https://example.com/a b",
        "mailto:not-an-email",
        "http://",
    ):
        response = await add_link(app, organizer, open_meeting.id, url=url)
        assert response.status == 422


@pytest.mark.asyncio
async def test_limit_of_30_links_includes_hidden_and_copies(app, open_meeting, organizer):
    for index in range(MAX_LINKS_PER_MEETING):
        response = await add_link(
            app,
            organizer,
            open_meeting.id,
            title=f"Link {index}",
            hidden=index % 2 == 0,
        )
        assert response.status == 201
    overflow = await add_link(app, organizer, open_meeting.id, title="Extra", hidden=True)
    assert overflow.status == 400

    target = await make_meeting(app, title="Copy Target", status=MeetingStatus.draft)
    response = await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{target.id}/links/copy",
        organizer=organizer,
        csrf=True,
    )
    assert response.status == 200
    assert response.json["copied"] == MAX_LINKS_PER_MEETING

    overflow_copy_target = await add_link(app, organizer, target.id, title="Extra")
    assert overflow_copy_target.status == 400
    async with app.ctx.db.session() as db:
        count = await db.scalar(
            select(func.count(MeetingLink.id)).where(MeetingLink.meeting_id == target.id)
        )
        assert count == MAX_LINKS_PER_MEETING


@pytest.mark.asyncio
async def test_copied_links_are_independent_from_source(app, open_meeting, organizer):
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": "Source title", "links_subtitle": "Source subtitle"},
        csrf=True,
    )
    assert response.status == 200
    first = await add_link(
        app,
        organizer,
        open_meeting.id,
        title="First source link",
        subtitle="First subtitle",
        icon="agenda",
    )
    assert first.status == 201
    second = await add_link(
        app,
        organizer,
        open_meeting.id,
        title="Hidden source link",
        url="mailto:info@example.com",
        icon="email",
        hidden=True,
    )
    assert second.status == 201

    target = await make_meeting(app, title="Copy Target", status=MeetingStatus.draft)
    response = await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{target.id}/links/copy",
        organizer=organizer,
        csrf=True,
    )
    assert response.status == 200
    assert response.json["copied"] == 2
    assert response.json["source_meeting_id"] == str(open_meeting.id)

    copied_response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{target.id}/links",
        organizer=organizer,
    )
    assert copied_response.status == 200
    copied = copied_response.json
    assert [item["position"] for item in copied] == [0, 1]
    assert copied[0]["title"] == "First source link"
    assert copied[0]["subtitle"] == "First subtitle"
    assert copied[0]["url"] == "https://example.com/agenda"
    assert copied[0]["icon"] == "agenda"
    assert copied[0]["hidden"] is False
    assert copied[0]["id"] != first.json["id"]
    assert copied[1]["hidden"] is True
    assert copied[1]["url"] == "mailto:info@example.com"
    assert copied[1]["icon"] == "email"
    assert copied[1]["id"] != second.json["id"]

    async with app.ctx.db.session() as db:
        stored_target = await db.get(Meeting, target.id)
        assert stored_target.links_title is None
        assert stored_target.links_subtitle is None

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{target.id}/links/{copied[0]['id']}",
        organizer=organizer,
        payload={
            "title": "Changed copied link",
            "url": "https://example.org/changed",
            "hidden": True,
        },
        csrf=True,
    )
    assert response.status == 200
    response = await api(
        app,
        "DELETE",
        f"/api/v1/admin/meetings/{target.id}/links/{copied[1]['id']}",
        organizer=organizer,
        csrf=True,
    )
    assert response.status == 200

    source_response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links",
        organizer=organizer,
    )
    source_links = source_response.json
    assert len(source_links) == 2
    assert source_links[0]["title"] == "First source link"
    assert source_links[0]["url"] == "https://example.com/agenda"
    assert source_links[0]["hidden"] is False
    assert source_links[1]["title"] == "Hidden source link"
    assert source_links[1]["url"] == "mailto:info@example.com"
    assert source_links[1]["hidden"] is True
    async with app.ctx.db.session() as db:
        stored_source = await db.get(Meeting, open_meeting.id)
        assert stored_source.links_title == "Source title"
    event = await db.scalar(select(AuditEvent).where(AuditEvent.action == "link.copied"))
    assert event is not None


@pytest.mark.asyncio
async def test_copy_source_skips_drafts_and_picks_latest_starts_at(app, organizer):
    draft = await make_meeting(
        app,
        title="Draft source",
        starts_at=datetime(2026, 12, 1, 23, 0, tzinfo=UTC),
        status=MeetingStatus.draft,
    )
    await make_link(app, draft.id, title="Draft link")
    older = await make_meeting(
        app,
        title="Older meeting",
        starts_at=datetime(2026, 9, 1, 23, 0, tzinfo=UTC),
    )
    await make_link(app, older.id, title="Older link")
    latest = await make_meeting(
        app,
        title="Latest meeting",
        starts_at=datetime(2026, 10, 1, 23, 0, tzinfo=UTC),
    )
    await make_link(app, latest.id, title="Latest link", position=0)
    await make_link(
        app,
        latest.id,
        title="Latest second link",
        position=1,
        hidden=True,
    )
    newest_without_links = await make_meeting(
        app,
        title="Newest without links",
        starts_at=datetime(2026, 11, 1, 23, 0, tzinfo=UTC),
    )
    assert newest_without_links.id != latest.id
    target = await make_meeting(
        app,
        title="Target",
        starts_at=datetime(2026, 8, 1, 23, 0, tzinfo=UTC),
        status=MeetingStatus.draft,
    )

    source_response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{target.id}/links/copy-source",
        organizer=organizer,
    )
    assert source_response.status == 200
    assert source_response.json["id"] == str(latest.id)
    assert source_response.json["link_count"] == 2

    copy_response = await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{target.id}/links/copy",
        organizer=organizer,
        csrf=True,
    )
    assert copy_response.status == 200
    assert copy_response.json["source_meeting_id"] == str(latest.id)
    copied_titles = [item["title"] for item in copy_response.json["links"]]
    assert copied_titles == ["Latest link", "Latest second link"]


@pytest.mark.asyncio
async def test_copy_without_source_and_copy_source_none(app, open_meeting, organizer):
    source_response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/copy-source",
        organizer=organizer,
    )
    assert source_response.status == 200
    assert source_response.json is None

    copy_response = await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/copy",
        organizer=organizer,
        csrf=True,
    )
    assert copy_response.status == 200
    assert copy_response.json["copied"] == 0
    assert copy_response.json["source_meeting_id"] is None
    assert copy_response.json["links"] == []
    listed = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links",
        organizer=organizer,
    )
    assert listed.json == []


@pytest.mark.asyncio
async def test_copy_source_endpoint_without_meeting_id(app, organizer):
    response = await api(
        app,
        "GET",
        "/api/v1/admin/links/copy-source",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json is None

    draft = await make_meeting(
        app,
        title="Draft source",
        starts_at=datetime(2026, 12, 1, 23, 0, tzinfo=UTC),
        status=MeetingStatus.draft,
    )
    await make_link(app, draft.id, title="Draft link")
    response = await api(
        app,
        "GET",
        "/api/v1/admin/links/copy-source",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json is None

    older = await make_meeting(
        app,
        title="Older meeting",
        starts_at=datetime(2026, 9, 1, 23, 0, tzinfo=UTC),
    )
    await make_link(app, older.id, title="Older link")
    latest = await make_meeting(
        app,
        title="Latest meeting",
        starts_at=datetime(2026, 10, 1, 23, 0, tzinfo=UTC),
    )
    await make_link(app, latest.id, title="Latest link", position=0)
    await make_link(app, latest.id, title="Second link", position=1, hidden=True)
    response = await api(
        app,
        "GET",
        "/api/v1/admin/links/copy-source",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json["id"] == str(latest.id)
    assert response.json["title"] == "Latest meeting"
    assert response.json["link_count"] == 2


@pytest.mark.asyncio
async def test_copy_source_excludes_target_meeting(app, organizer):
    target = await make_meeting(app, title="Only source", status=MeetingStatus.open)
    await make_link(app, target.id, title="Own link")
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{target.id}/links/copy-source",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json is None


@pytest.mark.asyncio
async def test_copy_into_meeting_with_links_returns_409(app, open_meeting, organizer):
    source = await make_meeting(app, title="Source")
    await make_link(app, source.id, title="Source link")
    await make_link(app, open_meeting.id, title="Existing link")

    response = await api(
        app,
        "POST",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/copy",
        organizer=organizer,
        csrf=True,
    )
    assert response.status == 409
    async with app.ctx.db.session() as db:
        links = (
            await db.scalars(
                select(MeetingLink).where(MeetingLink.meeting_id == open_meeting.id)
            )
        ).all()
        assert len(links) == 1
        assert links[0].title == "Existing link"


@pytest.mark.asyncio
async def test_create_meeting_accepts_copy_links(app, organizer):
    source = await make_meeting(
        app,
        title="Source",
        links_title="Source links title",
        links_subtitle="Source links subtitle",
    )
    await make_link(app, source.id, title="Copied link", position=0, icon="map")
    await make_link(
        app,
        source.id,
        title="Copied hidden link",
        position=1,
        hidden=True,
    )

    response = await api(
        app,
        "POST",
        "/api/v1/admin/meetings",
        organizer=organizer,
        payload={"title": "No copy", "starts_at": datetime(2026, 10, 1, tzinfo=UTC).isoformat()},
        csrf=True,
    )
    assert response.status == 201
    assert "copy_links" not in response.json
    no_copy_id = response.json["id"]
    listing = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{no_copy_id}/links",
        organizer=organizer,
    )
    assert listing.json == []

    response = await api(
        app,
        "POST",
        "/api/v1/admin/meetings",
        organizer=organizer,
        payload={
            "title": "With copy",
            "starts_at": datetime(2026, 11, 1, tzinfo=UTC).isoformat(),
            "copy_links": True,
        },
        csrf=True,
    )
    assert response.status == 201
    assert "copy_links" not in response.json
    copied_id = response.json["id"]
    listing = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{copied_id}/links",
        organizer=organizer,
    )
    assert [item["title"] for item in listing.json] == ["Copied link", "Copied hidden link"]
    assert [item["position"] for item in listing.json] == [0, 1]
    async with app.ctx.db.session() as db:
        copied_meeting = await db.get(Meeting, UUID(copied_id))
        assert copied_meeting.links_title is None
        assert copied_meeting.links_subtitle is None
        actions = set((await db.scalars(select(AuditEvent.action))).all())
        assert "link.copied" in actions


@pytest.mark.asyncio
async def test_create_meeting_with_copy_links_without_source(app, organizer):
    response = await api(
        app,
        "POST",
        "/api/v1/admin/meetings",
        organizer=organizer,
        payload={
            "title": "Copy with no source",
            "starts_at": datetime(2026, 10, 1, tzinfo=UTC).isoformat(),
            "copy_links": True,
        },
        csrf=True,
    )
    assert response.status == 201
    listing = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{response.json['id']}/links",
        organizer=organizer,
    )
    assert listing.status == 200
    assert listing.json == []


@pytest.mark.asyncio
async def test_reorder_links_persists_and_rejects_bad_lists(app, open_meeting, organizer):
    created = []
    for index in range(3):
        response = await add_link(app, organizer, open_meeting.id, title=f"Link {index}")
        assert response.status == 201
        created.append(response.json["id"])
    other = await make_meeting(app, title="Other meeting")
    foreign = await make_link(app, other.id, title="Foreign link")

    path = f"/api/v1/admin/meetings/{open_meeting.id}/links/order"
    response = await api(
        app,
        "PUT",
        path,
        organizer=organizer,
        payload={"link_ids": [created[2], created[0], created[1]]},
        csrf=True,
    )
    assert response.status == 200
    assert [item["id"] for item in response.json] == [created[2], created[0], created[1]]
    assert [item["position"] for item in response.json] == [0, 1, 2]
    listed = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links",
        organizer=organizer,
    )
    assert [item["id"] for item in listed.json] == [created[2], created[0], created[1]]

    for bad_ids in (
        [created[0], created[1]],
        [created[0], created[1], created[0]],
        [created[0], created[1], str(foreign.id)],
        [],
    ):
        response = await api(
            app,
            "PUT",
            path,
            organizer=organizer,
            payload={"link_ids": bad_ids},
            csrf=True,
        )
        assert response.status == 400

    async with app.ctx.db.session() as db:
        links = (
            await db.scalars(
                select(MeetingLink)
                .where(MeetingLink.meeting_id == open_meeting.id)
                .order_by(MeetingLink.position)
            )
        ).all()
        assert [str(link.id) for link in links] == [created[2], created[0], created[1]]
        event = await db.scalar(select(AuditEvent).where(AuditEvent.action == "link.reordered"))
        assert event
        assert event.before["link_ids"] == created
        assert event.after["link_ids"] == [created[2], created[0], created[1]]


@pytest.mark.asyncio
async def test_link_changes_check_meeting_ownership(app, open_meeting, organizer):
    other = await make_meeting(app, title="Other meeting")
    link = await make_link(app, open_meeting.id, title="Owned link")

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{other.id}/links/{link.id}",
        organizer=organizer,
        payload={"title": "Hijacked"},
        csrf=True,
    )
    assert response.status == 404
    response = await api(
        app,
        "DELETE",
        f"/api/v1/admin/meetings/{other.id}/links/{link.id}",
        organizer=organizer,
        csrf=True,
    )
    assert response.status == 404
    listed = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{other.id}/links",
        organizer=organizer,
    )
    assert listed.json == []


@pytest.mark.asyncio
async def test_link_and_site_setting_audit_events(app, open_meeting, organizer):
    created = await add_link(app, organizer, open_meeting.id, title="Audited")
    assert created.status == 201
    link_id = created.json["id"]
    changed = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/{link_id}",
        organizer=organizer,
        payload={"title": "Audited change"},
        csrf=True,
    )
    assert changed.status == 200
    deleted = await api(
        app,
        "DELETE",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/{link_id}",
        organizer=organizer,
        csrf=True,
    )
    assert deleted.status == 200
    settings = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"title": "Site title"},
        csrf=True,
    )
    assert settings.status == 200

    async with app.ctx.db.session() as db:
        events = {
            event.action: event
            for event in (await db.scalars(select(AuditEvent))).all()
        }
        assert {"link.added", "link.changed", "link.deleted", "site_settings.changed"} <= set(
            events
        )
        assert events["link.added"].after["title"] == "Audited"
        assert events["link.changed"].before["title"] == "Audited"
        assert events["link.changed"].after["title"] == "Audited change"
        assert events["link.deleted"].before["title"] == "Audited change"
        assert events["site_settings.changed"].before["title"] == ""
        assert events["site_settings.changed"].after["title"] == "Site title"


@pytest.mark.asyncio
async def test_site_settings_defaults_write_and_read(app, organizer):
    response = await api(
        app,
        "GET",
        "/api/v1/admin/site-settings",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json == {
        "title": "",
        "subtitle": "",
        **{platform: None for platform in SOCIAL_PLATFORMS},
    }
    async with app.ctx.db.session() as db:
        assert await db.scalar(select(func.count(SiteSetting.id))) == 0

    payload = {
        "title": "Community links",
        "subtitle": "Important resources",
        "facebook": "https://facebook.com/example",
        "instagram": "https://instagram.com/example",
        "tiktok": "https://tiktok.com/@example",
        "threads": "https://threads.net/@example",
        "x": "https://x.com/example",
        "bluesky": "https://bsky.app/profile/example.com",
        "website": "https://example.com",
    }
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload=payload,
        csrf=True,
    )
    assert response.status == 200
    assert response.json == payload
    response = await api(
        app,
        "GET",
        "/api/v1/admin/site-settings",
        organizer=organizer,
    )
    assert response.json == payload

    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={"title": "Updated title", "facebook": None},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["title"] == "Updated title"
    assert response.json["facebook"] is None
    assert response.json["website"] == "https://example.com"
    async with app.ctx.db.session() as db:
        assert await db.scalar(select(func.count(SiteSetting.id))) == 1
        events = (
            await db.scalars(
                select(AuditEvent)
                .where(AuditEvent.action == "site_settings.changed")
                .order_by(AuditEvent.created_at)
            )
        ).all()
        assert len(events) == 2
        assert events[0].before["title"] == ""
        assert events[0].after["title"] == "Community links"
        assert events[1].before["title"] == "Community links"
        assert events[1].after["title"] == "Updated title"


@pytest.mark.asyncio
async def test_any_signed_in_organizer_can_change_site_settings(app):
    admin = Organizer(
        email="admin@example.com",
        display_name="Admin",
        password_hash=hash_password("test-password"),
        role=OrganizerRole.admin,
    )
    async with app.ctx.db.session() as db:
        db.add(admin)
        await db.flush()
    response = await api(app, "GET", "/api/v1/admin/site-settings", organizer=admin)
    assert response.status == 200
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=admin,
        payload={"title": "Admin title"},
        csrf=True,
    )
    assert response.status == 200
    assert response.json["title"] == "Admin title"


@pytest.mark.asyncio
@pytest.mark.parametrize("platform", SOCIAL_PLATFORMS)
async def test_social_addresses_require_https(app, organizer, platform):
    for value in (
        "http://example.com",
        "mailto:person@example.com",
        "ftp://example.com",
        "https://user:pass@example.com",
    ):
        response = await api(
            app,
            "PUT",
            "/api/v1/admin/site-settings",
            organizer=organizer,
            payload={platform: value},
            csrf=True,
        )
        assert response.status == 422
    response = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={platform: "https://example.com/profile"},
        csrf=True,
    )
    assert response.status == 200
    assert response.json[platform] == "https://example.com/profile"


@pytest.mark.asyncio
async def test_preview_returns_shared_page_and_hides_hidden_links(
    app, open_meeting, organizer
):
    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{open_meeting.id}",
        organizer=organizer,
        payload={"links_title": "Meeting page", "links_subtitle": "Meeting subtitle"},
        csrf=True,
    )
    assert response.status == 200
    settings = await api(
        app,
        "PUT",
        "/api/v1/admin/site-settings",
        organizer=organizer,
        payload={
            "title": "Site title",
            "subtitle": "Site subtitle",
            "website": "https://example.com",
            "facebook": "https://facebook.com/example",
        },
        csrf=True,
    )
    assert settings.status == 200
    visible_one = await make_link(
        app,
        open_meeting.id,
        title="First visible",
        position=0,
        icon="agenda",
    )
    await make_link(
        app,
        open_meeting.id,
        title="Hidden link",
        position=1,
        hidden=True,
    )
    visible_two = await make_link(
        app,
        open_meeting.id,
        title="Second visible",
        subtitle="Second subtitle",
        url="mailto:info@example.com",
        icon="email",
        position=2,
    )

    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{open_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json == {
        "title": "Meeting page",
        "subtitle": "Meeting subtitle",
        "social_links": [
            {"platform": "facebook", "url": "https://facebook.com/example"},
            {"platform": "website", "url": "https://example.com"},
        ],
        "links": [
            {
                "id": str(visible_one.id),
                "title": "First visible",
                "subtitle": None,
                "url": "https://example.com/link",
                "icon": "agenda",
            },
            {
                "id": str(visible_two.id),
                "title": "Second visible",
                "subtitle": "Second subtitle",
                "url": "mailto:info@example.com",
                "icon": "email",
            },
        ],
    }


@pytest.mark.asyncio
async def test_preview_title_falls_back_to_site_then_default(app, draft_meeting, organizer):
    await make_link(app, draft_meeting.id, title="Visible")
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{draft_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json["title"] == DEFAULT_LINKS_TITLE
    assert response.json["subtitle"] == ""
    assert response.json["social_links"] == []

    setting = SiteSetting(id=1, title="Site links", subtitle="Site subtitle")
    async with app.ctx.db.session() as db:
        db.add(setting)
        await db.flush()
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{draft_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.json["title"] == "Site links"
    assert response.json["subtitle"] == "Site subtitle"

    response = await api(
        app,
        "PATCH",
        f"/api/v1/admin/meetings/{draft_meeting.id}",
        organizer=organizer,
        payload={"links_title": "Meeting only"},
        csrf=True,
    )
    assert response.status == 200
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{draft_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.json["title"] == "Meeting only"
    assert response.json["subtitle"] == "Site subtitle"


@pytest.mark.asyncio
async def test_preview_returns_nothing_without_visible_links(app, draft_meeting, organizer):
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{draft_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json is None

    await make_link(app, draft_meeting.id, title="Hidden", hidden=True)
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{draft_meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json is None


@pytest.mark.asyncio
@pytest.mark.parametrize("status", list(MeetingStatus))
async def test_preview_works_for_any_meeting_status(app, organizer, status):
    meeting = await make_meeting(app, title=f"{status} meeting", status=status)
    await make_link(app, meeting.id, title="Visible")
    response = await api(
        app,
        "GET",
        f"/api/v1/admin/meetings/{meeting.id}/links/preview",
        organizer=organizer,
    )
    assert response.status == 200
    assert response.json["links"][0]["title"] == "Visible"


@pytest.mark.asyncio
async def test_new_endpoints_require_session_and_csrf(app, open_meeting, organizer):
    link = await make_link(app, open_meeting.id, title="Existing", position=0)
    meeting_links = f"/api/v1/admin/meetings/{open_meeting.id}/links"
    endpoints = [
        ("GET", meeting_links, None),
        (
            "POST",
            meeting_links,
            {"title": "New", "url": "https://example.com/new"},
        ),
        (
            "PATCH",
            f"{meeting_links}/{link.id}",
            {"title": "Changed"},
        ),
        ("DELETE", f"{meeting_links}/{link.id}", None),
        ("PUT", f"{meeting_links}/order", {"link_ids": [str(link.id)]}),
        ("GET", f"{meeting_links}/copy-source", None),
        ("GET", "/api/v1/admin/links/copy-source", None),
        ("POST", f"{meeting_links}/copy", None),
        ("GET", f"{meeting_links}/preview", None),
        ("GET", "/api/v1/admin/site-settings", None),
        ("PUT", "/api/v1/admin/site-settings", {"title": "Changed"}),
    ]
    for method, path, payload in endpoints:
        response = await api(app, method, path, payload=payload)
        assert response.status == 401, f"{method} {path}"

    for method, path, payload in endpoints:
        if method == "GET":
            continue
        response = await api(app, method, path, organizer=organizer, payload=payload)
        assert response.status == 403, f"{method} {path}"


@pytest.mark.asyncio
async def test_public_endpoints_do_not_leak_link_fields(app, open_meeting, organizer):
    async with app.ctx.db.session() as db:
        meeting = await db.get(Meeting, open_meeting.id)
        meeting.links_title = "Private title"
        meeting.links_subtitle = "Private subtitle"
        await db.flush()
    await make_link(app, open_meeting.id, title="Visible link")

    response = await api(app, "GET", "/api/v1/public/meetings/active")
    assert response.status == 200
    assert set(response.json["meeting"]) == {
        "id",
        "title",
        "starts_at",
        "location",
        "attendee_message",
        "status",
        "public_token",
    }
    assert "links" not in response.json["meeting"]

    response = await api(
        app,
        "GET",
        f"/api/v1/public/meetings/{open_meeting.public_token}",
    )
    assert response.status == 200
    assert set(response.json) == {
        "id",
        "title",
        "starts_at",
        "location",
        "attendee_message",
        "status",
    }
    assert response.json["title"] == "July Monthly Meeting"
    assert response.json["attendee_message"] is None
