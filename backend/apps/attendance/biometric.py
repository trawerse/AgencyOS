"""Attendance machines: who may send, reading what they send, and turning punches into attendance.

The machine calls us. ``device_views.push`` speaks its protocol; the rules live here.
"""

import ipaddress
import logging
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from apps.accounts.models import User
from apps.core.models import FeatureFlag, Notification, SystemSetting
from apps.core.services import notify
from apps.rbac.services import company_wide_holders

from .models import AttendancePunch, AttendanceRecord, BiometricDevice, DeviceEnrolment
from .services import shift_for, workday_start

log = logging.getLogger(__name__)

FLAG = "integrations.biometric"
SETTING = "attendance.biometric"
DEFAULTS = {"min_gap_minutes": 30}
SERIAL = re.compile(r"^[A-Za-z0-9_-]{4,40}$")
USER_ID = re.compile(r"^[A-Za-z0-9_-]{1,24}$")
MAX_PENDING = 20  # anyone can claim a serial number, so strangers can only fill this many rows
ONLINE = timedelta(minutes=5)
CLOCK_TOLERANCE = timedelta(minutes=10)
RECENT = timedelta(minutes=15)  # scans that arrive later than this (machine was offline, resend) notify nobody


# ------------------------------------------------------------------ configuration
def is_on() -> bool:
    """Machines have no user, so any department, unit or person with the feature opens the endpoint."""
    f = FeatureFlag.objects.filter(key=FLAG).first()
    return bool(f and (f.enabled or f.departments.exists() or f.business_units.exists() or f.users.exists()))


def config() -> dict:
    row = SystemSetting.objects.filter(key=SETTING).first()
    return {**DEFAULTS, **(row.value if row and isinstance(row.value, dict) else {})}


def save_config(user, **values) -> dict:
    new = {**config(), **values}
    SystemSetting.objects.update_or_create(key=SETTING, defaults={
        "value": new, "updated_by": user, "description": "How punches from attendance machines are read"})
    return new


# ------------------------------------------------------------------ who may send
def ip_allowed(device: BiometricDevice, ip: str | None) -> bool:
    if not device.allowed_ips:
        return True
    try:
        addr = ipaddress.ip_address(ip or "")
        return any(addr in ipaddress.ip_network(n, strict=False) for n in device.allowed_ips)
    except ValueError:
        return False


def identify(serial: str, ip: str | None, *, announce: bool) -> BiometricDevice | None:
    """The approved machine with this serial number, or None. An unknown machine saying hello (``announce``) is
    listed for HR to approve; until then nothing it sends is accepted, so it keeps its punches and retries."""
    if not SERIAL.match(serial):
        return None
    now = timezone.now()
    device = BiometricDevice.objects.filter(serial_number=serial).first()
    if device is None:
        if announce and BiometricDevice.objects.filter(status=BiometricDevice.Status.PENDING).count() < MAX_PENDING:
            BiometricDevice.objects.get_or_create(serial_number=serial, defaults={
                "name": f"New device {serial[-6:]}", "last_seen_at": now, "last_ip": ip})
        return None
    if device.status == BiometricDevice.Status.BLOCKED:
        return None
    if not ip_allowed(device, ip):
        BiometricDevice.objects.filter(pk=device.pk).update(refused_at=now, refused_ip=ip)
        return None
    # Machines call every few seconds: don't write each time.
    if device.last_seen_at is None or device.last_ip != ip or now - device.last_seen_at > timedelta(seconds=30):
        BiometricDevice.objects.filter(pk=device.pk).update(last_seen_at=now, last_ip=ip)
    return device if device.status == BiometricDevice.Status.ACTIVE else None


def activate(device: BiometricDevice, user) -> None:
    device.status = BiometricDevice.Status.ACTIVE
    # Without a start date, a machine that has been in use would rewrite months of past attendance.
    device.import_from = device.import_from or timezone.localdate()
    device.updated_by = user
    device.save()


# ------------------------------------------------------------------ reading punches
@dataclass(frozen=True)
class Scan:
    device_user_id: str
    at: datetime
    state: str = ""
    verify: str = ""


def parse_attlog(body: str, utc_offset_minutes: int) -> tuple[list[Scan], int]:
    """``user id ⇥ YYYY-MM-DD HH:MM:SS ⇥ in/out key ⇥ verify mode ⇥ …`` per line → scans and unreadable lines."""
    scans, bad = [], 0
    for line in body.splitlines():
        if not line.strip():
            continue
        cols = [c.strip() for c in line.split("\t")]
        try:
            if not USER_ID.match(cols[0]):
                raise ValueError
            local = datetime.strptime(cols[1], "%Y-%m-%d %H:%M:%S")
            at = (local - timedelta(minutes=utc_offset_minutes)).replace(tzinfo=UTC)
        except (ValueError, IndexError, OverflowError):
            bad += 1
            continue
        scans.append(Scan(cols[0], at, *(c[:8] for c in (cols[2:4] + ["", ""])[:2])))
    return scans, bad


def work_date(user, at: datetime) -> date:
    """The working day a punch counts for. The day turns over halfway between the end of one shift and the start
    of the next, so leaving at 06:00 after a night shift (or at 00:30 after a late evening) closes the day before."""
    local = timezone.localtime(at)
    shift = shift_for(user)
    if shift is not None:
        start = shift.start_time.hour * 60 + shift.start_time.minute
        end = shift.end_time.hour * 60 + shift.end_time.minute
    else:
        hh, mm = (int(x) for x in settings.AGENCY["WORKDAY_START"].split(":"))
        start = hh * 60 + mm
        end = (start + 9 * 60) % 1440
    off_from = end if end <= start else end - 1440  # minutes relative to midnight of the starting day
    turnover = max(0, (off_from + start) // 2)
    return local.date() - timedelta(days=1) if local.hour * 60 + local.minute < turnover else local.date()


@transaction.atomic
def receive(device: BiometricDevice, body: str, stamp: str = "") -> int:
    """Store a batch and update attendance. Safe to repeat: machines resend whatever we didn't acknowledge."""
    device = BiometricDevice.objects.select_for_update().get(pk=device.pk)
    scans, bad = parse_attlog(body, device.utc_offset_minutes)
    if bad:
        log.warning("Attendance device %s sent %s unreadable line(s)", device.pk, bad)
    if device.import_from:
        scans = [s for s in scans if timezone.localtime(s.at).date() >= device.import_from]
    people = {e.device_user_id: e.user for e in DeviceEnrolment.objects.select_related("user").filter(
        device_user_id__in={s.device_user_id for s in scans})}
    now = timezone.now()
    limit = now + CLOCK_TOLERANCE
    rows = []
    for s in scans:
        user, day = people.get(s.device_user_id), None
        if s.at > limit:
            result = AttendancePunch.Result.BAD_CLOCK
        elif user is None:
            result = AttendancePunch.Result.UNMATCHED
        else:
            result, day = AttendancePunch.Result.APPLIED, work_date(user, s.at)
        rows.append(AttendancePunch(device=device, device_user_id=s.device_user_id, user=user, punched_at=s.at,
                                    work_date=day, state=s.state, verify_mode=s.verify, result=result))
    # Worked out before storing: a resent scan, or a number already reported today, must not alert again.
    fresh = _fresh(device, rows, now)
    unknown = _unreported(fresh, now)
    AttendancePunch.objects.bulk_create(rows, ignore_conflicts=True, batch_size=500)
    _apply({(r.user_id, r.work_date) for r in rows if r.work_date})
    _announce(device, fresh, unknown)
    if stamp.isdigit() and len(stamp) <= 20:
        BiometricDevice.objects.filter(pk=device.pk).update(attlog_stamp=stamp)
    return len(rows)


# ------------------------------------------------------------------ notifications
def _fresh(device: BiometricDevice, rows: list[AttendancePunch], now: datetime) -> list[AttendancePunch]:
    """Scans that are happening now and haven't been stored before."""
    recent = {(r.device_user_id, r.punched_at): r for r in rows
              if r.result != AttendancePunch.Result.BAD_CLOCK and r.punched_at >= now - RECENT}
    if not recent:
        return []
    known = set(AttendancePunch.objects.filter(device=device, punched_at__in={at for _, at in recent})
                .values_list("device_user_id", "punched_at"))
    return [r for key, r in recent.items() if key not in known]


def _unreported(fresh: list[AttendancePunch], now: datetime) -> list[str]:
    """Numbers without a person that HR hasn't been told about today."""
    numbers = {r.device_user_id for r in fresh if r.result == AttendancePunch.Result.UNMATCHED}
    if not numbers:
        return []
    midnight = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
    told = set(AttendancePunch.objects.filter(
        device_user_id__in=numbers, result=AttendancePunch.Result.UNMATCHED, punched_at__gte=midnight,
        received_at__lte=F("punched_at") + RECENT).values_list("device_user_id", flat=True))
    return sorted(numbers - told)


def _announce(device: BiometricDevice, fresh: list[AttendancePunch], unknown: list[str]) -> None:
    """Tell people about their own check-in and check-out, and HR about numbers nobody is linked to. Attendance
    matters more than the message: if this fails, the punches are still accepted."""
    try:
        with transaction.atomic():
            for r in fresh:
                if r.work_date:
                    _announce_own(device, r)
            if unknown:
                hr = company_wide_holders("attendance.edit")
                for number in unknown:
                    notify(hr, kind=Notification.Kind.ATTENDANCE, link="/settings/attendance",
                           title=f"Unknown number {number} scanned at {device.name}",
                           body="This number isn't linked to anyone, so its scans don't count yet. Link it to a "
                                "person in Settings → Attendance devices.")
    except Exception:  # noqa: BLE001 - logged, and never a reason to refuse punches
        log.exception("Couldn't send attendance notifications for device %s", device.pk)


def _announce_own(device: BiometricDevice, punch: AttendancePunch) -> None:
    rec = AttendanceRecord.objects.filter(user_id=punch.user_id, date=punch.work_date).first()
    if rec is None or rec.edited_by_id:
        return
    if rec.check_in == punch.punched_at:
        what, body = "in", f"Scanned at {device.name}."
    elif rec.check_out == punch.punched_at:
        what, body = "out", f"Scanned at {device.name}. Your last scan of the day counts as your check-out."
    else:
        return  # a repeat scan that changed nothing
    at = timezone.localtime(punch.punched_at).strftime("%I:%M %p").lstrip("0")
    notify(punch.user, kind=Notification.Kind.ATTENDANCE, link="/attendance", title=f"Checked {what} at {at}",
           body=body)


# ------------------------------------------------------------------ punches → attendance
def _apply(days: set[tuple[int, date]]) -> None:
    users = User.objects.in_bulk({u for u, _ in days})
    gap = timedelta(minutes=int(config()["min_gap_minutes"]))
    for user_id, day in sorted(days):
        apply_day(users[user_id], day, gap)


def apply_day(user, day: date, gap: timedelta) -> AttendanceRecord | None:
    """First punch in, last punch out, merged with any check-in made in the app. A day HR has corrected is left
    alone. On an in-and-out machine a punch within ``gap`` of arriving is a repeat scan, not leaving."""
    D = BiometricDevice.Direction
    punches = list(AttendancePunch.objects.filter(user=user, work_date=day, result=AttendancePunch.Result.APPLIED)
                   .values_list("punched_at", "device__direction"))
    rec = AttendanceRecord.objects.select_for_update().filter(user=user, date=day).first()
    if rec is not None and rec.edited_by_id:
        return rec
    arrivals = [t for t, d in punches if d != D.OUT] + ([rec.check_in] if rec and rec.check_in else [])
    if not arrivals:
        return rec  # only an exit scan: there is no arrival to record, HR sees it in the punch list
    check_in = min(arrivals)
    exits = [t for t, d in punches if (d == D.OUT and t > check_in) or (d == D.AUTO and t >= check_in + gap)]
    if rec and rec.check_out and rec.check_out > check_in:
        exits.append(rec.check_out)
    if rec is None:
        try:
            with transaction.atomic():
                rec = AttendanceRecord.objects.create(user=user, date=day, check_in=check_in,
                                                      source=AttendanceRecord.Source.DEVICE)
        except IntegrityError:  # checked in through the app at the same moment
            return apply_day(user, day, gap)
    rec.check_in, rec.check_out = check_in, max(exits, default=None)
    if rec.check_out and rec.worked_minutes < settings.AGENCY["HALF_DAY_MINUTES"]:
        rec.status = AttendanceRecord.Status.HALF_DAY
    elif check_in > workday_start(day, user):
        rec.status = AttendanceRecord.Status.LATE
    else:
        rec.status = AttendanceRecord.Status.PRESENT
    rec.save(update_fields=["check_in", "check_out", "status", "updated_at"])
    return rec


@transaction.atomic
def link_person(enrolment: DeviceEnrolment) -> int:
    """Count the punches already received for a number that has just been linked to someone."""
    rows = list(AttendancePunch.objects.select_for_update().filter(
        device_user_id=enrolment.device_user_id, result=AttendancePunch.Result.UNMATCHED))
    for r in rows:
        r.user, r.result = enrolment.user, AttendancePunch.Result.APPLIED
        r.work_date = work_date(enrolment.user, r.punched_at)
    AttendancePunch.objects.bulk_update(rows, ["user", "result", "work_date"], batch_size=500)
    _apply({(r.user_id, r.work_date) for r in rows})
    return len(rows)


@transaction.atomic
def unlink_person(enrolment: DeviceEnrolment, *, wrong_person: bool = False) -> int:
    """Stop counting a number for someone. Normally the past stays: the number may be passed on to a new joiner.
    ``wrong_person`` means the link was a mistake: its scans are taken off the person's attendance and wait for
    the right person, who gets them through ``link_person``."""
    number, user = enrolment.device_user_id, enrolment.user
    enrolment.delete()
    if not wrong_person:
        return 0
    list(BiometricDevice.objects.select_for_update().order_by("pk").values_list("pk", flat=True))  # no new scans now
    mine = AttendancePunch.objects.filter(device_user_id=number, user=user)
    taken: dict[date, set[datetime]] = {}
    rows = list(mine.filter(result=AttendancePunch.Result.APPLIED))
    for r in rows:
        taken.setdefault(r.work_date, set()).add(r.punched_at)
    mine.filter(result=AttendancePunch.Result.APPLIED).update(
        user=None, work_date=None, result=AttendancePunch.Result.UNMATCHED)
    mine.update(user=None)  # scans with a wrong clock never counted, but shouldn't carry the name either
    gap = timedelta(minutes=int(config()["min_gap_minutes"]))
    for day, times in sorted(taken.items()):
        _take_back(user, day, times, gap)
    return len(rows)


def _take_back(user, day: date, times: set[datetime], gap: timedelta) -> None:
    """Work a day out again without the scans at ``times``. Days HR has corrected are left alone."""
    rec = AttendanceRecord.objects.select_for_update().filter(user=user, date=day).first()
    if rec is None or rec.edited_by_id:
        return
    if rec.check_out in times:
        rec.check_out = None
    # Someone who checked in with the app was there, even if a scan had moved the time: keep that check-in.
    if rec.check_in in times and rec.source == AttendanceRecord.Source.DEVICE:
        rec.check_in = None
    rec.save(update_fields=["check_in", "check_out", "updated_at"])
    rec = apply_day(user, day, gap)
    if rec.check_in is None and rec.check_out is None:
        rec.delete()
