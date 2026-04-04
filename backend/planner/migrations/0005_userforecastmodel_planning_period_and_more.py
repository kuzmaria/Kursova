from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("planner", "0004_alter_userforecastmodel_algorithm"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AddField(
            model_name="userforecastmodel",
            name="planning_period",
            field=models.CharField(
                choices=[("week", "Week"), ("month", "Month")],
                default="week",
                max_length=16,
            ),
        ),
        migrations.AlterField(
            model_name="userforecastmodel",
            name="user",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="forecast_models",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddConstraint(
            model_name="userforecastmodel",
            constraint=models.UniqueConstraint(
                fields=("user", "planning_period"),
                name="unique_forecast_model_per_user_period",
            ),
        ),
    ]
