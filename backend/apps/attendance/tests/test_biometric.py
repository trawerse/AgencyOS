"""Attendance machines: who may push, what is stored, and how punches become attendance."""

from datetime import date, datetime, time, timedelta
from unittest import mock

from django.test import Client
from django.utils import timezone

from apps.accounts.models import User
from apps.attendance import biometric
from apps.attendance.models import AttendancePunch, AttendanceRecord, BiometricDevice, DeviceEnrolment
from apps.core.models import ActivityLog, FeatureFlag, Notification
from apps.hr.models import EmployeeProfile, Shift
from apps.projects.tests.fixtures import ITFixture
from apps.rbac.models import Role, UserRole

DAY = date(2026, 6, 1)  # a Monday
SN = "CEXJ230260001"


def at(hhmm: str, day: date = DAY) -> datetime:
    return timezone.make_aware(datetime.combine(day, time.fromisoformat(hhmm)))


class BiometricFixture(ITFixture):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        FeatureFlag.objects.update_or_create(key=biometric.FLAG, defaults={"name": "Devices", "enabled": True})
        cls.hr = User.objects.create_user(email="hr@bio.dev", password="x", first_name="Hema")
        UserRole.objects.create(user=cls.hr, role=Role.objects.get(code="hr_executive"))
        Shift.objects.update(is_default=False)
        cls.shift = Shift.objects.create(name="Bio day", start_time=time(9, 30), end_time=time(18, 30),
                                         grace_minutes=10, is_default=True)
        cls.device = BiometricDevice.objects.create(name="Front door", serial_number=SN, import_from=date(2026, 5, 1),
                                                    status="ACTIVE")
        DeviceEnrolment.objects.create(device_user_id="7", user=cls.dev1)

    def setUp(self):
        self.machine = Client(enforce_csrf_checks=True)

    def punch(self, *rows, sn=SN, stamp="100", status=200, **extra):
        body = "".join(f"{pin}\t{when}\t0\t1\t0\t0\n" for pin, when in rows)
        r = self.machine.post(f"/iclock/cdata?SN={sn}&table=ATTLOG&Stamp={stamp}", body, content_type="text/plain",
                              **extra)
        self.assertEqual(r.status_code, status, r.content)
        return r

    def record(self, day=DAY, user=None):
        return AttendanceRecord.objects.get(user=user or self.dev1, date=day)


class PushAccessTests(BiometricFixture):
    def test_handshake_asks_for_punches_only(self):
        r = self.machine.get(f"/iclock/cdata?SN={SN}&options=all&pushver=2.4.1")
        body = r.content.decode()
        self.assertEqual(r.status_code, 200)
        self.assertTrue(body.startswith(f"GET OPTION FROM: {SN}\r\n"))
        self.assertIn("TransFlag=100000000000", body)
        self.assertEqual(self.machine.get(f"/iclock/getrequest.aspx?SN={SN}").content, b"OK\r\n")
        self.device.refresh_from_db()
        self.assertIsNotNone(self.device.last_seen_at)

    def test_unknown_machine_waits_for_approval_and_loses_nothing(self):
        self.punch(("7", "2026-06-01 09:00:00"), sn="STRANGER01", status=403)
        self.assertFalse(BiometricDevice.objects.filter(serial_number="STRANGER01").exists())
        self.assertEqual(self.machine.get("/iclock/cdata?SN=STRANGER01").status_code, 403)
        d = BiometricDevice.objects.get(serial_number="STRANGER01")
        self.assertEqual(d.status, "PENDING")
        self.punch(("7", "2026-06-01 09:00:00"), sn="STRANGER01", status=403)
        self.assertFalse(AttendancePunch.objects.exists())
        r = self.as_(self.hr).post(f"/api/attendance/devices/{d.pk}/approve")
        self.assertEqual((r.status_code, r.json()["import_from"]), (200, timezone.localdate().isoformat()))
        self.punch(("7", f"{timezone.localdate()} 00:00:01"), sn="STRANGER01")
        self.assertEqual(AttendancePunch.objects.count(), 1)

    def test_strangers_cannot_flood_the_list(self):
        for i in range(biometric.MAX_PENDING + 5):
            self.machine.get(f"/iclock/cdata?SN=FLOOD{i:04}")
        self.machine.get("/iclock/cdata?SN=<script>")
        self.assertEqual(BiometricDevice.objects.filter(status="PENDING").count(), biometric.MAX_PENDING)

    def test_blocked_wrong_network_and_switched_off(self):
        BiometricDevice.objects.update(allowed_ips=["203.0.113.0/24"])
        row = ("7", "2026-06-01 09:00:00")
        self.punch(row, status=403, REMOTE_ADDR="198.51.100.9")
        self.device.refresh_from_db()
        self.assertEqual(self.device.refused_ip, "198.51.100.9")
        # A forged extra hop doesn't help: only the address our proxy added counts.
        self.punch(row, status=403, HTTP_X_FORWARDED_FOR="203.0.113.5, 198.51.100.9")
        self.punch(row, HTTP_X_FORWARDED_FOR="203.0.113.5")
        BiometricDevice.objects.update(status="BLOCKED")
        self.punch(row, status=403, HTTP_X_FORWARDED_FOR="203.0.113.5")
        FeatureFlag.objects.filter(key=biometric.FLAG).update(enabled=False)
        self.punch(row, status=404, HTTP_X_FORWARDED_FOR="203.0.113.5")

    def test_fingerprints_are_dropped_and_bad_lines_skipped(self):
        r = self.machine.post(f"/iclock/cdata?SN={SN}&table=OPERLOG&OpStamp=5", "FP PIN=7\tFID=1\tTMP=abc",
                              content_type="text/plain")
        self.assertEqual(r.content, b"OK\r\n")
        body = "garbage\n7\tnot-a-date\t0\t1\n7\t2026-06-01 09:00:00\t0\t1\n\n"
        r = self.machine.post(f"/iclock/cdata?SN={SN}&table=ATTLOG&Stamp=8", body, content_type="text/plain")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(AttendancePunch.objects.count(), 1)
        self.assertIn("ATTLOGStamp=8", self.machine.get(f"/iclock/cdata?SN={SN}").content.decode())


class PunchToAttendanceTests(BiometricFixture):
    def test_first_in_last_out_and_resend_is_harmless(self):
        rows = [("7", "2026-06-01 09:35:00"), ("7", "2026-06-01 09:35:20"), ("7", "2026-06-01 13:00:00"),
                ("7", "2026-06-01 18:40:00")]
        self.punch(*rows[:2])
        self.assertIsNone(self.record().check_out)  # scanning twice on arrival isn't leaving
        self.punch(*rows)
        self.punch(*rows)
        rec = self.record()
        self.assertEqual((rec.check_in, rec.check_out), (at("09:35"), at("18:40")))
        self.assertEqual((rec.status, rec.source), ("PRESENT", "DEVICE"))
        self.assertEqual(AttendancePunch.objects.count(), 4)

    def test_late_half_day_and_out_of_order_batches(self):
        self.punch(("7", "2026-06-01 18:30:00"))
        self.punch(("7", "2026-06-01 10:00:00"))
        rec = self.record()
        self.assertEqual((rec.check_in, rec.check_out, rec.status), (at("10:00"), at("18:30"), "LATE"))
        self.punch(("7", "2026-06-02 09:00:00"), ("7", "2026-06-02 11:00:00"))
        self.assertEqual(self.record(DAY + timedelta(days=1)).status, "HALF_DAY")

    def test_night_shift_and_late_evening_close_the_day_before(self):
        self.punch(("7", "2026-06-01 09:00:00"), ("7", "2026-06-02 00:30:00"))
        self.assertEqual(self.record().check_out, at("00:30", DAY + timedelta(days=1)))
        night = Shift.objects.create(name="Bio night", start_time=time(22), end_time=time(6), grace_minutes=10)
        EmployeeProfile.objects.update_or_create(user=self.dev2, defaults={"shift": night})
        DeviceEnrolment.objects.create(device_user_id="8", user=self.dev2)
        self.punch(("8", "2026-06-03 21:55:00"), ("8", "2026-06-04 06:05:00"))
        rec = self.record(date(2026, 6, 3), self.dev2)
        self.assertEqual((rec.worked_minutes, rec.status), (490, "PRESENT"))
        self.assertFalse(AttendanceRecord.objects.filter(user=self.dev2, date=date(2026, 6, 4)).exists())

    def test_entry_and_exit_machines(self):
        BiometricDevice.objects.update(direction="IN")
        BiometricDevice.objects.create(name="Exit", serial_number="EXIT0001", status="ACTIVE", direction="OUT",
                                       import_from=date(2026, 5, 1))
        self.punch(("7", "2026-06-01 17:00:00"), sn="EXIT0001")
        self.assertFalse(AttendanceRecord.objects.filter(user=self.dev1, date=DAY).exists())
        self.punch(("7", "2026-06-01 09:00:00"), ("7", "2026-06-01 17:30:00"))
        self.assertEqual(self.record().check_out, at("17:00"))

    def test_hr_correction_wins_and_app_check_in_is_kept(self):
        AttendanceRecord.objects.create(user=self.dev1, date=DAY, check_in=at("08:00"), mode="REMOTE")
        self.punch(("7", "2026-06-01 14:00:00"))
        rec = self.record()
        self.assertEqual((rec.check_in, rec.check_out, rec.mode, rec.source),
                         (at("08:00"), at("14:00"), "REMOTE", "WEB"))
        AttendanceRecord.objects.filter(pk=rec.pk).update(edited_by=self.hr, status="ABSENT")
        self.punch(("7", "2026-06-01 19:00:00"))
        rec.refresh_from_db()
        self.assertEqual((rec.status, rec.check_out), ("ABSENT", at("14:00")))

    def test_old_and_future_punches_do_not_count(self):
        future = (timezone.localtime() + timedelta(days=2)).strftime("%Y-%m-%d %H:%M:%S")
        self.punch(("7", "2026-04-30 09:00:00"), ("7", future))
        self.assertEqual(AttendancePunch.objects.get().result, "BAD_CLOCK")
        self.assertFalse(AttendanceRecord.objects.filter(user=self.dev1).exists())

    def test_failure_is_not_acknowledged(self):
        self.machine.raise_request_exception = False
        with mock.patch.object(biometric, "apply_day", side_effect=RuntimeError):
            self.punch(("7", "2026-06-01 09:00:00"), stamp="999", status=500)
        self.device.refresh_from_db()
        self.assertEqual((AttendancePunch.objects.count(), self.device.attlog_stamp), (0, "0"))


class SetupApiTests(BiometricFixture):
    def test_linking_a_person_counts_earlier_punches(self):
        self.punch(("55", "2026-06-01 09:00:00"), ("55", "2026-06-01 18:30:00"))
        c = self.as_(self.hr)
        self.assertEqual([(u["device_user_id"], u["punches"]) for u in c.get("/api/attendance/punches/unmatched").json()],
                         [("55", 2)])
        r = c.post("/api/attendance/enrolments", {"device_user_id": "55", "user_id": self.dev2.pk}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.record(user=self.dev2).check_out, at("18:30"))
        self.assertEqual(c.get("/api/attendance/punches/unmatched").json(), [])
        self.assertEqual(c.get("/api/attendance/punches", {"result": "APPLIED"}).json()["count"], 2)
        r = c.post("/api/attendance/enrolments", {"device_user_id": "55", "user_id": self.dev1.pk}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_only_company_wide_editors(self):
        for path in ("devices", "devices/config", "enrolments", "punches", "punches/unmatched"):
            self.assertEqual(self.as_(self.dev1).get(f"/api/attendance/{path}").status_code, 403, path)
            self.assertEqual(self.as_(self.hr).get(f"/api/attendance/{path}").status_code, 200, path)
        FeatureFlag.objects.filter(key=biometric.FLAG).update(enabled=False)
        self.assertEqual(self.as_(self.hr).get("/api/attendance/devices").status_code, 403)

    def test_device_lifecycle_and_config(self):
        c = self.as_(self.hr)
        r = c.post("/api/attendance/devices", {"name": "Back door", "serial_number": "BACK0001",
                                               "allowed_ips": ["203.0.113.7"]}, format="json")
        self.assertEqual((r.status_code, r.json()["status"], r.json()["allowed_ips"]),
                         (201, "ACTIVE", ["203.0.113.7/32"]))
        url = f"/api/attendance/devices/{r.json()['id']}"
        self.assertEqual(c.patch(url, {"allowed_ips": ["office"]}, format="json").status_code, 400)
        self.assertEqual(c.patch(url, {"serial_number": "OTHER001"}, format="json").status_code, 400)
        self.assertEqual(c.patch(url, {"direction": "OUT"}, format="json").status_code, 200)
        self.assertEqual(c.post(f"{url}/block").json()["status"], "BLOCKED")
        self.assertEqual(c.delete(url).status_code, 204)
        self.assertTrue(ActivityLog.objects.filter(verb="attendance_device.blocked").exists())
        self.punch(("7", "2026-06-01 09:00:00"))
        self.assertEqual(c.delete(f"/api/attendance/devices/{self.device.pk}").status_code, 409)
        c.post(f"/api/attendance/devices/{self.device.pk}/resend")
        self.device.refresh_from_db()
        self.assertEqual(self.device.attlog_stamp, "0")
        self.assertEqual(c.patch("/api/attendance/devices/config", {"min_gap_minutes": 0}, format="json").status_code, 400)
        r = c.patch("/api/attendance/devices/config", {"min_gap_minutes": 5}, format="json").json()
        self.assertEqual((r["min_gap_minutes"], r["server"]["address"]), (5, "localhost"))


class NotificationTests(BiometricFixture):
    def scan(self, pin, when):
        """Send a scan made at ``when``, with the server's clock at that moment."""
        with mock.patch("django.utils.timezone.now", return_value=when):
            self.punch((pin, timezone.localtime(when).strftime("%Y-%m-%d %H:%M:%S")))

    def titles(self, user):
        return list(Notification.objects.filter(recipient=user, kind="ATTENDANCE").order_by("id")
                    .values_list("title", flat=True))

    def test_own_check_in_and_out_once_each(self):
        self.scan("7", at("09:02"))
        self.scan("7", at("09:02"))  # resent
        self.scan("7", at("09:03"))  # repeat scan
        self.scan("7", at("18:31"))
        self.assertEqual(self.titles(self.dev1), ["Checked in at 9:02 AM", "Checked out at 6:31 PM"])
        self.assertEqual(self.titles(self.hr), [])

    def test_hr_hears_of_an_unknown_number_once_a_day(self):
        self.scan("55", at("09:00"))
        self.scan("55", at("13:00"))
        self.assertEqual(self.titles(self.hr), ["Unknown number 55 scanned at Front door"])
        self.assertEqual(self.titles(self.dev1), [])
        self.scan("55", at("09:00", DAY + timedelta(days=1)))
        self.assertEqual(len(self.titles(self.hr)), 2)

    def test_late_arriving_scans_are_silent(self):
        with mock.patch("django.utils.timezone.now", return_value=at("12:00")):
            self.punch(("7", "2026-06-01 09:00:00"), ("55", "2026-06-01 09:00:00"))
        self.assertEqual((self.titles(self.dev1), self.titles(self.hr)), ([], []))
        self.scan("55", at("12:05"))  # the silent one doesn't use up today's alert
        self.assertEqual(len(self.titles(self.hr)), 1)

    def test_failed_notification_keeps_the_punch(self):
        with mock.patch.object(biometric, "notify", side_effect=RuntimeError), self.assertLogs(biometric.log, "ERROR"):
            self.scan("7", at("09:00"))
        self.assertEqual(self.record().check_in, at("09:00"))


class WrongPersonTests(BiometricFixture):
    def unlink(self, wrong):
        e = DeviceEnrolment.objects.get(device_user_id="7")
        r = self.as_(self.hr).delete(f"/api/attendance/enrolments/{e.pk}" + ("?wrong_person=true" if wrong else ""))
        self.assertEqual(r.status_code, 204)

    def relink(self):
        r = self.as_(self.hr).post("/api/attendance/enrolments", {"device_user_id": "7", "user_id": self.dev2.pk},
                                   format="json")
        self.assertEqual(r.status_code, 201, r.content)

    def test_scans_move_to_the_right_person(self):
        self.punch(("7", "2026-06-01 09:00:00"), ("7", "2026-06-01 18:30:00"))
        self.unlink(wrong=True)
        self.assertFalse(AttendanceRecord.objects.filter(user=self.dev1).exists())
        self.relink()
        rec = self.record(user=self.dev2)
        self.assertEqual((rec.check_in, rec.check_out), (at("09:00"), at("18:30")))

    def test_number_passed_on_keeps_the_past(self):
        self.punch(("7", "2026-06-01 09:00:00"))
        self.unlink(wrong=False)
        self.relink()
        self.assertEqual(self.record().check_in, at("09:00"))
        self.assertFalse(AttendanceRecord.objects.filter(user=self.dev2).exists())

    def test_own_scans_app_check_in_and_corrections_stay(self):
        d2, d3 = DAY + timedelta(days=1), DAY + timedelta(days=2)
        DeviceEnrolment.objects.create(device_user_id="70", user=self.dev1)
        AttendanceRecord.objects.create(user=self.dev1, date=d2, check_in=at("09:10", d2))
        self.punch(("7", "2026-06-01 08:00:00"), ("70", "2026-06-01 09:20:00"), ("70", "2026-06-01 18:00:00"),
                   ("7", "2026-06-02 19:00:00"), ("7", "2026-06-03 09:00:00"))
        AttendanceRecord.objects.filter(user=self.dev1, date=d3).update(edited_by=self.hr)
        self.unlink(wrong=True)
        self.assertEqual((self.record().check_in, self.record().check_out), (at("09:20"), at("18:00")))
        self.assertEqual((self.record(d2).check_in, self.record(d2).check_out), (at("09:10", d2), None))
        self.assertEqual(self.record(d3).check_in, at("09:00", d3))
