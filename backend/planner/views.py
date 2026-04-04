from datetime import date
from decimal import Decimal, InvalidOperation

from django.contrib.auth import authenticate
from django.db.models import Q
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .llm_service import generate_advisor_reply
from .ml_service import (
    ForecastModelError,
    load_or_train_projection,
    mark_user_model_for_retraining,
    serialize_user_forecast_model,
)
from .models import ForecastRun, Transaction
from .serializers import (
    ForecastRunSerializer,
    LoginSerializer,
    RegisterSerializer,
    TransactionSerializer,
    UserSerializer,
)
from .services import (
    BudgetPlannerError,
    build_forecast_with_projection,
    fetch_monobank_accounts,
    fetch_monobank_transactions,
    parse_uploaded_transactions,
    resolve_horizon_days,
    upsert_transactions,
)


def _parse_optional_date(raw_value: str | None) -> date | None:
    if not raw_value:
        return None
    return date.fromisoformat(raw_value)


def _parse_positive_int(raw_value, default: int, minimum: int = 1, maximum: int | None = None) -> int:
    try:
        parsed = int(raw_value)
    except (TypeError, ValueError):
        return default

    if parsed < minimum:
        return default
    if maximum is not None and parsed > maximum:
        return maximum
    return parsed


def _normalize_filter_value(raw_value) -> str:
    if raw_value is None:
        return ""
    return str(raw_value).strip()


def _filter_transactions_queryset(user, params):
    queryset = Transaction.objects.filter(user=user)

    source = _normalize_filter_value(params.get("source", "")).lower()
    if source:
        queryset = queryset.filter(source=source)

    category = _normalize_filter_value(params.get("category", ""))
    if category:
        queryset = queryset.filter(category__iexact=category)

    search = _normalize_filter_value(params.get("search", ""))
    if search:
        queryset = queryset.filter(
            Q(merchant__icontains=search) | Q(category__icontains=search) | Q(notes__icontains=search)
        )

    date_from = _parse_optional_date(params.get("date_from"))
    if date_from:
        queryset = queryset.filter(booked_at__gte=date_from)

    date_to = _parse_optional_date(params.get("date_to"))
    if date_to:
        queryset = queryset.filter(booked_at__lte=date_to)

    return queryset.order_by("-booked_at", "-created_at")


def _spend_amount(amount: Decimal) -> Decimal:
    return abs(amount) if amount < 0 else Decimal("0")


def _build_overview_payload(user):
    transactions = list(
        Transaction.objects.filter(user=user).only("booked_at", "amount", "merchant", "category", "source").order_by(
            "-booked_at", "-created_at"
        )
    )
    latest_forecast = user.forecast_runs.first()

    total_spend = Decimal("0")
    category_totals: dict[str, Decimal] = {}
    source_totals: dict[str, Decimal] = {}
    daily_totals: dict[str, Decimal] = {}
    spend_transaction_count = 0

    for transaction in transactions:
        amount = _spend_amount(transaction.amount)
        if amount <= 0:
            continue

        spend_transaction_count += 1
        total_spend += amount

        category = transaction.category.strip() if transaction.category else "Uncategorized"
        category_totals[category] = category_totals.get(category, Decimal("0")) + amount

        source = transaction.get_source_display()
        source_totals[source] = source_totals.get(source, Decimal("0")) + amount

        order_key = transaction.booked_at.isoformat()
        daily_totals[order_key] = daily_totals.get(order_key, Decimal("0")) + amount

    average_transaction = total_spend / spend_transaction_count if spend_transaction_count else Decimal("0")
    top_categories = [
        {"name": name, "total": float(total.quantize(Decimal("0.01")))}
        for name, total in sorted(category_totals.items(), key=lambda item: item[1], reverse=True)[:6]
    ]
    source_breakdown = [
        {"name": name, "value": float(total.quantize(Decimal("0.01")))}
        for name, total in sorted(source_totals.items(), key=lambda item: item[1], reverse=True)
    ]
    spend_trend = [
        {
            "order": order_key,
            "label": f"{date.fromisoformat(order_key).strftime('%b')} {date.fromisoformat(order_key).day}",
            "total": float(total.quantize(Decimal("0.01"))),
        }
        for order_key, total in sorted(daily_totals.items())[-7:]
    ]

    insight_notes = []
    if transactions:
        latest_transaction = transactions[0]
        insight_notes.append(
            f"Latest imported transaction: {latest_transaction.amount} at {latest_transaction.merchant or 'Unknown merchant'} on {latest_transaction.booked_at}."
        )
    if top_categories:
        insight_notes.append(
            f"{top_categories[0]['name']} is the largest visible category at {top_categories[0]['total']:.2f}."
        )
    if latest_forecast and latest_forecast.metrics.get("recommended_daily_cap") is not None:
        insight_notes.append(
            f"Current daily cap is {latest_forecast.metrics['recommended_daily_cap']:.2f} for the active {latest_forecast.planning_period} plan."
        )
    latest_evaluation = latest_forecast.metrics.get("evaluation_metrics") if latest_forecast else None
    if latest_evaluation and latest_evaluation.get("status") == "ok":
        insight_notes.append(
            f"Latest holdout metrics: MAE {latest_evaluation['mae']:.2f}, RMSE {latest_evaluation['rmse']:.2f}, WAPE {latest_evaluation['wape'] * 100:.1f}%."
        )
    if not insight_notes:
        insight_notes.append("Import transaction history to unlock spend patterns and planning diagnostics.")

    return {
        "user": UserSerializer(user).data,
        "transaction_count": len(transactions),
        "latest_forecast": ForecastRunSerializer(latest_forecast).data if latest_forecast else None,
        "model_state": serialize_user_forecast_model(user),
        "metrics": {
            "total_spend": float(total_spend.quantize(Decimal("0.01"))),
            "average_transaction": float(average_transaction.quantize(Decimal("0.01"))),
            "recommended_daily_cap": latest_forecast.metrics.get("recommended_daily_cap") if latest_forecast else None,
            "evaluation_metrics": latest_forecast.metrics.get("evaluation_metrics") if latest_forecast else None,
            "horizon_days": latest_forecast.horizon_days if latest_forecast else None,
        },
        "top_categories": top_categories,
        "source_breakdown": source_breakdown,
        "spend_trend": spend_trend,
        "insight_notes": insight_notes,
    }


class RegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "user": UserSerializer(user).data}, status=status.HTTP_201_CREATED)


class LoginView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = authenticate(
            request=request,
            username=serializer.validated_data["username"],
            password=serializer.validated_data["password"],
        )
        if not user:
            return Response({"detail": "Invalid credentials."}, status=status.HTTP_400_BAD_REQUEST)
        token, _ = Token.objects.get_or_create(user=user)
        return Response({"token": token.key, "user": UserSerializer(user).data})


class LogoutView(APIView):
    def post(self, request):
        Token.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProfileView(APIView):
    def get(self, request):
        return Response(
            {
                "user": UserSerializer(request.user).data,
                "transaction_count": request.user.transactions.count(),
                "latest_forecast": ForecastRunSerializer(request.user.forecast_runs.first()).data
                if request.user.forecast_runs.exists()
                else None,
            }
        )


class OverviewView(APIView):
    def get(self, request):
        return Response(_build_overview_payload(request.user))


class TransactionListView(APIView):
    def get(self, request):
        queryset = _filter_transactions_queryset(request.user, request.query_params)
        page_size = _parse_positive_int(request.query_params.get("page_size"), default=20, maximum=100)
        page = _parse_positive_int(request.query_params.get("page"), default=1)
        total_count = queryset.count()
        total_pages = max(1, (total_count + page_size - 1) // page_size) if total_count else 1
        if page > total_pages:
            page = total_pages
        start = (page - 1) * page_size
        end = start + page_size
        results = queryset[start:end]

        return Response(
            {
                "count": total_count,
                "page": page,
                "page_size": page_size,
                "total_pages": total_pages,
                "results": TransactionSerializer(results, many=True).data,
            }
        )

    def delete(self, request):
        filter_params = request.query_params.copy()
        if isinstance(request.data, dict):
            for key in ("source", "category", "search", "date_from", "date_to"):
                value = request.data.get(key)
                if value not in (None, ""):
                    filter_params[key] = value

        queryset = _filter_transactions_queryset(request.user, filter_params)
        deleted_count, _ = queryset.delete()
        return Response({"deleted": deleted_count})


class UploadTransactionsView(APIView):
    def post(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            return Response({"detail": "Attach a CSV or JSON file under `file`."}, status=status.HTTP_400_BAD_REQUEST)
        file_name = str(upload.name or "")
        suffix = file_name.lower().rsplit(".", 1)[-1] if "." in file_name else ""
        if suffix not in {"csv", "json"}:
            return Response({"detail": "Unsupported file format. Upload CSV or JSON."}, status=status.HTTP_400_BAD_REQUEST)
        if upload.size > 5 * 1024 * 1024:
            return Response({"detail": "File is too large. Maximum upload size is 5 MB."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rows = parse_uploaded_transactions(upload.name, upload.read())
            processed = upsert_transactions(request.user, Transaction.Source.MANUAL_UPLOAD, rows)
        except BudgetPlannerError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"detail": f"Import failed: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        mark_user_model_for_retraining(request.user)
        return Response({"imported": processed})


class SyncBankView(APIView):
    def post(self, request):
        token = request.data.get("token")
        account_id = str(request.data.get("account_id", "")).strip()
        from_date = _parse_optional_date(request.data.get("from_date")) or date.today().replace(day=1)
        to_date = _parse_optional_date(request.data.get("to_date")) or date.today()

        if not token:
            return Response({"detail": "Bank token is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not account_id:
            return Response({"detail": "Select a Monobank card first."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rows = fetch_monobank_transactions(token, from_date, to_date, account_id)
            processed = upsert_transactions(request.user, Transaction.Source.MONOBANK, rows)
        except BudgetPlannerError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"detail": f"Bank sync failed: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        mark_user_model_for_retraining(request.user)
        return Response({"imported": processed, "bank": Transaction.Source.MONOBANK})


class MonobankAccountListView(APIView):
    def post(self, request):
        token = request.data.get("token")
        if not token:
            return Response({"detail": "Bank token is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            accounts = fetch_monobank_accounts(token)
        except BudgetPlannerError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"detail": f"Failed to load Monobank cards: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        return Response({"accounts": accounts})


class ForecastView(APIView):
    def post(self, request):
        try:
            remaining_balance = Decimal(str(request.data.get("remaining_balance")))
        except (InvalidOperation, TypeError):
            return Response({"detail": "remaining_balance must be numeric."}, status=status.HTTP_400_BAD_REQUEST)

        planning_period = request.data.get("planning_period", "week")
        payday = _parse_optional_date(request.data.get("payday"))
        horizon_days = resolve_horizon_days(planning_period, payday)

        try:
            projection, model_meta = load_or_train_projection(request.user, horizon_days)
        except ForecastModelError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        forecast = build_forecast_with_projection(
            request.user,
            remaining_balance,
            planning_period,
            payday,
            projection_override=projection,
            model_meta=model_meta,
        )
        return Response(ForecastRunSerializer(forecast).data)

    def get(self, request):
        runs = ForecastRun.objects.filter(user=request.user)[:10]
        return Response(ForecastRunSerializer(runs, many=True).data)


class AdvisorView(APIView):
    def post(self, request):
        question = str(request.data.get("question", "")).strip()
        if not question:
            return Response({"detail": "question is required."}, status=status.HTTP_400_BAD_REQUEST)

        forecast_id = request.data.get("forecast_id")
        forecast = (
            ForecastRun.objects.filter(id=forecast_id, user=request.user).first()
            if forecast_id
            else request.user.forecast_runs.first()
        )
        if forecast is None:
            try:
                remaining_balance = Decimal(str(request.data.get("remaining_balance")))
            except (InvalidOperation, TypeError):
                return Response(
                    {"detail": "Provide forecast_id or remaining_balance to generate advisor context."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            planning_period = request.data.get("planning_period", "week")
            payday = _parse_optional_date(request.data.get("payday"))
            horizon_days = resolve_horizon_days(planning_period, payday)
            try:
                projection, model_meta = load_or_train_projection(request.user, horizon_days)
            except ForecastModelError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

            forecast = build_forecast_with_projection(
                request.user,
                remaining_balance,
                planning_period,
                payday,
                projection_override=projection,
                model_meta=model_meta,
            )

        return Response(
            {
                "forecast_id": forecast.id,
                "answer": generate_advisor_reply(request.user, forecast, question),
                "summary": forecast.summary,
            }
        )


@api_view(["GET"])
@permission_classes([AllowAny])
def health_check(_request):
    return Response({"status": "ok"})
