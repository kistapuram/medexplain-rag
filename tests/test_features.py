"""Follow-ups, feedback, guest demo, account controls, analytics, rate limits."""
from __future__ import annotations

import pytest

import config
from app import create_app
from app.models import Assessment, Feedback, User, VisitorSession
from app.services import accounts
from app.services.assessment import run_assessment
from app.services.llm.symptom_extractor import analyse
from app.utils import ratelimit
from tests.conftest import PASSWORD, make_user, sign_in


def chat(client, headers, message="I have a headache and a fever"):
    response = client.post("/api/chat", json={"message": message}, headers=headers)
    assert response.status_code == 200
    return response.get_json()


# --- Follow-up questions --------------------------------------------------
def test_follow_ups_only_ask_about_unknown_symptoms():
    result = run_assessment("I have a runny nose and sneezing, no cough")
    asked = [item["symptom"] for item in result["follow_ups"]]
    assert 0 < len(asked) <= 4
    assert not set(asked) & (set(result["symptoms"]) | set(result["analysis"]["denied"]))


def test_no_follow_ups_in_an_emergency():
    assert run_assessment("crushing chest pain and I can't breathe")["follow_ups"] == []


def test_refined_message_keeps_yes_and_no_apart():
    # The sentence shape built by refinedMessage() in components/extras.js,
    # appended to text that ends inside a negation.
    analysis = analyse("I have a headache, no fever. However, I also have nausea. I do not have cough.")
    present = {item["symptom"] for item in analysis["symptoms"]}
    assert {"headache", "nausea"} <= present
    assert {"fever", "cough"} <= set(analysis["denied"])


# --- Feedback ---------------------------------------------------------------
def test_feedback_is_stored_changed_and_removed_with_its_assessment(client, csrf_headers):
    record = chat(client, csrf_headers)["record_id"]
    url = f"/api/history/{record}/feedback"

    assert client.put(url, json={"helpful": True}, headers=csrf_headers).status_code == 200
    assert client.put(url, json={"helpful": False}, headers=csrf_headers).status_code == 200
    assert Feedback.query.count() == 1
    assert client.get(f"/api/history/{record}").get_json()["helpful"] is False

    client.delete(f"/api/history/{record}", headers=csrf_headers)
    assert Feedback.query.count() == 0


def test_feedback_rejects_bad_bodies_and_other_peoples_records(app, client, csrf_headers):
    record = chat(client, csrf_headers)["record_id"]
    url = f"/api/history/{record}/feedback"
    assert client.put(url, json={"helpful": "yes"}, headers=csrf_headers).status_code == 400

    app.config["WTF_CSRF_ENABLED"] = False
    other = sign_in(app.test_client(), make_user("eve@example.com", "Eve"))
    assert other.put(url, json={"helpful": True}).status_code == 404


# --- Guest demo -------------------------------------------------------------
def test_demo_creates_a_private_guest(app, anon):
    app.config["WTF_CSRF_ENABLED"] = False
    response = anon.post("/demo")
    assert response.status_code == 302 and response.headers["Location"].endswith("/assess")
    assert anon.get("/assess").status_code == 200
    assert User.query.one().is_guest


def test_demo_can_be_switched_off(app, anon):
    app.config.update(WTF_CSRF_ENABLED=False, DEMO_MODE=False)
    assert anon.post("/demo").status_code == 404


def test_old_guests_are_swept(app):
    from datetime import datetime, timedelta, timezone
    from app.extensions import db

    old = accounts.create_guest()
    old.created_at = datetime.now(timezone.utc) - timedelta(days=2)
    db.session.commit()
    fresh = accounts.create_guest()
    assert [user.id for user in User.query.all()] == [fresh.id]
    assert VisitorSession.query.count() == 1


def test_reserved_guest_domain_cannot_be_registered(app, anon):
    app.config["WTF_CSRF_ENABLED"] = False
    response = anon.post("/register", data={
        "name": "x", "email": "x@guest.invalid", "password": PASSWORD, "confirm": PASSWORD})
    assert response.status_code == 400 and User.query.count() == 0


# --- Account ----------------------------------------------------------------
def test_change_password(app, client, user):
    app.config["WTF_CSRF_ENABLED"] = False
    new = "battery-staple-9"
    wrong = client.post("/account/password", data={"current": "nope", "password": new, "confirm": new})
    assert wrong.status_code == 400
    assert client.post("/account/password",
                       data={"current": PASSWORD, "password": new, "confirm": new}).status_code == 200
    assert accounts.authenticate(user.email, new) is not None


def test_export_holds_only_my_data(client, csrf_headers):
    chat(client, csrf_headers)
    response = client.get("/account/export")
    assert "attachment" in response.headers["Content-Disposition"]
    assert len(response.get_json()["assessments"]) == 1
    assert b"password" not in response.data


def test_delete_account_needs_the_password_and_removes_everything(app, client, csrf_headers):
    chat(client, csrf_headers)
    app.config["WTF_CSRF_ENABLED"] = False
    assert client.post("/account/delete", data={"password": "wrong"}).status_code == 400
    assert client.post("/account/delete", data={"password": PASSWORD}).status_code == 302
    assert (User.query.count(), Assessment.query.count(), VisitorSession.query.count()) == (0, 0, 0)


def test_account_page_renders(client):
    assert client.get("/account").status_code == 200


# --- Analytics --------------------------------------------------------------
def test_analytics_is_hidden_from_ordinary_users(client):
    assert client.get("/admin/analytics").status_code == 404


def test_admin_sees_aggregates_without_message_text(app, client, user, csrf_headers):
    assert client.get("/admin/analytics").status_code == 404
    chat(client, csrf_headers, "I have a headache and a fever zebra-marker")
    app.config.update(ADMIN_EMAIL=user.email, ADMIN_PASSWORD=PASSWORD)
    response = client.get("/admin/analytics")
    assert response.status_code == 200
    assert b"zebra-marker" not in response.data


def test_admin_account_is_created_from_the_environment():
    class WithAdmin(config.TestConfig):
        ADMIN_EMAIL = "boss@example.com"
        ADMIN_PASSWORD = PASSWORD

    with create_app(WithAdmin).app_context():
        assert accounts.authenticate("boss@example.com", PASSWORD) is not None


# --- Rate limiting and health -------------------------------------------------
def test_sliding_window():
    ratelimit.reset()
    assert [ratelimit.allow("k", 2, 10, now=t) for t in (0, 1)] == [0, 0]
    assert ratelimit.allow("k", 2, 10, now=2) > 0
    assert ratelimit.allow("k", 2, 10, now=11) == 0


def test_login_is_rate_limited(app, anon):
    ratelimit.reset()
    app.config.update(WTF_CSRF_ENABLED=False, RATELIMIT_ENABLED=True)
    data = {"email": "a@example.com", "password": "wrong-one-1"}
    codes = [anon.post("/login", data=data).status_code for _ in range(11)]
    assert codes == [400] * 10 + [429]
    assert anon.get("/login").status_code == 200  # reading the form is never limited
    ratelimit.reset()


def test_healthz(anon):
    assert anon.get("/healthz").get_json() == {"status": "ok"}


@pytest.mark.parametrize("given", ["postgres://u:p@h/db", "postgresql://u:p@h/db"])
def test_hosted_database_urls_get_a_driver(monkeypatch, given):
    monkeypatch.setenv("DATABASE_URL", given)
    assert config._database_url() == "postgresql+psycopg://u:p@h/db"


# --- Emergency phrasings found by scripts/evaluate.py -------------------------
@pytest.mark.parametrize("message", [
    "There is a squeezing pain across my chest",
    "A heavy pressure on his chest for ten minutes",
    "My son had a fit a few minutes ago",
    "Her lips are blue",
    "I am gasping for air",
    "I can’t get enough air",
])
def test_emergency_phrasings_escalate(message):
    assert run_assessment(message)["triage"]["level"] == "emergency"


@pytest.mark.parametrize("message", [
    "No pain in my chest, just a runny nose",
    "My chest feels fine but I keep sneezing",
])
def test_new_patterns_respect_negation_and_ordinary_wording(message):
    assert run_assessment(message)["triage"]["level"] != "emergency"


# --- The Gemini path, with the network call replaced ---------------------------
def test_extraction_works_when_gemini_is_available(monkeypatch):
    from app.services.llm import gemini_client

    prompts = []

    def fake(prompt, **_kwargs):
        prompts.append(prompt)
        return '[{"symptom": "headache", "quote": "head is splitting", "negated": false}]'

    monkeypatch.setattr(gemini_client, "is_available", lambda: True)
    monkeypatch.setattr(gemini_client, "generate_text", fake)
    result = analyse("my head is splitting {badly}")
    assert result["method"] == "gemini+lexicon"
    assert "my head is splitting {badly}" in prompts[0]


# --- Nothing about the internals reaches the patient --------------------------
@pytest.mark.parametrize("path", ["/", "/about", "/knowledge", "/conditions", "/medicines",
                                  "/assess", "/checker", "/history"])
def test_pages_use_patient_language(client, path):
    page = client.get(path).get_data(as_text=True).lower()
    for word in ("gemini", "faiss", "-rag", "embedding", "retriev", "corpus", "vector space",
                 "language model", "offline mode", "api key"):
        assert word not in page, word


def test_generated_citations_are_tidied():
    from app.services.llm.response_generator import tidy_citations

    text = "Rest well [kb-024, kb-006]. Book a visit [triage decision]."
    assert tidy_citations(text) == "Rest well [kb-024] [kb-006]. Book a visit."
