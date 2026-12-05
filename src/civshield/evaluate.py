"""Score the detection against the labels in the synthetic feed.

    python -m civshield.evaluate                       # every municipality that holds synthetic items
    python -m civshield.evaluate --analyzer claude-cli # fresh temporary database, the whole synthetic feed

For each flag type: precision (how many raised flags were right) and recall (how many
expected flags were found). The false-alert rate is the share of items that should carry
no flag but got one. Synthetic text is cleaner than real Facebook, so read these as an
upper bound.
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import db as database
from .config import get_settings
from .models import ContentAnalysis, ContentItem, Flag, Municipality

FLAG_TYPES = ("offensive", "threat", "contradicts_official_data", "no_source")


def evaluate(db: Session, municipality_id: int) -> dict:
    items = db.scalars(select(ContentItem).where(ContentItem.municipality_id == municipality_id,
                                                 ContentItem.analysis_status == "done")).all()
    labelled = [i for i in items if isinstance(i.raw, dict) and "expected" in i.raw]
    ids = [i.id for i in labelled]
    predicted: dict[int, set[str]] = {i: set() for i in ids}
    tone: dict[int, int] = {}
    stance: dict[int, str] = {}
    reply: dict[int, str] = {}
    if ids:
        for content_id, flag_type in db.execute(select(Flag.content_id, Flag.flag_type)
                                                .where(Flag.content_id.in_(ids), Flag.origin == "ai")):
            predicted[content_id].add(flag_type)
        for a in db.scalars(select(ContentAnalysis).where(ContentAnalysis.content_id.in_(ids))
                            .order_by(ContentAnalysis.id)):
            tone[a.content_id] = a.tone_level
            stance[a.content_id] = a.stance
            reply[a.content_id] = a.reply_stance

    per_type = {}
    for ft in FLAG_TYPES:
        tp = sum(1 for i in labelled if ft in predicted[i.id] and ft in i.raw["expected"]["flags"])
        fp = sum(1 for i in labelled if ft in predicted[i.id] and ft not in i.raw["expected"]["flags"])
        fn = sum(1 for i in labelled if ft not in predicted[i.id] and ft in i.raw["expected"]["flags"])
        per_type[ft] = {"expected": tp + fn, "raised": tp + fp, "correct": tp,
                        "precision": round(tp / (tp + fp), 3) if tp + fp else None,
                        "recall": round(tp / (tp + fn), 3) if tp + fn else None}
    clean = [i for i in labelled if not i.raw["expected"]["flags"]]
    false_alerts = [i for i in clean if predicted[i.id]]
    with_tone = [i for i in labelled if i.id in tone]
    with_stance = [i for i in with_tone if "stance" in i.raw["expected"]]
    replies = [i for i in with_stance if i.raw["expected"].get("reply", "not_a_reply") != "not_a_reply"]
    return {
        # softer labels: one author's reading of attitude, shown for orientation
        "stance_agreement": round(sum(1 for i in with_stance if stance[i.id] == i.raw["expected"]["stance"])
                                  / len(with_stance), 3) if with_stance else None,
        "replies": len(replies),
        "reply_agreement": round(sum(1 for i in replies if reply[i.id] == i.raw["expected"]["reply"]) / len(replies), 3)
        if replies else None,
        "items_scored": len(labelled),
        "per_flag_type": per_type,
        "legitimate_items": len(clean),
        "false_alerts": len(false_alerts),
        "false_alert_rate": round(len(false_alerts) / len(clean), 3) if clean else None,
        "false_alert_examples": [{"id": i.id, "text": i.text[:120], "raised": sorted(predicted[i.id])}
                                 for i in false_alerts[:10]],
        "missed_examples": [{"id": i.id, "text": i.text[:120], "expected": i.raw["expected"]["flags"],
                             "raised": sorted(predicted[i.id])}
                            for i in labelled if set(i.raw["expected"]["flags"]) - predicted[i.id]][:10],
        "tone_exact": round(sum(1 for i in with_tone if tone[i.id] == i.raw["expected"]["tone"]) / len(with_tone), 3)
        if with_tone else None,
        # what matters for flagging: did we land on the right side of the level 1 / level 2 line
        "tone_same_side": round(sum(1 for i in with_tone
                                    if (tone[i.id] >= 2) == (i.raw["expected"]["tone"] >= 2)) / len(with_tone), 3)
        if with_tone else None,
    }


def print_report(name: str, report: dict) -> None:
    pct = lambda v: "-" if v is None else f"{v:.0%}"  # noqa: E731
    print(f"\n{name}: {report['items_scored']} labelled items analysed")
    print(f"{'flag type':<28}{'expected':>9}{'raised':>8}{'correct':>9}{'precision':>11}{'recall':>8}")
    for ft, r in report["per_flag_type"].items():
        print(f"{ft:<28}{r['expected']:>9}{r['raised']:>8}{r['correct']:>9}{pct(r['precision']):>11}"
              f"{pct(r['recall']):>8}")
    print(f"false alerts on legitimate items: {report['false_alerts']} of {report['legitimate_items']} "
          f"({pct(report['false_alert_rate'])})")
    print(f"tone level exact: {pct(report['tone_exact'])}, same side of the flag line: {pct(report['tone_same_side'])}")
    print(f"stance agreement: {pct(report['stance_agreement'])}, reply stance on {report['replies']} replies: "
          f"{pct(report['reply_agreement'])}")
    for ex in report["false_alert_examples"]:
        print("  false alert:", ex["raised"], "|", ex["text"])
    for ex in report["missed_examples"]:
        print("  missed:", ex["expected"], "| raised", ex["raised"], "|", ex["text"])


def fresh_run(analyzer_name: str) -> dict:
    """Load the whole synthetic feed into a temporary database, analyse it with one analyzer, score it."""
    import datetime as dt
    import tempfile
    from pathlib import Path

    from .models import utcnow
    from .seed import load_demo_content
    from .services import analysis, ingest

    with tempfile.TemporaryDirectory() as tmp:
        database.init_engine(f"sqlite:///{Path(tmp) / 'eval.db'}")
        database.create_all()
        with database.SessionLocal() as db:
            muni = Municipality(name="Evaluation")
            db.add(muni)
            db.commit()
            load_demo_content(db, muni.id)
            ingest.sync_all(db, muni.id, utcnow() + dt.timedelta(hours=1))      # the live thread too
            analyzer = analysis.get_analyzer(analyzer_name)
            run = analysis.run_analysis(db, muni.id, "manual", analyzer)
            report = evaluate(db, muni.id)
            report["run"] = {"analyzer": run.analyzer, "model": run.model, "status": run.status, "error": run.error,
                             "items_scanned": run.items_scanned, "items_flagged": run.items_flagged,
                             "input_tokens": run.input_tokens, "output_tokens": run.output_tokens,
                             "seconds": round((run.finished_at - run.started_at).total_seconds())}
        database.engine.dispose()
    return report


def main() -> None:
    import argparse
    import json

    parser = argparse.ArgumentParser(description="Score the detection against the synthetic labels")
    parser.add_argument("--analyzer", help="run this analyzer on a fresh temporary database")
    parser.add_argument("--json", help="also write the report to this file")
    args = parser.parse_args()
    if args.analyzer:
        report = fresh_run(args.analyzer)
        run = report["run"]
        print_report(f"{run['analyzer']} ({run['model'] or 'no model'})", report)
        print(f"run: {run['status']}, {run['items_scanned']} scanned, {run['items_flagged']} flagged, "
              f"{run['seconds']} s, tokens in/out {run['input_tokens']}/{run['output_tokens']}"
              + (f", errors: {run['error']}" if run["error"] else ""))
        if args.json:
            with open(args.json, "w", encoding="utf-8") as f:
                json.dump(report, f, ensure_ascii=False, indent=1)
        return
    database.init_engine(get_settings().database_url)
    database.create_all()
    with database.SessionLocal() as db:
        for muni in db.scalars(select(Municipality)):
            report = evaluate(db, muni.id)
            if report["items_scored"]:
                print_report(muni.name, report)


if __name__ == "__main__":
    main()
