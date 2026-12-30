"""Attendance rules: late, early, missing punch-out and overtime, and who may see scans."""

from datetime import date, time, timedelta
from unittest import mock

from apps.attendance import services
from apps.attendance.models import AttendanceRecord, DeviceEnrolment
from apps.attendance.tasks import close_days
from apps.core.models import FeatureFlag, Notification
from apps.hr.models import EmployeeProfile, Shift

from .test_biometric import DAY, BiometricFixture, at

RULES = {**services.RULE_DEFAULTS, "starts_on": "2026-06-01"}
URL = "/api/attendance/rules"


class RulesTests(BiometricFixture):
    def setUp(self):
        super().setUp()
        services.save_rules(None, RULES)
        EmployeeProfile.objects.update_or_create(user=self.dev1, defaults={"gender": "Male"})
        EmployeeProfile.objects.update_or_create(user=self.dev2, defaults={"gender": "Female"})
        DeviceEnrolment.objects.create(device_user_id="8", user=self.dev2)

    def day(self, pin, start, end=None, day=DAY):
        self.punch(*[(pin, f"{day} {t}") for t in (start, end) if t])
        rec = AttendanceRecord.objects.get(user=self.dev1 if pin == "7" else self.dev2, date=day)
        return rec.status, rec.late_minutes, rec.early_minutes, rec.overtime_minutes

    def test_a_little_late_is_only_marked_and_the_whole_minute_counts(self):
        self.assertEqual(self.day("7", "09:30:59", "18:00:00"), ("PRESENT", 0, 0, 0))
        self.assertEqual(self.day("8", "09:31:00", "18:00:00"), ("LATE", 1, 0, 30))

    def test_half_day_and_absent_windows(self):
        cases = [
            ("10:00:00", "18:00:00", "LATE"), ("10:01:00", "18:00:00", "HALF_DAY"),
            ("10:01:00", "17:59:00", "ABSENT"),  # came late and didn't stay to the end
            ("14:00:00", "18:00:00", "HALF_DAY"), ("14:01:00", "18:00:00", "ABSENT"),
            ("17:09:00", "18:26:00", "ABSENT"),
            ("09:00:00", "13:00:00", "HALF_DAY"), ("09:00:00", "12:59:00", "ABSENT"),
        ]
        for i, (start, end, want) in enumerate(cases):
            with self.subTest(start=start, end=end):
                self.assertEqual(self.day("7", start, end, date(2026, 6, 1) + timedelta(days=i))[0], want)

    def test_going_to_lunch_is_not_leaving_early(self):
        with mock.patch("django.utils.timezone.now", return_value=at("13:10")):
            self.assertEqual(self.day("7", "09:20:00", "13:00:00"), ("PRESENT", 0, 0, 0))
        with mock.patch("django.utils.timezone.now", return_value=at("18:20")):
            close_days()
        self.assertEqual((self.record().status, self.record().early_minutes), ("ABSENT", 300))
        self.punch(("7", "2026-06-01 18:30:00"))
        self.assertEqual(self.record().status, "PRESENT")

    def test_board_points_out_missing_scans(self):
        self.day("7", "17:09:00", "18:26:00")
        self.day("8", "09:00:00")
        rows = self.as_(self.hr).get(f"/api/attendance/board?date={DAY}").json()["rows"]
        missing = {r["user"]["id"]: r["missing"] for r in rows}
        self.assertEqual((missing[self.dev1.pk], missing[self.dev2.pk]), ("IN", "OUT"))

    def test_check_out_time_depends_on_gender(self):
        self.assertEqual(self.day("8", "09:00:00", "17:30:00"), ("PRESENT", 0, 0, 0))
        self.assertEqual(self.day("7", "09:00:00", "17:30:00"), ("HALF_DAY", 0, 30, 0))

    def test_overtime_needs_the_minimum(self):
        self.assertEqual(self.day("7", "09:00:00", "18:29:00")[3], 0)
        self.assertEqual(self.day("7", "09:00:00", "20:15:00"), ("PRESENT", 0, 0, 135))

    def test_no_punch_out(self):
        with mock.patch("django.utils.timezone.now", return_value=at("23:00")):
            self.assertEqual(self.day("7", "09:45:00"), ("LATE", 15, 0, 0))
            self.assertEqual(close_days(), 0)  # could still punch out
        with mock.patch("django.utils.timezone.now", return_value=at("03:00", DAY + timedelta(days=1))):
            self.assertEqual((close_days(), close_days()), (1, 0))
        self.assertEqual(self.record().status, "ABSENT")
        self.assertEqual(Notification.objects.get(recipient=self.dev1, title__startswith="No punch-out").title,
                         "No punch-out on 01 Jun: marked absent")
        self.punch(("7", "2026-06-01 18:05:00"))  # the machine had been offline
        self.assertEqual(self.record().status, "LATE")

    def test_other_shifts_and_days_off(self):
        sunday = date(2026, 6, 7)
        Shift.objects.filter(pk=self.shift.pk).update(weekly_offs=[6])
        self.assertEqual(self.day("7", "11:00:00", "16:00:00", sunday)[0], "PRESENT")
        evening = Shift.objects.create(name="Bio evening", start_time=time(13), end_time=time(21), grace_minutes=15)
        EmployeeProfile.objects.filter(user=self.dev1).update(shift=evening)
        self.assertEqual(self.day("7", "13:15:00", "21:00:00"), ("PRESENT", 0, 0, 0))

    def test_days_before_the_start_and_corrected_days_do_not_change(self):
        services.save_rules(None, {**RULES, "starts_on": None})
        self.day("7", "10:05:00", "18:30:00")
        d2 = DAY + timedelta(days=1)
        self.day("7", "10:05:00", "18:30:00", d2)
        self.day("8", "10:05:00", "18:30:00", d2)
        AttendanceRecord.objects.filter(user=self.dev2).update(edited_by=self.hr)
        c = self.as_(self.hr)
        self.assertEqual(c.put(URL, {**RULES, "starts_on": str(d2)}, format="json").status_code, 200)
        self.assertEqual([self.record().status, self.record(d2).status, self.record(d2, self.dev2).status],
                         ["LATE", "HALF_DAY", "LATE"])

    def test_setting_gender_works_days_out_again(self):
        FeatureFlag.objects.update_or_create(key="hr", defaults={"name": "HR", "enabled": True})
        self.day("7", "09:00:00", "17:30:00")
        r = self.as_(self.hr).patch(f"/api/hr/employees/{self.dev1.pk}", {"gender": "Female"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.record().status, "PRESENT")

    def test_rules_api(self):
        self.assertEqual(self.as_(self.dev1).get(URL).status_code, 403)
        c = self.as_(self.hr)
        self.assertEqual(c.get(URL).json()["out_by_female"], "17:30")
        self.assertEqual(c.put(URL, {**RULES, "out_by": "08:00"}, format="json").status_code, 400)
        self.assertEqual(c.put(URL, {**RULES, "half_day_by": "09:50"}, format="json").status_code, 400)
        self.assertEqual(c.put(URL, {**RULES, "in_by": "25:00"}, format="json").status_code, 400)

    def test_scan_log(self):
        self.day("7", "09:00:00", "18:00:00")
        url = f"/api/attendance/logs?user={self.dev1.pk}&date_from=2026-06-01&date_to=2026-06-30"
        self.assertEqual([x["device"] for x in self.as_(self.hr).get(url).json()], ["Front door"] * 2)
        self.assertEqual(len(self.as_(self.dev1).get("/api/attendance/logs").json()), 2)
        self.assertEqual(self.as_(self.dev2).get(url).status_code, 403)

    def test_correction_keeps_the_status_hr_chose(self):
        self.day("7", "09:00:00", "18:00:00")
        rec = self.record()
        r = self.as_(self.hr).patch(f"/api/attendance/{rec.pk}", {"check_in": at("10:00").isoformat(),
                                    "status": "PRESENT", "note": "Client visit"}, format="json")
        self.assertEqual((r.status_code, r.json().get("status"), r.json().get("late_minutes")), (200, "PRESENT", 30), r.content)
