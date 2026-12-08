"""Intentionally fictional municipality dataset. Do not replace with live feeds."""
from datetime import datetime, timedelta, timezone
from .shield_logic import Comment, Classification

start = datetime(2026, 2, 1, 8, tzinfo=timezone.utc)
authors = ["Alex Example", "Jordan Example", "Taylor Example", "Morgan Example", "Riley Example", "Casey Example", "Jamie Example"]

rows = [
    ("The new pedestrian crossing report is clear and useful. Thank you for publishing the costs.", "criticism"),
    ("Can the town publish the next consultation date for the bicycle lane?", "criticism"),
    ("A fabricated statistic is included here to show fact-check guidance.", "false_or_repeated_claim"),
    ("An uncivil political remark is included to demonstrate the review category.", "rude_political"),
    ("Explicit threatening language represented as a neutral placeholder for a safety walkthrough.", "threat"),
    ("Example personal information has been fully redacted for this synthetic record.", "private_info"),
    ("An example of hostile wording, retained for the human-review demonstration.", "personal_insult"),
    ("Reasonable disagreement about the proposed library opening hours.", "criticism"),
    ("This example needs verified evidence instead of another unsupported headline.", "false_or_repeated_claim"),
    ("Repeated public message for this synthetic demonstration.", "spam"),
    ("A constructive question about accessible public transport and pedestrian paths.", "criticism"),
    ("Repeated public message for this synthetic demonstration.", "spam"),
    ("Repeated public message for this synthetic demonstration.", "spam"),
    ("A neutral placeholder for a red category comment requiring evidence capture.", "threat"),
    ("Another example of sharp political phrasing within the fictional dataset.", "rude_political"),
    ("This comment demonstrates timestamp bucketing and low-volume activity.", "criticism"),
    ("A different fictional example used while testing repeated-content detection.", "spam"),
    ("A final constructive suggestion for the next municipal newsletter.", "criticism"),
]
offsets = [0, 4, 12, 17, 24, 29, 31, 41, 48, 55, 60, 61, 62, 63, 64, 113, 191, 449]
comments = [(Comment(index + 1, text, authors[index % len(authors)], start + timedelta(minutes=offset), f"https://example.invalid/demo/{index + 1}"),
             Classification(category, "Synthetic classification for interface review", category in {"threat", "private_info"}))
            for index, ((text, category), offset) in enumerate(zip(rows, offsets))]

facts = [
    {"title": "Example pedestrian-trail consultation", "text": "Sample town publishes the draft route for public comment in February 2026.", "source": "Synthetic town bulletin",
     "valid_from": "2026-02-01"},
    {"title": "Facts about the sample streetlight repair", "text": "An invented work order is marked complete to show the difference between fact and rumor.", "source": "Synthetic work order",
     "valid_from": "2026-01-26"},
    {"title": "How to identify the official sample account", "text": "This demo presents an invented notice format; it is not an official municipal account.", "source": "Demo operator documentation",
     "valid_from": "2026-01-10"},
]

survey = {
    "n": 4,
    "source": "Entirely synthetic survey illustration — no respondents, hackathon submissions or organizer data.",
    "questions": [
        {"label": "How useful is human review before publishing an action?", "total": 4,
         "answers": [{"answer": "Essential", "count": 3, "pct": 75}, {"answer": "Useful", "count": 1, "pct": 25}]},
        {"label": "Which sample warning matters most?", "total": 4,
         "answers": [{"answer": "Repeated narratives", "count": 2, "pct": 50}, {"answer": "Unusual comment velocity", "count": 1, "pct": 25}, {"answer": "Potentially unlawful material", "count": 1, "pct": 25}]},
    ],
}
