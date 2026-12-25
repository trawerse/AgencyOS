from rest_framework import serializers

from apps.accounts.serializers import UserMiniSerializer

from .models import AttendanceRecord, LeaveRequest
from .services import can_review_leave


class AttendanceSerializer(serializers.ModelSerializer):
    user = UserMiniSerializer(read_only=True)
    worked_minutes = serializers.IntegerField(read_only=True)
    edited_by = UserMiniSerializer(read_only=True)

    class Meta:
        model = AttendanceRecord
        fields = ["id", "user", "date", "check_in", "check_out", "status", "mode", "source", "note", "worked_minutes",
                  "edited_by", "updated_at"]
        read_only_fields = ["date", "source"]

    def validate(self, attrs):
        ci = attrs.get("check_in", getattr(self.instance, "check_in", None))
        co = attrs.get("check_out", getattr(self.instance, "check_out", None))
        if ci and co and co <= ci:
            raise serializers.ValidationError({"check_out": "Check-out must be after check-in."})
        return attrs


class LeaveRequestSerializer(serializers.ModelSerializer):
    user = UserMiniSerializer(read_only=True)
    reviewer = UserMiniSerializer(read_only=True)
    can_review = serializers.SerializerMethodField()
    can_cancel = serializers.SerializerMethodField()

    class Meta:
        model = LeaveRequest
        fields = ["id", "user", "leave_type", "start_date", "end_date", "half_day", "days", "reason", "status",
                  "reviewer", "reviewed_at", "review_note", "can_review", "can_cancel", "created_at"]
        read_only_fields = ["days", "status", "reviewed_at", "review_note"]

    def get_can_review(self, obj):
        return obj.status == LeaveRequest.Status.PENDING and can_review_leave(self.context["request"].user, obj)

    def get_can_cancel(self, obj):
        from django.utils import timezone
        user = self.context["request"].user
        return obj.user_id == user.pk and (
            obj.status == LeaveRequest.Status.PENDING
            or (obj.status == LeaveRequest.Status.APPROVED and obj.start_date > timezone.localdate())
        )

    def validate_reason(self, v):
        if len(v.strip()) < 3:
            raise serializers.ValidationError("Add a short reason.")
        return v.strip()

    def validate(self, attrs):
        if attrs["end_date"] < attrs["start_date"]:
            raise serializers.ValidationError({"end_date": "End date can't be before the start date."})
        if attrs.get("half_day") and attrs["end_date"] != attrs["start_date"]:
            raise serializers.ValidationError({"half_day": "Half-day leave must be a single day."})
        return attrs
