from datetime import date, timedelta

from celery import shared_task
from django.utils import timezone


@shared_task
def close_days():
    """Hourly: decide who left early once their finishing time has passed, and apply the missing punch-out rule to
    days that have ended, telling the person. A punch-out that arrives later (the machine was offline) works the
    day out again."""
    from apps.core.models import Notification
    from apps.core.services import notify

    from .models import AttendanceRecord
    from .services import JUDGED, judge, rules

    r, n = rules(), 0
    if not r["starts_on"]:
        return 0
    recent = max(timezone.localdate() - timedelta(days=2), date.fromisoformat(r["starts_on"]))
    for rec in AttendanceRecord.objects.filter(date__gte=recent, check_in__isnull=False, check_out__isnull=False,
                                               edited_by=None).select_related("user"):
        before = [getattr(rec, f) for f in JUDGED]
        judge(rec, r)
        if before != [getattr(rec, f) for f in JUDGED]:
            rec.save(update_fields=[*JUDGED, "updated_at"])
    if r["no_punch_out"] == "NONE":
        return 0
    for rec in AttendanceRecord.objects.filter(
            date__gte=r["starts_on"], check_in__isnull=False, check_out=None, edited_by=None).exclude(
            status=r["no_punch_out"]).select_related("user"):
        before = rec.status
        judge(rec, r)
        if rec.status == before:
            continue  # still at work, or a day off
        rec.save(update_fields=[*JUDGED, "updated_at"])
        notify(rec.user, kind=Notification.Kind.ATTENDANCE, link="/attendance",
               title=f"No punch-out on {rec.date:%d %b}: marked {rec.get_status_display().lower()}",
               body="If that's wrong, ask HR to correct it.")
        n += 1
    return n
