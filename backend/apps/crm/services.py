"""Lead lifecycle rules (SRS Module 1–3). Views call these; nothing here trusts the caller's permissions except
where a function says so (``by`` is used for history and notifications)."""

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.automation.engine import emit
from apps.automation.models import Trigger
from apps.core.exceptions import Conflict
from apps.core.numbering import next_code
from apps.core.services import log_activity
from apps.orgs import calendar
from apps.rbac.engine import access_for

from . import normalize
from .models import Activity, Contact, ContactRelationship, Lead, LeadAssignment, LeadStageHistory, Pipeline, PipelineStage

S = Lead.Status
K = PipelineStage.Kind
M = LeadAssignment.Method

# Lead fields a pipeline stage may require.
REQUIRABLE = {
    "email": "Email", "phone": "Phone", "company": "Company", "city": "City", "interest": "Interest",
    "expected_revenue": "Expected revenue", "source": "Lead source", "notes": "Notes", "account": "Customer account",
    "lost_reason": "Lost reason", "next_follow_up_at": "Next follow-up", "next_action": "Next action",
}


# ------------------------------------------------------------------ helpers
def lead_code(department) -> str:
    prefix = getattr(department, "code", None) or "FB"
    return next_code(f"lead:{prefix}", f"{prefix}-L-")


def default_pipeline(department, business_unit=None) -> Pipeline:
    qs = Pipeline.objects.filter(department=department, is_active=True)
    p = None
    if business_unit is not None:
        p = qs.filter(business_unit=business_unit).order_by("-is_default", "position").first()
    p = p or qs.filter(business_unit__isnull=True).order_by("-is_default", "position").first() \
        or qs.order_by("-is_default", "position").first()
    if p is None:
        raise ValidationError({"department_id": f"{department} has no sales pipeline yet. Ask an administrator "
                                                f"to set one up in Settings → Pipelines."})
    return p


def _mini(lead: Lead) -> dict:
    return {"id": lead.pk, "code": lead.code, "name": lead.name, "status": lead.status,
            "department": getattr(lead.department, "name", None), "business_unit": getattr(lead.business_unit, "name", None),
            "owner": lead.owner.full_name if lead.owner_id else None, "created_at": lead.created_at.isoformat()}


def duplicates(user, *, phone: str = "", email: str = "", exclude=None) -> dict:
    """Leads with the same normalised phone or email. Only leads the user may see are described; others are
    counted (so nobody learns another division's data, but nobody creates a silent duplicate either)."""
    p, e = normalize.phone(phone), normalize.email(email)
    if not p and not e:
        return {"visible": [], "hidden_count": 0}
    q = Q()
    if p:
        q |= Q(phone_normalized=p)
    if e:
        q |= Q(email_normalized=e)
    qs = Lead.objects.filter(q).select_related("department", "business_unit", "owner")
    if exclude is not None:
        qs = qs.exclude(pk=exclude.pk)
    visible = list(access_for(user).filter(qs, "view")[:10])
    total = qs.count()
    return {"visible": [_mini(l) for l in visible], "hidden_count": max(total - len(visible), 0),
            "in_departments": sorted({d for d in qs.values_list("department__name", flat=True) if d})}


def match_contact(phone: str = "", email: str = "") -> Contact | None:
    p, e = normalize.phone(phone), normalize.email(email)
    q = Q()
    if p:
        q |= Q(phone_normalized=p)
    if e:
        q |= Q(email_normalized=e)
    return Contact.objects.filter(q).order_by("pk").first() if q else None


def ensure_relationship(contact: Contact, department, business_unit, kind, owner=None):
    rel, created = ContactRelationship.objects.get_or_create(
        contact=contact, department=department, business_unit=business_unit, kind=kind,
        defaults={"owner": owner})
    if not created and owner is not None and rel.owner_id is None:
        rel.owner = owner
        rel.save(update_fields=["owner"])
    return rel


def check_required(lead: Lead, stage: PipelineStage) -> None:
    missing = []
    for f in stage.required_fields or []:
        value = getattr(lead, f"{f}_id", None) if f in ("source", "account", "lost_reason") else getattr(lead, f, None)
        if value in (None, "", 0) or (f == "expected_revenue" and not value):
            missing.append(REQUIRABLE.get(f, f))
    if missing:
        raise ValidationError({"stage_id": f"Fill in {', '.join(missing)} before moving to “{stage.name}”."})


def require_next_step(lead: Lead) -> None:
    """SRS Module 3: every active lead has a next action and a follow-up date."""
    if lead.is_open and (not lead.next_follow_up_at or not (lead.next_action or "").strip()):
        raise ValidationError({"next_follow_up_at": "Every open lead needs a next action and follow-up date."})


def sync_next_step(lead: Lead, by=None) -> None:
    """Keep one planned follow-up activity mirroring the lead's next step (it shows in the planner)."""
    act = lead.activities.filter(is_next_step=True, status=Activity.Status.PLANNED).first()
    if not lead.is_open or not lead.next_follow_up_at:
        if act:
            act.status = Activity.Status.CANCELLED
            act.save(update_fields=["status", "updated_at"])
        return
    subject = (lead.next_action or "Follow up")[:200]
    if act is None:
        Activity.objects.create(kind=Activity.Kind.FOLLOW_UP, subject=subject, lead=lead, contact=lead.contact,
                                owner=lead.owner, department=lead.department, business_unit=lead.business_unit,
                                team=lead.team, due_at=lead.next_follow_up_at, is_next_step=True, created_by=by,
                                updated_by=by)
    elif (act.due_at, act.subject, act.owner_id) != (lead.next_follow_up_at, subject, lead.owner_id):
        act.due_at, act.subject, act.owner = lead.next_follow_up_at, subject, lead.owner
        act.reminded_at = act.escalated_at = None
        act.save()


# ------------------------------------------------------------------ create
@transaction.atomic
def create_lead(by, data: dict, *, method: str = M.CREATED, allow_duplicate: bool = False, import_job=None,
                assigned_by=None) -> Lead:
    """``data`` holds model field values (``department``, ``owner``, ``source`` … as instances)."""
    data = dict(data)
    tags = data.pop("tags", None)
    department = data.get("department")
    if department is None:
        raise ValidationError({"department_id": "Choose a department."})
    bu = data.get("business_unit")
    if bu is not None and bu.department_id != department.pk:
        raise ValidationError({"business_unit_id": "This unit belongs to another department."})
    phone_n, email_n = normalize.phone(data.get("phone")), normalize.email(data.get("email"))
    if not phone_n and not email_n:
        raise ValidationError({"phone": "Enter a phone number or an email address."})
    if not allow_duplicate:
        dup = Lead.objects.filter(Q(phone_normalized=phone_n) if phone_n else Q(pk__in=[]), department=department) \
            | Lead.objects.filter(Q(email_normalized=email_n) if email_n else Q(pk__in=[]), department=department)
        dup = dup.filter(status__in=Lead.OPEN_STATUSES)
        if dup.exists():
            raise Conflict("An open lead with this phone or email already exists in this department.",
                           code="duplicate_lead", extra={"duplicates": duplicates(by, phone=data.get("phone", ""),
                                                                                  email=data.get("email", ""))})
    pipeline = data.get("pipeline") or default_pipeline(department, bu)
    if pipeline.department_id != department.pk:
        raise ValidationError({"pipeline_id": "This pipeline belongs to another department."})
    stage = data.get("stage") or pipeline.first_stage()
    if stage is None or stage.pipeline_id != pipeline.pk:
        raise ValidationError({"stage_id": "Choose a stage of the lead's pipeline."})
    now = timezone.now()
    owner = data.get("owner")
    contact = data.get("contact") or match_contact(data.get("phone", ""), data.get("email", ""))
    if contact is None:
        contact = Contact.objects.create(
            name=data["name"], phone=data.get("phone", ""), phone_normalized=phone_n, email=data.get("email", ""),
            email_normalized=email_n, city=data.get("city", ""), company=data.get("company", ""),
            account=data.get("account"), source=data.get("source"), owner=owner or by, department=department,
            business_unit=bu, created_by=by, updated_by=by)
    due = calendar.add_working_minutes(department, now, calendar.first_contact_minutes(department))
    lead = Lead(**{k: v for k, v in data.items() if k not in ("pipeline", "stage", "contact")},
                pipeline=pipeline, stage=stage, contact=contact, phone_normalized=phone_n, email_normalized=email_n,
                code=lead_code(department), first_contact_due_at=due, stage_entered_at=now,
                assigned_at=now if owner else None, created_by=by, updated_by=by, import_job=import_job)
    if lead.team_id is None and owner is not None and getattr(owner, "team_id", None):
        lead.team_id = owner.team_id
    if not lead.next_follow_up_at:
        lead.next_follow_up_at = due
    if not (lead.next_action or "").strip():
        lead.next_action = "First contact"
    if stage.kind == K.LOST:
        raise ValidationError({"stage_id": "A new lead can't start as lost."})
    if stage.kind == K.WON:
        lead.status, lead.converted_at = S.WON, now
    lead.save()
    if tags:
        lead.tags.set(tags)
    ensure_relationship(contact, department, bu, ContactRelationship.Kind.PROSPECT, owner)
    LeadStageHistory.objects.create(lead=lead, pipeline=pipeline, to_stage=stage, changed_by=by, entered_at=now)
    LeadAssignment.objects.create(lead=lead, to_user=owner, to_department=department, to_business_unit=bu,
                                  method=method, assigned_by=assigned_by or by)
    sync_next_step(lead, by)
    log_activity(by, "lead.created", lead, label=f"{lead.code} {lead.name}")
    emit(Trigger.LEAD_CREATED, lead, actor=by)
    if owner is not None and owner.pk != getattr(by, "pk", None):
        emit(Trigger.LEAD_ASSIGNED, lead, actor=by)
    return lead


# ------------------------------------------------------------------ assignment
def can_assign(by, lead: Lead) -> bool:
    acc = access_for(by)
    return acc.has("leads.assign") and acc.can("assign", lead)


def _check_assignee(lead: Lead, to_user, department=None):
    department = department or lead.department
    if to_user is None:
        return
    if not to_user.is_active:
        raise ValidationError({"owner_id": "That person's account is deactivated."})
    if to_user.department_id != department.pk and not \
            access_for(to_user).has("leads.view") and not to_user.is_superuser:
        raise ValidationError({"owner_id": f"{to_user.full_name} doesn't work with leads in {department}."})


@transaction.atomic
def assign(lead: Lead, to_user, by, *, reason: str = "", method: str = M.MANUAL) -> Lead:
    if lead.owner_id == getattr(to_user, "pk", None):
        return lead
    if lead.owner_id and not reason.strip() and method == M.MANUAL:
        raise ValidationError({"reason": "Give a reason for reassigning this lead."})
    _check_assignee(lead, to_user)
    previous = lead.owner
    LeadAssignment.objects.create(lead=lead, from_user=previous, to_user=to_user, from_department=lead.department,
                                  to_department=lead.department, to_business_unit=lead.business_unit,
                                  method=method, reason=reason, assigned_by=by)
    lead.owner, lead.assigned_at, lead.updated_by = to_user, timezone.now(), by
    if to_user is not None and getattr(to_user, "team_id", None):
        lead.team_id = to_user.team_id
    lead.save()
    # Open work on the lead follows it to the new owner.
    lead.activities.filter(status=Activity.Status.PLANNED, owner=previous).update(owner=to_user)
    if lead.contact_id:
        ensure_relationship(lead.contact, lead.department, lead.business_unit, ContactRelationship.Kind.PROSPECT,
                            to_user)
    log_activity(by, "lead.assigned", lead, label=f"{lead.code} {lead.name}",
                 changes={"owner_id": [getattr(previous, "pk", None), getattr(to_user, "pk", None)]}, reason=reason,
                 method=method)
    emit(Trigger.LEAD_ASSIGNED, lead, actor=by, previous_owner=previous, reason=reason)
    return lead


@transaction.atomic
def transfer(lead: Lead, department, by, *, business_unit=None, to_user=None, reason: str = "") -> Lead:
    """Move a lead to another department / unit (and that department's pipeline)."""
    if not reason.strip():
        raise ValidationError({"reason": "Give a reason for transferring this lead."})
    if business_unit is not None and business_unit.department_id != department.pk:
        raise ValidationError({"business_unit_id": "This unit belongs to another department."})
    _check_assignee(lead, to_user, department)
    pipeline = default_pipeline(department, business_unit)
    stage = pipeline.first_stage()
    now = timezone.now()
    LeadAssignment.objects.create(lead=lead, from_user=lead.owner, to_user=to_user, from_department=lead.department,
                                  to_department=department, to_business_unit=business_unit, method=M.TRANSFER,
                                  reason=reason, assigned_by=by)
    if pipeline.pk != lead.pipeline_id:
        _close_stage(lead, now)
        LeadStageHistory.objects.create(lead=lead, pipeline=pipeline, from_stage=lead.stage, to_stage=stage,
                                        changed_by=by, entered_at=now)
        lead.pipeline, lead.stage, lead.stage_entered_at = pipeline, stage, now
    before = (lead.department_id, lead.business_unit_id, lead.owner_id)
    if lead.origin_department_id is None and lead.department_id != department.pk:
        lead.origin_department_id = lead.department_id
    lead.department, lead.business_unit, lead.owner = department, business_unit, to_user
    lead.team_id = getattr(to_user, "team_id", None)
    lead.assigned_at, lead.updated_by = now, by
    lead.save()
    lead.activities.filter(status=Activity.Status.PLANNED).update(owner=to_user, department=department,
                                                                  business_unit=business_unit, team_id=lead.team_id)
    if lead.contact_id:
        ensure_relationship(lead.contact, department, business_unit, ContactRelationship.Kind.PROSPECT, to_user)
    log_activity(by, "lead.transferred", lead, label=f"{lead.code} {lead.name}", reason=reason,
                 changes={"department_id": [before[0], department.pk], "business_unit_id": [before[1],
                          getattr(business_unit, "pk", None)], "owner_id": [before[2], getattr(to_user, "pk", None)]})
    emit(Trigger.LEAD_ASSIGNED, lead, actor=by, reason=reason)
    return lead


def apply_reassignment(request, lead, approver):
    """Approval handler: an approved reassignment (or transfer) request takes effect."""
    from apps.accounts.models import User
    from apps.orgs.models import BusinessUnit, Department

    if lead is None or not lead.is_open:
        raise ValidationError("The lead is closed or no longer exists.")
    p = request.payload
    to_user = User.objects.filter(pk=p.get("to_user_id")).first() if p.get("to_user_id") else None
    if p.get("department_id") and p["department_id"] != lead.department_id:
        transfer(lead, Department.objects.get(pk=p["department_id"]), approver,
                 business_unit=BusinessUnit.objects.filter(pk=p.get("business_unit_id")).first(), to_user=to_user,
                 reason=f"{p.get('reason', '')} (approved request #{request.pk})")
    else:
        assign(lead, to_user, approver, reason=f"{p.get('reason', '')} (approved request #{request.pk})",
               method=M.APPROVAL)


# ------------------------------------------------------------------ stages
def _close_stage(lead: Lead, now) -> None:
    h = lead.stage_history.filter(left_at__isnull=True).order_by("-entered_at").first()
    if h:
        h.left_at = now
        h.duration_seconds = int((now - h.entered_at).total_seconds())
        h.save(update_fields=["left_at", "duration_seconds"])


@transaction.atomic
def move_stage(lead: Lead, stage: PipelineStage, by, *, lost_reason=None, lost_note: str = "") -> Lead:
    if stage.pipeline_id != lead.pipeline_id:
        raise ValidationError({"stage_id": "That stage belongs to another pipeline."})
    if stage.is_archived:
        raise ValidationError({"stage_id": "That stage is archived."})
    if stage.pk == lead.stage_id:
        return lead
    now = timezone.now()
    previous, was = lead.stage, lead.status
    if stage.kind == K.LOST:
        if lost_reason is None:
            raise ValidationError({"lost_reason_id": "Choose why the lead was lost."})
        lead.lost_reason, lead.lost_note = lost_reason, lost_note
    check_required(lead, stage)
    _close_stage(lead, now)
    LeadStageHistory.objects.create(lead=lead, pipeline=lead.pipeline, from_stage=previous, to_stage=stage,
                                    changed_by=by, entered_at=now)
    lead.stage, lead.stage_entered_at, lead.updated_by = stage, now, by
    if stage.kind == K.WON:
        if was != S.WON:
            lead.status, lead.converted_at, lead.closed_at = S.WON, now, None
    elif stage.kind == K.LOST:
        lead.status, lead.closed_at = S.LOST, now
    else:  # reopened or still open
        if was in (S.WON, S.LOST):
            lead.status, lead.closed_at, lead.converted_at = (S.CONTACTED if lead.first_contacted_at else S.NEW), None, None
            lead.lost_reason, lead.lost_note = None, ""
            if not lead.next_follow_up_at or lead.next_follow_up_at < now:
                lead.next_follow_up_at, lead.next_action = now + timedelta(days=1), "Follow up after reopening"
        elif lead.status == S.NEW and stage.position > 0 and previous and stage.position > previous.position:
            lead.status = S.CONTACTED if lead.first_contacted_at else lead.status
    lead.save()
    sync_next_step(lead, by)
    log_activity(by, "lead.stage_changed", lead, label=f"{lead.code} {lead.name}",
                 changes={"stage": [previous.name if previous else None, stage.name], "status": [was, lead.status]})
    emit(Trigger.LEAD_STAGE_CHANGED, lead, actor=by, previous_stage=previous, stage=stage)
    if lead.status == S.WON and was != S.WON:
        on_won(lead, by)
    elif lead.status == S.LOST and was != S.LOST:
        emit(Trigger.LEAD_LOST, lead, actor=by)
    return lead


def on_won(lead: Lead, by) -> None:
    """Conversion: the person becomes a customer/student of the division."""
    kind = ContactRelationship.Kind.STUDENT if lead.pipeline.kind == Pipeline.Kind.ACADEMY else \
        ContactRelationship.Kind.CANDIDATE if lead.pipeline.kind == Pipeline.Kind.RECRUITMENT else \
        ContactRelationship.Kind.CUSTOMER
    if lead.contact_id:
        ensure_relationship(lead.contact, lead.department, lead.business_unit, kind, lead.owner)
    log_activity(by, "lead.converted", lead, label=f"{lead.code} {lead.name}")
    emit(Trigger.LEAD_WON, lead, actor=by)


@transaction.atomic
def convert(lead: Lead, by) -> Lead:
    stage = lead.pipeline.terminal(K.WON)
    if stage is None:
        raise ValidationError("This pipeline has no converted (won) stage.")
    return move_stage(lead, stage, by)


# ------------------------------------------------------------------ activities
@transaction.atomic
def complete_activity(act: Activity, by, *, outcome: str = "", notes: str = "", next_follow_up_at=None,
                      next_action: str = "", duration_minutes=None) -> Activity:
    if act.status != Activity.Status.PLANNED:
        raise ValidationError("This activity is already closed.")
    now = timezone.now()
    act.status, act.completed_at, act.completed_by = Activity.Status.DONE, now, by
    if outcome:
        act.outcome = outcome
    if notes:
        act.body = f"{act.body}\n\n{notes}".strip()
    if duration_minutes is not None:
        act.duration_minutes = duration_minutes
    act.updated_by = by
    act.save()
    lead = act.lead
    if lead is not None:
        record_contact(lead, act, by)
        if lead.is_open:
            if next_follow_up_at:
                if next_follow_up_at <= now:
                    raise ValidationError({"next_follow_up_at": "Choose a time in the future."})
                lead.next_follow_up_at, lead.next_action = next_follow_up_at, (next_action or "Follow up").strip()
                lead.save(update_fields=["next_follow_up_at", "next_action", "updated_at"])
            elif act.is_next_step or not lead.activities.filter(status=Activity.Status.PLANNED).exists():
                raise ValidationError({"next_follow_up_at": "Schedule the next follow-up for this open lead."})
            act.is_next_step = False
            act.save(update_fields=["is_next_step"])
            sync_next_step(lead, by)
    log_activity(by, "activity.completed", act, label=act.subject, kind=act.kind)
    return act


def record_contact(lead: Lead, act: Activity, by) -> None:
    """A completed call/meeting/message counts as contact: first-contact SLA met, status moves on."""
    if act.kind not in Activity.CONTACT_KINDS or act.outcome in (Activity.Outcome.NO_ANSWER,
                                                                 Activity.Outcome.BUSY,
                                                                 Activity.Outcome.WRONG_NUMBER):
        return
    now = act.completed_at or timezone.now()
    fields = ["last_contacted_at", "updated_at"]
    lead.last_contacted_at = now
    if lead.first_contacted_at is None:
        lead.first_contacted_at = now
        fields.append("first_contacted_at")
    if lead.status == S.NEW:
        lead.status = S.CONTACTED
        fields.append("status")
    lead.save(update_fields=fields)


def log_interaction(by, lead: Lead, *, kind: str, subject: str, body: str = "", outcome: str = "",
                    direction: str = "", duration_minutes=None, location: str = "") -> Activity:
    """Record a call/meeting/message that already happened."""
    act = Activity.objects.create(
        kind=kind, subject=subject or Activity.Kind(kind).label, body=body, lead=lead, contact=lead.contact,
        owner=by, department=lead.department, business_unit=lead.business_unit, team=lead.team,
        status=Activity.Status.DONE, completed_at=timezone.now(), completed_by=by, outcome=outcome,
        direction=direction, duration_minutes=duration_minutes, location=location, due_at=timezone.now(),
        created_by=by, updated_by=by)
    record_contact(lead, act, by)
    log_activity(by, "activity.logged", act, label=act.subject, kind=kind, lead=lead.code)
    return act


# ------------------------------------------------------------------ duplicates
@transaction.atomic
def merge(primary: Lead, other: Lead, by) -> Lead:
    """Fold ``other`` into ``primary``: history, activities and tags move; blank fields are filled; ``other`` is
    archived (soft-deleted) with a pointer to ``primary``."""
    if primary.pk == other.pk:
        raise ValidationError("Choose two different leads.")
    if primary.department_id != other.department_id:
        raise ValidationError("Only leads of the same department can be merged. Transfer one first.")
    for f in ("email", "phone", "company", "city", "interest", "notes", "next_action"):
        if not getattr(primary, f) and getattr(other, f):
            setattr(primary, f, getattr(other, f))
    for f in ("source", "campaign", "account", "owner"):
        if getattr(primary, f"{f}_id") is None and getattr(other, f"{f}_id"):
            setattr(primary, f"{f}_id", getattr(other, f"{f}_id"))
    if not primary.expected_revenue and other.expected_revenue:
        primary.expected_revenue = other.expected_revenue
    primary.phone_normalized = normalize.phone(primary.phone)
    primary.email_normalized = normalize.email(primary.email)
    if other.first_contacted_at and (not primary.first_contacted_at or other.first_contacted_at < primary.first_contacted_at):
        primary.first_contacted_at = other.first_contacted_at
    primary.updated_by = by
    primary.save()
    primary.tags.add(*other.tags.all())
    other.activities.filter(is_next_step=True, status=Activity.Status.PLANNED).update(status=Activity.Status.CANCELLED)
    other.activities.update(lead=primary)
    other.assignments.update(lead=primary)
    other.extra_contacts.update(lead=primary)
    from apps.core.models import Attachment
    from django.contrib.contenttypes.models import ContentType

    ct = ContentType.objects.get_for_model(Lead)
    Attachment.objects.filter(content_type=ct, object_id=other.pk).update(object_id=primary.pk)
    other.merged_into = primary
    other.status = S.LOST
    other.lost_note = f"Merged into {primary.code}"
    other.save(update_fields=["merged_into", "status", "lost_note", "updated_at"])
    other.soft_delete(by)
    log_activity(by, "lead.merged", primary, label=f"{primary.code} {primary.name}", merged=other.code)
    return primary


# ------------------------------------------------------------------ bin
@transaction.atomic
def delete_lead(lead: Lead, by) -> None:
    lead.activities.filter(status=Activity.Status.PLANNED).update(status=Activity.Status.CANCELLED)
    lead.soft_delete(by)
    log_activity(by, "lead.deleted", lead, label=f"{lead.code} {lead.name}")


def deleted_leads(user):
    """Deleted leads this person may restore: those their delete permission covers. Leads folded into another by a
    merge, and people erased under the privacy law, are gone for good and never listed."""
    acc = access_for(user)
    qs = Lead.all_objects.filter(deleted_at__isnull=False, merged_into__isnull=True) \
        .exclude(contact__anonymised_at__isnull=False)
    if not acc.has("leads.delete"):
        return qs.none()
    q = acc.q_for(Lead, "delete")
    # Not acc.filter(): that looks through the default manager, which hides deleted rows.
    return qs if q is None else qs.filter(pk__in=Lead.all_objects.filter(q).values("pk"))


class DuplicateLead(ValidationError):
    """An open lead for the same person already exists."""


def _stage_after_restore(lead: Lead) -> PipelineStage:
    """The lead's own stage, unless it was archived or changed kind while the lead was in the bin."""
    kind = K.WON if lead.status == S.WON else K.LOST if lead.status == S.LOST else K.OPEN
    if lead.stage.kind == kind and not lead.stage.is_archived:
        return lead.stage
    stage = lead.pipeline.first_stage() if kind == K.OPEN else lead.pipeline.terminal(kind)
    if stage is None:
        raise ValidationError("Its pipeline has no stage left to restore it to.")
    return stage


@transaction.atomic
def restore_lead(lead: Lead, by, *, allow_duplicate: bool = False) -> Lead:
    """Bring a deleted lead back to the stage it was in, with a next step if it is still open."""
    # Locked and re-read: someone else may be restoring, merging or erasing the same lead.
    lead = Lead.all_objects.select_for_update(of=("self",)).select_related("stage", "pipeline", "contact").get(pk=lead.pk)
    if lead.deleted_at is None or lead.merged_into_id or (lead.contact and lead.contact.anonymised_at):
        raise ValidationError("This lead can't be restored any more.")
    if not lead.pipeline.is_active:
        raise ValidationError(f"Its pipeline, {lead.pipeline.name}, is archived.")
    reopening = lead.status in Lead.OPEN_STATUSES
    if reopening and not allow_duplicate:
        same = Q()
        if lead.phone_normalized:
            same |= Q(phone_normalized=lead.phone_normalized)
        if lead.email_normalized:
            same |= Q(email_normalized=lead.email_normalized)
        if same and Lead.objects.filter(same, department_id=lead.department_id,
                                        status__in=Lead.OPEN_STATUSES).exists():
            raise DuplicateLead("An open lead with this phone or email already exists in this department.")
    now, stage, previous = timezone.now(), _stage_after_restore(lead), lead.stage
    if stage.pk != previous.pk:
        _close_stage(lead, now)
        LeadStageHistory.objects.create(lead=lead, pipeline=lead.pipeline, from_stage=previous, to_stage=stage,
                                        changed_by=by, entered_at=now)
        lead.stage, lead.stage_entered_at = stage, now
    lead.deleted_at = lead.deleted_by = None
    lead.updated_by = by
    if reopening and (not lead.next_follow_up_at or lead.next_follow_up_at < now):
        lead.next_follow_up_at = now + timedelta(days=1)
        lead.next_action = lead.next_action or "Follow up after restoring"
    lead.save()
    sync_next_step(lead, by)
    log_activity(by, "lead.restored", lead, label=f"{lead.code} {lead.name}")
    return lead


# ------------------------------------------------------------------ registering a person in a division
def person_from(user, data: dict, *, department, business_unit=None, what: str = "person"):
    """Who is being registered (as a candidate, student…): a lead, an existing contact, or new details.
    Returns ``(contact, lead)``. Leads and contacts must be visible to ``user``; new details are de-duplicated
    on phone and email against every contact."""
    acc = access_for(user)

    def _pk(v):
        try:
            return int(v)
        except (TypeError, ValueError):
            return None

    if data.get("lead_id"):
        lead = acc.filter(Lead.objects.all(), "view").filter(pk=_pk(data["lead_id"])).select_related("contact").first()
        if lead is None:
            raise ValidationError({"lead_id": "Lead not found."})
        contact = lead.contact
        if contact is None:
            contact = match_contact(lead.phone, lead.email) or Contact.objects.create(
                name=lead.name, phone=lead.phone, phone_normalized=lead.phone_normalized, email=lead.email,
                email_normalized=lead.email_normalized, city=lead.city, owner=lead.owner or user,
                department=lead.department, business_unit=lead.business_unit, created_by=user, updated_by=user)
            Lead.objects.filter(pk=lead.pk).update(contact=contact)
        return contact, lead
    if data.get("contact_id"):
        contact = acc.filter(Contact.objects.all(), "view").filter(pk=_pk(data["contact_id"])).first()
        if contact is None:
            raise ValidationError({"contact_id": "Contact not found."})
        return contact, None
    name = (data.get("name") or "").strip()
    if not name:
        raise ValidationError({"name": f"Enter the {what}'s name."})
    if not normalize.phone(data.get("phone")) and not normalize.email(data.get("email")):
        raise ValidationError({"phone": "Enter a phone number or an email address."})
    contact = match_contact(data.get("phone", ""), data.get("email", ""))
    if contact is None:
        contact = Contact.objects.create(
            name=name, phone=data.get("phone", ""), phone_normalized=normalize.phone(data.get("phone")),
            email=data.get("email", ""), email_normalized=normalize.email(data.get("email")),
            city=data.get("city", ""), owner=user, department=department, business_unit=business_unit,
            created_by=user, updated_by=user)
    return contact, None
