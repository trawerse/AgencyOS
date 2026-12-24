from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Department, Role, User
from apps.attendance.models import LeaveRequest
from apps.clients.models import Client
from apps.core.models import Notification
from apps.projects.models import Project, Task
from apps.timesheets.models import Timesheet

PW = "Str0ng-pass!"


class Base(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.dept = Department.objects.create(name="Engineering", code="ENG")
        mk = lambda email, role, **kw: User.objects.create_user(email=email, password=PW, first_name=email.split("@")[0],
                                                                role=role, department=cls.dept, **kw)
        cls.admin = mk("admin@x.dev", Role.ADMIN)
        cls.hr = mk("hr@x.dev", Role.HR, manager=cls.admin)
        cls.mgr = mk("mgr@x.dev", Role.MANAGER, manager=cls.admin)
        cls.mgr2 = mk("mgr2@x.dev", Role.MANAGER, manager=cls.admin)
        cls.emp = mk("emp@x.dev", Role.EMPLOYEE, manager=cls.mgr)
        cls.emp2 = mk("emp2@x.dev", Role.EMPLOYEE, manager=cls.mgr2)
        cls.client_obj = Client.objects.create(name="Acme", account_manager=cls.mgr)
        cls.project = Project.objects.create(name="Site", key="SITE", client=cls.client_obj, manager=cls.mgr,
                                             status=Project.Status.ACTIVE)
        cls.project.members.add(cls.emp)
        cls.other = Project.objects.create(name="Other", key="OTH", client=cls.client_obj, manager=cls.mgr2)
        cls.other.members.add(cls.emp2)

    def as_(self, user):
        c = APIClient()
        c.force_authenticate(user)
        return c

    def task(self, **kw):
        kw.setdefault("title", "Build page")
        kw.setdefault("project", self.project)
        kw.setdefault("assignee", self.emp)
        kw.setdefault("status", Task.Status.IN_PROGRESS)
        return Task.objects.create(reporter=self.mgr, **kw)


class AuthTests(Base):
    def test_login_sets_session_and_me_returns_capabilities(self):
        c = APIClient(enforce_csrf_checks=False)
        r = c.post("/api/auth/login", {"email": "EMP@x.dev", "password": PW}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data["capabilities"]["approve_timesheets"])
        self.assertTrue(c.get("/api/auth/me").data["capabilities"]["log_time"])

    def test_bad_password(self):
        r = APIClient().post("/api/auth/login", {"email": "emp@x.dev", "password": "nope"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.data["code"], "invalid_credentials")

    def test_anonymous_blocked(self):
        self.assertEqual(APIClient().get("/api/projects").status_code, 403)

    def test_csrf_enforced_for_session_writes(self):
        c = APIClient(enforce_csrf_checks=True)
        c.login(email="emp@x.dev", password=PW)
        self.assertEqual(c.post("/api/attendance/check-in", {}, format="json").status_code, 403)


class PeopleAccessTests(Base):
    def test_employee_cannot_create_users(self):
        r = self.as_(self.emp).post("/api/users", {"email": "n@x.dev", "first_name": "N", "password": PW})
        self.assertEqual(r.status_code, 403)

    def test_hr_can_create_employee_but_not_admin(self):
        c = self.as_(self.hr)
        ok = c.post("/api/users", {"email": "n@x.dev", "first_name": "N", "password": PW, "role": "EMPLOYEE"})
        self.assertEqual(ok.status_code, 201, ok.data)
        bad = c.post("/api/users", {"email": "a2@x.dev", "first_name": "A", "password": PW, "role": "ADMIN"})
        self.assertEqual(bad.status_code, 400)

    def test_circular_manager_rejected(self):
        r = self.as_(self.admin).patch(f"/api/users/{self.mgr.pk}", {"manager_id": self.emp.pk}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_hourly_cost_hidden_from_peers(self):
        r = self.as_(self.emp2).get(f"/api/users/{self.emp.pk}")
        self.assertNotIn("hourly_cost", r.data)
        self.assertIn("hourly_cost", self.as_(self.hr).get(f"/api/users/{self.emp.pk}").data)


class ProjectScopeTests(Base):
    def test_employee_sees_only_member_projects(self):
        ids = {p["id"] for p in self.as_(self.emp).get("/api/projects").data["results"]}
        self.assertEqual(ids, {self.project.pk})

    def test_hr_sees_no_projects_and_no_clients(self):
        self.assertEqual(self.as_(self.hr).get("/api/projects").data["count"], 0)
        self.assertEqual(self.as_(self.hr).get("/api/clients").status_code, 403)

    def test_client_gst_details(self):
        url = f"/api/clients/{self.client_obj.pk}"
        r = self.as_(self.admin).patch(url, {"gstin": "32abcde1234f1z5", "pan": "abcde1234f"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data["gstin"], r.data["pan"], r.data["state_code"]), ("32ABCDE1234F1Z5", "ABCDE1234F", "32"))
        bad = self.as_(self.admin).patch(url, {"gstin": "32ABC"}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("gstin", bad.data.get("errors", bad.data))

    def test_employee_cannot_create_project(self):
        r = self.as_(self.emp).post("/api/projects", {"name": "X", "key": "XX", "client_id": self.client_obj.pk})
        self.assertEqual(r.status_code, 403)

    def test_manager_creates_project_as_manager(self):
        r = self.as_(self.mgr2).post("/api/projects", {"name": "New", "key": "NEW", "client_id": self.client_obj.pk,
                                                       "manager_id": self.mgr.pk}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(Project.objects.get(key="NEW").manager, self.mgr2)

    def test_other_manager_cannot_edit(self):
        r = self.as_(self.mgr2).patch(f"/api/projects/{self.project.pk}", {"name": "Hack"}, format="json")
        self.assertEqual(r.status_code, 404)  # not even visible

    def test_admin_off_the_project_can_take_a_task_and_see_it_in_my_work(self):
        c = self.as_(self.admin)
        body = {"project_id": self.project.pk, "title": "Mine", "assignee_id": self.admin.pk}
        r = c.post("/api/tasks", body, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([t["id"] for t in c.get("/api/tasks?assignee=me").data["results"]], [r.data["id"]])
        # Someone who is neither on the project nor able to manage it still can't be given its tasks.
        self.assertEqual(c.post("/api/tasks", {**body, "assignee_id": self.emp2.pk}, format="json").status_code, 400)

    def test_task_codes_increment(self):
        a, b = self.task(), self.task()
        self.assertEqual((a.code, b.code), ("SITE-1", "SITE-2"))


class TaskWorkflowTests(Base):
    def test_assignee_submits_and_manager_is_notified(self):
        t = self.task()
        r = self.as_(self.emp).post(f"/api/tasks/{t.pk}/transition", {"status": "IN_REVIEW"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(Notification.objects.filter(recipient=self.mgr, kind="REVIEW").exists())

    def test_assignee_cannot_mark_done(self):
        t = self.task(status=Task.Status.IN_REVIEW)
        r = self.as_(self.emp).post(f"/api/tasks/{t.pk}/transition", {"status": "DONE"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_changes_requested_needs_note(self):
        t = self.task(status=Task.Status.IN_REVIEW)
        c = self.as_(self.mgr)
        self.assertEqual(c.post(f"/api/tasks/{t.pk}/transition", {"status": "CHANGES_REQUESTED"}, format="json").status_code, 400)
        r = c.post(f"/api/tasks/{t.pk}/transition", {"status": "CHANGES_REQUESTED", "note": "Fix nav"}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(t.comments.get().kind, "REVIEW")

    def test_manager_approves(self):
        t = self.task(status=Task.Status.IN_REVIEW)
        r = self.as_(self.mgr).post(f"/api/tasks/{t.pk}/transition", {"status": "DONE"}, format="json")
        self.assertEqual(r.data["status"], "DONE")
        t.refresh_from_db()
        self.assertIsNotNone(t.completed_at)

    def test_employee_cannot_reassign_or_change_due_date(self):
        t = self.task()
        r = self.as_(self.emp).patch(f"/api/tasks/{t.pk}", {"due_date": "2030-01-01"}, format="json")
        self.assertEqual(r.status_code, 403)
        ok = self.as_(self.emp).patch(f"/api/tasks/{t.pk}", {"description": "Notes"}, format="json")
        self.assertEqual(ok.status_code, 200)

    def test_employee_can_only_self_assign_new_tasks(self):
        c = self.as_(self.emp)
        self.project.members.add(self.emp2)
        bad = c.post("/api/tasks", {"project_id": self.project.pk, "title": "T", "assignee_id": self.emp2.pk}, format="json")
        self.assertEqual(bad.status_code, 403)
        ok = c.post("/api/tasks", {"project_id": self.project.pk, "title": "T", "assignee_id": self.emp.pk}, format="json")
        self.assertEqual(ok.status_code, 201)

    def test_assignee_must_be_on_project(self):
        r = self.as_(self.mgr).post("/api/tasks", {"project_id": self.project.pk, "title": "T",
                                                   "assignee_id": self.emp2.pk}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_non_member_cannot_see_task(self):
        t = self.task()
        self.assertEqual(self.as_(self.emp2).get(f"/api/tasks/{t.pk}").status_code, 404)

    def test_detail_exposes_allowed_transitions(self):
        t = self.task()
        data = self.as_(self.emp).get(f"/api/tasks/{t.pk}").data
        self.assertEqual(sorted(data["permissions"]["transitions"]), ["IN_REVIEW", "TODO"])
        self.assertFalse(data["permissions"]["delete"])


class TimesheetTests(Base):
    def log(self, user, **kw):
        body = {"project_id": self.project.pk, "date": timezone.localdate().isoformat(), "minutes": 120,
                "description": "Work"}
        body.update(kw)
        return self.as_(user).post("/api/time-entries", body, format="json")

    def test_cannot_log_on_foreign_project(self):
        self.assertEqual(self.log(self.emp, project_id=self.other.pk).status_code, 400)

    def test_cannot_log_future(self):
        self.assertEqual(self.log(self.emp, date=(timezone.localdate() + timedelta(days=2)).isoformat()).status_code, 400)

    def test_submit_approve_locks_week(self):
        self.assertEqual(self.log(self.emp).status_code, 201)
        week = self.as_(self.emp).get("/api/timesheets/week").data
        sid = week["timesheet"]["id"]
        self.assertEqual(self.as_(self.emp).post(f"/api/timesheets/{sid}/submit").status_code, 200)
        self.assertEqual(self.log(self.emp).status_code, 400)  # locked
        self.assertEqual(self.as_(self.mgr2).post(f"/api/timesheets/{sid}/approve").status_code, 403)
        self.assertEqual(self.as_(self.emp).post(f"/api/timesheets/{sid}/approve").status_code, 403)
        r = self.as_(self.mgr).post(f"/api/timesheets/{sid}/approve")
        self.assertEqual(r.data["timesheet"]["status"], "APPROVED")

    def test_reject_requires_note_and_unlocks(self):
        self.log(self.emp)
        sid = self.as_(self.emp).get("/api/timesheets/week").data["timesheet"]["id"]
        self.as_(self.emp).post(f"/api/timesheets/{sid}/submit")
        self.assertEqual(self.as_(self.mgr).post(f"/api/timesheets/{sid}/reject").status_code, 400)
        self.as_(self.mgr).post(f"/api/timesheets/{sid}/reject", {"note": "Split by task"}, format="json")
        self.assertEqual(Timesheet.objects.get(pk=sid).status, "REJECTED")
        self.assertEqual(self.log(self.emp).status_code, 201)

    def test_approvals_scope(self):
        self.log(self.emp)
        sid = self.as_(self.emp).get("/api/timesheets/week").data["timesheet"]["id"]
        self.as_(self.emp).post(f"/api/timesheets/{sid}/submit")
        self.assertEqual(self.as_(self.mgr).get("/api/timesheets?scope=approvals").data["count"], 1)
        self.assertEqual(self.as_(self.mgr2).get("/api/timesheets?scope=approvals").data["count"], 0)


class AttendanceLeaveTests(Base):
    def test_check_in_once(self):
        c = self.as_(self.emp)
        self.assertEqual(c.post("/api/attendance/check-in", {"mode": "REMOTE"}, format="json").status_code, 201)
        self.assertEqual(c.post("/api/attendance/check-in", {}, format="json").status_code, 409)
        self.assertEqual(c.post("/api/attendance/check-out").status_code, 200)

    def test_team_board_scope(self):
        self.assertEqual(self.as_(self.emp).get("/api/attendance/board").status_code, 403)
        rows = self.as_(self.mgr).get("/api/attendance/board").data["rows"]
        self.assertEqual({r["user"]["id"] for r in rows}, {self.mgr.pk, self.emp.pk})

    def _monday(self, weeks=2):
        d = timezone.localdate() + timedelta(weeks=weeks)
        return d - timedelta(days=d.weekday())

    def test_leave_flow_and_balance(self):
        start = self._monday()
        r = self.as_(self.emp).post("/api/leave", {"leave_type": "CASUAL", "start_date": start,
                                                   "end_date": start + timedelta(days=4), "reason": "Trip"}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(float(r.data["days"]), 5.0)
        lid = r.data["id"]
        self.assertEqual(self.as_(self.mgr2).post(f"/api/leave/{lid}/approve").status_code, 404)
        self.assertEqual(self.as_(self.hr).post(f"/api/leave/{lid}/approve").status_code, 200)
        # The balance is for the current year, and in late December this leave falls in the next one.
        with patch("django.utils.timezone.localdate", return_value=start):
            bal = {b["type"]: b for b in self.as_(self.emp).get("/api/leave/balance").data}
        self.assertEqual(bal["CASUAL"]["used"], 5.0)

    def test_leave_overlap_and_balance_limit(self):
        start = self._monday()
        c = self.as_(self.emp)
        c.post("/api/leave", {"leave_type": "SICK", "start_date": start, "end_date": start, "reason": "Doctor"}, format="json")
        dup = c.post("/api/leave", {"leave_type": "SICK", "start_date": start, "end_date": start, "reason": "Again"}, format="json")
        self.assertEqual(dup.status_code, 400)
        big = c.post("/api/leave", {"leave_type": "CASUAL", "start_date": start + timedelta(weeks=1),
                                    "end_date": start + timedelta(weeks=4), "reason": "Long trip"}, format="json")
        self.assertEqual(big.status_code, 400)

    def test_cannot_approve_own_leave(self):
        start = self._monday()
        r = self.as_(self.hr).post("/api/leave", {"leave_type": "ANNUAL", "start_date": start, "end_date": start,
                                                  "reason": "Rest"}, format="json")
        self.assertEqual(self.as_(self.hr).post(f"/api/leave/{r.data['id']}/approve").status_code, 403)
        self.assertEqual(LeaveRequest.objects.get().status, "PENDING")


class DashboardReportTests(Base):
    def test_dashboard_shapes_per_role(self):
        self.assertNotIn("portfolio", self.as_(self.emp).get("/api/dashboard").data)
        self.assertIn("portfolio", self.as_(self.mgr).get("/api/dashboard").data)
        hr = self.as_(self.hr).get("/api/dashboard").data
        self.assertIn("people", hr)
        self.assertNotIn("portfolio", hr)

    def test_reports_access(self):
        self.assertEqual(self.as_(self.emp).get("/api/reports/time").status_code, 403)
        self.assertEqual(self.as_(self.mgr).get("/api/reports/utilization").status_code, 200)
        for group in ("project", "client", "person", "department"):
            self.assertEqual(self.as_(self.mgr).get(f"/api/reports/time?group={group}").status_code, 200)
        self.assertEqual(self.as_(self.admin).get("/api/reports/projects").status_code, 200)
        self.assertEqual(self.as_(self.hr).get("/api/reports/attendance").status_code, 200)
        self.assertEqual(self.as_(self.hr).get("/api/reports/time").status_code, 403)
        csv = self.as_(self.admin).get("/api/reports/projects?export=csv")
        self.assertEqual(csv["Content-Type"], "text/csv")

    def test_audit_log_admin_only(self):
        self.assertEqual(self.as_(self.mgr).get("/api/audit-log").status_code, 403)
        self.assertEqual(self.as_(self.admin).get("/api/audit-log").status_code, 200)

    def test_search_is_scoped(self):
        self.task(title="Secret widget", project=self.other, assignee=self.emp2)
        res = self.as_(self.emp).get("/api/search?q=widget").data["results"]
        self.assertEqual([r for r in res if r["type"] == "task"], [])
