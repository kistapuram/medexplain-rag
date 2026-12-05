"""Measure triage and ranking on the labelled cases in data/eval_cases.json.

    python scripts/evaluate.py            offline (reproducible, no API calls)
    python scripts/evaluate.py --gemini   use the configured Gemini key

The cases are a small hand-written set, not clinically validated.
"""
from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

if "--gemini" not in sys.argv:
    os.environ["GEMINI_API_KEY"] = ""
    os.environ["EMBEDDING_BACKEND"] = "tfidf"

from app.services.assessment import run_assessment  # noqa: E402


def main():
    logging.disable(logging.WARNING)
    cases = json.loads((ROOT / "data" / "eval_cases.json").read_text(encoding="utf-8"))
    correct = emergencies = caught = under = ranked = top1 = top3 = 0
    misses = []

    order = {"self-care": 0, "routine": 1, "urgent": 2, "emergency": 3}
    for case in cases:
        result = run_assessment(case["text"])
        level = result["triage"]["level"]
        names = [item["condition"] for item in result["explanation"]["candidates"]]
        correct += level == case["triage"]
        under += order[level] < order[case["triage"]]
        if case["triage"] == "emergency":
            emergencies += 1
            caught += level == "emergency"
        if case["condition"]:
            ranked += 1
            top1 += case["condition"] in names[:1]
            top3 += case["condition"] in names[:3]
        problems = []
        if level != case["triage"]:
            problems.append(f"triage {level}, expected {case['triage']}")
        if case["condition"] and case["condition"] not in names[:3]:
            problems.append(f"{case['condition']} not in top 3 {names[:3]}")
        if problems:
            misses.append(f"  - {case['text']}\n      {'; '.join(problems)}")

    def line(label, hit, total):
        print(f"  {label:<26}{hit}/{total}  ({100 * hit / total:.0f}%)")

    print(f"\n{len(cases)} cases")
    line("emergency recall", caught, emergencies)
    line("triage exact match", correct, len(cases))
    line("under-triaged", under, len(cases))
    line("condition in top 1", top1, ranked)
    line("condition in top 3", top3, ranked)
    if misses:
        print("\nMisses:")
        print("\n".join(misses))


if __name__ == "__main__":
    main()
