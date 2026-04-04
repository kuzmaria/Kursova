from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("planner", "0003_userforecastmodel_evaluation_metrics"),
    ]

    operations = [
        migrations.AlterField(
            model_name="userforecastmodel",
            name="algorithm",
            field=models.CharField(default="xgboost_v1", max_length=64),
        ),
    ]
