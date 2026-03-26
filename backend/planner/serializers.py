from django.contrib.auth.models import User
from rest_framework import serializers

from .models import ForecastRun, Transaction


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ("id", "username", "email", "first_name", "last_name")


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, min_length=8)

    class Meta:
        model = User
        fields = ("username", "email", "password", "first_name", "last_name")

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField(write_only=True)


class TransactionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Transaction
        fields = (
            "id",
            "source",
            "external_id",
            "booked_at",
            "amount",
            "merchant",
            "category",
            "notes",
            "raw_payload",
        )


class ForecastRunSerializer(serializers.ModelSerializer):
    class Meta:
        model = ForecastRun
        fields = (
            "id",
            "planning_period",
            "horizon_days",
            "remaining_balance",
            "payday",
            "summary",
            "forecast_table",
            "metrics",
            "created_at",
        )
