from django.contrib import admin

from .models import ForecastRun, Transaction


@admin.register(Transaction)
class TransactionAdmin(admin.ModelAdmin):
    list_display = ("user", "booked_at", "category", "merchant", "amount", "source")
    search_fields = ("user__username", "merchant", "category", "external_id")
    list_filter = ("source", "category", "booked_at")


@admin.register(ForecastRun)
class ForecastRunAdmin(admin.ModelAdmin):
    list_display = ("user", "planning_period", "remaining_balance", "horizon_days", "created_at")
    search_fields = ("user__username",)
    list_filter = ("planning_period", "created_at")
