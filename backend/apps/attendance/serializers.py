from rest_framework import serializers

from apps.accounts.serializers import UserMiniSerializer

from .models import AttendanceRecord, LeaveRequest
from .services import RULE_DEFAULTS, can_review_leave


class AttendanceSerializer(serializers.ModelSerializer):
    user = UserMiniSerializer(read_only=True)
    worked_minutes = serializers.IntegerField(read_only=True)
    edited_by = UserMiniSerializer(read_only=True)

    class Meta:
        model = AttendanceRecord
        fields = ["id", "user", "date", "check_in", "check_out", "status", "mode", "source", "note", "worked_minutes",
                  "late_minutes", "early_minutes", "overtime_minutes", "edited_by", "updated_at"]
        read_only_fields = ["date", "source", "late_minutes", "early_minutes", "overtime_minutes"]

    def validate(self, attrs):
        ci = attrs.get("check_in", getattr(self.instance, "check_in", None))
        co = attrs.get("check_out", getattr(self.instance, "check_out", None))
        if ci and co and co <= ci:
            raise serializers.ValidationError({"check_out": "Check-out must be after check-in."})
        return attrs


class AttendanceRulesSerializer(serializers.Serializer):
    TIME = r"^([01]\d|2[0-3]):[0-5]\d$"

    starts_on = serializers.DateField(allow_null=True)
    in_by = serializers.RegexField(TIME)
    out_by = serializers.RegexField(TIME)
    out_by_female = serializers.RegexField(TIME)
    late = serializers.ChoiceField(["HALF_DAY", "LATE"])
    late_half_after = serializers.IntegerField(min_value=0, max_value=240, default=RULE_DEFAULTS["late_half_after"])
    half_day_by = serializers.RegexField(TIME, default=RULE_DEFAULTS["half_day_by"])
    early = serializers.ChoiceField(["HALF_DAY", "ABSENT", "NONE"])
    half_day_min = serializers.IntegerField(min_value=0, max_value=720, default=RULE_DEFAULTS["half_day_min"])
    no_punch_out = serializers.ChoiceField(["ABSENT", "HALF_DAY", "NONE"])
    overtime_after = serializers.IntegerField(min_value=0, max_value=480)

    def validate(self, attrs):
        for f in ("out_by", "out_by_female"):
            if attrs[f] <= attrs["in_by"]:
                raise serializers.ValidationError({f: "Must be later than the check-in time."})
            if attrs["half_day_by"] >= attrs[f]:
                raise serializers.ValidationError({"half_day_by": "Must be earlier than the check-out times."})
        h, m = map(int, attrs["in_by"].split(":"))
        if attrs["half_day_by"] <= "%02d:%02d" % divmod(h * 60 + m + attrs["late_half_after"], 60):
            raise serializers.ValidationError({"half_day_by": "Must be later than the time a late arrival becomes a half day."})
        attrs["starts_on"] = attrs["starts_on"].isoformat() if attrs["starts_on"] else None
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
