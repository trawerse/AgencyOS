from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.db.models import Sum
from django.utils import timezone

from .models import LeaveRequest


def shift_for(user):
    """The person's shift, else the default one, else None."""
    from apps.hr.models import EmployeeProfile, Shift

    shift_id = EmployeeProfile.objects.filter(user=user).values_list("shift", flat=True).first()
    return (Shift.objects.filter(pk=shift_id, is_active=True).first() if shift_id
            else Shift.objects.filter(is_default=True, is_active=True).first())


def workday_start(day: date, user=None) -> datetime:
    """When the person's working day starts; checking in after it is late. The person's shift (HR) sets it,
    including its grace minutes; without one, the company default ``WORKDAY_START``."""
    shift = shift_for(user) if user is not None else None
    if shift is not None:
        return timezone.make_aware(datetime.combine(day, shift.start_time)) + timedelta(minutes=shift.grace_minutes)
    hh, mm = (int(x) for x in settings.AGENCY["WORKDAY_START"].split(":"))
    return timezone.make_aware(datetime.combine(day, time(hh, mm)))


def business_days(start: date, end: date) -> int:
    n, d = 0, start
    while d <= end:
        if d.weekday() < 5:
            n += 1
        d += timedelta(days=1)
    return n


def leave_balance(user, year: int | None = None) -> list[dict]:
    year = year or timezone.localdate().year
    rows = []
    base = LeaveRequest.objects.filter(user=user, start_date__year=year)
    for leave_type, label in LeaveRequest.Type.choices:
        allowance = settings.AGENCY["LEAVE_ALLOWANCE"].get(leave_type, 0)
        used = base.filter(leave_type=leave_type, status=LeaveRequest.Status.APPROVED).aggregate(s=Sum("days"))["s"]
        pending = base.filter(leave_type=leave_type, status=LeaveRequest.Status.PENDING).aggregate(s=Sum("days"))["s"]
        used, pending = float(used or 0), float(pending or 0)
        rows.append({
            "type": leave_type, "label": label, "allowance": allowance, "used": used, "pending": pending,
            "remaining": None if leave_type == LeaveRequest.Type.UNPAID else max(0.0, allowance - used - pending),
        })
    return rows


def can_review_leave(reviewer, request: LeaveRequest) -> bool:
    from apps.rbac.engine import access_for

    return reviewer.pk != request.user_id and access_for(reviewer).can("approve", request)


def requested_days(start: date, end: date, half_day: bool) -> Decimal:
    return Decimal("0.5") if half_day else Decimal(business_days(start, end))
