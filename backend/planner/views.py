from datetime import date
from decimal import Decimal, InvalidOperation

from django.contrib.auth import authenticate
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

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
    build_advisor_reply,
    build_forecast,
    fetch_monobank_transactions,
    fetch_privatbank_transactions,
    parse_uploaded_transactions,
    upsert_transactions,
)


def _parse_optional_date(raw_value: str | None) -> date | None:
    if not raw_value:
        return None
    return date.fromisoformat(raw_value)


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


class TransactionListView(APIView):
    def get(self, request):
        queryset = Transaction.objects.filter(user=request.user)[:100]
        return Response(TransactionSerializer(queryset, many=True).data)


class UploadTransactionsView(APIView):
    def post(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            return Response({"detail": "Attach a CSV or JSON file under `file`."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rows = parse_uploaded_transactions(upload.name, upload.read())
            processed = upsert_transactions(request.user, Transaction.Source.MANUAL_UPLOAD, rows)
        except BudgetPlannerError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"detail": f"Import failed: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        return Response({"imported": processed})


class SyncBankView(APIView):
    def post(self, request):
        bank = str(request.data.get("bank", "")).lower()
        token = request.data.get("token")
        from_date = _parse_optional_date(request.data.get("from_date")) or date.today().replace(day=1)
        to_date = _parse_optional_date(request.data.get("to_date")) or date.today()

        if not token:
            return Response({"detail": "Bank token is required."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            if bank == "monobank":
                rows = fetch_monobank_transactions(token, from_date, to_date, request.data.get("account_id"))
                processed = upsert_transactions(request.user, Transaction.Source.MONOBANK, rows)
            elif bank == "privatbank":
                rows = fetch_privatbank_transactions(token, from_date, to_date, request.data.get("endpoint_url"))
                processed = upsert_transactions(request.user, Transaction.Source.PRIVATBANK, rows)
            else:
                return Response({"detail": "Unsupported bank. Use monobank or privatbank."}, status=status.HTTP_400_BAD_REQUEST)
        except BudgetPlannerError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as exc:
            return Response({"detail": f"Bank sync failed: {exc}"}, status=status.HTTP_400_BAD_REQUEST)

        return Response({"imported": processed, "bank": bank})


class ForecastView(APIView):
    def post(self, request):
        try:
            remaining_balance = Decimal(str(request.data.get("remaining_balance")))
        except (InvalidOperation, TypeError):
            return Response({"detail": "remaining_balance must be numeric."}, status=status.HTTP_400_BAD_REQUEST)

        planning_period = request.data.get("planning_period", "week")
        payday = _parse_optional_date(request.data.get("payday"))
        forecast = build_forecast(request.user, remaining_balance, planning_period, payday)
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
            forecast = build_forecast(request.user, remaining_balance, planning_period, payday)

        return Response(
            {
                "forecast_id": forecast.id,
                "answer": build_advisor_reply(forecast, question),
                "summary": forecast.summary,
            }
        )


@api_view(["GET"])
@permission_classes([AllowAny])
def health_check(_request):
    return Response({"status": "ok"})
