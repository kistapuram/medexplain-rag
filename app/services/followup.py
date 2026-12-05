"""Follow-up questions that narrow the ranking.

The questions come straight from the explainer: symptoms typical of the leading
candidates that the person has neither reported nor ruled out. No language
model is involved, so every question is traceable to the condition table.
"""
from __future__ import annotations


MAX_QUESTIONS = 4
MAX_CANDIDATES = 3


def follow_up_questions(analysis, explanation, triage, limit=MAX_QUESTIONS):
    """[{symptom, conditions}] ordered by how many leading candidates share it."""
    if (triage or {}).get("level") == "emergency":
        return []  # nothing should delay seeking care

    known = {item["symptom"] for item in analysis.get("symptoms", [])}
    known |= set(analysis.get("denied", []))
    known |= set(explanation.get("observed", []))

    asked = {}
    for rank, candidate in enumerate(explanation.get("candidates", [])[:MAX_CANDIDATES]):
        for order, symptom in enumerate(candidate.get("missing_symptoms", [])):
            if symptom in known:
                continue
            entry = asked.setdefault(symptom, {"conditions": [], "best": (rank, order)})
            entry["conditions"].append(candidate["condition"])

    # Shared symptoms first, then take turns between candidates.
    ranked = sorted(
        asked.items(),
        key=lambda pair: (-len(pair[1]["conditions"]), pair[1]["best"][1], pair[1]["best"][0]),
    )
    return [{"symptom": symptom, "conditions": entry["conditions"]} for symptom, entry in ranked[:limit]]
