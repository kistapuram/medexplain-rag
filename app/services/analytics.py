"""Aggregate usage figures for the administrator.

Counts only: no message text, note, name or email ever leaves this module.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

from sqlalchemy import func

import config
from app.extensions import db
from app.models import Assessment, AssessmentSymptom, Feedback, User


DAYS = 14


def _top(column, limit=8, join=None):
    query = db.session.query(column, func.count().label("n"))
    if join is not None:
        query = query.select_from(join)
    rows = (query.filter(column.isnot(None)).group_by(column)
            .order_by(func.count().desc(), column).limit(limit).all())
    return [{"name": name, "n": n} for name, n in rows]


def overview():
    total = db.session.query(func.count(Assessment.id)).scalar() or 0
    levels = dict(db.session.query(Assessment.triage_level, func.count(Assessment.id))
                  .group_by(Assessment.triage_level).all())
    rated = db.session.query(func.count(Feedback.id)).scalar() or 0
    helpful = db.session.query(func.count(Feedback.id)).filter(Feedback.helpful.is_(True)).scalar() or 0

    latencies = sorted(
        value for (value,) in db.session.query(Assessment.elapsed_ms)
        .filter(Assessment.elapsed_ms.isnot(None))
        .order_by(Assessment.created_at.desc()).limit(1000)
    )

    def percentile(fraction):
        return latencies[round(fraction * (len(latencies) - 1))] if latencies else None

    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=DAYS - 1)
    per_day = Counter(
        created.date() for (created,) in db.session.query(Assessment.created_at)
        .filter(Assessment.created_at >= datetime.combine(start, datetime.min.time()))
    )

    return {
        "users": db.session.query(func.count(User.id)).scalar() or 0,
        "assessments": total,
        "with_images": db.session.query(func.count(Assessment.id))
                         .filter(Assessment.has_images.is_(True)).scalar() or 0,
        "rated": rated,
        "helpful_pct": round(100 * helpful / rated) if rated else None,
        "p50_ms": percentile(0.5),
        "p95_ms": percentile(0.95),
        "levels": [{"name": level, "n": levels.get(level, 0)} for level in config.TRIAGE_LEVELS],
        "conditions": _top(Assessment.top_condition),
        "symptoms": _top(AssessmentSymptom.name),
        "timeline": [
            {"date": (start + timedelta(days=i)).strftime("%d %b"), "n": per_day.get(start + timedelta(days=i), 0)}
            for i in range(DAYS)
        ],
    }
