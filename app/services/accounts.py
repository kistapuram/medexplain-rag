"""Account registration and sign-in."""
from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy.exc import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

from app.extensions import db
from app.models import User, VisitorSession
from app.models.user import GUEST_DOMAIN
from app.utils.validation import ValidationError, password_errors


# Checked against when the email is unknown, so a miss costs the same time as
# a wrong password and the response does not reveal which emails are registered.
_DUMMY_HASH = generate_password_hash("not-a-real-password")


def find_by_email(email):
    return User.query.filter(User.email == email).first()


def register(name, email, password):
    """Create a user and the history bucket they own."""
    if find_by_email(email) is not None:
        raise ValidationError("An account with that email already exists. Try signing in.", "email")

    bucket = VisitorSession(id=uuid.uuid4().hex)
    user = User(name=name, email=email, visitor_session=bucket)
    user.set_password(password)
    db.session.add_all([bucket, user])
    try:
        db.session.commit()
    except IntegrityError:  # two registrations raced for the same email
        db.session.rollback()
        raise ValidationError("An account with that email already exists. Try signing in.", "email") from None
    return user


def authenticate(email, password):
    """Return the user for valid credentials, else None."""
    user = find_by_email(email)
    if user is None:
        check_password_hash(_DUMMY_HASH, password)
        return None
    if not user.check_password(password):
        return None
    user.last_login_at = datetime.now(timezone.utc)
    db.session.commit()
    return user


GUEST_LIFETIME = timedelta(hours=24)


def create_guest():
    """A throwaway account with its own private history. Old guests are swept first."""
    cutoff = datetime.now(timezone.utc) - GUEST_LIFETIME
    stale = User.query.filter(User.email.like(f"%@{GUEST_DOMAIN}"), User.created_at < cutoff).all()
    for user in stale:
        delete_account(user)
    return register("Guest", f"{uuid.uuid4().hex}@{GUEST_DOMAIN}", secrets.token_urlsafe(32))


def ensure_admin(email, password):
    """Create the administrator from the environment, keeping its password in step."""
    email = email.strip().lower()
    user = find_by_email(email)
    if user is None:
        return register("Administrator", email, password)
    if not user.check_password(password):
        user.set_password(password)
        db.session.commit()
    return user


def change_password(user, form):
    """Returns errors keyed by field; empty means the password was changed."""
    if user.is_guest:
        return {"form": "Guest accounts have no password to change."}
    if not user.check_password(form.get("current") or ""):
        return {"current": "That password is not correct."}
    password = str(form.get("password") or "")
    errors = password_errors(password, form.get("confirm"))
    if not errors:
        user.set_password(password)
        db.session.commit()
    return errors


def export_data(user):
    return {
        "account": {"name": user.name, "email": user.email},
        "assessments": [
            record.to_detail()
            for record in user.visitor_session.assessments
        ],
    }


def delete_account(user):
    """Remove the user and everything they saved."""
    bucket = user.visitor_session
    for record in bucket.assessments.all():
        db.session.delete(record)
    db.session.delete(user)
    db.session.flush()  # the user row references the bucket, so it goes first
    db.session.delete(bucket)
    db.session.commit()
