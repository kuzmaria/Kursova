from django.conf import settings
from django.db import models


class Transaction(models.Model):
    class Source(models.TextChoices):
        MANUAL_UPLOAD = "manual_upload", "Manual Upload"
        MONOBANK = "monobank", "Monobank"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="transactions")
    source = models.CharField(max_length=32, choices=Source.choices)
    external_id = models.CharField(max_length=128, blank=True)
    booked_at = models.DateField()
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    merchant = models.CharField(max_length=255)
    category = models.CharField(max_length=80)
    notes = models.TextField(blank=True)
    raw_payload = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-booked_at", "-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "source", "external_id"],
                condition=~models.Q(external_id=""),
                name="unique_transaction_external_id_per_user_source",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user} {self.category} {self.amount}"


class ForecastRun(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="forecast_runs")
    planning_period = models.CharField(max_length=16)
    horizon_days = models.PositiveIntegerField()
    remaining_balance = models.DecimalField(max_digits=12, decimal_places=2)
    payday = models.DateField(null=True, blank=True)
    summary = models.TextField()
    forecast_table = models.JSONField(default=list, blank=True)
    metrics = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.user} {self.planning_period} {self.remaining_balance}"


class UserForecastModel(models.Model):
    class PlanningPeriod(models.TextChoices):
        WEEK = "week", "Week"
        MONTH = "month", "Month"

    class Status(models.TextChoices):
        UNINITIALIZED = "uninitialized", "Uninitialized"
        PENDING = "pending", "Pending"
        TRAINING = "training", "Training"
        READY = "ready", "Ready"
        FAILED = "failed", "Failed"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="forecast_models")
    planning_period = models.CharField(max_length=16, choices=PlanningPeriod.choices, default=PlanningPeriod.WEEK)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.UNINITIALIZED)
    algorithm = models.CharField(max_length=64, default="xgboost_v1")
    artifact_path = models.CharField(max_length=255, blank=True)
    data_signature = models.CharField(max_length=255, blank=True)
    evaluation_metrics = models.JSONField(default=dict, blank=True)
    trained_at = models.DateTimeField(null=True, blank=True)
    training_started_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "planning_period"],
                name="unique_forecast_model_per_user_period",
            )
        ]

    def __str__(self) -> str:
        return f"{self.user} {self.planning_period} {self.status}"
