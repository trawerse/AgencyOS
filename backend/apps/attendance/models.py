from django.conf import settings
from django.db import models

from apps.core.base import AuditedModel, TimeStampedModel
from apps.rbac.scoping import ScopedQuerySet, ScopeSpec


class AttendanceRecord(models.Model):
    class Status(models.TextChoices):
        PRESENT = "PRESENT", "Present"
        LATE = "LATE", "Late"
        HALF_DAY = "HALF_DAY", "Half day"
        ABSENT = "ABSENT", "Absent"
        ON_LEAVE = "ON_LEAVE", "On leave"

    class Mode(models.TextChoices):
        OFFICE = "OFFICE", "Office"
        REMOTE = "REMOTE", "Remote"

    class Source(models.TextChoices):
        WEB = "WEB", "App"
        DEVICE = "DEVICE", "Biometric device"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="attendance")
    date = models.DateField(db_index=True)
    check_in = models.DateTimeField(null=True, blank=True)
    check_out = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PRESENT)
    mode = models.CharField(max_length=8, choices=Mode.choices, default=Mode.OFFICE)
    source = models.CharField(max_length=8, choices=Source.choices, default=Source.WEB,
                              help_text="Where the day's first check-in came from")
    late_minutes = models.PositiveSmallIntegerField(default=0)
    early_minutes = models.PositiveSmallIntegerField(default=0, help_text="Left this long before the end of the day")
    overtime_minutes = models.PositiveSmallIntegerField(default=0)
    note = models.CharField(max_length=255, blank=True)
    edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ScopedQuerySet.as_manager()
    scope_spec = ScopeSpec(module="attendance", owners={"*": ("user",)}, department="user__department",
                           business_unit="user__business_unit", team="user__team")

    class Meta:
        ordering = ["-date"]
        constraints = [models.UniqueConstraint(fields=["user", "date"], name="uniq_attendance_day")]

    @property
    def worked_minutes(self) -> int:
        if self.check_in and self.check_out:
            return max(0, int((self.check_out - self.check_in).total_seconds() // 60))
        return 0


class LeaveRequest(models.Model):
    class Type(models.TextChoices):
        ANNUAL = "ANNUAL", "Annual"
        SICK = "SICK", "Sick"
        CASUAL = "CASUAL", "Casual"
        UNPAID = "UNPAID", "Unpaid"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"
        CANCELLED = "CANCELLED", "Cancelled"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="leave_requests")
    leave_type = models.CharField(max_length=8, choices=Type.choices)
    start_date = models.DateField()
    end_date = models.DateField()
    half_day = models.BooleanField(default=False)
    days = models.DecimalField(max_digits=5, decimal_places=1)
    reason = models.TextField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING, db_index=True)
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="reviewed_leaves"
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ScopedQuerySet.as_manager()
    scope_spec = ScopeSpec(module="leave", owners={"*": ("user",)}, department="user__department",
                           business_unit="user__business_unit", team="user__team")

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(condition=models.Q(end_date__gte=models.F("start_date")), name="leave_dates_ordered")
        ]


class BiometricDevice(AuditedModel):
    """An eSSL/ZKTeco attendance machine that pushes punches to ``/iclock/`` (docs/BIOMETRIC.md).

    The protocol has no password: a machine only states its serial number. So a machine is trusted only once HR
    has approved it, and optionally only from known network addresses."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Waiting for approval"
        ACTIVE = "ACTIVE", "Active"
        BLOCKED = "BLOCKED", "Blocked"

    class Direction(models.TextChoices):
        AUTO = "AUTO", "In and out"
        IN = "IN", "Entry only"
        OUT = "OUT", "Exit only"

    name = models.CharField(max_length=80)
    serial_number = models.CharField(max_length=40, unique=True)
    location = models.CharField(max_length=120, blank=True)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.PENDING, db_index=True)
    direction = models.CharField(max_length=4, choices=Direction.choices, default=Direction.AUTO)
    utc_offset_minutes = models.SmallIntegerField(default=330, help_text="The machine's clock, in minutes ahead of UTC")
    allowed_ips = models.JSONField(default=list, blank=True, help_text="Addresses or CIDR ranges; empty = any")
    import_from = models.DateField(null=True, blank=True, help_text="Older punches in the machine's memory are skipped")
    attlog_stamp = models.CharField(max_length=20, default="0", help_text="Position the machine resumes sending from")
    last_seen_at = models.DateTimeField(null=True, blank=True)
    last_ip = models.GenericIPAddressField(null=True, blank=True)
    refused_at = models.DateTimeField(null=True, blank=True, help_text="Last contact from an address not allowed")
    refused_ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self) -> str:
        return self.name


class DeviceEnrolment(TimeStampedModel):
    """Which person a user number on the machines belongs to. Numbers are shared by all machines."""

    device_user_id = models.CharField(max_length=24, unique=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="device_enrolments")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")

    class Meta:
        ordering = ["user__first_name", "user__last_name", "device_user_id"]


class AttendancePunch(models.Model):
    """One scan exactly as the machine reported it. Attendance records are worked out from these."""

    class Result(models.TextChoices):
        APPLIED = "APPLIED", "Counted"
        UNMATCHED = "UNMATCHED", "No person linked"
        BAD_CLOCK = "BAD_CLOCK", "Machine clock is ahead"

    device = models.ForeignKey(BiometricDevice, on_delete=models.PROTECT, related_name="punches")
    device_user_id = models.CharField(max_length=24)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE,
                             related_name="punches")
    punched_at = models.DateTimeField(db_index=True)
    work_date = models.DateField(null=True, blank=True, help_text="Working day it counts for (night shifts differ)")
    state = models.CharField(max_length=8, blank=True, help_text="In/out key pressed on the machine, as sent")
    verify_mode = models.CharField(max_length=8, blank=True, help_text="Finger, face, card…, as sent")
    result = models.CharField(max_length=10, choices=Result.choices)
    received_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-punched_at", "-id"]
        constraints = [models.UniqueConstraint(fields=["device", "device_user_id", "punched_at"], name="uniq_punch")]
        indexes = [models.Index(fields=["user", "work_date"]), models.Index(fields=["result", "device_user_id"])]
