from django.urls import path

from .views import (
    AdvisorView,
    ForecastView,
    LoginView,
    LogoutView,
    OverviewView,
    ProfileView,
    RegisterView,
    MonobankAccountListView,
    SyncBankView,
    TransactionListView,
    UploadTransactionsView,
    health_check,
)


urlpatterns = [
    path("health/", health_check, name="health"),
    path("auth/register/", RegisterView.as_view(), name="register"),
    path("auth/login/", LoginView.as_view(), name="login"),
    path("auth/logout/", LogoutView.as_view(), name="logout"),
    path("overview/", OverviewView.as_view(), name="overview"),
    path("profile/", ProfileView.as_view(), name="profile"),
    path("transactions/", TransactionListView.as_view(), name="transactions"),
    path("transactions/upload/", UploadTransactionsView.as_view(), name="transactions-upload"),
    path("transactions/monobank/accounts/", MonobankAccountListView.as_view(), name="transactions-monobank-accounts"),
    path("transactions/sync-bank/", SyncBankView.as_view(), name="transactions-sync-bank"),
    path("forecast/", ForecastView.as_view(), name="forecast"),
    path("advisor/", AdvisorView.as_view(), name="advisor"),
]
