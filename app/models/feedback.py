"""Whether an assessment was useful, as judged by the person who ran it."""
from __future__ import annotations

from datetime import datetime, timezone

from app.extensions import db


def _now():
    return datetime.now(timezone.utc)


class Feedback(db.Model):
    __tablename__ = "feedback"

    id = db.Column(db.Integer, primary_key=True)
    assessment_id = db.Column(
        db.String(32),
        db.ForeignKey("assessments.id", ondelete="CASCADE"),
        nullable=False, unique=True,
    )
    helpful = db.Column(db.Boolean, nullable=False)
    created_at = db.Column(db.DateTime, nullable=False, default=_now)

    assessment = db.relationship(
        "Assessment",
        backref=db.backref("feedback", uselist=False, cascade="all, delete-orphan", passive_deletes=True),
    )
