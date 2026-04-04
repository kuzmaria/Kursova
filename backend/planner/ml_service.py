import base64
import json
import threading
from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import close_old_connections
from django.db.models import Count, Max
from django.utils import timezone
from sklearn.metrics import mean_absolute_error, mean_squared_error

from .models import Transaction, UserForecastModel


MODEL_VERSION = 2
MODEL_ALGORITHM = "xgboost_v1"
LOOKBACK_DAYS: int | None = None
FEATURE_START_INDEX = 7
MIN_TREE_TRAINING_SAMPLES = 14
TRAIN_SPLIT_RATIO = 0.8
MIN_EVALUATION_DAYS = 10
ACTIVE_TRAINERS: set[tuple[int, str]] = set()
ACTIVE_TRAINERS_LOCK = threading.Lock()
SUPPORTED_PLANNING_PERIODS = (
    UserForecastModel.PlanningPeriod.WEEK,
    UserForecastModel.PlanningPeriod.MONTH,
)


class ForecastModelError(Exception):
    pass


@lru_cache(maxsize=1)
def _get_xgboost():
    try:
        import xgboost as xgb
    except ImportError as exc:
        raise ForecastModelError(
            "XGBoost is not installed. Reinstall backend dependencies with `pip install -r backend/requirements.txt`."
        ) from exc
    return xgb


def _quantize(amount: Decimal) -> Decimal:
    return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _normalize_planning_period(planning_period: str) -> str:
    return (
        planning_period
        if planning_period in SUPPORTED_PLANNING_PERIODS
        else UserForecastModel.PlanningPeriod.WEEK
    )


def get_user_forecast_model(user, planning_period: str) -> UserForecastModel:
    normalized_period = _normalize_planning_period(planning_period)
    state, _ = UserForecastModel.objects.get_or_create(user=user, planning_period=normalized_period)
    return state


def serialize_user_forecast_model(user, planning_period: str) -> dict:
    normalized_period = _normalize_planning_period(planning_period)
    state = get_user_forecast_model(user, normalized_period)
    if state.status == UserForecastModel.Status.FAILED and _has_expense_history(user):
        state.status = UserForecastModel.Status.PENDING
        state.training_started_at = None
        state.save(update_fields=["status", "training_started_at", "updated_at"])
    if state.status == UserForecastModel.Status.PENDING and _has_expense_history(user):
        _start_background_training_for_state(state, user.id, normalized_period)

    return {
        "planning_period": normalized_period,
        "status": state.status,
        "algorithm": state.algorithm,
        "evaluation_metrics": state.evaluation_metrics,
        "trained_at": state.trained_at.isoformat() if state.trained_at else None,
        "training_started_at": state.training_started_at.isoformat() if state.training_started_at else None,
        "last_error": state.last_error,
        "is_ready": state.status == UserForecastModel.Status.READY,
        "is_training": state.status == UserForecastModel.Status.TRAINING,
    }


def serialize_user_forecast_models(user) -> dict[str, dict]:
    return {
        planning_period: serialize_user_forecast_model(user, planning_period)
        for planning_period in SUPPORTED_PLANNING_PERIODS
    }


def _model_dir() -> Path:
    path = Path(settings.MEDIA_ROOT) / "ml_models"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _artifact_path_for_user(user_id: int, planning_period: str) -> Path:
    normalized_period = _normalize_planning_period(planning_period)
    return _model_dir() / f"user_{user_id}_{normalized_period}_forecast_model.json"


def _expense_transactions(user):
    return Transaction.objects.filter(user=user, amount__lt=0).order_by("booked_at", "created_at")


def current_training_signature(user) -> str:
    summary = _expense_transactions(user).aggregate(count=Count("id"), latest=Max("updated_at"))
    latest = summary["latest"].isoformat() if summary["latest"] else "none"
    return f'{summary["count"]}:{latest}'


def _has_expense_history(user) -> bool:
    return _expense_transactions(user).exists()


def _start_background_training_for_state(state: UserForecastModel, user_id: int, planning_period: str) -> None:
    if state.status != UserForecastModel.Status.TRAINING:
        state.status = UserForecastModel.Status.TRAINING
        state.training_started_at = timezone.now()
        state.last_error = ""
        state.save(update_fields=["status", "training_started_at", "last_error", "updated_at"])
    schedule_background_training(user_id, planning_period)


def mark_user_model_for_retraining(user) -> None:
    signature = current_training_signature(user)

    for planning_period in SUPPORTED_PLANNING_PERIODS:
        state = get_user_forecast_model(user, planning_period)

        if not _has_expense_history(user):
            state.status = UserForecastModel.Status.UNINITIALIZED
            state.data_signature = ""
            state.artifact_path = ""
            state.evaluation_metrics = {}
            state.trained_at = None
            state.training_started_at = None
            state.last_error = ""
            state.save(
                update_fields=[
                    "status",
                    "data_signature",
                    "artifact_path",
                    "evaluation_metrics",
                    "trained_at",
                    "training_started_at",
                    "last_error",
                    "updated_at",
                ]
            )
            continue

        if state.status == UserForecastModel.Status.READY and state.artifact_path and state.data_signature != signature:
            _start_background_training_for_state(state, user.id, planning_period)
            continue

        if state.status != UserForecastModel.Status.TRAINING:
            state.data_signature = signature
            state.save(update_fields=["data_signature", "updated_at"])
            _start_background_training_for_state(state, user.id, planning_period)


def schedule_background_training(user_id: int, planning_period: str) -> bool:
    trainer_key = (user_id, _normalize_planning_period(planning_period))
    with ACTIVE_TRAINERS_LOCK:
        if trainer_key in ACTIVE_TRAINERS:
            return False
        ACTIVE_TRAINERS.add(trainer_key)

    worker = threading.Thread(target=_background_train_user_model, args=(user_id, trainer_key[1]), daemon=True)
    worker.start()
    return True


def _background_train_user_model(user_id: int, planning_period: str) -> None:
    try:
        train_user_model_sync(user_id, planning_period)
    finally:
        close_old_connections()
        with ACTIVE_TRAINERS_LOCK:
            ACTIVE_TRAINERS.discard((user_id, planning_period))


def _aggregate_daily_category_spend(user) -> tuple[dict[str, list[float]], date]:
    transactions = list(_expense_transactions(user))
    if not transactions:
        raise ForecastModelError("Import expense transactions before training the personal model.")

    last_date = transactions[-1].booked_at
    first_visible_date = (
        max(transactions[0].booked_at, last_date - timedelta(days=LOOKBACK_DAYS - 1))
        if LOOKBACK_DAYS is not None
        else transactions[0].booked_at
    )
    categories = sorted({transaction.category or "Uncategorized" for transaction in transactions if transaction.booked_at >= first_visible_date})
    by_day_category: dict[date, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: Decimal("0")))

    for transaction in transactions:
        if transaction.booked_at < first_visible_date:
            continue
        category = transaction.category or "Uncategorized"
        by_day_category[transaction.booked_at][category] += abs(transaction.amount)

    days = (last_date - first_visible_date).days + 1
    series_by_category: dict[str, list[float]] = {}
    for category in categories:
        series = []
        for offset in range(days):
            day = first_visible_date + timedelta(days=offset)
            series.append(float(by_day_category[day].get(category, Decimal("0"))))
        if any(value > 0 for value in series):
            series_by_category[category] = series

    return series_by_category, first_visible_date + timedelta(days=days - 1)


def _mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _weekday_means(series: list[float], start_date: date) -> list[float]:
    buckets: list[list[float]] = [[] for _ in range(7)]
    for index, value in enumerate(series):
        buckets[(start_date + timedelta(days=index)).weekday()].append(value)
    return [_mean(bucket) for bucket in buckets]


def _build_features(history: list[float], next_date: date, planning_period: str) -> list[float]:
    lag1 = history[-1] if history else 0.0
    lag7 = history[-7] if len(history) >= 7 else _mean(history)
    roll3 = _mean(history[-3:]) if history else 0.0
    roll7 = _mean(history[-7:]) if history else 0.0
    normalized_period = _normalize_planning_period(planning_period)
    if normalized_period == UserForecastModel.PlanningPeriod.MONTH:
        days_in_month = monthrange(next_date.year, next_date.month)[1]
        days_to_month_end = days_in_month - next_date.day
        return [
            1.0,
            lag1,
            lag7,
            roll3,
            roll7,
            next_date.day / days_in_month,
            days_to_month_end / max(days_in_month - 1, 1),
            1.0 if next_date.day <= 3 else 0.0,
            1.0 if days_to_month_end <= 2 else 0.0,
        ]

    return [
        1.0,
        lag1,
        lag7,
        roll3,
        roll7,
        next_date.weekday() / 6,
        1.0 if next_date.weekday() >= 5 else 0.0,
    ]


def _serialize_booster(booster) -> str:
    return base64.b64encode(booster.save_raw()).decode("ascii")


def _deserialize_booster(model_b64: str):
    xgb = _get_xgboost()
    booster = xgb.Booster()
    booster.load_model(bytearray(base64.b64decode(model_b64.encode("ascii"))))
    return booster


def _fit_category_model(series: list[float], start_date: date, planning_period: str) -> dict:
    weekday_means = _weekday_means(series, start_date)
    global_mean = _mean(series[-14:] if len(series) >= 14 else series)
    recent_history = series[-14:] if len(series) >= 14 else series[:]
    normalized_period = _normalize_planning_period(planning_period)

    samples: list[list[float]] = []
    targets: list[float] = []
    for index in range(FEATURE_START_INDEX, len(series)):
        history = series[:index]
        samples.append(_build_features(history, start_date + timedelta(days=index), normalized_period))
        targets.append(series[index])

    if len(samples) < MIN_TREE_TRAINING_SAMPLES:
        return {
            "strategy": "moving_average",
            "planning_period": normalized_period,
            "weekday_means": weekday_means,
            "global_mean": global_mean,
            "recent_history": recent_history,
        }

    xgb = _get_xgboost()
    model = xgb.XGBRegressor(
        objective="reg:squarederror",
        n_estimators=96,
        max_depth=3,
        learning_rate=0.08,
        subsample=0.9,
        colsample_bytree=0.9,
        min_child_weight=2,
        reg_lambda=1.0,
        random_state=42,
        n_jobs=1,
    )
    model.fit(samples, targets)

    return {
        "strategy": "xgboost",
        "planning_period": normalized_period,
        "model_b64": _serialize_booster(model.get_booster()),
        "weekday_means": weekday_means,
        "global_mean": global_mean,
        "recent_history": recent_history,
    }


def _fit_models_for_series_map(
    series_by_category: dict[str, list[float]], start_date: date, planning_period: str
) -> dict[str, dict]:
    return {
        category: _fit_category_model(series, start_date, planning_period)
        for category, series in series_by_category.items()
        if any(value > 0 for value in series)
    }


def _predict_category_daily(spec: dict, last_observation_date: date, horizon_days: int) -> list[float]:
    history = [float(value) for value in spec.get("recent_history", [])]
    predictions: list[float] = []

    for step in range(1, horizon_days + 1):
        next_date = last_observation_date + timedelta(days=step)
        predicted = _predict_next_value(spec, history, next_date)
        history.append(predicted)
        history = history[-14:]
        predictions.append(predicted)

    return predictions


def _predict_next_value(spec: dict, history: list[float], next_date: date) -> float:
    weekday_means = [float(value) for value in spec.get("weekday_means", [0.0] * 7)]
    global_mean = float(spec.get("global_mean", 0.0))
    weekday_mean = weekday_means[next_date.weekday()] if weekday_means else 0.0
    strategy = spec.get("strategy")

    if strategy == "xgboost":
        booster = spec.get("_booster")
        if booster is None:
            model_b64 = spec.get("model_b64")
            if not model_b64:
                raise ForecastModelError("The saved XGBoost model artifact is incomplete.")
            booster = _deserialize_booster(model_b64)
            spec["_booster"] = booster

        xgb = _get_xgboost()
        features = _build_features(history, next_date, spec.get("planning_period", UserForecastModel.PlanningPeriod.WEEK))
        predicted = float(booster.predict(xgb.DMatrix([features]))[0])
        return max(0.0, (predicted * 0.9) + (weekday_mean * 0.1))

    if strategy == "ridge":
        features = _build_features(history, next_date, spec.get("planning_period", UserForecastModel.PlanningPeriod.WEEK))
        predicted = sum(weight * value for weight, value in zip(spec.get("coefficients", []), features, strict=False))
        return max(0.0, (predicted * 0.85) + (weekday_mean * 0.15))

    return max(0.0, weekday_mean or global_mean)


def _safe_divide(numerator: float, denominator: float) -> float:
    return numerator / denominator if denominator else 0.0


def _mean_absolute_percentage_error(actual_values: list[float], predicted_values: list[float]) -> float:
    percentage_errors = [
        abs(predicted - actual) / abs(actual)
        for predicted, actual in zip(predicted_values, actual_values, strict=False)
        if actual != 0
    ]
    return _safe_divide(sum(percentage_errors), len(percentage_errors))


def _percentage_aggregation_key(planning_period: str) -> str:
    normalized_period = _normalize_planning_period(planning_period)
    if normalized_period == UserForecastModel.PlanningPeriod.WEEK:
        return "iso_week_sum"
    return "calendar_month_sum"


def _aggregate_daily_series_for_percentage_metric(
    values: list[float], start_date: date, planning_period: str
) -> list[float]:
    totals: dict[tuple[int, int], float] = defaultdict(float)
    aggregation_key = _percentage_aggregation_key(planning_period)

    for offset, value in enumerate(values):
        current_date = start_date + timedelta(days=offset)
        if aggregation_key == "iso_week_sum":
            iso_year, iso_week, _ = current_date.isocalendar()
            totals[(iso_year, iso_week)] += float(value)
        else:
            totals[(current_date.year, current_date.month)] += float(value)

    return [totals[key] for key in sorted(totals)]


def _evaluation_metrics_need_refresh(evaluation_metrics: dict, planning_period: str) -> bool:
    if not evaluation_metrics:
        return True
    if "confidence_score" in evaluation_metrics or any(str(key).startswith("horizon_") for key in evaluation_metrics):
        return True

    status = evaluation_metrics.get("status")
    if status == "ok":
        required_keys = {
            "status",
            "split_method",
            "train_ratio",
            "test_ratio",
            "sample_days",
            "train_days",
            "test_days",
            "actual_total",
            "predicted_total",
            "mae",
            "mse",
            "rmse",
            "mape",
            "percentage_aggregation",
        }
        return (
            not required_keys.issubset(evaluation_metrics)
            or evaluation_metrics.get("percentage_aggregation") != _percentage_aggregation_key(planning_period)
        )

    if status == "insufficient_data":
        required_keys = {"status", "split_method", "train_ratio", "test_ratio", "sample_days", "minimum_days_required"}
        return not required_keys.issubset(evaluation_metrics)

    return True


def _evaluate_models(series_by_category: dict[str, list[float]], first_date: date, planning_period: str) -> dict:
    if not series_by_category:
        return {
            "status": "insufficient_data",
            "split_method": "chronological_holdout",
            "train_ratio": TRAIN_SPLIT_RATIO,
            "test_ratio": 1 - TRAIN_SPLIT_RATIO,
            "sample_days": 0,
            "minimum_days_required": MIN_EVALUATION_DAYS,
        }

    total_days = max(len(series) for series in series_by_category.values())
    if total_days < MIN_EVALUATION_DAYS:
        return {
            "status": "insufficient_data",
            "split_method": "chronological_holdout",
            "train_ratio": TRAIN_SPLIT_RATIO,
            "test_ratio": 1 - TRAIN_SPLIT_RATIO,
            "sample_days": total_days,
            "minimum_days_required": MIN_EVALUATION_DAYS,
        }

    train_days = int(total_days * TRAIN_SPLIT_RATIO)
    test_days = total_days - train_days
    if train_days <= FEATURE_START_INDEX or test_days <= 0:
        return {
            "status": "insufficient_data",
            "split_method": "chronological_holdout",
            "train_ratio": TRAIN_SPLIT_RATIO,
            "test_ratio": 1 - TRAIN_SPLIT_RATIO,
            "sample_days": total_days,
            "minimum_days_required": max(MIN_EVALUATION_DAYS, FEATURE_START_INDEX + 2),
        }

    total_daily = [0.0 for _ in range(total_days)]
    for series in series_by_category.values():
        for index, value in enumerate(series):
            total_daily[index] += float(value)

    train_end_date = first_date + timedelta(days=train_days - 1)
    train_series_by_category = {
        category: series[:train_days]
        for category, series in series_by_category.items()
        if any(value > 0 for value in series[:train_days])
    }
    if not train_series_by_category:
        return {
            "status": "insufficient_data",
            "split_method": "chronological_holdout",
            "train_ratio": TRAIN_SPLIT_RATIO,
            "test_ratio": 1 - TRAIN_SPLIT_RATIO,
            "sample_days": total_days,
            "minimum_days_required": max(MIN_EVALUATION_DAYS, FEATURE_START_INDEX + 2),
        }

    models = _fit_models_for_series_map(train_series_by_category, first_date, planning_period)
    predicted_daily = [0.0 for _ in range(test_days)]
    for spec in models.values():
        category_daily = _predict_category_daily(spec, train_end_date, test_days)
        for index, value in enumerate(category_daily):
            predicted_daily[index] += value

    actual_daily = total_daily[train_days:train_days + test_days]
    abs_error = sum(abs(predicted - actual) for predicted, actual in zip(predicted_daily, actual_daily, strict=False))
    actual_total = sum(actual_daily)
    mae = mean_absolute_error(actual_daily, predicted_daily)
    mse = mean_squared_error(actual_daily, predicted_daily)
    rmse = mse ** 0.5
    test_start_date = train_end_date + timedelta(days=1)
    aggregated_actual = _aggregate_daily_series_for_percentage_metric(actual_daily, test_start_date, planning_period)
    aggregated_predicted = _aggregate_daily_series_for_percentage_metric(
        predicted_daily, test_start_date, planning_period
    )
    mape = _mean_absolute_percentage_error(aggregated_actual, aggregated_predicted)

    return {
        "status": "ok",
        "split_method": "chronological_holdout",
        "train_ratio": TRAIN_SPLIT_RATIO,
        "test_ratio": 1 - TRAIN_SPLIT_RATIO,
        "percentage_aggregation": _percentage_aggregation_key(planning_period),
        "sample_days": total_days,
        "train_days": train_days,
        "test_days": test_days,
        "actual_total": round(actual_total, 2),
        "predicted_total": round(sum(predicted_daily), 2),
        "mae": round(mae, 2),
        "mse": round(mse, 2),
        "rmse": round(rmse, 2),
        "mape": round(mape, 4),
    }


def train_user_model_sync(user_id: int, planning_period: str) -> UserForecastModel:
    user_model = get_user_model()
    user = user_model.objects.get(pk=user_id)
    normalized_period = _normalize_planning_period(planning_period)
    state = get_user_forecast_model(user, normalized_period)
    signature = current_training_signature(user)

    if not _has_expense_history(user):
        state.status = UserForecastModel.Status.UNINITIALIZED
        state.data_signature = ""
        state.artifact_path = ""
        state.evaluation_metrics = {}
        state.trained_at = None
        state.training_started_at = None
        state.last_error = ""
        state.save(
            update_fields=[
                "status",
                "data_signature",
                "artifact_path",
                "evaluation_metrics",
                "trained_at",
                "training_started_at",
                "last_error",
                "updated_at",
            ]
        )
        raise ForecastModelError("Import expense transactions before requesting a forecast.")

    started_at = timezone.now()
    state.status = UserForecastModel.Status.TRAINING
    state.training_started_at = started_at
    state.last_error = ""
    state.save(update_fields=["status", "training_started_at", "last_error", "updated_at"])

    try:
        series_by_category, last_observation_date = _aggregate_daily_category_spend(user)
        first_date = last_observation_date - timedelta(days=max(len(series) for series in series_by_category.values()) - 1)
        categories = _fit_models_for_series_map(series_by_category, first_date, normalized_period)
        evaluation_metrics = _evaluate_models(series_by_category, first_date, normalized_period)
        artifact_path = _artifact_path_for_user(user.id, normalized_period)
        artifact = {
            "version": MODEL_VERSION,
            "algorithm": MODEL_ALGORITHM,
            "planning_period": normalized_period,
            "user_id": user.id,
            "trained_at": timezone.now().isoformat(),
            "data_signature": signature,
            "last_observation_date": last_observation_date.isoformat(),
            "categories": categories,
        }
        artifact_path.write_text(json.dumps(artifact), encoding="utf-8")

        state.status = UserForecastModel.Status.READY
        state.algorithm = MODEL_ALGORITHM
        state.artifact_path = str(artifact_path)
        state.data_signature = signature
        state.evaluation_metrics = evaluation_metrics
        state.trained_at = timezone.now()
        state.last_error = ""
        state.save(
            update_fields=[
                "status",
                "algorithm",
                "artifact_path",
                "data_signature",
                "evaluation_metrics",
                "trained_at",
                "last_error",
                "updated_at",
            ]
        )
    except Exception as exc:
        state.status = UserForecastModel.Status.FAILED
        state.last_error = str(exc)
        state.save(update_fields=["status", "last_error", "updated_at"])
        if isinstance(exc, ForecastModelError):
            raise
        raise ForecastModelError(f"Model training failed: {exc}") from exc

    return state


def _load_artifact(state: UserForecastModel) -> dict:
    if not state.artifact_path:
        raise ForecastModelError("The personal forecast model has not been trained yet.")
    artifact_path = Path(state.artifact_path)
    if not artifact_path.exists():
        raise ForecastModelError("The personal forecast model artifact is missing.")
    return json.loads(artifact_path.read_text(encoding="utf-8"))


def _predict_category_total(spec: dict, last_observation_date: date, horizon_days: int) -> Decimal:
    history = [float(value) for value in spec.get("recent_history", [])]
    total = Decimal("0")

    for step in range(1, horizon_days + 1):
        next_date = last_observation_date + timedelta(days=step)
        predicted = _predict_next_value(spec, history, next_date)
        history.append(predicted)
        history = history[-14:]
        total += Decimal(str(predicted))

    return _quantize(total)


def load_or_train_projection(user, planning_period: str, horizon_days: int) -> tuple[dict[str, Decimal], dict]:
    normalized_period = _normalize_planning_period(planning_period)
    state = get_user_forecast_model(user, normalized_period)
    signature = current_training_signature(user)

    if not _has_expense_history(user):
        raise ForecastModelError("Import expense transactions before requesting a forecast.")

    if state.status == UserForecastModel.Status.TRAINING:
        raise ForecastModelError(
            f"Your personal {normalized_period} ML model is still retraining after new data import. Forecast will be available when training finishes."
        )

    if state.status == UserForecastModel.Status.PENDING:
        _start_background_training_for_state(state, user.id, normalized_period)
        raise ForecastModelError(
            f"Your personal {normalized_period} ML model is queued for retraining. Forecast will be available when training finishes."
        )

    if state.status == UserForecastModel.Status.FAILED:
        _start_background_training_for_state(state, user.id, normalized_period)
        raise ForecastModelError(
            f"The personal {normalized_period} ML model is rebuilding after the previous failed run. Forecast will be available when training finishes."
        )

    if state.status == UserForecastModel.Status.READY and state.data_signature != signature:
        _start_background_training_for_state(state, user.id, normalized_period)
        raise ForecastModelError(
            f"New data is being incorporated into your personal {normalized_period} ML model. Forecast is locked until retraining finishes."
        )

    # One-time recovery for old algorithm versions and legacy evaluation payloads.
    if state.status == UserForecastModel.Status.READY and (
        state.algorithm != MODEL_ALGORITHM
        or _evaluation_metrics_need_refresh(state.evaluation_metrics, normalized_period)
    ):
        train_user_model_sync(user.id, normalized_period)
        state.refresh_from_db()

    if state.status != UserForecastModel.Status.READY or not state.artifact_path:
        train_user_model_sync(user.id, normalized_period)
        state.refresh_from_db()

    artifact = _load_artifact(state)
    last_observation_date = date.fromisoformat(artifact["last_observation_date"])
    projection = {
        category: _predict_category_total(spec, last_observation_date, horizon_days)
        for category, spec in artifact.get("categories", {}).items()
    }
    projection = {category: total for category, total in projection.items() if total > 0}
    return projection, {
        "algorithm": artifact.get("algorithm", MODEL_ALGORITHM),
        "planning_period": artifact.get("planning_period", normalized_period),
        "trained_at": artifact.get("trained_at"),
        "evaluation_metrics": state.evaluation_metrics,
    }
