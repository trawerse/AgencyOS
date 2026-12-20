"""Stage 6 demo data, and full coverage: privacy (notice, consents, requests, breaches, retention), MFA for the
privileged demo users (development code 000000), the records no earlier stage created (attachments, imports,
report downloads, director grants, settings, preferences) and, last, every status and option of every choice
field, so each screen, filter and badge has something to show.

Anything that touches the ledger goes through the finance services, so the trial balance still balances."""

import io
import random
import re
from datetime import date, timedelta
from decimal import Decimal

from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.db import IntegrityError, models, transaction
from django.utils import timezone

D = Decimal


def purge() -> None:
    from apps.accounts.models import MFADevice, RecoveryCode
    from apps.approvals.models import ApprovalPolicy
    from apps.core.models import NotificationPreference
    from apps.privacy.models import (
        Breach,
        ConsentRecord,
        DataRequest,
        PrivacyNotice,
        RetentionPolicy,
    )
    from apps.reports.models import DashboardGrant, ReportJob

    for m in (ConsentRecord, DataRequest, Breach, PrivacyNotice, RetentionPolicy, ReportJob, DashboardGrant,
              RecoveryCode, MFADevice, NotificationPreference):
        m.objects.all().delete()
    from apps.approvals.models import ApprovalRequest

    ApprovalRequest.objects.filter(policy__name__in=(LONG_LEAVE, PETTY)).delete()
    ApprovalPolicy.objects.filter(name__in=(LONG_LEAVE, PETTY)).delete()


LONG_LEAVE = "Long leave (over 5 days)"
PETTY = "Petty expense up to ₹500"


def _quiet(fn, *a, **kw):
    """Run one seeding step in its own savepoint; a step that doesn't fit the current data is skipped."""
    try:
        with transaction.atomic():
            return fn(*a, **kw)
    except Exception as e:  # noqa: BLE001 - demo seeding reports and continues
        return e


# ------------------------------------------------------------------ privacy
NOTICE = """## Who we are
FyndBiz Global Private Limited and its divisions: FyndAds, Fynd Tech, FyndBiz Job Consultancy, FyndBiz Abroad Job
Consultancy, Study Abroad and India Education.

## What we collect and why
- Your name, phone and email, to answer your enquiry and provide the service you ask for.
- Education, work history and identity documents, only where a course, admission or job application needs them.
- Payment details for fees and invoices.

## How long we keep it
Until the purpose is served, then as long as the law requires. Tax records are kept for 8 years. Enquiries that
go no further are erased after 3 years.

## Your rights
You can ask for a copy of your data, correct it, have it erased, withdraw consent, nominate someone to act for
you, or raise a grievance. We answer within 30 days.

## Contact
Grievance officer: Anita Bhat, privacy@fyndbiz.example"""


def seed_privacy(cmd, users) -> dict:
    from apps.crm.models import Contact
    from apps.privacy import retention, services
    from apps.privacy.models import Breach, ConsentRecord, DataRequest, PrivacyNotice

    rnd = random.Random(60)
    now = timezone.now()
    admin, anita = users["admin"], users["anita"]
    old = PrivacyNotice.objects.create(version="0.9", body=NOTICE.replace("3 years", "5 years"),
                                       grievance_officer="Anita Bhat", grievance_email="privacy@fyndbiz.example",
                                       published_at=now - timedelta(days=200), created_by=admin)
    PrivacyNotice.objects.filter(pk=old.pk).update(created_at=now - timedelta(days=210))
    PrivacyNotice.objects.create(version="1.0", body=NOTICE, grievance_officer="Anita Bhat",
                                 grievance_email="privacy@fyndbiz.example", published_at=now - timedelta(days=60),
                                 created_by=admin)
    PrivacyNotice.objects.create(version="1.1", body=NOTICE + "\n\n## Cookies\nThe portal uses one session cookie.",
                                 grievance_officer="Anita Bhat", grievance_email="privacy@fyndbiz.example",
                                 created_by=admin)

    # Consent history: marketing and profile sharing, granted and withdrawn, captured every way.
    contacts = list(Contact.objects.filter(anonymised_at__isnull=True).order_by("pk")[:60])
    methods = [m for m, _ in ConsentRecord.Method.choices]
    n = 0
    for i, c in enumerate(contacts):
        at = now - timedelta(days=rnd.randint(5, 150))
        services.log_consent(c, "SERVICE", True, by=c.owner, method=methods[i % len(methods)], at=at,
                             evidence="Enquiry form" if i % 2 else "Walk-in, recorded by counsellor")
        n += 1
        if c.marketing_consent or i % 3 == 0:
            services.log_consent(c, "MARKETING", True, by=c.owner, method=methods[(i + 1) % len(methods)],
                                 at=at + timedelta(minutes=5), evidence="Ticked 'Send me offers'")
            n += 1
            if i % 7 == 0:
                services.record_consent(c, "MARKETING", False, method="WRITTEN", by=c.owner,
                                        evidence="Replied STOP to the WhatsApp offer", at=at + timedelta(days=20))
                n += 1
    for c in Contact.objects.filter(candidates__share_consent=True).distinct()[:20]:
        services.log_consent(c, "PROFILE_SHARING", True, by=c.owner, method="WRITTEN",
                             evidence="Signed consent on the registration form", at=now - timedelta(days=30))
        n += 1
    for c in Contact.objects.filter(portal_account__isnull=False)[:10]:
        services.log_consent(c, "PORTAL", True, by=None, method="PORTAL", evidence="Accepted on portal sign-up",
                             at=now - timedelta(days=20))
        n += 1

    # Requests: every kind and status, one overdue.
    spare = [c for c in Contact.objects.filter(anonymised_at__isnull=True, students__isnull=True,
                                               candidates__isnull=True, applicants__isnull=True,
                                               invoices__isnull=True, portal_account__isnull=True)
             .order_by("-pk")[:8]]

    def req(kind, contact, days_ago, status="OPEN", verified=False, details="", resolution=""):
        received = now - timedelta(days=days_ago)
        r = DataRequest.objects.create(
            number=services.next_number("DPR"), kind=kind, contact=contact, received_at=received,
            requester_name=contact.name if contact else "Unknown caller",
            requester_email=(contact.email if contact else "") or "someone@example.com",
            requester_phone=contact.phone if contact else "", details=details, identity_verified=verified,
            assigned_to=anita, created_by=anita, status="OPEN")
        if status == "IN_PROGRESS":
            r.status = "IN_PROGRESS"
            r.save(update_fields=["status"])
        if status in ("COMPLETED", "REJECTED"):
            r.status, r.resolution = status, resolution
            r.completed_at, r.completed_by = received + timedelta(days=min(days_ago - 1, 9)), anita
            r.save()
        return r

    c = iter(spare)
    a = req("ACCESS", next(c, None), 6, "IN_PROGRESS", True, "Wants to know what we hold about her.")
    if a.contact:
        services.attach_export(a, a.contact)
    done = req("ACCESS", next(c, None), 45, "COMPLETED", True, "Asked by email for a copy.",
               "Sent the JSON copy by email on request.")
    if done.contact:
        services.attach_export(done, done.contact)
    req("CORRECTION", next(c, None), 3, "OPEN", False, "Phone number on file is wrong; new number given.")
    req("CORRECTION", next(c, None), 34, "IN_PROGRESS", True, "Name spelt wrongly on certificates.")  # overdue
    erased = req("ERASURE", next(c, None), 20, "OPEN", True, "Please delete everything about me.")
    if erased.contact:
        services.anonymise_contact(erased.contact, by=anita, reason=erased.number)
        erased.status, erased.completed_at, erased.completed_by = "COMPLETED", now - timedelta(days=12), anita
        erased.resolution = "Personal details erased. Tax records kept as the law requires."
        erased.save()
    req("ERASURE", next(c, None), 2, "OPEN", False, "Stop calling me and remove my number.")
    req("GRIEVANCE", next(c, None), 15, "REJECTED", True, "Complaint about a marketing call.",
        "The call was made with the person's recorded consent of 12 Sep; shared the record with them.")
    req("NOMINATION", next(c, None), 9, "OPEN", True, "Nominates her father to act for her.")

    # Breaches: each severity and status, one past the 72-hour Board deadline.
    def breach(title, sev, status, days, board=True, people=True, **kw):
        detected = now - timedelta(days=days)
        b = Breach.objects.create(
            number=services.next_number("BR"), title=title, severity=sev, status=status,
            detected_at=detected, occurred_at=detected - timedelta(hours=6), reported_by=anita,
            board_notified_at=detected + timedelta(hours=40) if board else None,
            principals_notified_at=detected + timedelta(days=2) if people else None,
            closed_at=detected + timedelta(days=10) if status == "CLOSED" else None, **kw)
        return b

    breach("Counsellor laptop stolen from car", "HIGH", "CLOSED", 90, data_categories="Names, phone numbers, passports",
           affected_count=38, description="Laptop with downloaded candidate documents stolen in Kochi.",
           actions_taken="Remote wipe confirmed; passwords reset; police report filed; candidates informed.")
    breach("Student list emailed to the wrong batch", "MEDIUM", "CONTAINED", 8, people=False,
           data_categories="Names, phone numbers", affected_count=24,
           description="A batch roster went to another batch's mailing list.",
           actions_taken="Recipients asked to delete; mailing lists separated.")
    breach("Shared drive link left public", "LOW", "OPEN", 4, board=False, people=False,
           data_categories="Names", affected_count=6, description="A folder of brochures included an enquiry sheet.")

    # Retention: the defaults, one switched off, and one nightly run on record.
    retention.ensure_policies()
    from apps.privacy.models import RetentionPolicy

    RetentionPolicy.objects.filter(key="read_notifications").update(active=False)
    ran = retention.run(["report_files", "privacy_exports"], user=admin)
    return {"consents": n, "requests": DataRequest.objects.count(), "breaches": Breach.objects.count(),
            "retention_run": sum(ran.values())}


# ------------------------------------------------------------------ MFA
def seed_mfa(users) -> int:
    """Privileged demo users have an authenticator enrolled; in development the code 000000 signs them in."""
    import pyotp

    from apps.accounts.models import MFADevice
    from apps.accounts.security import regenerate_recovery_codes
    from apps.rbac.models import UserRole

    ids = set(UserRole.objects.filter(role__is_privileged=True, user__is_active=True)
              .values_list("user_id", flat=True))
    for u in [u for u in users.values() if u.pk in ids]:
        MFADevice.objects.update_or_create(user=u, defaults={"secret": pyotp.random_base32(),
                                                             "confirmed_at": timezone.now(), "last_used_step": 0})
        regenerate_recovery_codes(u)
    return len(ids)


# ------------------------------------------------------------------ records no earlier stage created
def _png(label: str) -> bytes:
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (480, 300), (247, 246, 243))
    ImageDraw.Draw(img).text((24, 24), label, fill=(55, 53, 47))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def _pdf(label: str) -> bytes:
    body = f"BT /F1 18 Tf 72 720 Td ({label}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>stream\n" % len(body) + body + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % x for x in offs)
    return out + b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objs) + 1, xref)


def _attach(obj, name, data, mime, by):
    import hashlib

    from apps.core.models import Attachment

    return Attachment.objects.create(content_type=ContentType.objects.get_for_model(obj), object_id=obj.pk,
                                     file=ContentFile(data, name=name), name=name, size=len(data), mime_type=mime,
                                     sha256=hashlib.sha256(data).hexdigest(), scan_status="CLEAN", uploaded_by=by)


def seed_records(cmd, users, depts) -> dict:
    from apps.accounts.models import LoginEvent, UserSession
    from apps.core.models import Notification, NotificationPreference, SystemSetting
    from apps.crm.models import Contact, ImportJob
    from apps.projects.models import Project
    from apps.recruitment.models import (
        Candidate,
        CandidateDocument,
        CandidateExperience,
        CandidateQualification,
    )
    from apps.reports.models import DashboardGrant, ReportJob

    rnd = random.Random(61)
    now = timezone.now()
    admin, hr = users["admin"], users["hr"]
    out = {}

    # Files on records, and the documents candidates uploaded.
    n = 0
    for p in Project.objects.order_by("pk")[:4]:
        _attach(p, f"{p.key}-brief.pdf", _pdf(f"{p.name}: project brief"), "application/pdf", p.manager or admin)
        _attach(p, f"{p.key}-moodboard.png", _png(f"{p.name}: moodboard"), "image/png", p.manager or admin)
        n += 2
    for c in Contact.objects.filter(anonymised_at__isnull=True).order_by("pk")[:3]:
        _attach(c, "id-proof.pdf", _pdf(f"ID proof: {c.name}"), "application/pdf", c.owner or admin)
        n += 1
    for d in CandidateDocument.objects.filter(status__in=["RECEIVED", "VERIFIED"], attachment__isnull=True)[:12]:
        a = _attach(d.candidate, f"{d.document_type.name.lower().replace(' ', '-')}.pdf",
                    _pdf(f"{d.document_type.name}: {d.candidate.contact.name}"), "application/pdf", admin)
        d.attachment = a
        d.save(update_fields=["attachment"])
        n += 1
    out["files"] = n

    # Candidate work history and qualifications.
    for c in Candidate.objects.select_related("contact")[:15]:
        CandidateExperience.objects.create(candidate=c, title=c.current_title or "Staff nurse",
                                           employer=c.current_employer or "Aster Medcity", location="Kochi",
                                           start_date=date(2021, 6, 1), is_current=True,
                                           description="Ward duties, patient records, shift handovers.")
        CandidateExperience.objects.create(candidate=c, title="Trainee", employer="Lakeshore Hospital",
                                           location="Kochi", start_date=date(2019, 7, 1), end_date=date(2021, 5, 31))
        CandidateQualification.objects.create(candidate=c, level=c.highest_qualification or "GRADUATE",
                                              title="B.Sc Nursing" if "nurse" in (c.headline or "").lower() else
                                              "Diploma", institution="Govt. College, Kottayam", year=2019,
                                              score=f"{rnd.randint(62, 88)}%")
    out["experience"] = CandidateExperience.objects.count()

    # A finished lead import with its spreadsheet, one that failed, one rolled back.
    csv = "name,phone,email,city,source\nAnu Thomas,9847012345,anu@example.com,Kochi,Website\n" \
          "Rahul K,9847000001,,Thrissur,Instagram\nBad row,,,,\n"
    for status, created, errs, back in (("COMPLETED", 2, 1, None), ("FAILED", 0, 3, None),
                                        ("ROLLED_BACK", 2, 0, now - timedelta(days=2))):
        ImportJob.objects.create(
            entity="lead", status=status, file=ContentFile(csv.encode(), name="leads.csv"),
            original_name=f"expo-leads-{status.lower()}.csv", headers=["name", "phone", "email", "city", "source"],
            sample=[["Anu Thomas", "9847012345", "anu@example.com", "Kochi", "Website"]], total_rows=3,
            mapping={"name": "name", "phone": "phone", "email": "email", "city": "city", "source": "source"},
            options={"duplicates": "SKIP"}, department=depts["FAD"], processed_rows=3, created_count=created,
            duplicate_count=0, error_count=errs, created_by=users.get("sara", admin),
            errors=[{"row": 4, "error": "A name and a phone or email are needed"}] if errs else [],
            finished_at=now - timedelta(days=3), rolled_back_at=back)
    out["imports"] = ImportJob.objects.count()

    # Report downloads: ready, failed, queued.
    for rep, fmt, status in (("department", "xlsx", "DONE"), ("collections", "csv", "DONE"),
                             ("attendance", "pdf", "FAILED"), ("pnl", "xlsx", "QUEUED"), ("pnl", "pdf", "RUNNING")):
        j = ReportJob.objects.create(user=users["anita"] if rep in ("collections", "pnl") else admin, report=rep,
                                     params={"start": f"{now:%Y}-04-01"}, format=fmt, status=status,
                                     rows=42 if status == "DONE" else 0,
                                     error="The report took too long; try a shorter period." if status == "FAILED" else "",
                                     started_at=now - timedelta(hours=2), finished_at=now - timedelta(hours=2)
                                     if status in ("DONE", "FAILED") else None)
        if status == "DONE":
            j.file.save(f"{rep}.{fmt}", ContentFile(b"Report,Value\nRows,42\n"), save=True)
    out["reports"] = ReportJob.objects.count()

    # The director sees only the widgets granted to them.
    from apps.reports.dashboards import WIDGETS

    keys = ["revenue", "leads", "projects"] if all(k in WIDGETS for k in ("revenue", "leads", "projects")) \
        else list(WIDGETS)[:3]
    for k in keys:
        DashboardGrant.objects.get_or_create(user=users["director"], widget=k, defaults={"granted_by": admin})
    out["grants"] = len(keys)

    # Settings and notification preferences.
    for key, value, desc in (("finance.payment_terms_days", 15, "Default invoice due period"),
                             ("finance.expense_approval_above", 25000, "Direct expenses above this need approval"),
                             ("recruitment.registration_fee_cap", 5000, "Legal cap on candidate registration fees"),
                             ("support.business_hours", {"start": "09:30", "end": "18:30"}, "SLA working hours")):
        SystemSetting.objects.update_or_create(key=key, defaults={"value": value, "description": desc,
                                                                  "updated_by": admin})
    for u, kind, in_app, email in ((users["rahul"], "LEAD", True, False), (users["rahul"], "FOLLOW_UP", True, True),
                                   (users["sara"], "APPROVAL", True, True), (hr, "LEAVE", False, True)):
        NotificationPreference.objects.update_or_create(user=u, kind=kind, defaults={"in_app": in_app,
                                                                                     "email": email})

    # Sign-in history with every outcome, mobile sessions, security and sharing notices.
    for outcome in ("FAILED", "LOCKED", "INACTIVE", "MFA_FAILED", "LOGOUT"):
        u = users["karan"] if outcome == "INACTIVE" else users["rahul"]
        e = LoginEvent.objects.create(user=u, email=u.email, outcome=outcome, channel="WEB", ip="49.37.12.8",
                                      user_agent="Mozilla/5.0 (Windows NT 10.0) Chrome/131")
        LoginEvent.objects.filter(pk=e.pk).update(created_at=now - timedelta(hours=rnd.randint(2, 200)))
    LoginEvent.objects.create(user=users["rahul"], email=users["rahul"].email, outcome="SUCCESS", channel="MOBILE",
                              ip="106.51.4.20", user_agent="TrawerseERP/1.0 (Android 14)")
    UserSession.objects.create(user=users["rahul"], kind="MOBILE", refresh_jti=f"demo-{rnd.getrandbits(64):x}",
                               device_name="Pixel 8", ip="106.51.4.20", user_agent="TrawerseERP/1.0 (Android 14)")
    Notification.objects.create(recipient=users["rahul"], kind="SECURITY", title="New sign-in from Pixel 8",
                                body="If this wasn't you, sign out other sessions in Settings → Security.",
                                link="/settings/security")
    Notification.objects.create(recipient=users["kiran"], actor=users["sara"], kind="SHARE",
                                title="Sara Thomas shared a project with you",
                                body="Northwind holiday campaign · view only", link="/projects")
    return out


# ------------------------------------------------------------------ finance: every status, through the services
def seed_finance_options(users, depts) -> dict:
    from apps.approvals import engine as approvals
    from apps.clients.models import Client
    from apps.finance import ledger, services
    from apps.finance.models import (
        Bill,
        Invoice,
        JournalEntry,
        Payment,
        PaymentLink,
        Vendor,
    )

    anita, deepak = users["anita"], users["deepak"]
    today = timezone.localdate()
    A = ledger.account
    done, skipped = [], {}

    def step(name, fn):
        r = _quiet(fn)
        (skipped.__setitem__(name, str(r)[:160]) if isinstance(r, Exception) else done.append(name))

    def reject(req, why):
        req.refresh_from_db()
        approver = req.pending_approvers.order_by("pk").first()
        approvals.decide(req, approver, "REJECTED", why)

    client = Client.objects.get(name="Pulse Fitness")

    def cancelled_invoice():
        inv = services.save_invoice(None, {"client_id": client.pk, "department_id": depts["FAD"].pk,
                                           "lines": [{"description": "Event shoot (cancelled)", "hsn_sac": "998361",
                                                      "rate": "30000", "tax_rate": "18"}]}, deepak)
        services.issue_invoice(inv, deepak)
        inv.refresh_from_db()
        services.cancel_invoice(inv, deepak, "Client cancelled the event before work began")
    step("invoice cancelled + reversal", cancelled_invoice)

    def debit_note():
        base = Invoice.objects.filter(kind="INVOICE", status__in=["ISSUED", "PARTIAL", "PAID"]).first()
        dn = services.save_invoice(None, {"kind": "DEBIT_NOTE", "against_id": base.pk, "lines": [
            {"description": "Extra reels requested in the month", "hsn_sac": "998361", "rate": "12000",
             "tax_rate": "18"}]}, deepak)
        services.issue_invoice(dn, deepak)
    step("debit note", debit_note)

    for mode in ("CASH", "CHEQUE", "UPI", "CARD"):
        step(f"receipt {mode}", lambda mode=mode: services.record_receipt({
            "client_id": client.pk, "amount": "5000", "mode": mode, "date": today.isoformat(),
            "reference": f"Advance by {mode.lower()}", "department_id": depts["FAD"].pk}, deepak))

    def bounced():
        r = services.record_receipt({"client_id": client.pk, "amount": "15000", "mode": "CHEQUE",
                                     "date": (today - timedelta(days=6)).isoformat(), "reference": "Cheque 004512",
                                     "department_id": depts["FAD"].pk}, deepak)
        services.cancel_receipt(r, deepak, "Cheque bounced: insufficient funds")
    step("receipt cancelled", bounced)

    vendor = Vendor.objects.get(name__startswith="Pixel")

    def bill(ref, amount="18000"):
        return services.save_bill(None, {"vendor_id": vendor.pk, "vendor_ref": ref, "date": today.isoformat(),
                                         "due_date": (today + timedelta(days=15)).isoformat(),
                                         "department_id": depts["FAD"].pk, "lines": [
                                             {"description": "Flyers", "account_id": A("marketing").pk,
                                              "amount": amount, "tax_rate": "12"}]}, deepak)
    step("bill draft", lambda: bill("PPH/DRAFT"))

    def bill_rejected():
        b = bill("PPH/230")
        services.submit_bill(b, deepak)
        b.refresh_from_db()
        reject(b.approval, "Duplicate of PPH/221")
    step("bill rejected", bill_rejected)

    def bill_approved():
        b = bill("PPH/231", "40000")
        services.submit_bill(b, deepak)
        b.refresh_from_db()
        from apps.core.demo_stage4 import _approve_all

        _approve_all(b.approval)
        b.refresh_from_db()
        return b

    def bill_partial():
        b = bill_approved()
        services.record_payment({"kind": "VENDOR", "vendor_id": vendor.pk, "amount": "10000", "mode": "UPI",
                                 "date": today.isoformat(), "department_id": depts["FAD"].pk,
                                 "allocations": [{"bill_id": b.pk, "amount": "10000"}]}, deepak)
    step("bill partial + UPI payment", bill_partial)

    def bill_cancelled():
        b = bill_approved()
        services.cancel_bill(b, deepak, "Supplier withdrew the invoice")
    step("bill cancelled", bill_cancelled)

    for mode in ("CHEQUE", "CARD", "ONLINE"):
        step(f"payment {mode}", lambda mode=mode: services.record_payment({
            "kind": "EXPENSE", "payee": {"CHEQUE": "Kerala Stationers", "CARD": "Canva Pro",
                                         "ONLINE": "Google Workspace"}[mode],
            "amount": "1800", "mode": mode, "pay_from_id": A("bank").pk, "expense_account_id": A("office").pk,
            "date": today.isoformat(), "department_id": depts["FIN"].pk, "notes": "Office expense"}, deepak))

    def refund():
        services.record_payment({"kind": "REFUND", "client_id": client.pk, "payee": client.name, "amount": "5000",
                                 "mode": "BANK", "pay_from_id": A("bank").pk, "date": today.isoformat(),
                                 "department_id": depts["FAD"].pk, "notes": "Refund of the unused advance"}, deepak)
    step("refund payment", refund)

    def expense_rejected():
        p = services.record_payment({"kind": "EXPENSE", "payee": "Marriott Kochi", "amount": "95000", "mode": "BANK",
                                     "pay_from_id": A("bank").pk, "expense_account_id": A("travel").pk,
                                     "date": today.isoformat(), "department_id": depts["FT"].pk,
                                     "notes": "Team offsite"}, deepak)
        p.refresh_from_db()
        if p.approval_id:
            reject(p.approval, "Not budgeted this quarter")
    step("expense rejected", expense_rejected)

    def payment_cancelled():
        p = services.record_payment({"kind": "EXPENSE", "payee": "Ola Cabs", "amount": "900", "mode": "CASH",
                                     "pay_from_id": A("petty_cash").pk, "expense_account_id": A("travel").pk,
                                     "date": today.isoformat(), "department_id": depts["FT"].pk}, deepak)
        services.cancel_payment(p, deepak, "Entered twice")
    step("payment cancelled", payment_cancelled)

    def adjustment():
        e = services.save_journal(None, {"date": today.isoformat(), "kind": "ADJUSTMENT", "department_id":
                                         depts["FIN"].pk, "narration": "Reclassify hosting booked as office expense",
                                         "lines": [{"account_id": A("hosting").pk, "debit": "4200"},
                                                   {"account_id": A("office").pk, "credit": "4200"}]}, anita)
        services.submit_journal(e, anita)
    step("adjustment journal (awaiting approval)", adjustment)
    step("draft journal", lambda: services.save_journal(None, {
        "date": today.isoformat(), "kind": "ADJUSTMENT", "department_id": depts["FIN"].pk,
        "narration": "Accrue December electricity (draft)",
        "lines": [{"account_id": A("utilities").pk, "debit": "22000"}, {"account_id": A("bank").pk, "credit": "22000"}]},
        anita))

    def links():
        inv = Invoice.objects.filter(kind="INVOICE", status__in=["ISSUED", "PARTIAL"]).first()
        for status, days in (("CANCELLED", 3), ("EXPIRED", 40)):
            PaymentLink.objects.create(token=f"demo-{status.lower()}-{inv.pk}", kind="INVOICE", invoice=inv,
                                       amount=inv.total, description=f"Invoice {inv.number}",
                                       customer_name=inv.bill_to_name, customer_email=inv.bill_to_email,
                                       provider="TEST", url=f"/pay/demo-{status.lower()}-{inv.pk}", status=status,
                                       provider_link_id=f"demo_{status.lower()}_{inv.pk}",
                                       expires_at=timezone.now() - timedelta(days=days - 30),
                                       created_by=deepak)
    step("payment links cancelled/expired", links)
    return {"done": done, "skipped": skipped,
            "journals": JournalEntry.objects.count(), "bills": Bill.objects.count(),
            "payments": Payment.objects.count()}


def seed_approval_options(users, depts) -> dict:
    """A policy using every approver type, plus requests that are rejected, cancelled and commented on."""
    from apps.approvals import engine as approvals
    from apps.approvals.models import ApprovalPolicy, ApprovalStep
    from apps.attendance.models import LeaveRequest

    pol = ApprovalPolicy.objects.create(kind="LEAVE", name=LONG_LEAVE, department=depts["FAD"],
                                        min_amount=D("5"), is_active=True, position=9)
    ApprovalStep.objects.create(policy=pol, level=1, approver_type="TEAM_LEAD")
    ApprovalStep.objects.create(policy=pol, level=2, approver_type="BU_HEAD")
    ApprovalStep.objects.create(policy=pol, level=3, approver_type="USER", user=users["hr"])
    out = {}
    leave = LeaveRequest.objects.filter(user__department=depts["FAD"]).order_by("-pk").first()
    for i, outcome in enumerate(("PENDING", "REJECTED", "CANCELLED")):
        r = _quiet(approvals.submit, "LEAVE", requester=leave.user, title=f"Leave: {leave.user.full_name}",
                   subject=None, amount=D(6 + i), department=depts["FAD"], subject_label="Annual leave, 6 days",
                   subject_link="/leave", description="Family wedding in Thrissur")
        if isinstance(r, Exception):
            out[outcome] = str(r)[:120]
            continue
        if r.pending_approvers.exists():
            first = r.pending_approvers.order_by("pk").first()
            _quiet(approvals.decide, r, first, "COMMENTED", "Who covers your follow-ups that week?")
            if outcome == "REJECTED":
                _quiet(approvals.decide, r, first, "REJECTED", "Peak admissions week; please move by a week")
        if outcome == "CANCELLED":
            _quiet(approvals.cancel, r, r.requester, "Plans changed")
        out[outcome] = "ok"
    return out


def seed_remaining_options(users, depts) -> dict:
    """Options only a service can produce: payroll runs in draft, pending and rejected, an approval granted
    automatically within a policy's limit, and business units of the consultancy and support kinds."""
    from apps.approvals import engine as approvals
    from apps.approvals.models import ApprovalPolicy
    from apps.hr import payroll
    from apps.hr.models import PayrollRun
    from apps.orgs.models import BusinessUnit

    hr, out = users["hr"], {}
    today = timezone.localdate().replace(day=1)
    prev = lambda d, n: (d.replace(day=1) - timedelta(days=28 * n)).replace(day=1)

    def run(month, then, note):
        r, _ = payroll.prepare_run(month.strftime("%Y-%m"), hr)
        if then in ("PENDING", "REJECTED"):
            payroll.submit_run(r, hr)
            r.refresh_from_db()
        if then == "REJECTED":
            req = r.approval
            approver = req.pending_approvers.order_by("pk").first()
            approvals.decide(req, approver, "REJECTED", note)
        PayrollRun.objects.filter(pk=r.pk).update(note=note[:300])
        return then

    taken = set(PayrollRun.objects.values_list("month", flat=True))
    oldest = min(taken) if taken else today
    plan = [(today, "PENDING", "December payroll, waiting for the director's approval"),
            (prev(oldest, 1), "REJECTED", "Trial run before go-live: this month was paid on the old payroll system"),
            (prev(oldest, 2), "DRAFT", "Trial run before go-live, kept for comparison; never submitted")]
    for month, then, note in plan:
        if month in taken:
            continue
        r = _quiet(run, month, then, note)
        out[then] = "ok" if r == then else str(r)[:120]

    pol = ApprovalPolicy.objects.create(kind="EXPENSE", name=PETTY, min_amount=D("0"),
                                        max_amount=D("500"), auto_approve=True, is_active=True, position=0)
    r = _quiet(approvals.submit, "EXPENSE", requester=users["rahul"], title="Courier to client: signed contract",
               subject=None, amount=D("380"), department=users["rahul"].department,
               subject_label="Courier charges ₹380", subject_link="/approvals",
               description="Blue Dart, same-day delivery")
    out["AUTO"] = "ok" if not isinstance(r, Exception) else str(r)[:120]
    out["policy"] = pol.pk

    for code, name, kind, dept, desc in (
            ("FJCDK", "Domestic Placements Desk", "CONSULTANCY", "FJC", "Walk-in and corporate hiring desk"),
            ("HRAFO", "Front Office & Admin", "SUPPORT", "HRA", "Reception, facilities and travel desk")):
        if not BusinessUnit.objects.filter(code=code).exists():
            fields = {"code": code, "name": name, "kind": kind, "department": depts[dept]}
            if any(f.name == "description" for f in BusinessUnit._meta.fields):
                fields["description"] = desc
            BusinessUnit.objects.create(**fields)
    return out


# ------------------------------------------------------------------ every remaining option, by example
# Ledger and payroll records are covered above through their services; never clone them.
NO_CLONE = {"finance.journalentry", "finance.journalline", "finance.invoice", "finance.invoiceline",
            "finance.receipt", "finance.receiptallocation", "finance.bill", "finance.billline", "finance.payment",
            "finance.paymentallocation", "finance.financialperiod", "finance.paymentlink", "hr.payrollrun",
            "hr.payslip", "approvals.approvalrequest", "approvals.approvalaction", "approvals.approvalstep",
            "accounts.user", "accounts.mfadevice", "privacy.consentrecord", "privacy.datarequest", "privacy.breach",
            "core.activitylog", "core.idempotencykey", "core.numbersequence", "orgs.organisation",
            "orgs.businessunit", "orgs.department"}

READABLE = {"CANCELLED": "Cancelled at the client's request", "REJECTED": "Did not meet the requirements",
            "WITHDRAWN": "Withdrawn by the person", "TERMINATED": "Terminated by mutual agreement",
            "REFUSED": "Refused: insufficient funds shown", "LEFT": "Left within the guarantee period",
            "DROPPED": "Dropped out after two weeks", "DECLINED": "Took another offer"}

_SUFFIX = {"count": 900}


def _bump(value: str, field) -> str:
    """A unique variant of a code or number: the trailing digits move up into an unused range."""
    _SUFFIX["count"] += 1
    if isinstance(field, models.EmailField) and "@" in (value or ""):
        local, domain = value.split("@", 1)
        return f"{local.split('+')[0]}+{_SUFFIX['count']}@{domain}"
    m = re.search(r"(\d+)(\D*)$", value or "")
    if m:
        digits = m.group(1)
        new = str(int(digits) + _SUFFIX["count"]).zfill(len(digits))
        out = value[:m.start(1)] + new + m.group(2)
    else:
        out = f"{value or 'demo'}-{_SUFFIX['count']}"
    return out[:field.max_length] if getattr(field, "max_length", None) else out


def _decorate(obj, value) -> None:
    """Fill the fields that usually come with a status (when it happened, why)."""
    now = timezone.now()
    low = str(value).lower()
    if value == "INVITED" and hasattr(obj, "invite_expires_at"):  # not signed in yet: no password, invite open
        obj.password, obj.last_login_at, obj.invite_expires_at = "", None, now + timedelta(days=5)
    for f in obj._meta.concrete_fields:
        if f.is_relation or f.name in ("created_at", "updated_at"):
            continue
        name = f.name
        if isinstance(f, models.DateTimeField) and name in (f"{low}_at", "decided_at") and getattr(obj, name) is None:
            setattr(obj, name, now - timedelta(days=2))
        elif isinstance(f, models.DateField) and name in (f"{low}_on",) and getattr(obj, name) is None:
            setattr(obj, name, timezone.localdate() - timedelta(days=2))
        elif isinstance(f, (models.CharField, models.TextField)) and not f.choices and (
                name in ("cancel_reason", "cancelled_reason", "rejection_reason", "reject_reason", f"{low}_reason")
                or (name in ("reason", "note") and value in READABLE)) and not getattr(obj, name):
            setattr(obj, name, READABLE.get(value, f"Marked {low.replace('_', ' ')}")[:getattr(f, "max_length", 200) or 200])


def _spare_parent(new, f) -> None:
    """A required one-to-one needs a parent nobody else has: take one, and match the sibling links to it."""
    taken = type(new)._base_manager.values_list(f.attname, flat=True)
    spare = f.related_model._base_manager.exclude(pk__in=taken)
    if any(g.name == "email" for g in f.related_model._meta.concrete_fields):
        used = type(new)._base_manager.values_list("email", flat=True) if hasattr(new, "email") else []
        spare = spare.exclude(email="").exclude(email__in=used)
    if f.related_model.__name__ == "Application":
        from django.db.models import Count

        plenty = [r["stage"] for r in f.related_model._base_manager.values("stage").annotate(n=Count("pk"))
                  if r["n"] > 1 and r["stage"] not in ("REJECTED", "WITHDRAWN")]
        spare = spare.filter(stage__in=plenty)
    parent = spare.order_by("-pk").first()
    if parent is None:  # every parent is taken: make one more, copied from the newest
        newest = f.related_model._base_manager.order_by("-pk").first()
        if newest is None or f.related_model._meta.label_lower in NO_CLONE:
            raise IntegrityError(f"no spare {f.related_model._meta.model_name}")
        parent = _clone(newest, None, None)
    if f.related_model.__name__ == "Application":
        type(parent)._base_manager.filter(pk=parent.pk).update(stage="JOINED")
    setattr(new, f.attname, parent.pk)
    for g in type(new)._meta.concrete_fields:
        if g is f or g.primary_key:
            continue
        if g.is_relation and hasattr(parent, g.attname) and getattr(parent, g.attname) is not None:
            setattr(new, g.attname, getattr(parent, g.attname))
    return parent


def _clone(obj, field_name, value):
    model = type(obj)
    new = model._base_manager.get(pk=obj.pk)
    new.pk = None
    new.id = None
    if hasattr(new, "_state"):
        new._state.adding = True
    parents = []
    for f in model._meta.concrete_fields:
        if f.primary_key or f.name == field_name:
            continue
        if f.one_to_one:
            if f.null:
                setattr(new, f.attname, None)
            else:
                parents.append(_spare_parent(new, f))
        elif f.unique and isinstance(f, (models.CharField, models.SlugField)):
            setattr(new, f.attname, _bump(getattr(new, f.attname), f))
        elif f.unique and not f.null:
            raise IntegrityError(f"unique {f.name}")
        elif f.unique:
            setattr(new, f.attname, None)
    for c in model._meta.constraints:
        for fname in getattr(c, "fields", ()):
            f = model._meta.get_field(fname)
            if isinstance(f, (models.CharField, models.SlugField)) and fname != field_name and not f.choices:
                setattr(new, f.attname, _bump(getattr(new, f.attname), f))
    for group in model._meta.unique_together:
        for fname in group:
            f = model._meta.get_field(fname)
            if isinstance(f, (models.CharField, models.SlugField)) and fname != field_name and not f.choices:
                setattr(new, f.attname, _bump(getattr(new, f.attname), f))
    groups = [tuple(getattr(c, "fields", ())) for c in model._meta.constraints] + list(model._meta.unique_together)
    for group in groups:
        if group and not any(isinstance(model._meta.get_field(n), (models.CharField, models.SlugField))
                             and not model._meta.get_field(n).choices for n in group):
            _free_combo(new, group, field_name)
    for parent in parents:  # a portal account signs in with its contact's own email
        if hasattr(new, "email") and getattr(parent, "email", ""):
            new.email = parent.email
    if field_name is not None:
        setattr(new, field_name, value)
        _decorate(new, value)
    new.save()
    return new


def _free_combo(new, group, skip) -> None:
    """Move one link (another parent) or date (an earlier day) until no other record has the same combination."""
    model = type(new)
    fields = [model._meta.get_field(n) for n in group]

    def taken():
        return model._base_manager.filter(**{f.attname: getattr(new, f.attname) for f in fields}).exists()

    if not taken():
        return
    for f in sorted(fields, key=lambda g: g.is_relation):
        if f.name == skip:
            continue
        if f.is_relation:
            for pk in f.related_model._base_manager.order_by("?").values_list("pk", flat=True)[:40]:
                setattr(new, f.attname, pk)
                if not taken():
                    return
        elif isinstance(f, models.DateField):
            start = getattr(new, f.attname)
            for k in range(1, 60):
                setattr(new, f.attname, start - timedelta(days=k))
                if not taken():
                    return
    raise IntegrityError(f"no free {'/'.join(group)}")


def _reassign(mgr, f, value):
    """Give the value to an existing record whose current value other records also have, so no option is lost."""
    from django.db.models import Count

    for rel in mgr.model._meta.related_objects:
        if rel.one_to_one:
            mgr = mgr.filter(**{f"{rel.name}__isnull": True})
    common = (mgr.values(f.attname).annotate(n=Count("pk")).filter(n__gt=2).order_by("-n").first()
              or mgr.values(f.attname).annotate(n=Count("pk")).filter(n__gt=1).order_by("-n").first())
    if common is None:
        return None
    obj = mgr.filter(**{f.attname: common[f.attname]}).order_by("-pk").first()
    setattr(obj, f.attname, value)
    _decorate(obj, value)
    obj.save()
    return obj


def fill_options() -> dict:
    """For every choice value nobody has used yet, copy a real record of that kind and set the value."""
    from django.apps import apps

    filled, failed = 0, {}
    for model in apps.get_models():
        label = model._meta.label_lower
        if label in NO_CLONE or model._meta.app_label in ("admin", "auth", "contenttypes", "sessions"):
            continue
        mgr = model._base_manager
        if not mgr.exists():
            continue
        for f in model._meta.concrete_fields:
            if not f.choices or f.is_relation:
                continue
            have = set(mgr.values_list(f.attname, flat=True).distinct())
            for value in [c[0] for c in f.flatchoices if c[0] not in have]:
                samples = list(mgr.filter(**{f"{f.attname}__isnull": False}).order_by("?")[:6]) or [mgr.first()]
                for sample in samples:
                    r = _quiet(_clone, sample, f.attname, value)
                    if not isinstance(r, Exception):
                        break
                if isinstance(r, Exception):
                    r = _quiet(_reassign, mgr, f, value)
                if isinstance(r, Exception) or r is None:
                    failed[f"{label}.{f.name}={value}"] = str(r).split("\n")[0][:140] if r else "no spare record"
                else:
                    filled += 1
    return {"filled": filled, "failed": failed}


def close_first_period(users) -> str:
    """Close the first month of the year, so period locking has something to show. Done last: nothing after
    this posts into that month."""
    from apps.finance.models import FinancialPeriod

    p = FinancialPeriod.objects.order_by("start").first()
    if p is None:
        return "no periods"
    from apps.finance.ledger import close_period

    close_period(p, users["anita"], "Books closed after review")
    return f"closed {p.start:%b %Y}"
