import csv
import io
import json
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone as dt_timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable

import requests
from django.db import transaction as db_transaction
from django.utils import timezone

from .models import ForecastRun, Transaction


MCC_CATEGORY_MAP = {
    5411: "Groceries",
    5812: "Dining",
    5814: "Dining",
    4111: "Transport",
    4121: "Transport",
    4900: "Utilities",
    5912: "Health",
    7997: "Leisure",
}

KEYWORD_CATEGORY_MAP = {
    "grocery": "Groceries",
    "market": "Groceries",
    "supermarket": "Groceries",
    "atb": "Groceries",
    "silpo": "Groceries",
    "metro": "Groceries",
    "fuel": "Transport",
    "uber": "Transport",
    "bolt": "Transport",
    "taxi": "Transport",
    "bus": "Transport",
    "electric": "Utilities",
    "utility": "Utilities",
    "internet": "Utilities",
    "water": "Utilities",
    "pharmacy": "Health",
    "apteka": "Health",
    "doctor": "Health",
    "rent": "Housing",
    "landlord": "Housing",
    "cafe": "Dining",
    "restaurant": "Dining",
    "coffee": "Dining",
    "cinema": "Leisure",
    "netflix": "Subscriptions",
    "spotify": "Subscriptions",
    "youtube": "Subscriptions",
    "subscription": "Subscriptions",
}

ESSENTIAL_CATEGORIES = {"Groceries", "Transport", "Utilities", "Health", "Housing", "Debt"}
DEFAULT_CATEGORY_SPLIT = {
    "Groceries": Decimal("0.34"),
    "Transport": Decimal("0.12"),
    "Utilities": Decimal("0.16"),
    "Health": Decimal("0.08"),
    "Dining": Decimal("0.10"),
    "Leisure": Decimal("0.08"),
    "Buffer": Decimal("0.12"),
}


class BudgetPlannerError(Exception):
    pass


def _quantize(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def infer_category(description: str = "", mcc: int | None = None, fallback: str | None = None) -> str:
    if fallback:
        return fallback
    if mcc and mcc in MCC_CATEGORY_MAP:
        return MCC_CATEGORY_MAP[mcc]

    normalized = description.lower()
    for keyword, category in KEYWORD_CATEGORY_MAP.items():
        if keyword in normalized:
            return category
    return "Other"


def _normalize_amount(raw_amount) -> Decimal | None:
    if raw_amount in (None, ""):
        return None
    amount = Decimal(str(raw_amount))
    if amount == 0:
        return None
    return _quantize(amount)


def _parse_date(raw_value) -> date:
    if isinstance(raw_value, date):
        return raw_value
    if isinstance(raw_value, datetime):
        return raw_value.date()
    if isinstance(raw_value, (int, float)) or (isinstance(raw_value, str) and raw_value.isdigit()):
        return datetime.fromtimestamp(int(raw_value), tz=dt_timezone.utc).date()

    text_value = str(raw_value).strip()
    if not text_value:
        raise BudgetPlannerError("Uploaded transaction is missing a usable date.")

    normalized_value = text_value.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(normalized_value).date()
    except ValueError:
        pass

    supported_formats = (
        "%d/%m/%Y",
        "%d.%m.%Y",
        "%d-%m-%Y",
        "%Y/%m/%d",
        "%Y.%m.%d",
        "%m/%d/%Y",
        "%m-%d-%Y",
    )

    for date_format in supported_formats:
        try:
            return datetime.strptime(text_value, date_format).date()
        except ValueError:
            continue

    raise BudgetPlannerError(f"Unsupported date format: {text_value}. Use YYYY-MM-DD or DD/MM/YYYY.")


def parse_uploaded_transactions(file_name: str, content: bytes) -> list[dict]:
    suffix = file_name.lower().rsplit(".", 1)[-1]
    if suffix == "csv":
        rows = csv.DictReader(io.StringIO(content.decode("utf-8-sig")))
        return [_normalize_upload_row(row) for row in rows]
    if suffix == "json":
        payload = json.loads(content.decode("utf-8"))
        if isinstance(payload, dict):
            payload = payload.get("transactions", [])
        return [_normalize_upload_row(row) for row in payload]
    raise BudgetPlannerError("Unsupported file format. Upload CSV or JSON.")


def _monobank_client_info(token: str) -> dict:
    headers = {"X-Token": token}
    response = requests.get("https://api.monobank.ua/personal/client-info", headers=headers, timeout=20)
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict):
        raise BudgetPlannerError("Unexpected Monobank response.")
    return payload


def _currency_label(code: int | None) -> str:
    return {
        980: "UAH",
        840: "USD",
        978: "EUR",
    }.get(code, str(code) if code is not None else "N/A")


def fetch_monobank_accounts(token: str) -> list[dict]:
    payload = _monobank_client_info(token)
    accounts = payload.get("accounts", [])
    normalized = []

    for account in accounts:
        masked_pans = [str(masked) for masked in account.get("maskedPan", []) if masked]
        pan_suffix = masked_pans[0] if masked_pans else "Card"
        currency = _currency_label(account.get("currencyCode"))
        account_type = str(account.get("type") or "Card").strip()
        normalized.append(
            {
                "id": str(account.get("id") or ""),
                "label": f"{account_type} • {pan_suffix} • {currency}",
                "type": account_type,
                "currency": currency,
                "masked_pan": masked_pans,
                "iban": str(account.get("iban") or ""),
            }
        )

    for account in normalized:
        pan_suffix = account["masked_pan"][0] if account["masked_pan"] else "Card"
        account["label"] = f'{account["type"]} | {pan_suffix} | {account["currency"]}'

    return [account for account in normalized if account["id"]]


def _clean_monobank_description(raw_description: str | None) -> str:
    description = str(raw_description or "").strip()
    if not description:
        return "Monobank transaction"
    return re.sub(r"^Від:\s*", "", description, flags=re.IGNORECASE).strip() or "Monobank transaction"


def _normalize_upload_row(row: dict) -> dict:
    description = row.get("merchant") or row.get("description") or row.get("name") or "Imported transaction"
    category = row.get("category") or infer_category(description, fallback=None)
    raw_amount = row.get("amount") or row.get("sum") or row.get("value")
    amount = _normalize_amount(raw_amount)
    if amount is None:
        raise BudgetPlannerError("Uploaded transaction is missing a usable amount.")

    return {
        "external_id": str(row.get("id") or row.get("transaction_id") or ""),
        "booked_at": _parse_date(row.get("booked_at") or row.get("date") or row.get("time") or timezone.now().date()),
        "amount": amount,
        "merchant": description[:255],
        "category": category,
        "notes": row.get("notes") or "",
        "raw_payload": row,
    }


def _strip_sender_prefix(description: str) -> str:
    return re.sub(r"^\u0412\u0456\u0434:\s*", "", description, flags=re.IGNORECASE).strip() or "Monobank transaction"


def fetch_monobank_transactions(token: str, from_date: date, to_date: date, account_id: str | None = None) -> list[dict]:
    headers = {"X-Token": token}
    accounts = _monobank_client_info(token).get("accounts", [])
    resolved_account = account_id or "0"
    if account_id is None and accounts:
        resolved_account = accounts[0]["id"]

    from_ts = int(datetime.combine(from_date, datetime.min.time()).timestamp())
    to_ts = int(datetime.combine(to_date, datetime.max.time()).timestamp())
    statement_response = requests.get(
        f"https://api.monobank.ua/personal/statement/{resolved_account}/{from_ts}/{to_ts}",
        headers=headers,
        timeout=20,
    )
    statement_response.raise_for_status()
    items = statement_response.json()
    normalized = []
    for item in items:
        raw_amount = Decimal(str(item.get("amount", 0))) / Decimal("100")
        normalized_amount = _quantize(raw_amount)
        if normalized_amount == 0:
            continue
        description = _strip_sender_prefix(_clean_monobank_description(item.get("description") or item.get("comment")))
        normalized.append(
            {
                "external_id": item.get("id", ""),
                "booked_at": _parse_date(item.get("time")),
                "amount": normalized_amount,
                "merchant": description[:255],
                "category": infer_category(description, item.get("mcc")),
                "notes": item.get("comment") or "",
                "raw_payload": item,
            }
        )
    return normalized


@db_transaction.atomic
def upsert_transactions(user, source: str, rows: Iterable[dict]) -> int:
    processed = 0
    for row in rows:
        defaults = {
            "booked_at": row["booked_at"],
            "amount": row["amount"],
            "merchant": row["merchant"],
            "category": row["category"],
            "notes": row.get("notes", ""),
            "raw_payload": row.get("raw_payload", {}),
        }
        external_id = row.get("external_id", "")
        if external_id:
            Transaction.objects.update_or_create(
                user=user,
                source=source,
                external_id=external_id,
                defaults=defaults,
            )
        else:
            Transaction.objects.create(user=user, source=source, external_id="", **defaults)
        processed += 1
    return processed


def resolve_horizon_days(planning_period: str, payday: date | None) -> int:
    today = timezone.localdate()
    if payday:
        delta = (payday - today).days
        return max(1, delta + 1)
    if planning_period == "month":
        next_month = (today.replace(day=28) + timedelta(days=4)).replace(day=1)
        return max(1, (next_month - today).days)
    return max(1, 8 - today.isoweekday())


def _history_snapshot(user) -> tuple[list[Transaction], int]:
    start_date = timezone.localdate() - timedelta(days=90)
    txns = list(
        Transaction.objects.filter(user=user, booked_at__gte=start_date, amount__lt=0).order_by("-booked_at", "-created_at")
    )
    active_days = len({txn.booked_at for txn in txns})
    return txns, active_days


def _build_category_projection(transactions: list[Transaction], horizon_days: int) -> dict[str, Decimal]:
    today = timezone.localdate()
    recent_cutoff = today - timedelta(days=30)
    older_cutoff = today - timedelta(days=90)
    grouped: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"recent": Decimal("0"), "older": Decimal("0")})

    for txn in transactions:
        bucket = "recent" if txn.booked_at >= recent_cutoff else "older"
        if txn.booked_at < older_cutoff:
            continue
        grouped[txn.category][bucket] += abs(txn.amount)

    if not grouped:
        return {}

    projection: dict[str, Decimal] = {}
    for category, totals in grouped.items():
        recent_daily = totals["recent"] / Decimal("30")
        older_daily = totals["older"] / Decimal("60")
        weighted_daily = (recent_daily * Decimal("0.65")) + (older_daily * Decimal("0.35"))
        projected = _quantize(weighted_daily * Decimal(horizon_days))
        if projected > 0:
            projection[category] = projected
    return projection


def _default_projection(remaining_balance: Decimal) -> dict[str, Decimal]:
    return {category: _quantize(remaining_balance * share) for category, share in DEFAULT_CATEGORY_SPLIT.items()}


def _rebalance_projection(projection: dict[str, Decimal], spendable_balance: Decimal) -> dict[str, Decimal]:
    if not projection:
        return {}
    projected_total = sum(projection.values(), Decimal("0"))
    if projected_total <= spendable_balance:
        return projection

    essentials = {k: v for k, v in projection.items() if k in ESSENTIAL_CATEGORIES}
    flexible = {k: v for k, v in projection.items() if k not in ESSENTIAL_CATEGORIES}
    essential_total = sum(essentials.values(), Decimal("0"))

    adjusted: dict[str, Decimal] = {}
    if essential_total >= spendable_balance:
        scale = spendable_balance / essential_total if essential_total else Decimal("0")
        for category, amount in essentials.items():
            adjusted[category] = _quantize(amount * scale)
        return adjusted

    adjusted.update(essentials)
    leftover = spendable_balance - essential_total
    flexible_total = sum(flexible.values(), Decimal("0"))
    for category, amount in flexible.items():
        scale = leftover / flexible_total if flexible_total else Decimal("0")
        adjusted[category] = _quantize(amount * scale)
    return adjusted


def build_forecast(user, remaining_balance: Decimal, planning_period: str, payday: date | None = None) -> ForecastRun:
    return build_forecast_with_projection(user, remaining_balance, planning_period, payday)


def build_forecast_with_projection(
    user,
    remaining_balance: Decimal,
    planning_period: str,
    payday: date | None = None,
    projection_override: dict[str, Decimal] | None = None,
    model_meta: dict | None = None,
) -> ForecastRun:
    horizon_days = resolve_horizon_days(planning_period, payday)
    transactions, _active_days = _history_snapshot(user)
    history_projection = projection_override or _build_category_projection(transactions, horizon_days)
    if not history_projection:
        history_projection = _default_projection(remaining_balance)

    buffer_amount = _quantize(max(remaining_balance * Decimal("0.08"), Decimal("0")))
    spendable_balance = max(remaining_balance - buffer_amount, Decimal("0"))
    adjusted_projection = _rebalance_projection(history_projection, spendable_balance)
    if buffer_amount > 0:
        adjusted_projection["Buffer"] = _quantize(
            adjusted_projection.get("Buffer", Decimal("0")) + buffer_amount
        )

    projected_total = sum(history_projection.values(), Decimal("0"))
    adjusted_total = sum(adjusted_projection.values(), Decimal("0"))
    average_daily_budget = _quantize(remaining_balance / Decimal(horizon_days))
    historical_daily_average = _quantize(projected_total / Decimal(horizon_days)) if horizon_days else Decimal("0")
    gap = _quantize(remaining_balance - projected_total)

    evaluation_metrics = model_meta.get("evaluation_metrics", {}) if model_meta else {}

    table = []
    for category, amount in sorted(adjusted_projection.items(), key=lambda item: item[1], reverse=True):
        weekly_cap = _quantize((amount / Decimal(horizon_days)) * Decimal("7"))
        table.append(
            {
                "category": category,
                "planned_amount": float(amount),
                "weekly_cap": float(weekly_cap),
                "priority": "Essential" if category in ESSENTIAL_CATEGORIES else "Flexible",
                "rationale": (
                    "Based on your recent spend cadence."
                    if category != "Buffer"
                    else "Reserved to absorb unexpected expenses."
                ),
            }
        )

    if gap < 0:
        summary = (
            f"Your recent spending pace suggests a shortfall of {abs(gap):.2f} before the horizon ends. "
            f"The plan trims flexible categories and keeps an average daily cap near {average_daily_budget:.2f}."
        )
    else:
        summary = (
            f"You are on track if you keep spending near {average_daily_budget:.2f} per day. "
            f"The plan preserves a {buffer_amount:.2f} buffer and funds the categories you use most."
        )

    if model_meta and model_meta.get("algorithm"):
        summary = f"{summary} Forecast generated with your personal {model_meta['algorithm']} model."

    metrics = {
        "remaining_balance": float(_quantize(remaining_balance)),
        "historical_daily_average": float(historical_daily_average),
        "recommended_daily_cap": float(average_daily_budget),
        "projected_total_from_history": float(_quantize(projected_total)),
        "recommended_total_budget": float(_quantize(adjusted_total)),
        "budget_gap": float(gap),
        "evaluation_metrics": evaluation_metrics,
        "transaction_count": len(transactions),
        "horizon_days": horizon_days,
    }

    return ForecastRun.objects.create(
        user=user,
        planning_period=planning_period,
        horizon_days=horizon_days,
        remaining_balance=_quantize(remaining_balance),
        payday=payday,
        summary=summary,
        forecast_table=table,
        metrics=metrics,
    )


def build_advisor_reply(forecast: ForecastRun, question: str) -> str:
    normalized = question.lower().strip()
    rows = forecast.forecast_table
    if not rows:
        return forecast.summary

    top_spend_row = next((row for row in rows if row["category"] != "Buffer"), rows[0])
    top_category = top_spend_row["category"]
    flexible_rows = [row for row in rows if row["priority"] == "Flexible" and row["category"] != "Buffer"]
    top_flexible = flexible_rows[0]["category"] if flexible_rows else None

    if any(keyword in normalized for keyword in ("save", "cut", "reduce")):
        if top_flexible is None:
            return (
                "There is very little discretionary spending in the current plan, "
                "so the safest move is protecting the buffer and staying under each essential cap."
            )
        return (
            f"Start by tightening {top_flexible}. Your current plan already compresses flexible spend, "
            f"so staying below that line item will protect the buffer."
        )
    if any(keyword in normalized for keyword in ("grocery", "food", "groceries")):
        grocery = next((row for row in rows if row["category"] == "Groceries"), None)
        if grocery:
            return (
                f"Groceries can take up to {grocery['planned_amount']:.2f} for this horizon, "
                f"or roughly {grocery['weekly_cap']:.2f} on a weekly pace."
            )
    if any(keyword in normalized for keyword in ("risk", "safe", "enough")):
        gap = forecast.metrics.get("budget_gap", 0)
        if gap >= 0:
            return "The plan is viable if you hold the recommended daily cap and keep the buffer untouched."
        return "You are in a risk zone based on past behavior, so the safest move is cutting flexible spending immediately."

    return (
        f"Your strongest budget line right now is {top_category}. "
        f"{f'If you need room, reduce {top_flexible} first and ' if top_flexible else ''}"
        f"keep to the daily cap of {forecast.metrics['recommended_daily_cap']:.2f}."
    )
