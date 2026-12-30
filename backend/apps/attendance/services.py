from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.db.models import Sum
from django.utils import timezone

from .models import AttendanceRecord, LeaveRequest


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


# ------------------------------------------------------------------ attendance rules
RULES = "attendance.rules"
RULE_DEFAULTS = {
    "starts_on": None,  # days before this keep the shift's own rules; None = switched off
    "in_by": "09:30", "out_by": "18:00", "out_by_female": "17:30",
    "late": "HALF_DAY",  # or LATE: mark only
    "late_half_after": 30,  # minutes late that are only marked; later than that is what "late" says
    "half_day_by": "14:00",  # first scan later than this = absent
    "early": "HALF_DAY",  # or ABSENT, NONE
    "half_day_min": 240,  # leaving early with less than this many minutes worked = absent
    "no_punch_out": "ABSENT",  # or HALF_DAY, NONE
    "overtime_after": 30,  # minutes past the end before any of it counts
}


def rules() -> dict:
    from apps.core.models import SystemSetting

    row = SystemSetting.objects.filter(key=RULES).first()
    return {**RULE_DEFAULTS, **(row.value if row and isinstance(row.value, dict) else {})}


def save_rules(user, new: dict) -> dict:
    from apps.core.models import SystemSetting

    SystemSetting.objects.update_or_create(key=RULES, defaults={
        "value": new, "updated_by": user, "description": "Late, early, missing punch-out and overtime"})
    return new


def rules_apply(r: dict, day: date) -> bool:
    return bool(r["starts_on"]) and day >= date.fromisoformat(r["starts_on"])


def _shift_minutes(shift) -> tuple[int, int]:
    if shift is not None:
        return (shift.start_time.hour * 60 + shift.start_time.minute, shift.end_time.hour * 60 + shift.end_time.minute)
    hh, mm = (int(x) for x in settings.AGENCY["WORKDAY_START"].split(":"))
    return hh * 60 + mm, (hh * 60 + mm + 9 * 60) % 1440


def turnover(shift) -> int:
    """Minutes past midnight at which the previous working day ends: halfway between one shift and the next."""
    start, end = _shift_minutes(shift)
    return max(0, ((end if end <= start else end - 1440) + start) // 2)


def _clock(v: str) -> int:
    return int(v[:2]) * 60 + int(v[3:])


def half_day_window(r: dict) -> int:
    """Minutes after the latest on-time check-in at which even a half day is lost. The same length on every shift."""
    return _clock(r["half_day_by"]) - _clock(r["in_by"])


def _at(day: date, minutes: int) -> datetime:
    return timezone.make_aware(datetime.combine(day, datetime.min.time()) + timedelta(minutes=minutes))


def day_hours(user, day: date, shift, r: dict) -> tuple[datetime, datetime]:
    """(latest check-in that is on time, end of the working day). The rules' times are for the default shift;
    people on another shift keep that shift's own hours."""
    start, end = _shift_minutes(shift)
    late_after = workday_start(day, user)
    if rules_apply(r, day) and (shift is None or shift.is_default):
        from apps.hr.models import EmployeeProfile

        gender = EmployeeProfile.objects.filter(user=user).values_list("gender", flat=True).first() or ""
        start = _clock(r["in_by"])
        end = _clock(r["out_by_female"] if gender.lower() == "female" else r["out_by"])
        late_after = _at(day, start)
    return late_after, _at(day, end if end > start else end + 1440)


def _ruled_status(r: dict, late: int, early: bool, worked: int):
    """Status under the rules. ``late`` is in minutes; ``early`` is only true once the day's end has passed."""
    S = AttendanceRecord.Status
    if late > half_day_window(r):
        return S.ABSENT  # too late even for the afternoon half
    half = r["late"] == "HALF_DAY" and late > r["late_half_after"]
    if early:
        if worked < r["half_day_min"] or r["early"] == "ABSENT" or (half and r["early"] != "NONE"):
            return S.ABSENT  # a half day for coming late is only earned by staying to the end
        if r["early"] == "HALF_DAY":
            return S.HALF_DAY
    return S.HALF_DAY if half else S.LATE if late else S.PRESENT


def judge(rec: AttendanceRecord, r: dict | None = None, *, keep_status: bool = False) -> None:
    """Work out status, lateness and overtime from the day's times (not saved).

    With one machine for both directions the last scan so far may only be someone going to lunch, so under the
    rules leaving early is not decided until the person's finishing time has passed."""
    if rec.check_in is None:
        rec.late_minutes = rec.early_minutes = rec.overtime_minutes = 0
        return
    r = r or rules()
    on, shift, S = rules_apply(r, rec.date), shift_for(rec.user), AttendanceRecord.Status
    late_after, ends = day_hours(rec.user, rec.date, shift, r)
    # Under the rules 09:30:40 still counts as 09:30, which is what the person sees on the machine.
    arrived = rec.check_in.replace(second=0, microsecond=0) if on else rec.check_in
    left = rec.check_out.replace(second=0, microsecond=0) if rec.check_out else None

    def minutes(delta: timedelta) -> int:
        return min(max(0, int(delta.total_seconds() // 60)), 32767)

    late = arrived > late_after
    early = left is not None and left < ends and (not on or timezone.now() >= ends)
    over = minutes(left - ends) if left else 0
    rec.late_minutes = minutes(arrived - late_after)
    rec.early_minutes = minutes(ends - left) if early else 0
    rec.overtime_minutes = over if over >= r["overtime_after"] else 0
    if on and shift is not None and rec.date.weekday() in (shift.weekly_offs or []):
        # Coming in on a day off is never held against anyone.
        rec.late_minutes = rec.early_minutes = 0
        status = S.PRESENT
    elif on:
        status = _ruled_status(r, rec.late_minutes, early, rec.worked_minutes)
        if left is None and status != S.ABSENT and r["no_punch_out"] != "NONE" and (
                timezone.now() >= _at(rec.date + timedelta(days=1), turnover(shift))):
            status = S(r["no_punch_out"])
    else:
        status = S.LATE if late else S.PRESENT
        if left and rec.worked_minutes < settings.AGENCY["HALF_DAY_MINUTES"]:
            status = S.HALF_DAY
    if not keep_status:
        rec.status = status


JUDGED = ["status", "late_minutes", "early_minutes", "overtime_minutes"]


def rejudge(qs) -> int:
    """Work out existing days again, from the day the rules start. Days HR has corrected are left alone."""
    r, n = rules(), 0
    if not r["starts_on"]:
        return 0
    for rec in qs.filter(date__gte=r["starts_on"], check_in__isnull=False, edited_by=None).select_related("user"):
        before = [getattr(rec, f) for f in JUDGED]
        judge(rec, r)
        if before != [getattr(rec, f) for f in JUDGED]:
            rec.save(update_fields=[*JUDGED, "updated_at"])
            n += 1
    return n
