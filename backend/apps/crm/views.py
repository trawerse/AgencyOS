import csv
import io
from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.db.models import Count, F, Prefetch, Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.approvals import engine as approvals
from apps.approvals.models import Kind as ApprovalKind
from apps.core.flags import feature_required
from apps.core.models import ActivityLog
from apps.core.services import diff_instance, log_activity, snapshot
from apps.orgs.models import BusinessUnit, Department
from apps.privacy.services import log_consent
from apps.rbac.drf import check_version, read_any_write, requires
from apps.rbac.engine import access_for
from apps.rbac.registry import ALL, BUSINESS_UNIT, DEPARTMENT

from . import filters, imports, normalize, services
from .models import (Activity, Contact, ContactRelationship, ImportJob, Lead, LeadSource, LostReason, Pipeline, PipelineStage, Tag)
from .serializers import (ActivitySerializer, AssignmentSerializer, ContactSerializer, DeletedLeadSerializer,
                          ImportJobSerializer, LeadContactSerializer, LeadListSerializer, LeadSerializer,
                          LeadSourceSerializer, LogSerializer, LostReasonSerializer, PipelineSerializer,
                          StageHistorySerializer, StageSerializer, TagSerializer)
from .templates import TEMPLATES, create_pipeline

CRM = feature_required("crm", "central-sales")


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _ids(request) -> list[int]:
    """Up to 500 record ids from the request's ``ids`` list; anything else in it is ignored."""
    raw = request.data.get("ids")
    ids = [i for i in (_int(x) for x in raw) if i and 0 < i < 2 ** 63][:500] if isinstance(raw, list) else []
    if not ids:
        raise ValidationError({"ids": "Select at least one lead."})
    return ids


def _reason(exc) -> str:
    """A validation error as one plain sentence, for the list of skipped leads."""
    d = getattr(exc, "detail", exc)
    while isinstance(d, (list, dict)) and d:
        d = d[0] if isinstance(d, list) else next(iter(d.values()))
    return str(d)


def _day_bounds(day):
    start = timezone.make_aware(datetime.combine(day, time.min))
    return start, start + timedelta(days=1)


def covers_unit(acc, code: str, department, business_unit=None) -> bool:
    """True when ``code`` is held at a scope covering this department / unit (for things not yet saved)."""
    if acc.superuser or acc.level(code) >= ALL:
        return True
    for g in acc.grants.get(code, ()):
        if g.level >= DEPARTMENT and getattr(department, "pk", None) in g.departments:
            return True
        if g.level >= BUSINESS_UNIT and business_unit is not None and business_unit.pk in g.business_units:
            return True
    return False


def may_create_in(user, department, business_unit=None) -> bool:
    """Own department, any department via organisation-wide transfer rights or a central function (Central
    Sales), or a department the user's lead grants are anchored on."""
    acc = access_for(user)
    if acc.superuser or acc.level("leads.transfer") >= ALL or user.department_id == department.pk:
        return True
    if user.department_id and user.department.kind == Department.Kind.CENTRAL:
        return True
    return any(department.pk in g.departments for g in acc.grants.get("leads.create", ()))


# ------------------------------------------------------------------ lookups
class CrmMetaView(APIView):
    permission_classes = [CRM]

    def get(self, request):
        acc = access_for(request.user)
        pipelines = Pipeline.objects.filter(is_active=True).select_related("department", "business_unit") \
            .prefetch_related("stages")
        return Response({
            "sources": LeadSourceSerializer(LeadSource.objects.filter(is_active=True), many=True).data,
            "lost_reasons": LostReasonSerializer(LostReason.objects.filter(is_active=True), many=True).data,
            "tags": TagSerializer(Tag.objects.all(), many=True).data,
            "pipelines": PipelineSerializer(pipelines, many=True, context={"request": request}).data,
            "statuses": [{"value": v, "label": l} for v, l in Lead.Status.choices],
            "priorities": [{"value": v, "label": l} for v, l in Lead.Priority.choices],
            "activity_kinds": [{"value": v, "label": l} for v, l in Activity.Kind.choices],
            "outcomes": [{"value": v, "label": l} for v, l in Activity.Outcome.choices],
            "filters": filters.catalogue(acc),
            "requirable_fields": [{"value": k, "label": v} for k, v in services.REQUIRABLE.items()],
            "templates": [{"key": t.key, "name": t.name, "stages": list(t.stages) + ["Lost"], "won_from": t.won_from}
                          for t in TEMPLATES],
            "can": {"create": acc.has("leads.create"), "import": acc.has("leads.import"),
                    "export": acc.has("leads.export"), "assign": acc.has("leads.assign"),
                    "transfer": acc.has("leads.transfer"), "see_revenue": acc.can_view_field("leads.expected_revenue"),
                    "manage_settings": acc.has("settings.edit"), "delete": acc.has("leads.delete")},
        })


class _Reference(viewsets.ModelViewSet):
    permission_classes = [CRM, read_any_write("settings.edit")]
    pagination_class = None

    def perform_create(self, serializer):
        obj = serializer.save()
        log_activity(self.request.user, f"{self.verb}.created", obj, label=str(obj))

    def perform_update(self, serializer):
        before = snapshot(serializer.instance)
        obj = serializer.save()
        log_activity(self.request.user, f"{self.verb}.updated", obj, changes=diff_instance(before, obj))

    def perform_destroy(self, obj):
        if hasattr(obj, "is_active") and getattr(obj, "leads", None) is not None and obj.leads.exists():
            obj.is_active = False
            obj.save(update_fields=["is_active"])
        else:
            obj.delete()
        log_activity(self.request.user, f"{self.verb}.deleted", obj, label=str(obj))


class LeadSourceViewSet(_Reference):
    serializer_class = LeadSourceSerializer
    queryset = LeadSource.objects.all()
    verb = "lead_source"


class LostReasonViewSet(_Reference):
    serializer_class = LostReasonSerializer
    queryset = LostReason.objects.all()
    verb = "lost_reason"

    def perform_destroy(self, obj):
        if Lead.all_objects.filter(lost_reason=obj).exists():
            obj.is_active = False
            obj.save(update_fields=["is_active"])
        else:
            obj.delete()
        log_activity(self.request.user, "lost_reason.deleted", obj, label=str(obj))


class TagViewSet(_Reference):
    serializer_class = TagSerializer
    queryset = Tag.objects.all()
    verb = "tag"

    def get_permissions(self):
        if self.action == "create":  # anyone who edits leads may add a tag
            return [CRM(), requires("leads.edit", "leads.create")()]
        return super().get_permissions()


# ------------------------------------------------------------------ pipelines
class PipelineViewSet(viewsets.ModelViewSet):
    serializer_class = PipelineSerializer
    permission_classes = [CRM, requires("leads.view", "pipelines.view")]
    pagination_class = None

    def get_queryset(self):
        qs = Pipeline.objects.select_related("department", "business_unit").prefetch_related("stages")
        if self.request.query_params.get("all") != "1":
            qs = qs.filter(is_active=True)
        if d := _int(self.request.query_params.get("department")):
            qs = qs.filter(department_id=d)
        return qs

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "archived": self.request.query_params.get("archived") == "1"}

    def _need_edit(self, department, bu=None, obj=None):
        acc = access_for(self.request.user)
        ok = acc.can("edit", obj) if obj is not None else covers_unit(acc, "pipelines.edit", department, bu)
        if not ok:
            raise PermissionDenied("You can't change this department's pipelines.")

    @transaction.atomic
    def perform_create(self, serializer):
        data = serializer.validated_data
        self._need_edit(data["department"], data.get("business_unit"))
        key = data.pop("template", "") or ""
        tpl = next((t for t in TEMPLATES if t.key == key), None)
        if key and tpl is None:
            raise ValidationError({"template": "Unknown template."})
        if tpl:
            p = create_pipeline(tpl, data["department"], data.get("business_unit"), name=data.get("name"),
                                is_default=data.get("is_default", False))
        else:
            p = serializer.save(created_by=self.request.user, updated_by=self.request.user)
            for i, (name, kind, prob, color) in enumerate([("New", "OPEN", 10, "gray"), ("Contacted", "OPEN", 30, "blue"),
                                                           ("Qualified", "OPEN", 60, "purple"), ("Won", "WON", 100, "green"),
                                                           ("Lost", "LOST", 0, "red")]):
                PipelineStage.objects.create(pipeline=p, name=name, position=i, kind=kind, probability=prob,
                                             color=color, required_fields=["lost_reason"] if kind == "LOST" else [])
        serializer.instance = p
        if p.is_default:
            Pipeline.objects.filter(department=p.department, business_unit=p.business_unit).exclude(pk=p.pk) \
                .update(is_default=False)
        log_activity(self.request.user, "pipeline.created", p, label=p.name, template=key)

    def perform_update(self, serializer):
        self._need_edit(None, obj=serializer.instance)
        check_version(self.request, serializer.instance)
        before = snapshot(serializer.instance)
        p = serializer.save(updated_by=self.request.user)
        if p.is_default:
            Pipeline.objects.filter(department=p.department, business_unit=p.business_unit).exclude(pk=p.pk) \
                .update(is_default=False)
        log_activity(self.request.user, "pipeline.updated", p, changes=diff_instance(before, p))

    def perform_destroy(self, p):
        self._need_edit(None, obj=p)
        if Lead.all_objects.filter(pipeline=p).exists():
            p.is_active = False
            p.save(update_fields=["is_active", "updated_at"])
        else:
            p.delete()
        log_activity(self.request.user, "pipeline.archived", p, label=p.name)

    @action(detail=True, methods=["post"])
    def stages(self, request, pk=None):
        p = self.get_object()
        self._need_edit(None, obj=p)
        s = StageSerializer(data=request.data, context={"pipeline": p})
        s.is_valid(raise_exception=True)
        position = s.validated_data.get("position")
        if position is None:
            last_open = p.stages.filter(kind=PipelineStage.Kind.OPEN).order_by("-position").first()
            position = (last_open.position + 1) if last_open else 0
        p.stages.filter(position__gte=position).update(position=F("position") + 1)
        stage = s.save(pipeline=p, position=position)
        log_activity(request.user, "pipeline.stage_added", p, stage=stage.name)
        return Response(StageSerializer(stage).data, status=201)

    @action(detail=True, methods=["post"])
    def reorder(self, request, pk=None):
        p = self.get_object()
        self._need_edit(None, obj=p)
        ids = request.data.get("ids") or []
        stages = {s.pk: s for s in p.stages.all()}
        if set(ids) != set(stages):
            raise ValidationError({"ids": "Send every stage of the pipeline once."})
        with transaction.atomic():
            for i, sid in enumerate(ids):
                PipelineStage.objects.filter(pk=sid).update(position=i)
        log_activity(request.user, "pipeline.reordered", p)
        return Response(self.get_serializer(Pipeline.objects.get(pk=p.pk)).data)


class StageViewSet(mixins.UpdateModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = StageSerializer
    permission_classes = [CRM, requires("pipelines.edit")]

    def get_queryset(self):
        return PipelineStage.objects.select_related("pipeline")

    def _need(self, stage):
        if not access_for(self.request.user).can("edit", stage.pipeline):
            raise PermissionDenied("You can't change this department's pipelines.")

    def perform_update(self, serializer):
        stage = serializer.instance
        self._need(stage)
        if serializer.validated_data.get("is_archived") and not stage.is_archived:
            if Lead.objects.filter(stage=stage).exists():
                raise ValidationError({"is_archived": "Move the leads in this stage to another stage first."})
        kind = serializer.validated_data.get("kind", stage.kind)
        if kind != stage.kind and Lead.objects.filter(stage=stage).exists():
            raise ValidationError({"kind": "Leads are in this stage; move them before changing whether it's won or lost."})
        before = snapshot(stage)
        stage = serializer.save()
        log_activity(self.request.user, "pipeline.stage_updated", stage.pipeline, stage=stage.name,
                     changes=diff_instance(before, stage))

    def perform_destroy(self, stage):
        self._need(stage)
        if Lead.all_objects.filter(stage=stage).exists() or stage.pipeline.stages.count() <= 2:
            raise ValidationError("This stage has been used; archive it instead.")
        log_activity(self.request.user, "pipeline.stage_deleted", stage.pipeline, stage=stage.name)
        stage.delete()


# ------------------------------------------------------------------ leads
LEAD_ORDER = {"created": "created_at", "-created": "-created_at", "follow_up": "next_follow_up_at",
              "-follow_up": "-next_follow_up_at", "name": "name", "value": "-expected_revenue", "updated": "-updated_at",
              "priority": "-priority_rank", "stage": "stage__position"}


MAX_LEAD_CONTACTS = 20


class LeadViewSet(viewsets.ModelViewSet):
    permission_classes = [CRM, requires("leads.view")]
    parser_classes = [JSONParser]

    def get_serializer_class(self):
        return LeadListSerializer if self.action in ("list", "board") else LeadSerializer

    def _base(self):
        return Lead.objects.select_related("owner", "stage", "source", "department", "business_unit", "pipeline",
                                           "campaign", "account", "contact", "origin_department", "lost_reason",
                                           "created_by").prefetch_related("tags")

    def get_queryset(self, action_name="view"):
        acc = access_for(self.request.user)
        qs = acc.filter(self._base(), action_name)
        p = self.request.query_params
        me = self.request.user
        if p.get("mine") == "1":
            qs = qs.filter(owner=me)
        for key, field in (("status", "status"), ("priority", "priority")):
            if p.get(key):
                qs = qs.filter(**{f"{field}__in": p[key].split(",")})
        for key, field in (("pipeline", "pipeline_id"), ("stage", "stage_id"), ("department", "department_id"),
                           ("business_unit", "business_unit_id"), ("source", "source_id"), ("campaign", "campaign_id"),
                           ("team", "team_id"), ("contact", "contact_id"), ("account", "account_id")):
            if p.get(key):
                ids = [i for i in (_int(x) for x in p[key].split(",")) if i]
                qs = qs.filter(**{f"{field}__in": ids})
        if p.get("owner"):
            if p["owner"] == "none":
                qs = qs.filter(owner__isnull=True)
            else:
                qs = qs.filter(owner_id__in=[i for i in (_int(x) for x in p["owner"].split(",")) if i])
        if p.get("tag"):
            qs = qs.filter(tags__id__in=[_int(x) for x in p["tag"].split(",")]).distinct()
        if p.get("open") == "1":
            qs = qs.filter(status__in=Lead.OPEN_STATUSES)
        if p.get("sla") == "breached":
            qs = qs.filter(sla_breached_at__isnull=False, first_contacted_at__isnull=True)
        now = timezone.now()
        start, end = _day_bounds(timezone.localdate())
        fu = p.get("follow_up")
        if fu == "overdue":
            qs = qs.filter(status__in=Lead.OPEN_STATUSES, next_follow_up_at__lt=now)
        elif fu == "today":
            qs = qs.filter(status__in=Lead.OPEN_STATUSES, next_follow_up_at__gte=start, next_follow_up_at__lt=end)
        elif fu == "none":
            qs = qs.filter(status__in=Lead.OPEN_STATUSES, next_follow_up_at__isnull=True)
        if p.get("created_after"):
            qs = qs.filter(created_at__date__gte=p["created_after"])
        if p.get("created_before"):
            qs = qs.filter(created_at__date__lte=p["created_before"])
        if p.get("conditions"):
            qs = filters.apply(qs, p["conditions"], acc)
        if q := (p.get("q") or p.get("search") or "").strip():
            pn = normalize.phone(q)
            match = Q(name__icontains=q) | Q(code__iexact=q) | Q(email__icontains=q) | Q(company__icontains=q)
            if pn and len(pn) >= 8:
                match |= Q(phone_normalized__endswith=pn[-10:])
            qs = qs.filter(match)
        order = LEAD_ORDER.get(p.get("sort", ""), "-created_at")
        if order == "-priority_rank":
            from django.db.models import Case, IntegerField, Value, When

            qs = qs.annotate(priority_rank=Case(*[When(priority=v, then=Value(i)) for i, v in
                                                  enumerate(["LOW", "MEDIUM", "HIGH", "URGENT"])],
                                                output_field=IntegerField()))
        return qs.order_by(order, "-id")

    def get_object(self):
        obj = super().get_object()
        self.check_object_permissions(self.request, obj)
        return obj

    def _need(self, obj, action_name, message=None):
        acc = access_for(self.request.user)
        if not (acc.has(f"leads.{action_name}") and acc.can(action_name, obj)):
            raise PermissionDenied(message or f"You don't have permission to {action_name} this lead.")

    # -------------------------------------------------- CRUD
    def create(self, request, *args, **kwargs):
        user = request.user
        acc = access_for(user)
        if not acc.has("leads.create"):
            raise PermissionDenied("Your role can't create leads.")
        ser = LeadSerializer(data=request.data, context={"request": request})
        ser.is_valid(raise_exception=True)
        data = dict(ser.validated_data)
        dept = data.get("department") or user.department
        if dept is None:
            raise ValidationError({"department_id": "Choose a department."})
        data["department"] = dept
        if not may_create_in(user, dept, data.get("business_unit")):
            raise PermissionDenied(f"You can't create leads for {dept.name}.")
        owner = data.get("owner")
        assigned_by = None
        method = services.M.CREATED
        if owner is not None and owner.pk != user.pk and not acc.has("leads.assign"):
            raise PermissionDenied("Your role can't assign leads to other people.")
        if owner is None and request.data.get("auto_assign", True) is not False:
            from apps.marketing.distribution import pick_owner

            owner, rule_method = pick_owner(data)
            if owner is not None:
                method, assigned_by = rule_method, user
        if owner is None and "owner_id" not in request.data and user.department_id == dept.pk:
            owner = user
        data["owner"] = owner
        if dept.kind != Department.Kind.CENTRAL and user.department_id and user.department_id != dept.pk \
                and user.department and user.department.kind == Department.Kind.CENTRAL:
            data["origin_department"] = user.department
        data.pop("custom_data", None)
        custom = ser.validated_data.get("custom_data")
        lead = services.create_lead(user, data, method=method, assigned_by=assigned_by,
                                    allow_duplicate=bool(request.data.get("allow_duplicate")))
        if custom:
            Lead.objects.filter(pk=lead.pk).update(custom_data=custom)
        lead = self._base().get(pk=lead.pk)
        return Response(LeadSerializer(lead, context={"request": request}).data, status=201)

    def perform_update(self, serializer):
        lead = serializer.instance
        self._need(lead, "edit")
        check_version(self.request, lead)
        data = serializer.validated_data
        nf = data.get("next_follow_up_at", lead.next_follow_up_at)
        na = data.get("next_action", lead.next_action)
        if lead.is_open and (not nf or not (na or "").strip()):
            raise ValidationError({"next_follow_up_at": "Every open lead needs a next action and follow-up date."})
        before = snapshot(lead)
        with transaction.atomic():
            extra = {"updated_by": self.request.user}
            if "phone" in data:
                extra["phone_normalized"] = normalize.phone(data["phone"])
            if "email" in data:
                extra["email_normalized"] = normalize.email(data["email"])
            obj = serializer.save(**extra)
            services.sync_next_step(obj, self.request.user)
            changes = diff_instance(before, obj)
            if changes:
                log_activity(self.request.user, "lead.updated", obj, label=f"{obj.code} {obj.name}", changes=changes)

    def perform_destroy(self, lead):
        self._need(lead, "delete")
        services.delete_lead(lead, self.request.user)

    def _detail(self, lead, code=200):
        lead = self._base().get(pk=lead.pk)
        return Response(LeadSerializer(lead, context={"request": self.request}).data, status=code)

    # -------------------------------------------------- workflow actions
    @action(detail=True, methods=["post"])
    def move(self, request, pk=None):
        lead = self.get_object()
        self._need(lead, "edit")
        stage = PipelineStage.objects.filter(pk=_int(request.data.get("stage_id"))).first()
        if stage is None:
            raise ValidationError({"stage_id": "Choose a stage."})
        reason = LostReason.objects.filter(pk=_int(request.data.get("lost_reason_id")), is_active=True).first()
        check_version(request, lead)
        services.move_stage(lead, stage, request.user, lost_reason=reason, lost_note=request.data.get("lost_note", ""))
        return self._detail(lead)

    @action(detail=True, methods=["post"])
    def convert(self, request, pk=None):
        lead = self.get_object()
        self._need(lead, "edit")
        services.convert(lead, request.user)
        return self._detail(lead)

    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        lead = self.get_object()
        user = request.user
        to_id = request.data.get("owner_id")
        to_user = User.objects.filter(pk=_int(to_id), is_active=True).first() if to_id else None
        if to_id and to_user is None:
            raise ValidationError({"owner_id": "Choose an active person."})
        reason = (request.data.get("reason") or "").strip()
        if services.can_assign(user, lead):
            services.assign(lead, to_user, user, reason=reason)
            return self._detail(lead)
        if lead.owner_id == user.pk and access_for(user).can("edit", lead):
            if not reason:
                raise ValidationError({"reason": "Say why the lead should be reassigned."})
            req = approvals.submit(
                ApprovalKind.LEAD_REASSIGNMENT, requester=user, subject=lead, department=lead.department,
                business_unit=lead.business_unit, title=f"Reassign {lead.code} {lead.name}"
                + (f" to {to_user.full_name}" if to_user else ""), description=reason,
                subject_label=f"{lead.code} {lead.name}", subject_link=f"/leads/{lead.pk}",
                payload={"to_user_id": getattr(to_user, "pk", None), "reason": reason})
            return Response({"approval_request": req.pk, "status": req.status,
                             "detail": "Sent for approval."}, status=202)
        raise PermissionDenied("You can't reassign this lead.")

    @action(detail=True, methods=["post"])
    def transfer(self, request, pk=None):
        lead = self.get_object()
        user = request.user
        dept = Department.objects.filter(pk=_int(request.data.get("department_id")), is_active=True).first()
        if dept is None:
            raise ValidationError({"department_id": "Choose a department."})
        bu = BusinessUnit.objects.filter(pk=_int(request.data.get("business_unit_id"))).first() \
            if request.data.get("business_unit_id") else None
        to_user = User.objects.filter(pk=_int(request.data.get("owner_id")), is_active=True).first() \
            if request.data.get("owner_id") else None
        reason = (request.data.get("reason") or "").strip()
        acc = access_for(user)
        if acc.has("leads.transfer") and acc.can("transfer", lead):
            services.transfer(lead, dept, user, business_unit=bu, to_user=to_user, reason=reason)
            return self._detail(lead)
        if acc.can("edit", lead):
            if not reason:
                raise ValidationError({"reason": "Say why the lead should move."})
            req = approvals.submit(
                ApprovalKind.LEAD_REASSIGNMENT, requester=user, subject=lead, department=lead.department,
                business_unit=lead.business_unit, title=f"Transfer {lead.code} {lead.name} to {dept.name}",
                description=reason, subject_label=f"{lead.code} {lead.name}", subject_link=f"/leads/{lead.pk}",
                payload={"department_id": dept.pk, "business_unit_id": getattr(bu, "pk", None),
                         "to_user_id": getattr(to_user, "pk", None), "reason": reason})
            return Response({"approval_request": req.pk, "status": req.status, "detail": "Sent for approval."},
                            status=202)
        raise PermissionDenied("You can't transfer this lead.")

    @action(detail=True, methods=["post"])
    @transaction.atomic  # a rejected rating or follow-up date must not leave the activity behind
    def log(self, request, pk=None):
        """Record a call, meeting, email, WhatsApp, SMS, note or feedback that already happened."""
        lead = self.get_object()
        if not access_for(request.user).has("activities.create"):
            raise PermissionDenied("You can't log activities.")
        kind = request.data.get("kind", Activity.Kind.CALL)
        if kind not in Activity.Kind.values or kind in (Activity.Kind.TASK, Activity.Kind.FOLLOW_UP):
            raise ValidationError({"kind": "Choose call, meeting, email, WhatsApp, SMS, note or feedback."})
        outcome = request.data.get("outcome", "")
        if outcome and outcome not in Activity.Outcome.values:
            raise ValidationError({"outcome": "Unknown outcome."})
        details = LogSerializer(data={**{k: request.data.get(k) or "" for k in ("subject", "body", "direction", "location")},
                                      "duration_minutes": _int(request.data.get("duration_minutes"))})
        details.is_valid(raise_exception=True)
        v = details.validated_data
        act = services.log_interaction(request.user, lead, kind=kind, outcome=outcome, **{**v, "subject": v["subject"][:200]})
        if kind == Activity.Kind.FEEDBACK and request.data.get("rating"):
            r = _int(request.data["rating"])
            if r is None or not 1 <= r <= 5:
                raise ValidationError({"rating": "Rate from 1 to 5."})
            Activity.objects.filter(pk=act.pk).update(rating=r)
        if request.data.get("next_follow_up_at") and lead.is_open:
            ser = LeadSerializer(lead, data={"next_follow_up_at": request.data["next_follow_up_at"],
                                             "next_action": request.data.get("next_action") or "Follow up"},
                                 partial=True, context={"request": request})
            ser.is_valid(raise_exception=True)
            lead.next_follow_up_at = ser.validated_data["next_follow_up_at"]
            lead.next_action = ser.validated_data["next_action"]
            lead.save(update_fields=["next_follow_up_at", "next_action", "updated_at"])
            services.sync_next_step(lead, request.user)
        act.refresh_from_db()
        return Response(ActivitySerializer(act, context={"request": request}).data, status=201)

    @action(detail=True, methods=["post"])
    def merge(self, request, pk=None):
        lead = self.get_object()
        self._need(lead, "edit")
        other = self.get_queryset().filter(pk=_int(request.data.get("other_id"))).first()
        if other is None:
            raise ValidationError({"other_id": "Choose the duplicate lead to merge in."})
        self._need(other, "edit", "You can't edit the other lead.")
        services.merge(lead, other, request.user)
        return self._detail(lead)

    @action(detail=True, methods=["get"])
    def timeline(self, request, pk=None):
        lead = self.get_object()
        items = []
        acts = access_for(request.user).filter(lead.activities.select_related("owner", "completed_by", "created_by"),
                                               "view") if not lead.owner_id == request.user.pk else \
            lead.activities.select_related("owner", "completed_by", "created_by")
        for a in ActivitySerializer(acts, many=True, context={"request": request}).data:
            items.append({"type": "activity", "at": a["completed_at"] or a["due_at"] or a["created_at"], "activity": a})
        for h in StageHistorySerializer(lead.stage_history.select_related("from_stage", "to_stage", "changed_by"),
                                        many=True).data:
            items.append({"type": "stage", "at": h["entered_at"], "stage": h})
        for a in AssignmentSerializer(lead.assignments.select_related("from_user", "to_user", "assigned_by",
                                                                      "from_department", "to_department"),
                                      many=True).data:
            items.append({"type": "assignment", "at": a["created_at"], "assignment": a})
        for log in ActivityLog.objects.filter(target_type="lead", target_id=lead.pk,
                                              verb__in=["lead.updated", "lead.merged"]).select_related("actor")[:100]:
            items.append({"type": "change", "at": log.created_at.isoformat(), "change": {
                "verb": log.verb, "actor": log.actor.full_name if log.actor else None, "changes": log.changes,
                "meta": log.meta}})
        items.sort(key=lambda i: str(i["at"]), reverse=True)
        return Response(items)

    @action(detail=True, methods=["get", "post"])
    def contacts(self, request, pk=None):
        """Other people to reach about this lead."""
        lead = self.get_object()
        if request.method == "GET":
            return Response(LeadContactSerializer(lead.extra_contacts.all(), many=True).data)
        self._need(lead, "edit")
        if lead.extra_contacts.count() >= MAX_LEAD_CONTACTS:
            raise ValidationError(f"A lead can have up to {MAX_LEAD_CONTACTS} other contacts.")
        ser = LeadContactSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        c = ser.save(lead=lead, created_by=request.user)
        log_activity(request.user, "lead.contact_added", lead, label=f"{lead.code} {lead.name}", contact=c.pk)
        return Response(LeadContactSerializer(c).data, status=201)

    @action(detail=True, methods=["delete"], url_path=r"contacts/(?P<contact_id>\d+)")
    def remove_contact(self, request, pk=None, contact_id=None):
        lead = self.get_object()
        self._need(lead, "edit")
        c = lead.extra_contacts.filter(pk=contact_id).first()
        if c is None:
            raise NotFound()
        log_activity(request.user, "lead.contact_removed", lead, label=f"{lead.code} {lead.name}", contact=c.pk)
        c.delete()
        return Response(status=204)

    # -------------------------------------------------- bin
    @action(detail=False, methods=["get"])
    def bin(self, request):
        qs = services.deleted_leads(request.user).select_related(
            "owner", "stage", "source", "department", "business_unit", "deleted_by").prefetch_related("tags")
        if q := (request.query_params.get("q") or "").strip():
            qs = qs.filter(Q(name__icontains=q) | Q(code__iexact=q) | Q(email__icontains=q) | Q(phone__icontains=q))
        page = self.paginate_queryset(qs.order_by("-deleted_at", "-id"))
        return self.get_paginated_response(DeletedLeadSerializer(page, many=True, context={"request": request}).data)

    @action(detail=False, methods=["post"])
    def restore(self, request):
        ids = _ids(request)
        again = request.data.get("allow_duplicate") is True
        done, skipped = 0, []
        for lead in services.deleted_leads(request.user).filter(pk__in=ids).order_by("pk"):
            try:
                services.restore_lead(lead, request.user, allow_duplicate=again)
                done += 1
            except ValidationError as exc:
                skipped.append({"id": lead.pk, "code": lead.code, "reason": _reason(exc),
                                "duplicate": isinstance(exc, services.DuplicateLead)})
        return Response({"done": done, "skipped": skipped})

    @action(detail=False, methods=["get"])
    def duplicates(self, request):
        return Response(services.duplicates(request.user, phone=request.query_params.get("phone", ""),
                                            email=request.query_params.get("email", "")))

    @action(detail=False, methods=["get"])
    def board(self, request):
        pipeline = Pipeline.objects.filter(pk=_int(request.query_params.get("pipeline")), is_active=True).first()
        if pipeline is None:
            raise ValidationError({"pipeline": "Choose a pipeline."})
        qs = self.get_queryset().filter(pipeline=pipeline)
        per = min(_int(request.query_params.get("per_stage")) or 50, 200)
        acc = access_for(request.user)
        show_value = acc.can_view_field("leads.expected_revenue")
        totals = {r["stage_id"]: r for r in qs.order_by().values("stage_id").annotate(n=Count("pk"),
                                                                                      v=Sum("expected_revenue"))}
        columns = []
        for st in pipeline.stages.filter(is_archived=False).order_by("position"):
            rows = qs.filter(stage=st).order_by("-updated_at")[:per]
            t = totals.get(st.pk, {})
            columns.append({"stage": StageSerializer(st).data, "count": t.get("n", 0),
                            "value": str(t.get("v") or 0) if show_value else None,
                            "leads": LeadListSerializer(rows, many=True, context={"request": request}).data})
        return Response({"pipeline": PipelineSerializer(pipeline, context={"request": request}).data,
                         "columns": columns})

    @action(detail=False, methods=["get"])
    def summary(self, request):
        qs = self.get_queryset().order_by()
        now = timezone.now()
        start, end = _day_bounds(timezone.localdate())
        open_ = qs.filter(status__in=Lead.OPEN_STATUSES)
        return Response({
            "total": qs.count(), "open": open_.count(), "won": qs.filter(status=Lead.Status.WON).count(),
            "lost": qs.filter(status=Lead.Status.LOST).count(),
            "unassigned": open_.filter(owner__isnull=True).count(),
            "follow_up_today": open_.filter(next_follow_up_at__gte=start, next_follow_up_at__lt=end).count(),
            "follow_up_overdue": open_.filter(next_follow_up_at__lt=now).count(),
            "sla_breached": open_.filter(sla_breached_at__isnull=False, first_contacted_at__isnull=True).count(),
        })

    @action(detail=False, methods=["post"])
    def bulk(self, request):
        ids = _ids(request)
        op = request.data.get("action")
        leads = list(self.get_queryset().filter(pk__in=ids))
        acc = access_for(request.user)
        done, skipped = 0, []

        def skip(lead, why):
            skipped.append({"id": lead.pk, "code": lead.code, "reason": why})

        with transaction.atomic():
            if op == "assign":
                to = User.objects.filter(pk=_int(request.data.get("owner_id")), is_active=True).first()
                reason = (request.data.get("reason") or "Bulk reassignment").strip()
                for lead in leads:
                    if not services.can_assign(request.user, lead):
                        skip(lead, "No permission to assign")
                        continue
                    try:
                        with transaction.atomic():
                            services.assign(lead, to, request.user, reason=reason)
                        done += 1
                    except ValidationError as exc:
                        skip(lead, _reason(exc))
            elif op == "distribute":
                from apps.marketing.distribution import distribute

                ok = [l for l in leads if services.can_assign(request.user, l)]
                r = distribute(ok, request.user)
                done = r["assigned"]
                skipped = [{"id": l.pk, "code": l.code, "reason": "No permission"} for l in leads if l not in ok]
            elif op in ("tag", "untag"):
                tags = list(Tag.objects.filter(pk__in=request.data.get("tag_ids") or []))
                for lead in leads:
                    if not acc.can("edit", lead):
                        skip(lead, "No permission to edit")
                        continue
                    (lead.tags.add if op == "tag" else lead.tags.remove)(*tags)
                    done += 1
            elif op == "priority":
                pr = request.data.get("priority")
                if pr not in Lead.Priority.values:
                    raise ValidationError({"priority": "Choose a priority."})
                for lead in leads:
                    if not acc.can("edit", lead):
                        skip(lead, "No permission to edit")
                        continue
                    Lead.objects.filter(pk=lead.pk).update(priority=pr, updated_by=request.user)
                    done += 1
            elif op in ("source", "interest"):
                if op == "source":
                    value = LeadSource.objects.filter(pk=_int(request.data.get("source_id")), is_active=True).first()
                    if value is None:
                        raise ValidationError({"source_id": "Choose a lead source."})
                else:
                    value = str(request.data.get("interest") or "").strip()
                    if not value or len(value) > 200 or "\0" in value:
                        raise ValidationError({"interest": "Enter what the leads are interested in (200 characters "
                                                           "at most)."})
                for lead in leads:
                    if not acc.can("edit", lead):
                        skip(lead, "No permission to edit")
                        continue
                    before = snapshot(lead)
                    setattr(lead, op, value)
                    lead.updated_by = request.user
                    lead.save(update_fields=[op, "updated_by", "updated_at"])
                    log_activity(request.user, "lead.updated", lead, label=f"{lead.code} {lead.name}",
                                 changes=diff_instance(before, lead))
                    done += 1
            elif op == "move":
                stage = PipelineStage.objects.filter(pk=_int(request.data.get("stage_id"))).first()
                if stage is None:
                    raise ValidationError({"stage_id": "Choose a stage."})
                reason = LostReason.objects.filter(pk=_int(request.data.get("lost_reason_id"))).first()
                for lead in leads:
                    if not acc.can("edit", lead):
                        skip(lead, "No permission to edit")
                        continue
                    try:
                        with transaction.atomic():
                            services.move_stage(lead, stage, request.user, lost_reason=reason)
                        done += 1
                    except (ValidationError, AttributeError) as exc:
                        skip(lead, _reason(exc))
            elif op == "delete":
                for lead in leads:
                    if not (acc.has("leads.delete") and acc.can("delete", lead)):
                        skip(lead, "No permission to delete")
                        continue
                    services.delete_lead(lead, request.user)
                    done += 1
            else:
                raise ValidationError({"action": "Unknown bulk action."})
        log_activity(request.user, f"leads.bulk_{op}", leads[0] if leads else request.user, label=f"{done} lead(s)",
                     ids=ids[:100], done=done)
        return Response({"done": done, "skipped": skipped})

    @action(detail=False, methods=["get"])
    def export(self, request):
        acc = access_for(request.user)
        if not acc.has("leads.export"):
            raise PermissionDenied("You can't export leads.")
        qs = self.get_queryset("export")
        show_value = acc.can_view_field("leads.expected_revenue")
        cols = ["Lead ID", "Name", "Phone", "Email", "Company", "City", "Interest", "Department", "Business unit",
                "Pipeline", "Stage", "Status", "Priority", "Source", "Owner", "Next action", "Next follow-up",
                "Last contacted", "Created", "Lost reason", "Tags"] + (["Expected revenue"] if show_value else [])
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(cols)
        tz = timezone.get_current_timezone()
        fmt = lambda d: timezone.localtime(d, tz).strftime("%Y-%m-%d %H:%M") if d else ""  # noqa: E731
        n = 0
        for l in qs[:50000]:
            row = [l.code, l.name, l.phone, l.email, l.company, l.city, l.interest, getattr(l.department, "name", ""),
                   getattr(l.business_unit, "name", ""), l.pipeline.name, l.stage.name, l.get_status_display(),
                   l.get_priority_display(), getattr(l.source, "name", ""), getattr(l.owner, "full_name", ""),
                   l.next_action, fmt(l.next_follow_up_at), fmt(l.last_contacted_at), fmt(l.created_at),
                   getattr(l.lost_reason, "name", ""), ", ".join(t.name for t in l.tags.all())]
            if show_value:
                row.append(str(l.expected_revenue))
            w.writerow(row)
            n += 1
        log_activity(request.user, "leads.exported", request.user, label=f"{n} leads",
                     filters=dict(request.query_params))
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="leads-{timezone.localdate():%Y%m%d}.csv"'
        return resp


# ------------------------------------------------------------------ contacts
class ContactViewSet(viewsets.ModelViewSet):
    serializer_class = ContactSerializer
    permission_classes = [CRM, requires("contacts.view", "leads.view")]

    def get_queryset(self):
        acc = access_for(self.request.user)
        qs = Contact.objects.select_related("owner", "account").prefetch_related(
            Prefetch("relationships", queryset=ContactRelationship.objects.select_related(
                "department", "business_unit", "owner")))
        qs = acc.filter(qs, "view").annotate(open_leads=Count("leads", filter=Q(
            leads__status__in=Lead.OPEN_STATUSES, leads__deleted_at__isnull=True), distinct=True))
        p = self.request.query_params
        if q := (p.get("q") or p.get("search") or "").strip():
            pn = normalize.phone(q)
            m = Q(name__icontains=q) | Q(email__icontains=q) | Q(company__icontains=q)
            if pn and len(pn) >= 8:
                m |= Q(phone_normalized__endswith=pn[-10:])
            qs = qs.filter(m)
        if p.get("kind"):
            qs = qs.filter(relationships__kind__in=p["kind"].split(",")).distinct()
        if d := _int(p.get("department")):
            qs = qs.filter(Q(department_id=d) | Q(relationships__department_id=d)).distinct()
        if a := _int(p.get("account")):
            qs = qs.filter(account_id=a)
        return qs.order_by("name", "id")

    def create(self, request, *args, **kwargs):
        user = request.user
        if not access_for(user).has("contacts.create"):
            raise PermissionDenied("You can't add contacts.")
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        dept = d.get("department") or user.department
        if dept is None:
            raise ValidationError({"department_id": "Choose a department."})
        existing = services.match_contact(d.get("phone", ""), d.get("email", ""))
        with transaction.atomic():
            if existing is not None:
                # The same person already exists (perhaps in another division): link instead of duplicating.
                for f in ("email", "phone", "city", "company", "occupation", "address"):
                    if d.get(f) and not getattr(existing, f):
                        setattr(existing, f, d[f])
                existing.phone_normalized = normalize.phone(existing.phone)
                existing.email_normalized = normalize.email(existing.email)
                existing.save()
                services.ensure_relationship(existing, dept, d.get("business_unit"),
                                             request.data.get("kind") or ContactRelationship.Kind.PROSPECT, user)
                log_activity(user, "contact.linked", existing, label=existing.name)
                obj, code = existing, 200
            else:
                obj = ser.save(owner=user, department=dept, created_by=user, updated_by=user,
                               phone_normalized=normalize.phone(d.get("phone")),
                               email_normalized=normalize.email(d.get("email")),
                               consent_at=timezone.now() if d.get("marketing_consent") else None)
                services.ensure_relationship(obj, dept, d.get("business_unit"),
                                             request.data.get("kind") or ContactRelationship.Kind.PROSPECT, user)
                if obj.marketing_consent:
                    log_consent(obj, "MARKETING", True, by=user, evidence="Recorded when the contact was added")
                log_activity(user, "contact.created", obj, label=obj.name)
                code = 201
        obj = self.get_queryset().get(pk=obj.pk)
        data = self.get_serializer(obj).data
        data["matched_existing"] = code == 200
        return Response(data, status=code)

    def perform_update(self, serializer):
        c = serializer.instance
        if not access_for(self.request.user).can("edit", c):
            raise PermissionDenied("You can't edit this contact.")
        check_version(self.request, c)
        before = snapshot(c)
        d = serializer.validated_data
        extra = {"updated_by": self.request.user}
        if "phone" in d:
            extra["phone_normalized"] = normalize.phone(d["phone"])
        if "email" in d:
            extra["email_normalized"] = normalize.email(d["email"])
        consent_changed = "marketing_consent" in d and bool(d["marketing_consent"]) != c.marketing_consent
        if consent_changed:
            extra["consent_at"] = timezone.now()
        obj = serializer.save(**extra)
        if consent_changed:
            log_consent(obj, "MARKETING", obj.marketing_consent, by=self.request.user,
                        evidence="Changed on the contact record")
        log_activity(self.request.user, "contact.updated", obj, changes=diff_instance(before, obj))

    def perform_destroy(self, c):
        acc = access_for(self.request.user)
        if not (acc.has("contacts.delete") and acc.can("delete", c)):
            raise PermissionDenied("You can't delete this contact.")
        if c.leads.filter(status__in=Lead.OPEN_STATUSES).exists() or c.students.exists():
            raise ValidationError("This contact has open leads or academy records.")
        c.soft_delete(self.request.user)
        log_activity(self.request.user, "contact.deleted", c, label=c.name)

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        """Everything about this person the viewer may see: leads, activities, academy records, balances."""
        c = self.get_object()
        acc = access_for(request.user)
        leads = acc.filter(Lead.objects.filter(contact=c).select_related("stage", "owner", "department",
                                                                         "business_unit", "source"), "view")
        acts = acc.filter(Activity.objects.filter(Q(contact=c) | Q(lead__contact=c)).select_related(
            "owner", "lead", "completed_by", "created_by"), "view").order_by("-created_at")[:100]
        out = {"leads": LeadListSerializer(leads, many=True, context={"request": request}).data,
               "activities": ActivitySerializer(acts, many=True, context={"request": request}).data,
               "students": [], "accounts": []}
        if acc.has("academy.view"):
            from apps.academy.models import Student

            fees = acc.can_view_field("academy.fees")
            for s in acc.filter(Student.objects.filter(contact=c).select_related("academy"), "view"):
                enrs = []
                for e in s.enrolments.select_related("course", "batch"):
                    enrs.append({"id": e.pk, "course": e.course.name, "status": e.status,
                                 "batch": e.batch.code if e.batch_id else None,
                                 "net_fee": str(e.net_fee) if fees else None,
                                 "balance": str(e.balance()) if fees else None})
                out["students"].append({"id": s.pk, "code": s.code, "academy": s.academy.name, "status": s.status,
                                        "enrolments": enrs})
        if c.account_id and acc.has("clients.view") and acc.can("view", c.account):
            out["accounts"].append({"id": c.account_id, "name": c.account.name})
        return Response(out)


# ------------------------------------------------------------------ activities
class ActivityViewSet(viewsets.ModelViewSet):
    serializer_class = ActivitySerializer
    permission_classes = [CRM, requires("activities.view")]

    def get_queryset(self):
        acc = access_for(self.request.user)
        qs = acc.filter(Activity.objects.select_related("owner", "lead", "completed_by", "created_by"), "view")
        p = self.request.query_params
        me = self.request.user
        if p.get("owner") == "me" or p.get("mine") == "1":
            qs = qs.filter(owner=me)
        elif o := _int(p.get("owner")):
            qs = qs.filter(owner_id=o)
        if p.get("kind"):
            qs = qs.filter(kind__in=p["kind"].split(","))
        if l := _int(p.get("lead")):
            qs = qs.filter(lead_id=l)
        if c := _int(p.get("contact")):
            qs = qs.filter(Q(contact_id=c) | Q(lead__contact_id=c))
        if d := _int(p.get("department")):
            qs = qs.filter(department_id=d)
        now = timezone.now()
        start, end = _day_bounds(timezone.localdate())
        view = p.get("view")
        planned = Activity.Status.PLANNED
        if view == "today":
            qs = qs.filter(status=planned, due_at__gte=start, due_at__lt=end)
        elif view == "overdue":
            qs = qs.filter(status=planned, due_at__lt=now)
        elif view == "upcoming":
            qs = qs.filter(status=planned, due_at__gte=end)
        elif view == "open":
            qs = qs.filter(status=planned)
        elif view == "done":
            qs = qs.filter(status=Activity.Status.DONE).order_by("-completed_at")
            return qs
        if p.get("from"):
            qs = qs.filter(due_at__date__gte=p["from"])
        if p.get("to"):
            qs = qs.filter(due_at__date__lte=p["to"])
        return qs.order_by("due_at", "-created_at")

    def perform_create(self, serializer):
        user = self.request.user
        acc = access_for(user)
        if not acc.has("activities.create"):
            raise PermissionDenied("You can't create activities.")
        d = serializer.validated_data
        owner = d.get("owner") or user
        if owner.pk != user.pk and not acc.covers_user("activities.edit", owner):
            raise PermissionDenied(f"You can't assign work to {owner.full_name}.")
        lead = d.get("lead")
        if lead is not None and not acc.can("view", lead):
            raise NotFound()
        personal = d.get("is_personal", False) and lead is None
        dept = None if personal else (lead.department if lead else owner.department)
        bu = None if personal else (lead.business_unit if lead else owner.business_unit)
        act = serializer.save(owner=owner, contact=d.get("contact") or (lead.contact if lead else None),
                              department=dept, business_unit=bu, team=None if personal else owner.team,
                              is_personal=personal, created_by=user, updated_by=user)
        log_activity(user, "activity.created", act, label=act.subject, kind=act.kind)
        if owner.pk != user.pk:
            from apps.core.models import Notification
            from apps.core.services import notify

            notify(owner, kind=Notification.Kind.FOLLOW_UP, title=f"New {act.get_kind_display().lower()}: {act.subject}",
                   body=f"From {user.full_name}" + (f" · due {timezone.localtime(act.due_at):%d %b %H:%M}"
                                                    if act.due_at else ""), link="/follow-ups", actor=user)

    def _need_edit(self, act):
        if not access_for(self.request.user).can("edit", act):
            raise PermissionDenied("You can't change this activity.")

    def perform_update(self, serializer):
        act = serializer.instance
        self._need_edit(act)
        if act.is_next_step and act.lead_id and "due_at" in serializer.validated_data:
            lead = act.lead
            lead.next_follow_up_at = serializer.validated_data["due_at"]
            lead.save(update_fields=["next_follow_up_at", "updated_at"])
        before = snapshot(act)
        obj = serializer.save(updated_by=self.request.user)
        log_activity(self.request.user, "activity.updated", obj, changes=diff_instance(before, obj))

    def perform_destroy(self, act):
        self._need_edit(act)
        if act.is_next_step and act.lead and act.lead.is_open:
            raise ValidationError("This is the lead's next step; reschedule or complete it instead.")
        log_activity(self.request.user, "activity.deleted", act, label=act.subject)
        act.delete()

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        act = self.get_object()
        self._need_edit(act)
        nf = request.data.get("next_follow_up_at")
        if nf:
            from rest_framework.fields import DateTimeField

            nf = DateTimeField().to_internal_value(nf)
        outcome = request.data.get("outcome", "")
        if outcome and outcome not in Activity.Outcome.values:
            raise ValidationError({"outcome": "Unknown outcome."})
        services.complete_activity(act, request.user, outcome=outcome, notes=request.data.get("notes", ""),
                                   next_follow_up_at=nf, next_action=request.data.get("next_action", ""),
                                   duration_minutes=_int(request.data.get("duration_minutes")))
        act.refresh_from_db()
        return Response(self.get_serializer(act).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        act = self.get_object()
        self._need_edit(act)
        if act.is_next_step and act.lead and act.lead.is_open:
            raise ValidationError("This is the lead's next step; reschedule or complete it instead.")
        act.status = Activity.Status.CANCELLED
        act.save(update_fields=["status", "updated_at"])
        log_activity(request.user, "activity.cancelled", act, label=act.subject)
        return Response(self.get_serializer(act).data)


class PlannerView(APIView):
    """Daily work plan (SRS Module 3): what's due today, what's overdue, and today's activity so far."""

    permission_classes = [CRM, requires("activities.view")]

    def get(self, request):
        user = request.user
        day = timezone.localdate()
        if request.query_params.get("date"):
            try:
                day = datetime.strptime(request.query_params["date"], "%Y-%m-%d").date()
            except ValueError:
                raise ValidationError({"date": "Use YYYY-MM-DD."})
        start, end = _day_bounds(day)
        mine = Activity.objects.filter(owner=user).select_related("lead", "owner", "completed_by", "created_by")
        P = Activity.Status.PLANNED
        ctx = {"request": request}
        done_today = mine.filter(status=Activity.Status.DONE, completed_at__gte=start, completed_at__lt=end)
        return Response({
            "date": day.isoformat(),
            "overdue": ActivitySerializer(mine.filter(status=P, due_at__lt=max(start, timezone.now()) if day ==
                                                      timezone.localdate() else start).order_by("due_at")[:100],
                                          many=True, context=ctx).data,
            "today": ActivitySerializer(mine.filter(status=P, due_at__gte=start, due_at__lt=end).order_by("due_at"),
                                        many=True, context=ctx).data,
            "unscheduled": ActivitySerializer(mine.filter(status=P, due_at__isnull=True)[:50], many=True,
                                              context=ctx).data,
            "done": ActivitySerializer(done_today.order_by("-completed_at")[:50], many=True, context=ctx).data,
            "counts": {k: v for k, v in done_today.values_list("kind").annotate(n=Count("pk"))},
        })


class FollowUpReportView(APIView):
    """Follow-up completion (SRS Module 3/11): Completed ÷ Due × 100, per person."""

    permission_classes = [CRM, requires("activities.view")]

    def get(self, request):
        p = request.query_params
        today = timezone.localdate()
        start = p.get("start") or (today - timedelta(days=29)).isoformat()
        end = p.get("end") or today.isoformat()
        qs = access_for(request.user).filter(Activity.objects.exclude(kind__in=[Activity.Kind.NOTE,
                                                                               Activity.Kind.FEEDBACK]), "view")
        qs = qs.filter(due_at__date__gte=start, due_at__date__lte=end).exclude(status=Activity.Status.CANCELLED)
        if d := _int(p.get("department")):
            qs = qs.filter(department_id=d)
        if b := _int(p.get("business_unit")):
            qs = qs.filter(business_unit_id=b)
        if t := _int(p.get("team")):
            qs = qs.filter(team_id=t)
        rows = qs.values("owner_id", "owner__first_name", "owner__last_name").annotate(
            due=Count("pk"), completed=Count("pk", filter=Q(status=Activity.Status.DONE)),
            on_time=Count("pk", filter=Q(status=Activity.Status.DONE, completed_at__lte=F("due_at") + timedelta(hours=1))),
            open_overdue=Count("pk", filter=Q(status=Activity.Status.PLANNED, due_at__lt=timezone.now())),
        ).order_by("owner__first_name")
        people = [{"owner_id": r["owner_id"], "name": f"{r['owner__first_name']} {r['owner__last_name']}".strip(),
                   "due": r["due"], "completed": r["completed"], "on_time": r["on_time"],
                   "open_overdue": r["open_overdue"],
                   "completion": round(r["completed"] * 100 / r["due"], 1) if r["due"] else None} for r in rows]
        due = sum(r["due"] for r in people)
        done = sum(r["completed"] for r in people)
        return Response({"start": start, "end": end, "due": due, "completed": done,
                         "completion": round(done * 100 / due, 1) if due else None, "people": people})


class CallReportView(APIView):
    """Calls logged in a period: how many connected, for how long, and split by result, source, stage and person."""

    permission_classes = [CRM, requires("activities.view")]
    MISSED = (Activity.Outcome.NO_ANSWER, Activity.Outcome.BUSY, Activity.Outcome.WRONG_NUMBER)

    def get(self, request):
        p = request.query_params
        today = timezone.localdate()
        try:
            start = date.fromisoformat(p.get("start") or (today - timedelta(days=29)).isoformat())
            end = date.fromisoformat(p.get("end") or today.isoformat())
        except ValueError:
            raise ValidationError("Dates must be YYYY-MM-DD.")
        if end < start:
            raise ValidationError({"end": "The end date is before the start date."})
        if start.year < 2000 or end.year > 2100:
            raise ValidationError("Choose dates between 2000 and 2100.")
        # Personal tasks are private to their owner, so they are nobody's call statistics.
        qs = access_for(request.user).filter(Activity.objects.filter(is_personal=False), "view").filter(
            status=Activity.Status.DONE, completed_at__gte=_day_bounds(start)[0], completed_at__lt=_day_bounds(end)[1])
        if d := _int(p.get("department")):
            qs = qs.filter(department_id=d)
        calls = qs.filter(kind=Activity.Kind.CALL).order_by()
        missed = Q(outcome__in=self.MISSED)
        # Calls logged without a direction are outgoing: staff log the calls they make.
        incoming = Q(direction="IN")
        totals = calls.aggregate(
            calls=Count("pk"), connected=Count("pk", filter=~missed), leads=Count("lead", distinct=True),
            minutes=Sum("duration_minutes"),
            outgoing_connected=Count("pk", filter=~incoming & ~missed), outgoing_missed=Count("pk", filter=~incoming & missed),
            incoming_connected=Count("pk", filter=incoming & ~missed), incoming_missed=Count("pk", filter=incoming & missed))
        totals["minutes"] = totals["minutes"] or 0
        totals["whatsapp"] = qs.filter(kind=Activity.Kind.WHATSAPP).count()
        labels = dict(Activity.Outcome.choices)

        def split(field, name=lambda v: v or "Unknown"):
            return [{"name": name(r[field]), "calls": r["n"], "connected": r["c"]} for r in
                    calls.values(field).annotate(n=Count("pk"), c=Count("pk", filter=~missed)).order_by("-n", field)]

        people = calls.values("owner_id", "owner__first_name", "owner__last_name").annotate(
            n=Count("pk"), c=Count("pk", filter=~missed), leads=Count("lead", distinct=True),
            minutes=Sum("duration_minutes")).order_by("-n", "owner_id")
        return Response({
            "start": start.isoformat(), "end": end.isoformat(), "totals": totals,
            "by_outcome": split("outcome", lambda v: labels.get(v, "Not recorded")),
            "by_source": split("lead__source__name"), "by_stage": split("lead__stage__name"),
            "people": [{"owner_id": r["owner_id"],
                        "name": f"{r['owner__first_name'] or ''} {r['owner__last_name'] or ''}".strip(),
                        "calls": r["n"], "connected": r["c"], "leads": r["leads"], "minutes": r["minutes"] or 0}
                       for r in people]})


# ------------------------------------------------------------------ imports
class ImportJobViewSet(mixins.CreateModelMixin, mixins.RetrieveModelMixin, mixins.ListModelMixin,
                       mixins.UpdateModelMixin, viewsets.GenericViewSet):
    serializer_class = ImportJobSerializer
    permission_classes = [CRM, requires("leads.import")]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    MAX_MB = 10

    def get_queryset(self):
        return access_for(self.request.user).filter(ImportJob.objects.select_related("created_by", "department"),
                                                    "view")

    def create(self, request, *args, **kwargs):
        f = request.FILES.get("file")
        if f is None:
            raise ValidationError({"file": "Choose a file."})
        if not f.name.lower().endswith((".csv", ".xlsx", ".xlsm")):
            raise ValidationError({"file": "Upload a .csv or .xlsx file."})
        if f.size > self.MAX_MB * 1024 * 1024:
            raise ValidationError({"file": f"Files can be at most {self.MAX_MB} MB."})
        job = ImportJob.objects.create(file=f, original_name=f.name[:255], created_by=request.user,
                                       department=request.user.department,
                                       options={"department_id": request.user.department_id, "duplicates": "SKIP"})
        try:
            imports.inspect(job)
        except ValidationError:
            job.file.delete(save=False)
            job.delete()
            raise
        except Exception:  # noqa: BLE001 — unreadable workbook
            job.file.delete(save=False)
            job.delete()
            raise ValidationError({"file": "We couldn't read that file. Save it as CSV or .xlsx and try again."})
        log_activity(request.user, "leads.import_uploaded", job, label=job.original_name, rows=job.total_rows)
        return Response(self.get_serializer(job).data, status=201)

    def update(self, request, *args, **kwargs):
        job = self.get_object()
        if job.status != ImportJob.Status.UPLOADED:
            raise ValidationError("This import has already run.")
        mapping = request.data.get("mapping", job.mapping) or {}
        options = {**job.options, **(request.data.get("options") or {})}
        unknown = set(mapping) - set(imports.FIELDS)
        if unknown:
            raise ValidationError({"mapping": f"Unknown field(s): {', '.join(sorted(unknown))}"})
        bad_cols = {v for v in mapping.values() if v and v not in job.headers}
        if bad_cols:
            raise ValidationError({"mapping": f"No column named {', '.join(sorted(bad_cols))}"})
        if not mapping.get("name"):
            raise ValidationError({"mapping": "Map a column to Customer name."})
        if not (mapping.get("phone") or mapping.get("email")):
            raise ValidationError({"mapping": "Map a phone or email column."})
        dept = Department.objects.filter(pk=_int(options.get("department_id"))).first()
        if dept is None:
            raise ValidationError({"options": "Choose the department the leads belong to."})
        bu = BusinessUnit.objects.filter(pk=_int(options.get("business_unit_id"))).first() \
            if options.get("business_unit_id") else None
        if bu is not None and bu.department_id != dept.pk:
            raise ValidationError({"options": "That unit belongs to another department."})
        if not may_create_in(request.user, dept, bu):
            raise PermissionDenied(f"You can't import leads into {dept.name}.")
        if options.get("duplicates", "SKIP") not in ImportJob.Duplicates.values:
            raise ValidationError({"options": "Choose how to handle duplicates."})
        if options.get("owner_id") and not access_for(request.user).has("leads.assign"):
            raise PermissionDenied("You can't assign leads to other people.")
        job.mapping, job.options, job.department = {k: v for k, v in mapping.items() if v}, options, dept
        job.save(update_fields=["mapping", "options", "department", "updated_at"])
        return Response(self.get_serializer(job).data)

    @action(detail=True, methods=["get"])
    def preview(self, request, pk=None):
        job = self.get_object()
        if not job.mapping.get("name"):
            raise ValidationError("Map the columns first.")
        return Response(imports.preview(job, request.user))

    @action(detail=True, methods=["post"])
    def run(self, request, pk=None):
        from .tasks import run_import

        job = self.get_object()
        if job.status != ImportJob.Status.UPLOADED:
            raise ValidationError("This import has already run.")
        if not job.mapping.get("name") or not job.options.get("department_id"):
            raise ValidationError("Map the columns and choose a department first.")
        transaction.on_commit(lambda: run_import.delay(job.pk, request.user.pk))
        return Response(self.get_serializer(job).data, status=202)

    @action(detail=True, methods=["post"])
    def rollback(self, request, pk=None):
        job = self.get_object()
        if job.created_by_id != request.user.pk and not access_for(request.user).has("leads.delete", DEPARTMENT):
            raise PermissionDenied("Only whoever ran the import (or a department head) can roll it back.")
        removed = imports.rollback(job, request.user)
        job.refresh_from_db()
        return Response({**self.get_serializer(job).data, "removed": removed})

    @action(detail=True, methods=["get"], url_path="errors.csv")
    def errors_csv(self, request, pk=None):
        job = self.get_object()
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["Row", "Problem"])
        for e in job.errors:
            for msg in e.get("errors", []):
                w.writerow([e.get("row"), msg])
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="import-{job.pk}-errors.csv"'
        return resp

    @action(detail=False, methods=["get"])
    def template(self, request):
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow([v[0] for v in imports.FIELDS.values()])
        w.writerow(["Anita Rao", "+91 98450 12345", "anita@example.com", "Rao Textiles", "Kochi",
                    "Digital marketing course", "35000", "High", "Website enquiry", "", "", "Call to book a demo",
                    "Asked about weekend batch", "hot", "google", "cpc", "summer-intake"])
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="lead-import-template.csv"'
        return resp
