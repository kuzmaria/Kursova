from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="ForecastRun",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("planning_period", models.CharField(max_length=16)),
                ("horizon_days", models.PositiveIntegerField()),
                ("remaining_balance", models.DecimalField(decimal_places=2, max_digits=12)),
                ("payday", models.DateField(blank=True, null=True)),
                ("summary", models.TextField()),
                ("forecast_table", models.JSONField(blank=True, default=list)),
                ("metrics", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="forecast_runs",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={"ordering": ["-created_at"]},
        ),
        migrations.CreateModel(
            name="Transaction",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                (
                    "source",
                    models.CharField(
                        choices=[
                            ("manual_upload", "Manual Upload"),
                            ("monobank", "Monobank"),
                            ("privatbank", "PrivatBank"),
                        ],
                        max_length=32,
                    ),
                ),
                ("external_id", models.CharField(blank=True, max_length=128)),
                ("booked_at", models.DateField()),
                ("amount", models.DecimalField(decimal_places=2, max_digits=12)),
                ("merchant", models.CharField(max_length=255)),
                ("category", models.CharField(max_length=80)),
                ("notes", models.TextField(blank=True)),
                ("raw_payload", models.JSONField(blank=True, default=dict)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "user",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="transactions",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={"ordering": ["-booked_at", "-created_at"]},
        ),
        migrations.AddConstraint(
            model_name="transaction",
            constraint=models.UniqueConstraint(
                condition=models.Q(("external_id", ""), _negated=True),
                fields=("user", "source", "external_id"),
                name="unique_transaction_external_id_per_user_source",
            ),
        ),
    ]
