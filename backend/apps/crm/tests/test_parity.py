"""Lead bin, bulk edits, the filter builder, extra contacts, visits and the call report."""

import json
from datetime import timedelta

from django.utils import timezone

from apps.crm.models import Activity, Lead, LeadContact, LeadSource, Tag
from apps.privacy.services import anonymise_contact

from .fixtures import Stage1Fixture


class BinTests(Stage1Fixture):
    def setUp(self):
        self.row = Lead.objects.get(pk=self.lead(self.exec1, business_unit=self.agency)["id"])

    def bin(self, user):
        r = self.as_(user).get("/api/crm/leads/bin")
        self.assertEqual(r.status_code, 200, r.content)
        return [x["id"] for x in r.json()["results"]]

    def bulk_delete(self):
        r = self.as_(self.fad_head).post("/api/crm/leads/bulk", {"action": "delete", "ids": [self.row.pk]}, format="json")
        self.assertEqual(r.json()["done"], 1, r.content)

    def restore(self, user):
        return self.as_(user).post("/api/crm/leads/restore", {"ids": [self.row.pk]}, format="json").json()

    def test_bulk_delete_cancels_planned_work_and_restore_brings_a_next_step_back(self):
        self.bulk_delete()
        self.assertFalse(self.row.activities.filter(status=Activity.Status.PLANNED).exists())
        self.assertEqual(self.bin(self.fad_head), [self.row.pk])
        self.assertEqual(self.restore(self.fad_head)["done"], 1)
        lead = Lead.objects.get(pk=self.row.pk)
        self.assertTrue(lead.activities.filter(is_next_step=True, status=Activity.Status.PLANNED).exists())
        self.assertGreater(lead.next_follow_up_at, timezone.now())
        self.assertEqual(self.bin(self.fad_head), [])

    def test_only_people_whose_delete_right_covers_the_lead_see_or_restore_it(self):
        self.bulk_delete()
        for user in (self.ft_head, self.exec2, self.ft_exec):
            self.assertEqual(self.bin(user), [], user)
            self.assertEqual(self.restore(user)["done"], 0, user)
        self.assertFalse(Lead.objects.filter(pk=self.row.pk).exists())

    def test_restore_refuses_to_create_a_duplicate(self):
        self.bulk_delete()
        self.lead(self.exec2, business_unit=self.agency)
        r = self.restore(self.fad_head)
        self.assertEqual((r["done"], len(r["skipped"])), (0, 1))
        self.assertIn("already exists", r["skipped"][0]["reason"])

    def test_erased_people_cannot_be_restored(self):
        LeadContact.objects.create(lead=self.row, name="Father", phone="1")
        self.bulk_delete()
        anonymise_contact(self.row.contact)
        self.assertEqual(self.bin(self.admin), [])
        self.assertEqual(self.restore(self.admin)["done"], 0)
        self.assertFalse(LeadContact.objects.exists())


class BulkTests(Stage1Fixture):
    def test_change_source_interest_and_stage(self):
        a = self.lead(self.exec1, business_unit=self.agency)["id"]
        other = LeadSource.objects.exclude(pk=self.website.pk).filter(is_active=True).first()
        stage = self.p_agency.stages.filter(kind="OPEN").order_by("position")[1]
        post = lambda user, **b: self.as_(user).post("/api/crm/leads/bulk", {"ids": [a], **b}, format="json")  # noqa: E731
        self.assertEqual(post(self.exec1, action="source", source_id=other.pk).json()["done"], 1)
        self.assertEqual(post(self.exec1, action="interest", interest="SEO").json()["done"], 1)
        self.assertEqual(post(self.exec1, action="move", stage_id=stage.pk).status_code, 200)
        lead = Lead.objects.get(pk=a)
        self.assertEqual((lead.source, lead.interest), (other, "SEO"))
        self.assertEqual(post(self.exec1, action="source", source_id=0).status_code, 400)
        self.assertEqual(post(self.exec1, action="interest", interest=" ").status_code, 400)
        self.assertEqual(post(self.exec1, action="move", stage_id=None).status_code, 400)
        self.assertEqual(post(self.ft_exec, action="interest", interest="X").json()["done"], 0)


class FilterTests(Stage1Fixture):
    def setUp(self):
        self.a = self.lead(self.exec1, business_unit=self.agency, phone="+91 90000 00001", interest="SEO")["id"]
        self.b = self.lead(self.exec1, business_unit=self.agency, phone="+91 90000 00002", interest="Video")["id"]
        self.c = self.lead(self.ft_exec, department=self.ft, business_unit=self.ftit, phone="+91 90000 00003",
                           interest="SEO")["id"]

    def get(self, *conds, user=None):
        return self.as_(user or self.fad_head).get("/api/crm/leads", {"conditions": json.dumps(
            [dict(zip(("field", "op", "value"), c)) for c in conds])})

    def found(self, *conds, **kw):
        r = self.get(*conds, **kw)
        self.assertEqual(r.status_code, 200, r.content)
        return sorted(x["id"] for x in r.json()["results"])

    def test_conditions_combine_and_never_widen_access(self):
        self.assertEqual(self.found(("interest", "contains", "seo")), [self.a])  # not self.c: another department
        self.assertEqual(self.found(("interest", "contains", "seo"), ("interest", "contains", "video")), [])
        self.assertEqual(self.found(("owner", "is", [self.exec1.pk]), ("interest", "not_contains", "seo")), [self.b])

    def test_choices_blanks_and_tags(self):
        Lead.objects.filter(pk=self.a).update(source=self.website)
        Lead.objects.filter(pk=self.b).update(source=None)
        self.assertEqual(self.found(("source", "is_not", self.website.pk)), [self.b])
        self.assertEqual(self.found(("source", "empty", None)), [self.b])
        tags = [Tag.objects.create(name=n) for n in ("t1", "t2")]
        Lead.objects.get(pk=self.a).tags.set(tags)
        self.assertEqual(self.found(("tag", "is", [t.pk for t in tags])), [self.a])
        self.assertEqual(self.found(("tag", "is_not", tags[0].pk)), [self.b])
        self.assertEqual(self.found(("tag", "empty", None)), [self.b])

    def test_counts_do_not_multiply_each_other(self):
        lead = Lead.objects.get(pk=self.a)
        for _ in range(2):
            Activity.objects.create(kind="CALL", subject="c", lead=lead, owner=self.exec1, department=self.fad,
                                    status="DONE", completed_at=timezone.now(), duration_minutes=5)
        self.assertEqual(self.found(("calls", "eq", 2), ("call_minutes", "eq", 10), ("reassignments", "eq", 0)), [self.a])
        self.assertEqual(self.found(("calls", "lte", 0)), [self.b])

    def test_dates_and_days_without_contact(self):
        Lead.objects.filter(pk=self.a).update(created_at=timezone.now() - timedelta(days=10), last_contacted_at=None)
        today = timezone.localdate()
        self.assertEqual(self.found(("untouched_days", "gte", 7)), [self.a])
        self.assertEqual(self.found(("untouched_days", "lte", 7)), [self.b])
        self.assertEqual(self.found(("untouched_days", "eq", 10)), [self.a])
        self.assertEqual(self.found(("created_at", "on", today.isoformat())), [self.b])
        self.assertEqual(self.found(("created_at", "before", today.isoformat())), [self.a])

    def test_reopened(self):
        c = self.as_(self.exec1)
        lost, first = self.p_agency.terminal("LOST"), self.p_agency.first_stage()
        self.assertEqual(c.post(f"/api/crm/leads/{self.a}/move", {"stage_id": lost.pk, "lost_reason_id": self.price.pk},
                                format="json").status_code, 200)
        self.assertEqual(self.found(("reopened", "is", True)), [])
        self.assertEqual(self.as_(self.exec1).post(f"/api/crm/leads/{self.a}/move", {"stage_id": first.pk},
                                                   format="json").status_code, 200)
        self.assertEqual(self.found(("reopened", "is", True)), [self.a])
        self.assertEqual(self.found(("reopened", "is", False)), [self.b])

    def test_bad_conditions_are_rejected(self):
        for cond in (("password", "is", 1), ("source", "contains", "x"), ("created_at", "on", "soon"),
                     ("calls", "gte", "NaN"), ("untouched_days", "gte", 10 ** 9), ("source", "is", "x"),
                     ("interest", "contains", "")):
            self.assertEqual(self.get(cond).status_code, 400, cond)
        for raw in ("{", "3", "[1]"):
            self.assertEqual(self.as_(self.fad_head).get("/api/crm/leads", {"conditions": raw}).status_code, 400, raw)


class ContactsVisitsAndCallsTests(Stage1Fixture):
    def setUp(self):
        self.id = self.lead(self.exec1, business_unit=self.agency, interest=" seo ")["id"]
        self.url = f"/api/crm/leads/{self.id}"

    def test_extra_contacts_follow_the_leads_access(self):
        c = self.as_(self.exec1)
        self.assertEqual(c.post(f"{self.url}/contacts", {"name": "Father"}, format="json").status_code, 400)
        r = c.post(f"{self.url}/contacts", {"name": "Father", "phone": "+91 90000 99999"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(len(c.get(f"{self.url}/contacts").json()), 1)
        other = self.as_(self.ft_exec)
        self.assertEqual(other.get(f"{self.url}/contacts").status_code, 404)
        self.assertEqual(other.delete(f"{self.url}/contacts/{r.json()['id']}").status_code, 404)
        self.assertEqual(c.delete(f"{self.url}/contacts/{r.json()['id']}").status_code, 204)

    def test_a_visit_counts_as_contact(self):
        r = self.as_(self.exec1).post(f"{self.url}/log", {"kind": "VISIT", "location": "Office"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIsNotNone(Lead.objects.get(pk=self.id).first_contacted_at)

    def test_call_report_counts_and_scope(self):
        c = self.as_(self.exec1)
        for body in ({"outcome": "CONNECTED", "duration_minutes": 4, "direction": "IN"},
                     {"outcome": "INTERESTED", "duration_minutes": 6}, {"outcome": "NO_ANSWER", "direction": "OUT"}):
            self.assertEqual(c.post(f"{self.url}/log", {"kind": "CALL", **body}, format="json").status_code, 201)
        t = self.as_(self.fad_head).get("/api/crm/reports/calls").json()
        self.assertEqual({k: t["totals"][k] for k in ("calls", "connected", "leads", "minutes", "outgoing_connected",
                                                      "outgoing_missed", "incoming_connected", "incoming_missed")},
                         {"calls": 3, "connected": 2, "leads": 1, "minutes": 10, "outgoing_connected": 1,
                          "outgoing_missed": 1, "incoming_connected": 1, "incoming_missed": 0})
        self.assertEqual((t["people"][0]["calls"], t["people"][0]["connected"]), (3, 2))
        self.assertEqual(self.as_(self.ft_head).get("/api/crm/reports/calls").json()["totals"]["calls"], 0)
        self.assertEqual(self.as_(self.fad_head).get("/api/crm/reports/calls?start=x").status_code, 400)

    def test_dashboard_groups_services_regardless_of_case(self):
        self.lead(self.exec1, business_unit=self.agency, phone="+91 90000 00009", interest="SEO")
        d = self.as_(self.fad_head).get("/api/dashboards/department")
        self.assertEqual(d.status_code, 200, d.content)
        self.assertEqual([(s["name"].lower(), s["leads"]) for s in d.json()["services"]], [("seo", 2)])
