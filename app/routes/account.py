"""The signed-in user's own account, the guest demo, and admin analytics."""
from __future__ import annotations

import json

from flask import Blueprint, Response, abort, current_app, redirect, render_template, request, url_for

from app.services import accounts, analytics
from app.utils import validation
from app.utils.identity import current_user, is_admin, login_required, login_user, logout_user
from app.utils.ratelimit import rate_limit


bp = Blueprint("account", __name__)


@bp.post("/demo")
@rate_limit("demo", limit=5, window=3600)
def demo():
    """One-click guest account, so a visitor can try the app without signing up."""
    if not current_app.config.get("DEMO_MODE"):
        abort(404)
    if current_user() is None:
        login_user(accounts.create_guest())
    return redirect(url_for("pages.assess"))


def _page(status=200, **context):
    context.setdefault("errors", {})
    context.setdefault("saved", False)
    return render_template("pages/account.html", active_page="account", **context), status


@bp.get("/account")
@login_required
def settings():
    return _page()


@bp.post("/account/password")
@login_required
@rate_limit("password", limit=10, window=300)
def change_password():
    errors = accounts.change_password(current_user(), request.form)
    return _page(400, errors=errors) if errors else _page(saved=True)


@bp.get("/account/export")
@login_required
def export():
    body = json.dumps(accounts.export_data(current_user()), indent=2, ensure_ascii=False)
    return Response(body, mimetype="application/json", headers={
        "Content-Disposition": "attachment; filename=medexplain-data.json",
        "Cache-Control": "no-store",
    })


@bp.post("/account/delete")
@login_required
@rate_limit("delete", limit=10, window=300)
def delete():
    user = current_user()
    if not user.is_guest and not user.check_password(request.form.get("password") or ""):
        return _page(400, errors={"delete": "That password is not correct."})
    accounts.delete_account(user)
    logout_user()
    return redirect(url_for("pages.home"))


@bp.get("/admin/analytics")
@login_required
def admin_analytics():
    if not is_admin(current_user()):
        abort(404)
    return render_template("pages/analytics.html", active_page="analytics", data=analytics.overview())
