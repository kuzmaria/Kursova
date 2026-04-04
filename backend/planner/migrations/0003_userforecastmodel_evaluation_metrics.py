from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("planner", "0002_userforecastmodel"),
    ]

    operations = [
        migrations.AddField(
            model_name="userforecastmodel",
            name="evaluation_metrics",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
