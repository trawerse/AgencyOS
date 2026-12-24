from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import User
from apps.accounts.serializers import UserMiniSerializer
from apps.clients.models import Client
from apps.core.custom_fields import CustomFieldsMixin
from apps.marketing.models import Campaign
from apps.orgs.models import BusinessUnit, Department
from apps.rbac.drf import FieldPermissionMixin
from apps.rbac.engine import access_for

from .models import (Activity, Contact, ContactRelationship, ImportJob, Lead, LeadAssignment, LeadContact,
                     LeadSource, LeadStageHistory, LostReason, Pipeline, PipelineStage, Tag)


def unit(obj, attr):
    v = getattr(obj, attr, None)
    return {"id": v.pk, "name": v.name, "code": getattr(v, "code", "")} if v is not None else None


class LeadSourceSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeadSource
        fields = ["id", "name", "kind", "is_active", "position"]


class LostReasonSerializer(serializers.ModelSerializer):
    department_id = serializers.PrimaryKeyRelatedField(source="department", queryset=Department.objects.all(),
                                                       allow_null=True, required=False)

    class Meta:
        model = LostReason
        fields = ["id", "name", "department_id", "is_active", "position"]


class TagSerializer(serializers.ModelSerializer):
    class Meta:
        model = Tag
        fields = ["id", "name", "color"]


class StageSerializer(serializers.ModelSerializer):
    lead_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = PipelineStage
        fields = ["id", "pipeline", "name", "position", "kind", "probability", "color", "required_fields",
                  "is_archived", "lead_count"]
        read_only_fields = ["pipeline"]

    def validate_name(self, v):
        v = v.strip()
        pipeline = self.instance.pipeline if self.instance else self.context.get("pipeline")
        if pipeline is not None and pipeline.stages.filter(name__iexact=v).exclude(
                pk=getattr(self.instance, "pk", None)).exists():
            raise serializers.ValidationError("This pipeline already has a stage with that name.")
        return v

    def validate_probability(self, v):
        if not 0 <= v <= 100:
            raise serializers.ValidationError("Use a percentage from 0 to 100.")
        return v

    def validate_required_fields(self, v):
        from .services import REQUIRABLE

        bad = [f for f in v or [] if f not in REQUIRABLE]
        if bad:
            raise serializers.ValidationError(f"Unknown field(s): {', '.join(bad)}")
        return v


class PipelineSerializer(serializers.ModelSerializer):
    stages = serializers.SerializerMethodField()
    department = serializers.SerializerMethodField()
    business_unit = serializers.SerializerMethodField()
    department_id = serializers.PrimaryKeyRelatedField(source="department", queryset=Department.objects.all(),
                                                       write_only=True)
    business_unit_id = serializers.PrimaryKeyRelatedField(source="business_unit", queryset=BusinessUnit.objects.all(),
                                                          allow_null=True, required=False, write_only=True)
    can_edit = serializers.SerializerMethodField()
    template = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Pipeline
        fields = ["id", "name", "kind", "description", "is_default", "is_active", "position", "department",
                  "department_id", "business_unit", "business_unit_id", "stages", "can_edit", "template", "version"]
        read_only_fields = ["version"]

    def get_stages(self, obj):
        stages = [s for s in obj.stages.all() if self.context.get("archived") or not s.is_archived]
        return StageSerializer(sorted(stages, key=lambda s: s.position), many=True).data

    def get_department(self, obj):
        return unit(obj, "department")

    def get_business_unit(self, obj):
        return unit(obj, "business_unit")

    def get_can_edit(self, obj):
        return access_for(self.context["request"].user).can("edit", obj)

    def validate(self, attrs):
        dept = attrs.get("department", getattr(self.instance, "department", None))
        bu = attrs.get("business_unit", getattr(self.instance, "business_unit", None))
        if bu is not None and bu.department_id != getattr(dept, "pk", None):
            raise serializers.ValidationError({"business_unit_id": "Pick a unit of the pipeline's department."})
        return attrs


class LeadListSerializer(FieldPermissionMixin, serializers.ModelSerializer):
    owner = UserMiniSerializer(read_only=True)
    stage = serializers.SerializerMethodField()
    source = serializers.SerializerMethodField()
    department = serializers.SerializerMethodField()
    business_unit = serializers.SerializerMethodField()
    tags = TagSerializer(many=True, read_only=True)
    follow_up_state = serializers.SerializerMethodField()

    sensitive_fields = {"expected_revenue": "leads.expected_revenue"}

    class Meta:
        model = Lead
        fields = ["id", "code", "name", "phone", "email", "company", "city", "interest", "status", "priority",
                  "expected_revenue", "score", "owner", "stage", "source", "department", "business_unit", "tags",
                  "next_action", "next_follow_up_at", "last_contacted_at", "first_contact_due_at",
                  "first_contacted_at", "sla_breached_at", "follow_up_state", "stage_entered_at", "created_at",
                  "updated_at", "pipeline_id", "version"]

    def get_stage(self, obj):
        s = obj.stage
        return {"id": s.pk, "name": s.name, "kind": s.kind, "color": s.color, "probability": s.probability}

    def get_source(self, obj):
        return {"id": obj.source_id, "name": obj.source.name} if obj.source_id else None

    def get_department(self, obj):
        return unit(obj, "department")

    def get_business_unit(self, obj):
        return unit(obj, "business_unit")

    def get_follow_up_state(self, obj):
        if not obj.is_open:
            return "closed"
        if not obj.next_follow_up_at:
            return "missing"
        now = timezone.now()
        if obj.next_follow_up_at < now:
            return "overdue"
        return "today" if timezone.localdate(obj.next_follow_up_at) == timezone.localdate(now) else "upcoming"


class LeadSerializer(CustomFieldsMixin, LeadListSerializer):
    """Detail / write serializer."""

    owner_id = serializers.PrimaryKeyRelatedField(source="owner", queryset=User.objects.filter(is_active=True),
                                                  allow_null=True, required=False, write_only=True)
    department_id = serializers.PrimaryKeyRelatedField(source="department", queryset=Department.objects.filter(
        is_active=True), write_only=True, required=False)
    business_unit_id = serializers.PrimaryKeyRelatedField(source="business_unit", queryset=BusinessUnit.objects.filter(
        is_active=True), allow_null=True, required=False, write_only=True)
    source_id = serializers.PrimaryKeyRelatedField(source="source", queryset=LeadSource.objects.filter(is_active=True),
                                                   allow_null=True, required=False, write_only=True)
    campaign_id = serializers.PrimaryKeyRelatedField(source="campaign", queryset=Campaign.objects.all(), allow_null=True, required=False,
        write_only=True)
    account_id = serializers.PrimaryKeyRelatedField(source="account", queryset=Client.objects.all(), allow_null=True,
                                                    required=False, write_only=True)
    pipeline_id = serializers.PrimaryKeyRelatedField(source="pipeline", queryset=Pipeline.objects.filter(is_active=True),
                                                     required=False)
    stage_id = serializers.PrimaryKeyRelatedField(source="stage", queryset=PipelineStage.objects.all(), required=False,
                                                  write_only=True)
    tag_ids = serializers.PrimaryKeyRelatedField(source="tags", queryset=Tag.objects.all(), many=True, required=False,
                                                 write_only=True)
    campaign = serializers.SerializerMethodField()
    account = serializers.SerializerMethodField()
    contact = serializers.SerializerMethodField()
    origin_department = serializers.SerializerMethodField()
    lost_reason = serializers.SerializerMethodField()
    pipeline = serializers.SerializerMethodField()
    created_by = UserMiniSerializer(read_only=True)
    permissions = serializers.SerializerMethodField()
    custom_entity = "crm.lead"

    class Meta(LeadListSerializer.Meta):
        fields = LeadListSerializer.Meta.fields + [
            "owner_id", "department_id", "business_unit_id", "source_id", "campaign_id", "account_id", "stage_id",
            "tag_ids", "campaign", "account", "contact", "origin_department", "utm", "notes", "lost_reason",
            "lost_note", "converted_at", "closed_at", "assigned_at", "pipeline", "created_by", "permissions",
            "custom_fields"]
        read_only_fields = ["code", "status", "score", "converted_at", "closed_at", "assigned_at", "last_contacted_at",
                            "first_contact_due_at", "first_contacted_at", "sla_breached_at", "lost_note"]

    def get_campaign(self, obj):
        return {"id": obj.campaign_id, "name": obj.campaign.name} if obj.campaign_id else None

    def get_account(self, obj):
        return {"id": obj.account_id, "name": obj.account.name} if obj.account_id else None

    def get_contact(self, obj):
        c = obj.contact
        return {"id": c.pk, "name": c.name} if c else None

    def get_origin_department(self, obj):
        return unit(obj, "origin_department")

    def get_lost_reason(self, obj):
        return {"id": obj.lost_reason_id, "name": obj.lost_reason.name} if obj.lost_reason_id else None

    def get_pipeline(self, obj):
        return {"id": obj.pipeline_id, "name": obj.pipeline.name, "kind": obj.pipeline.kind}

    def get_permissions(self, obj):
        acc = access_for(self.context["request"].user)
        edit = acc.can("edit", obj)
        return {"edit": edit, "assign": acc.has("leads.assign") and acc.can("assign", obj),
                "transfer": acc.has("leads.transfer") and acc.can("transfer", obj),
                "delete": acc.has("leads.delete") and acc.can("delete", obj),
                "request_reassignment": edit and obj.owner_id == self.context["request"].user.pk}

    def validate(self, attrs):
        attrs = super().validate(attrs)
        if self.instance is not None:
            for locked in ("department", "business_unit", "pipeline", "stage", "owner"):
                if locked in attrs and attrs[locked] != getattr(self.instance, locked):
                    raise serializers.ValidationError(
                        {f"{locked}_id": "Use the move, assign or transfer actions to change this."})
        return attrs


class LeadContactSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeadContact
        fields = ["id", "name", "phone", "email", "note", "created_at"]

    def validate(self, attrs):
        if not attrs.get("phone") and not attrs.get("email"):
            raise serializers.ValidationError({"phone": "Enter a phone number or an email address."})
        return attrs


class LogSerializer(serializers.Serializer):
    """The free-form parts of an activity being logged."""

    subject = serializers.CharField(allow_blank=True)
    body = serializers.CharField(allow_blank=True, trim_whitespace=False)
    direction = serializers.ChoiceField(choices=Activity._meta.get_field("direction").choices, allow_blank=True)
    location = serializers.CharField(max_length=200, allow_blank=True)
    duration_minutes = serializers.IntegerField(min_value=0, max_value=7 * 24 * 60, allow_null=True)


class DeletedLeadSerializer(LeadListSerializer):
    deleted_by = UserMiniSerializer(read_only=True)

    class Meta(LeadListSerializer.Meta):
        fields = LeadListSerializer.Meta.fields + ["deleted_at", "deleted_by"]


class LeadWriteMixin:
    """Fields a lead form may set."""

    WRITABLE = ("name", "phone", "email", "company", "city", "interest", "priority", "expected_revenue", "notes",
                "next_action", "next_follow_up_at", "utm", "department", "business_unit", "owner", "source",
                "campaign", "account", "pipeline", "stage", "tags", "custom_data")


class StageHistorySerializer(serializers.ModelSerializer):
    from_stage = serializers.CharField(source="from_stage.name", default=None)
    to_stage = serializers.CharField(source="to_stage.name")
    changed_by = UserMiniSerializer(read_only=True)

    class Meta:
        model = LeadStageHistory
        fields = ["id", "from_stage", "to_stage", "changed_by", "entered_at", "left_at", "duration_seconds"]


class AssignmentSerializer(serializers.ModelSerializer):
    from_user = UserMiniSerializer(read_only=True)
    to_user = UserMiniSerializer(read_only=True)
    assigned_by = UserMiniSerializer(read_only=True)
    from_department = serializers.CharField(source="from_department.name", default=None)
    to_department = serializers.CharField(source="to_department.name", default=None)

    class Meta:
        model = LeadAssignment
        fields = ["id", "from_user", "to_user", "from_department", "to_department", "method", "reason",
                  "assigned_by", "created_at"]


class ActivitySerializer(serializers.ModelSerializer):
    owner = UserMiniSerializer(read_only=True)
    owner_id = serializers.PrimaryKeyRelatedField(source="owner", queryset=User.objects.filter(is_active=True),
                                                  required=False, allow_null=True, write_only=True)
    lead = serializers.SerializerMethodField()
    lead_id = serializers.PrimaryKeyRelatedField(source="lead", queryset=Lead.objects.all(), required=False,
                                                 allow_null=True, write_only=True)
    contact_id = serializers.PrimaryKeyRelatedField(source="contact", queryset=Contact.objects.all(), required=False,
                                                    allow_null=True)
    completed_by = UserMiniSerializer(read_only=True)
    created_by = UserMiniSerializer(read_only=True)
    is_overdue = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()

    class Meta:
        model = Activity
        fields = ["id", "kind", "subject", "body", "status", "due_at", "completed_at", "completed_by", "outcome",
                  "direction", "duration_minutes", "location", "rating", "is_personal", "is_next_step", "owner", "owner_id",
                  "lead", "lead_id", "contact_id", "created_by", "created_at", "updated_at", "is_overdue", "can_edit",
                  "reminded_at", "escalated_at"]
        read_only_fields = ["status", "completed_at", "is_next_step", "reminded_at", "escalated_at"]

    def get_lead(self, obj):
        l = obj.lead
        return {"id": l.pk, "code": l.code, "name": l.name, "status": l.status} if l else None

    def get_is_overdue(self, obj):
        return obj.status == Activity.Status.PLANNED and obj.due_at is not None and obj.due_at < timezone.now()

    def get_can_edit(self, obj):
        return access_for(self.context["request"].user).can("edit", obj)


class RelationshipSerializer(serializers.ModelSerializer):
    department = serializers.SerializerMethodField()
    business_unit = serializers.SerializerMethodField()
    owner = UserMiniSerializer(read_only=True)

    class Meta:
        model = ContactRelationship
        fields = ["id", "kind", "department", "business_unit", "owner", "since", "is_active"]

    def get_department(self, obj):
        return unit(obj, "department")

    def get_business_unit(self, obj):
        return unit(obj, "business_unit")


class ContactSerializer(CustomFieldsMixin, serializers.ModelSerializer):
    owner = UserMiniSerializer(read_only=True)
    account = serializers.SerializerMethodField()
    account_id = serializers.PrimaryKeyRelatedField(source="account", queryset=Client.objects.all(), allow_null=True,
                                                    required=False, write_only=True)
    department_id = serializers.PrimaryKeyRelatedField(source="department", queryset=Department.objects.all(),
                                                       required=False, allow_null=True, write_only=True)
    business_unit_id = serializers.PrimaryKeyRelatedField(source="business_unit", queryset=BusinessUnit.objects.all(),
                                                          required=False, allow_null=True, write_only=True)
    relationships = serializers.SerializerMethodField()
    open_leads = serializers.IntegerField(read_only=True, default=0)
    can_edit = serializers.SerializerMethodField()
    custom_entity = "crm.contact"

    class Meta:
        model = Contact
        fields = ["id", "name", "phone", "alt_phone", "whatsapp", "email", "city", "state", "country", "address",
                  "date_of_birth", "occupation", "company", "account", "account_id", "notes", "marketing_consent",
                  "consent_at", "owner", "department_id", "business_unit_id", "relationships", "open_leads",
                  "can_edit", "custom_fields", "created_at", "updated_at", "version"]
        read_only_fields = ["consent_at", "version"]

    def get_account(self, obj):
        return {"id": obj.account_id, "name": obj.account.name} if obj.account_id else None

    def get_relationships(self, obj):
        """Only relationships with divisions the viewer can see (no peeking into other divisions)."""
        acc = access_for(self.context["request"].user)
        rels = list(obj.relationships.all())
        if acc.superuser or acc.level("contacts.view") >= 5:
            return RelationshipSerializer(rels, many=True).data
        me = self.context["request"].user
        depts = {d for gs in acc.grants.get("contacts.view", []) for d in gs.departments} | \
            {d for gs in acc.grants.get("leads.view", []) for d in gs.departments}
        bus = {b for gs in acc.grants.get("contacts.view", []) for b in gs.business_units}
        shown = [r for r in rels if r.owner_id == me.pk or (r.business_unit_id and r.business_unit_id in bus)
                 or (acc.level("contacts.view") >= 4 and r.department_id in depts)]
        return RelationshipSerializer(shown, many=True).data

    def get_can_edit(self, obj):
        return access_for(self.context["request"].user).can("edit", obj)

    def validate(self, attrs):
        from . import normalize

        attrs = super().validate(attrs)
        phone = attrs.get("phone", getattr(self.instance, "phone", ""))
        email = attrs.get("email", getattr(self.instance, "email", ""))
        if not normalize.phone(phone) and not normalize.email(email):
            raise serializers.ValidationError({"phone": "Enter a phone number or an email address."})
        return attrs


class ImportJobSerializer(serializers.ModelSerializer):
    created_by = UserMiniSerializer(read_only=True)
    department = serializers.SerializerMethodField()
    fields_catalogue = serializers.SerializerMethodField()

    class Meta:
        model = ImportJob
        fields = ["id", "entity", "status", "original_name", "headers", "sample", "total_rows", "mapping", "options",
                  "department", "processed_rows", "created_count", "updated_count", "duplicate_count", "error_count",
                  "errors", "created_by", "created_at", "finished_at", "rolled_back_at", "fields_catalogue"]
        read_only_fields = fields

    def get_department(self, obj):
        return unit(obj, "department")

    def get_fields_catalogue(self, obj):
        from .imports import FIELDS

        return [{"key": k, "label": v[0], "required": v[1]} for k, v in FIELDS.items()]
