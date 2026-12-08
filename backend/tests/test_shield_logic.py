from datetime import datetime, timezone
from app.shield_logic import Comment, Classification, normalize_text, triage, velocity


def test_triage_groups_categories_and_sorts_newest_first():
    pairs = [
        (Comment(1, "Constructive suggestion", "Alex Example", datetime(2026, 1, 1), None), Classification("criticism", "Review feedback")),
        (Comment(2, "Potentially severe example", "Jordan Example", datetime(2026, 1, 2), None), Classification("threat", "Evidence capture", True)),
        (Comment(3, "Second constructive remark", "Taylor Example", datetime(2026, 1, 3), None), Classification("criticism", "Review feedback")),
        (Comment(4, "Repeated political remark", "Morgan Example", datetime(2026, 1, 4), None), Classification("rude_political", "Respond with context")),
    ]
    result = triage(pairs)
    assert result["counts"] == {"red": 1, "green": 2, "yellow": 1}
    assert result["items"]["green"][0]["comment_id"] == "DEMO-3"
    assert result["items"]["red"][0]["urgent"] is True


def test_triage_defaults_an_unknown_classification_to_green():
    result = triage([(Comment(1, "Test", "Example A", datetime(2026, 1, 1, tzinfo=timezone.utc)), None)])
    assert result["counts"]["yellow"] == 0
    assert result["counts"]["red"] == 0


def test_normalize_text_handles_case_punctuation_and_whitespace():
    assert normalize_text(" Repeated,   NARRATIVE! ") == "repeated narrative"


def test_velocity_detects_spikes_and_repeated_narratives():
    from app.demo_fixtures import comments
    result = velocity(comments)
    assert result["alert"] is True
    assert any(bucket["count"] == 5 for bucket in result["buckets"])
    assert any(spike["count"] == 5 for spike in result["spikes"])
    assert result["copy_paste"][0]["authors"] == 3
    assert len(result["spikes"][0]["start"]) >= 20
