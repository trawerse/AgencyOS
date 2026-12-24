"""Consent, access exports and erasure for one data principal (a ``crm.Contact``)."""

import json
from datetime import date, datetime
from decimal import Decimal

from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import F, Model
from django.utils import timezone

from apps.core.models import Attachment, NumberSequence
from apps.core.numbering import financial_year
from apps.core.services import log_activity

from .models import ConsentRecord, PrivacyNotice, Purpose

# Fields never written into an access export: internal keys and secrets, not the person's data.
_SKIP = {"organisation", "custom_data", "version", "created_by", "updated_by", "password", "invite_hash",
         "token_version", "phone_normalized", "email_normalized", "deleted_by", "import_job", "merged_into"}


def next_number(prefix: str) -> str:
    fy = financial_year()
    return f"{prefix}/{fy}/{NumberSequence.next(f'privacy-{prefix}-{fy}'):04d}"


# ------------------------------------------------------------------ consent
def current_consents(contact) -> dict[str, ConsentRecord | None]:
    latest: dict[str, ConsentRecord | None] = {p: None for p in Purpose.values}
    for rec in contact.consents.all():  # newest first
        if latest.get(rec.purpose) is None:
            latest[rec.purpose] = rec
    return latest


def log_consent(contact, purpose: str, granted: bool, *, by=None, method: str = "VERBAL", evidence: str = "",
                at=None) -> ConsentRecord:
    """Append to the consent log only; for modules that already store the flag themselves."""
    notice = PrivacyNotice.current()
    return ConsentRecord.objects.create(contact=contact, purpose=purpose, granted=granted, method=method,
                                        evidence=evidence[:300], recorded_by=by, recorded_at=at or timezone.now(),
                                        notice_version=notice.version if notice else "")


@transaction.atomic
def record_consent(contact, purpose: str, granted: bool, *, method: str, by=None, evidence: str = "",
                   at=None) -> ConsentRecord:
    """Append a consent record and mirror it onto the flags other modules read."""
    rec = log_consent(contact, purpose, granted, by=by, method=method, evidence=evidence, at=at)
    if purpose == Purpose.MARKETING:
        contact.marketing_consent = granted
        contact.consent_at = rec.recorded_at
        contact.save(update_fields=["marketing_consent", "consent_at", "updated_at"])
    elif purpose == Purpose.PROFILE_SHARING:
        from apps.recruitment.models import Candidate

        Candidate.objects.filter(contact=contact).update(share_consent=granted, share_consent_at=rec.recorded_at)
    log_activity(by, "consent.granted" if granted else "consent.withdrawn", contact, label=contact.name,
                 purpose=purpose, method=method)
    return rec


# ------------------------------------------------------------------ access export
def _value(v):
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    if isinstance(v, Model):
        return str(v)
    return v


def _row(obj) -> dict:
    out = {}
    for f in obj._meta.concrete_fields:
        if f.name in _SKIP or f.name == "id":
            continue
        if f.is_relation:
            rel = getattr(obj, f.name, None)
            out[f.name] = str(rel) if rel is not None else None
        else:
            out[f.name] = _value(getattr(obj, f.attname))
    return out


def _sections(contact) -> dict[str, list]:
    from apps.academy.models import Student
    from apps.admissions.models import Applicant
    from apps.crm.models import Activity, Lead, LeadContact
    from apps.finance.models import Invoice
    from apps.recruitment.models import Candidate

    return {
        "relationships": list(contact.relationships.select_related("department", "business_unit")),
        "enquiries": list(Lead.all_objects.filter(contact=contact)),
        "enquiry_contacts": list(LeadContact.objects.filter(lead__contact=contact)),
        "activities": list(Activity.objects.filter(contact=contact).exclude(is_personal=True)),
        "academy_students": list(Student.objects.filter(contact=contact).select_related("academy")),
        "education_applicants": list(Applicant.objects.filter(contact=contact)),
        "job_candidates": list(Candidate.objects.filter(contact=contact)),
        "invoices": list(Invoice.objects.filter(contact=contact)),
        "consents": list(contact.consents.all()),
    }


def access_export(contact) -> dict:
    """Everything held about the person, readable by them (DPDP s.11: right to access)."""
    data = {"generated_at": timezone.now().isoformat(), "person": _row(contact)}
    for name, rows in _sections(contact).items():
        data[name] = [_row(r) for r in rows]
    portal = getattr(contact, "portal_account", None) if hasattr(contact, "portal_account") else None
    if portal:
        data["portal_account"] = {"email": portal.email, "status": portal.status,
                                  "last_login_at": _value(portal.last_login_at)}
    return data


def attach_export(request_obj, contact) -> None:
    body = json.dumps(access_export(contact), indent=2, ensure_ascii=False, default=str)
    name = f"{request_obj.number.replace('/', '-')}.json"
    request_obj.export_file.save(name, ContentFile(body.encode("utf-8")), save=True)


# ------------------------------------------------------------------ erasure
def erasure_summary(contact) -> dict:
    """What erasure would change, and what the law makes us keep."""
    s = _sections(contact)
    return {
        "anonymised": {k: len(v) for k, v in s.items() if k not in ("invoices", "consents", "relationships")},
        "retained": {"invoices": len(s["invoices"])},
        "retained_reason": "Tax invoices and receipts are kept for 8 years under the GST and Income-tax Acts; "
                           "their billing name stays on the issued document.",
        "already_erased": bool(contact.anonymised_at),
    }


def _erase_files(objs) -> int:
    n = 0
    for obj in objs:
        ct = ContentType.objects.get_for_model(obj)
        for a in Attachment.objects.filter(content_type=ct, object_id=obj.pk):
            a.file.delete(save=False)
            a.delete()
            n += 1
    return n


@transaction.atomic
def anonymise_contact(contact, *, by=None, reason: str = "") -> dict:
    """Erase personal details in place. Records stay (counts, revenue, audit) but no longer identify anyone."""
    from apps.academy.models import Student
    from apps.admissions.models import Applicant
    from apps.crm.models import Activity, Lead, LeadContact
    from apps.portal.models import PortalAccount
    from apps.recruitment.models import Candidate

    if contact.anonymised_at:
        return {"already": True}
    label = f"Erased person {contact.pk}"
    s = _sections(contact)
    leads = s["enquiries"]
    Lead.all_objects.filter(pk__in=[x.pk for x in leads]).update(
        name=label, phone="", phone_normalized="", email="", email_normalized="", company="", notes="",
        lost_note="", next_action="", utm={}, custom_data={})
    LeadContact.objects.filter(lead__in=leads).delete()
    Activity.objects.filter(contact=contact).update(subject="Erased", body="", location="")
    Activity.objects.filter(lead__in=leads).update(body="", location="")
    Student.objects.filter(contact=contact).update(guardian_name="", guardian_phone="", institution="", notes="",
                                                   custom_data={})
    Applicant.objects.filter(contact=contact).update(guardian_name="", guardian_phone="", notes="", custom_data={})
    cands = list(Candidate.objects.filter(contact=contact))
    Candidate.objects.filter(contact=contact).update(
        headline="", current_title="", current_employer="", current_salary=None, expected_salary=None,
        languages=[], notes="", share_consent=False, custom_data={})
    from apps.recruitment.models import CandidateExperience, CandidateQualification

    CandidateExperience.objects.filter(candidate__in=cands).update(employer="", location="", description="")
    CandidateQualification.objects.filter(candidate__in=cands).update(institution="", score="")
    files = _erase_files([contact, *leads, *s["academy_students"], *s["education_applicants"], *cands])
    for c in cands:
        for d in c.documents.all():
            if d.attachment:
                d.attachment.file.delete(save=False)
                d.attachment.delete()
                files += 1
        c.documents.update(number="", note="", issuing_country="")
    for a in s["education_applicants"]:
        for d in a.documents.all():
            if d.attachment:
                d.attachment.file.delete(save=False)
                d.attachment.delete()
                files += 1
        a.documents.update(number="", note="", issuing_country="")
    PortalAccount.objects.filter(contact=contact).update(
        email=f"erased-{contact.pk}@invalid.local", password="!", status="DISABLED", token_version=F("token_version") + 1)
    contact.relationships.update(notes="")
    for f in ("phone", "phone_normalized", "alt_phone", "whatsapp", "email", "email_normalized", "address",
              "occupation", "company", "notes", "city", "state"):
        setattr(contact, f, "")
    contact.name = label
    contact.date_of_birth = None
    contact.custom_data = {}
    contact.marketing_consent = False
    contact.anonymised_at = timezone.now()
    contact.save()
    result = {"leads": len(leads), "students": len(s["academy_students"]),
              "applicants": len(s["education_applicants"]), "candidates": len(cands), "files": files}
    log_activity(by, "privacy.erased", contact, label=label, reason=reason[:200], **result)
    return result
