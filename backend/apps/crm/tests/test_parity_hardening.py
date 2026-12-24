"""Edge cases of the lead bin, bulk edits, filter builder, activity log and call report."""

import json
from datetime import timedelta

from django.utils import timezone

from apps.crm.models import Activity, Lead, LeadContact, LeadStageHistory, PipelineStage
from apps.crm.views import MAX_LEAD_CONTACTS

from .fixtures import Stage1Fixture

HUGE = 10 ** 30


class RestoreTests(Stage1Fixture):
    def setUp(self):
        self.row = Lead.objects.get(pk=self.lead(self.exec1, business_unit=self.agency)["id"])
        self.second = self.p_agency.stages.filter(kind="OPEN").order_by("position")[1]

    def delete(self):
        self.assertEqual(self.as_(self.fad_head).delete(f"/api/crm/leads/{self.row.pk}").status_code, 204)

    def restore(self, **body):
        r = self.as_(self.fad_head).post("/api/crm/leads/restore", {"ids": [self.row.pk], **body}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_goes_to_the_first_stage_when_its_own_was_archived(self):
        Lead.objects.filter(pk=self.row.pk).update(stage=self.second)
        self.delete()
        PipelineStage.objects.filter(pk=self.second.pk).update(is_archived=True)
        self.assertEqual(self.restore()["done"], 1)
        lead = Lead.objects.get(pk=self.row.pk)
        self.assertEqual(lead.stage, self.p_agency.first_stage())
        h = LeadStageHistory.objects.filter(lead=lead).order_by("-pk").first()
        self.assertEqual((h.from_stage, h.to_stage), (self.second, lead.stage))
        self.assertEqual(LeadStageHistory.objects.filter(lead=lead, left_at__isnull=True).count(), 1)

    def test_goes_to_an_open_stage_when_its_own_became_a_won_stage(self):
        Lead.objects.filter(pk=self.row.pk).update(stage=self.second)
        self.delete()
        PipelineStage.objects.filter(pk=self.second.pk).update(kind="WON")
        self.assertEqual(self.restore()["done"], 1)
        self.assertEqual(Lead.objects.get(pk=self.row.pk).stage, self.p_agency.first_stage())

    def test_refused_while_the_pipeline_is_archived(self):
        self.delete()
        type(self.p_agency).objects.filter(pk=self.p_agency.pk).update(is_active=False)
        r = self.restore()
        self.assertEqual(r["done"], 0)
        self.assertIn("pipeline", r["skipped"][0]["reason"])

    def test_a_duplicate_can_be_restored_on_purpose(self):
        self.delete()
        self.lead(self.exec2, business_unit=self.agency)
        self.assertEqual(self.restore()["skipped"][0]["code"], self.row.code)
        self.assertTrue(self.restore()["skipped"][0]["duplicate"])
        self.assertEqual(self.restore(allow_duplicate=True)["done"], 1)

    def test_bad_ids_are_rejected(self):
        for ids in (5, "12", {"a": 1}, None, []):
            r = self.as_(self.fad_head).post("/api/crm/leads/restore", {"ids": ids}, format="json")
            self.assertEqual(r.status_code, 400, ids)
        r = self.as_(self.fad_head).post("/api/crm/leads/restore", {"ids": [HUGE]}, format="json")
        self.assertLess(r.status_code, 500)

    def test_the_bin_does_not_query_per_lead(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        n = []
        for i in range(2):
            for k in range(1 + 4 * i):
                pk = self.lead(self.exec1, business_unit=self.agency, phone=f"+91 91000 0{i}{k:03}")["id"]
                self.as_(self.fad_head).delete(f"/api/crm/leads/{pk}")
            with CaptureQueriesContext(connection) as ctx:
                self.as_(self.fad_head).get("/api/crm/leads/bin")
            n.append(len(ctx))
        self.assertEqual(n[0], n[1])


class BulkReasonTests(Stage1Fixture):
    def test_skipped_leads_say_why_in_plain_words(self):
        pk = self.lead(self.exec1, business_unit=self.agency)["id"]
        stage = self.p_it.first_stage()
        r = self.as_(self.exec1).post("/api/crm/leads/bulk", {"ids": [pk], "action": "move", "stage_id": stage.pk},
                                      format="json").json()
        self.assertEqual(r["skipped"][0]["reason"], "That stage belongs to another pipeline.")

    def test_control_characters_are_rejected(self):
        pk = self.lead(self.exec1, business_unit=self.agency)["id"]
        r = self.as_(self.exec1).post("/api/crm/leads/bulk", {"ids": [pk], "action": "interest", "interest": "a\x00b"},
                                      format="json")
        self.assertEqual(r.status_code, 400)


class FilterInputTests(Stage1Fixture):
    def test_malformed_input_is_a_400_never_a_crash(self):
        def conds(*c):
            return json.dumps([dict(zip(("field", "op", "value"), x)) for x in c])

        for raw in (conds(([], "is", 1)), conds(({}, "is", 1)), conds(("source", [], 1)), conds(("source", "is", HUGE)),
                    conds(("source", "is", [[1]])), conds(("source", "is", True)), conds(("interest", "contains", "a\x00b")),
                    conds(("interest", "contains", {"a": 1})), conds(("calls", "eq", 2.5)), conds(("calls", "gte", {})),
                    conds(("untouched_days", "eq", 1.5)), conds(("reopened", "is", "maybe")),
                    "[" * 100_000, "[" * 5_000):
            r = self.as_(self.fad_head).get("/api/crm/leads", {"conditions": raw})
            self.assertEqual(r.status_code, 400, raw[:80])

    def test_every_offered_field_and_operator_works(self):
        self.lead(self.exec1, business_unit=self.agency)
        value = {"choice": 1, "text": "a", "date": "2026-01-31", "number": 3, "bool": True}
        for f in self.as_(self.admin).get("/api/crm/meta").json()["filters"]:
            for op in f["ops"]:
                r = self.as_(self.admin).get("/api/crm/leads", {"conditions": json.dumps(
                    [{"field": f["key"], "op": op, "value": value[f["type"]]}])})
                self.assertEqual(r.status_code, 200, (f["key"], op, r.content))

    def test_a_range_on_one_field(self):
        pk = self.lead(self.exec1, business_unit=self.agency)["id"]
        rng = [{"field": "calls", "op": "gte", "value": 0}, {"field": "calls", "op": "lte", "value": 3}]
        r = self.as_(self.fad_head).get("/api/crm/leads", {"conditions": json.dumps(rng)})
        self.assertEqual([x["id"] for x in r.json()["results"]], [pk])

    def test_expected_value_needs_the_field_permission(self):
        from unittest.mock import patch

        from apps.rbac.engine import Access

        cond = json.dumps([{"field": "expected_revenue", "op": "gte", "value": 1}])
        with patch.object(Access, "can_view_field", return_value=False):
            self.assertEqual(self.as_(self.fad_head).get("/api/crm/leads", {"conditions": cond}).status_code, 400)
            keys = [f["key"] for f in self.as_(self.fad_head).get("/api/crm/meta").json()["filters"]]
        self.assertNotIn("expected_revenue", keys)


class LogTests(Stage1Fixture):
    def setUp(self):
        self.id = self.lead(self.exec1, business_unit=self.agency)["id"]

    def log(self, **body):
        return self.as_(self.exec1).post(f"/api/crm/leads/{self.id}/log", body, format="json")

    def test_bad_values_are_rejected(self):
        for body in ({"kind": "VISIT", "location": "x" * 201}, {"kind": "VISIT", "location": "a\x00"},
                     {"kind": "CALL", "direction": "SIDEWAYS"}, {"kind": "CALL", "duration_minutes": -5},
                     {"kind": "CALL", "duration_minutes": HUGE}, {"kind": "NOTE", "body": "a\x00"},
                     {"kind": "NOTE", "subject": 5 * ["x"]}):
            self.assertEqual(self.log(**body).status_code, 400, str(body)[:80])

    def test_existing_callers_still_work(self):
        for body in ({"kind": "CALL", "duration_minutes": None}, {"kind": "CALL", "duration_minutes": ""},
                     {"kind": "CALL", "duration_minutes": "12", "direction": ""}, {"kind": "NOTE", "body": "Hello"},
                     {"kind": "NOTE", "subject": "s" * 300}):
            self.assertEqual(self.log(**body).status_code, 201, body)

    def test_a_rejected_log_saves_nothing(self):
        n = Activity.objects.count()
        self.assertEqual(self.log(kind="CALL", next_follow_up_at="soon").status_code, 400)
        self.assertEqual(self.log(kind="FEEDBACK", rating=9).status_code, 400)
        self.assertEqual(Activity.objects.count(), n)
        self.assertIsNone(Lead.objects.get(pk=self.id).first_contacted_at)


class CallReportTests(Stage1Fixture):
    def get(self, user, **p):
        return self.as_(user).get("/api/crm/reports/calls", p)

    def test_extreme_input(self):
        for p in ({"end": "9999-12-31"}, {"start": "0001-01-01"}):
            self.assertEqual(self.get(self.fad_head, **p).status_code, 400, p)
        self.assertLess(self.get(self.fad_head, department=str(HUGE)).status_code, 500)

    def test_personal_tasks_are_not_counted_for_others(self):
        Activity.objects.create(kind="CALL", subject="Call home", owner=self.exec1, department=self.fad, status="DONE",
                                completed_at=timezone.now() - timedelta(hours=1), is_personal=True)
        self.assertEqual(self.get(self.fad_head).json()["totals"]["calls"], 0)

    def test_needs_sign_in(self):
        self.assertIn(self.client.get("/api/crm/reports/calls").status_code, (401, 403))


class LeadContactTests(Stage1Fixture):
    def setUp(self):
        self.id = self.lead(self.exec1, business_unit=self.agency)["id"]
        self.url = f"/api/crm/leads/{self.id}/contacts"

    def test_number_of_contacts_is_limited(self):
        LeadContact.objects.bulk_create(LeadContact(lead_id=self.id, name=str(i), phone="1")
                                        for i in range(MAX_LEAD_CONTACTS))
        r = self.as_(self.exec1).post(self.url, {"name": "One more", "phone": "1"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_viewers_cannot_change_them_and_ids_cannot_be_crossed(self):
        c = LeadContact.objects.create(lead_id=self.id, name="Father", phone="1")
        other = self.lead(self.exec2, business_unit=self.agency, phone="+91 90000 11111")["id"]
        self.assertEqual(self.as_(self.exec2).delete(f"/api/crm/leads/{other}/contacts/{c.pk}").status_code, 404)
        self.assertEqual(self.as_(self.exec2).delete(f"{self.url}/{c.pk}").status_code, 404)
        self.assertLess(self.as_(self.exec1).delete(f"{self.url}/{HUGE}").status_code, 500)
        self.assertTrue(LeadContact.objects.filter(pk=c.pk).exists())
