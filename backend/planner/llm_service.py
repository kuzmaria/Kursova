from collections import defaultdict
from decimal import Decimal
import os

import requests

from .services import build_advisor_reply


OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2:3b")


def _recent_user_context(user) -> str:
    transactions = list(user.transactions.order_by("-booked_at", "-created_at")[:60])
    category_totals: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))

    for transaction in transactions:
        if transaction.amount < 0:
            category_totals[transaction.category or "Uncategorized"] += abs(transaction.amount)

    top_categories = sorted(category_totals.items(), key=lambda item: item[1], reverse=True)[:8]
    category_lines = [f"- {name}: {total:.2f} UAH" for name, total in top_categories]
    transaction_lines = [
        f"- {transaction.booked_at}: {transaction.amount} UAH | {transaction.merchant} | {transaction.category or 'Uncategorized'}"
        for transaction in transactions[:20]
    ]

    return "\n".join(
        [
            "User transaction summary:",
            *(category_lines or ["- No spend categories available."]),
            "",
            "Recent transactions:",
            *(transaction_lines or ["- No recent transactions available."]),
        ]
    )


def generate_advisor_reply(user, forecast, question: str) -> str:
    fallback = build_advisor_reply(forecast, question)
    prompt = "\n".join(
        [
            "You are a budgeting advisor.",
            "Answer concisely and only using the provided budget data.",
            f"Forecast summary: {forecast.summary}",
            f"Forecast table: {forecast.forecast_table}",
            _recent_user_context(user),
            f"User question: {question}",
        ]
    )

    try:
        response = requests.post(
            f"{OLLAMA_BASE_URL}/api/generate",
            json={
                "model": OLLAMA_MODEL,
                "prompt": prompt,
                "stream": False,
                "options": {"temperature": 0.2},
            },
            timeout=60,
        )
        response.raise_for_status()
        payload = response.json()
        text = str(payload.get("response", "")).strip()
        return text or fallback
    except Exception:
        return fallback
