"""CRM (SRS Module 1–4): leads, pipelines, contacts and activities.

Business accounts are the existing ``clients.Client`` model (shown as "Customers"); a contact may belong to one.
A person is stored once (``Contact``) and linked to each division through ``ContactRelationship``; leads,
enrolments and other transactions carry their own department, so each division only sees its own.
"""

from django.conf import settings
from django.contrib.postgres.indexes import GinIndex, OpClass
from django.db import models
from django.db.models.functions import Upper

from apps.core.base import (AuditedModel, OrgOwnedModel, SoftDeleteModel, SoftDeleteQuerySet, TimeStampedModel,
                            default_organisation_id)
from apps.rbac.scoping import ScopeSpec


class AliveManager(models.Manager.from_queryset(SoftDeleteQuerySet)):
    """Default manager for soft-deleted models: deleted rows never appear (and never leak through scoping)."""

    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class TagColor(models.TextChoices):
    GRAY = "gray", "Gray"
    BROWN = "brown", "Brown"
    ORANGE = "orange", "Orange"
    YELLOW = "yellow", "Yellow"
    GREEN = "green", "Green"
    BLUE = "blue", "Blue"
    PURPLE = "purple", "Purple"
    PINK = "pink", "Pink"
    RED = "red", "Red"


class LeadSource(TimeStampedModel):
    class Kind(models.TextChoices):
        WEBSITE = "WEBSITE", "Website"
        PAID_ADS = "PAID_ADS", "Paid ads"
        SOCIAL = "SOCIAL", "Social media"
        REFERRAL = "REFERRAL", "Referral"
        WALK_IN = "WALK_IN", "Walk-in"
        PHONE = "PHONE", "Phone enquiry"
        EMAIL = "EMAIL", "Email"
        EVENT = "EVENT", "Event"
        PARTNER = "PARTNER", "Partner"
        IMPORT = "IMPORT", "Import"
        OTHER = "OTHER", "Other"

    name = models.CharField(max_length=80, unique=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.OTHER)
    is_active = models.BooleanField(default=True)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["position", "name"]

    def __str__(self) -> str:
        return self.name


class LostReason(TimeStampedModel):
    name = models.CharField(max_length=100)
    department = models.ForeignKey("orgs.Department", null=True, blank=True, on_delete=models.CASCADE,
                                   related_name="+", help_text="Empty = every department")
    is_active = models.BooleanField(default=True)
    position = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["position", "name"]
        constraints = [models.UniqueConstraint(fields=["name", "department"], name="uniq_lost_reason",
                                               nulls_distinct=False)]

    def __str__(self) -> str:
        return self.name


class Tag(TimeStampedModel):
    name = models.CharField(max_length=40, unique=True)
    color = models.CharField(max_length=8, choices=TagColor.choices, default=TagColor.GRAY)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class Pipeline(AuditedModel):
    """A department's (or business unit's) sales pipeline (SRS Module 2)."""

    class Kind(models.TextChoices):
        SALES = "SALES", "Sales"
        ACADEMY = "ACADEMY", "Academy admissions"
        IT = "IT", "IT & software"
        RECRUITMENT = "RECRUITMENT", "Recruitment"
        STUDY_ABROAD = "STUDY_ABROAD", "Study abroad"
        EDUCATION = "EDUCATION", "Education admissions"

    organisation = models.ForeignKey("orgs.Organisation", on_delete=models.PROTECT, related_name="+",
                                     default=default_organisation_id)
    department = models.ForeignKey("orgs.Department", on_delete=models.PROTECT, related_name="pipelines")
    business_unit = models.ForeignKey("orgs.BusinessUnit", null=True, blank=True, on_delete=models.PROTECT,
                                      related_name="pipelines")
    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=14, choices=Kind.choices, default=Kind.SALES)
    description = models.TextField(blank=True)
    is_default = models.BooleanField(default=False, help_text="Used for new leads in this department/unit")
    is_active = models.BooleanField(default=True)
    position = models.PositiveSmallIntegerField(default=0)

    # Editing a pipeline's stages needs pipelines.edit covering its department.
    scope_spec = ScopeSpec(module="pipelines", owners={"*": ()}, department="department",
                           business_unit="business_unit", organisation="organisation")

    class Meta:
        ordering = ["department__position", "position", "name"]
        constraints = [models.UniqueConstraint(fields=["department", "name"], name="uniq_pipeline_name")]

    def __str__(self) -> str:
        return self.name

    def first_stage(self):
        return self.stages.filter(is_archived=False, kind=PipelineStage.Kind.OPEN).order_by("position").first()

    def terminal(self, kind):
        return self.stages.filter(is_archived=False, kind=kind).order_by("position").first()


class PipelineStage(TimeStampedModel):
    class Kind(models.TextChoices):
        OPEN = "OPEN", "Open"
        WON = "WON", "Won"
        LOST = "LOST", "Lost"

    pipeline = models.ForeignKey(Pipeline, on_delete=models.CASCADE, related_name="stages")
    name = models.CharField(max_length=80)
    position = models.PositiveSmallIntegerField(default=0)
    kind = models.CharField(max_length=4, choices=Kind.choices, default=Kind.OPEN)
    probability = models.PositiveSmallIntegerField(default=0, help_text="Win probability, 0–100 %")
    color = models.CharField(max_length=8, choices=TagColor.choices, default=TagColor.GRAY)
    required_fields = models.JSONField(default=list, blank=True,
                                       help_text="Lead fields that must be filled before entering this stage")
    is_archived = models.BooleanField(default=False)

    class Meta:
        ordering = ["pipeline", "position"]
        constraints = [models.UniqueConstraint(fields=["pipeline", "name"], name="uniq_stage_name")]

    def __str__(self) -> str:
        return f"{self.pipeline} · {self.name}"


def _contact_spec():
    return ScopeSpec(
        module="contacts",
        owners={"view": ("owner", "relationships__owner", "leads__owner"), "*": ("owner", "relationships__owner")},
        department="department", business_unit="business_unit", organisation="organisation",
        view_departments=("relationships__department",), view_business_units=("relationships__business_unit",),
    )


class Contact(OrgOwnedModel, SoftDeleteModel):
    """One real person, shared by every division they deal with (SRS Module 4)."""

    name = models.CharField(max_length=160)
    phone = models.CharField(max_length=32, blank=True)
    phone_normalized = models.CharField(max_length=20, blank=True, db_index=True)
    alt_phone = models.CharField(max_length=32, blank=True)
    whatsapp = models.CharField(max_length=32, blank=True)
    email = models.EmailField(blank=True)
    email_normalized = models.CharField(max_length=254, blank=True, db_index=True)
    city = models.CharField(max_length=80, blank=True)
    state = models.CharField(max_length=80, blank=True)
    country = models.CharField(max_length=80, default="India", blank=True)
    address = models.TextField(blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    occupation = models.CharField(max_length=120, blank=True)
    company = models.CharField(max_length=160, blank=True)
    account = models.ForeignKey("clients.Client", null=True, blank=True, on_delete=models.SET_NULL,
                                related_name="contacts")
    source = models.ForeignKey(LeadSource, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    notes = models.TextField(blank=True)
    marketing_consent = models.BooleanField(default=False)
    consent_at = models.DateTimeField(null=True, blank=True)
    anonymised_at = models.DateTimeField(null=True, blank=True, help_text="Personal details erased (DPDP)")

    objects = AliveManager()
    all_objects = SoftDeleteQuerySet.as_manager()

    scope_spec = _contact_spec()

    class Meta:
        ordering = ["name"]
        indexes = [GinIndex(OpClass(Upper("name"), name="gin_trgm_ops"), name="contact_name_trgm")]

    def __str__(self) -> str:
        return self.name


class ContactRelationship(TimeStampedModel):
    """How a person relates to one division: prospect, customer, student, candidate, employer…"""

    class Kind(models.TextChoices):
        PROSPECT = "PROSPECT", "Prospect"
        CUSTOMER = "CUSTOMER", "Customer"
        STUDENT = "STUDENT", "Student"
        ALUMNI = "ALUMNI", "Alumni"
        CANDIDATE = "CANDIDATE", "Candidate"
        EMPLOYER = "EMPLOYER", "Employer"
        PARTNER = "PARTNER", "Partner"

    contact = models.ForeignKey(Contact, on_delete=models.CASCADE, related_name="relationships")
    department = models.ForeignKey("orgs.Department", on_delete=models.PROTECT, related_name="+")
    business_unit = models.ForeignKey("orgs.BusinessUnit", null=True, blank=True, on_delete=models.PROTECT,
                                      related_name="+")
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.PROSPECT)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                              related_name="+")
    since = models.DateField(auto_now_add=True)
    is_active = models.BooleanField(default=True)
    notes = models.TextField(blank=True)

    class Meta:
        ordering = ["since"]
        constraints = [models.UniqueConstraint(fields=["contact", "department", "business_unit", "kind"],
                                               name="uniq_contact_relationship", nulls_distinct=False)]


class Lead(OrgOwnedModel, SoftDeleteModel):
    """An enquiry, tracked through its department's pipeline until won (converted) or lost."""

    class Status(models.TextChoices):
        NEW = "NEW", "New"
        CONTACTED = "CONTACTED", "Contacted"
        QUALIFIED = "QUALIFIED", "Qualified"
        WON = "WON", "Converted"
        LOST = "LOST", "Lost"

    class Priority(models.TextChoices):
        LOW = "LOW", "Low"
        MEDIUM = "MEDIUM", "Medium"
        HIGH = "HIGH", "High"
        URGENT = "URGENT", "Urgent"

    OPEN_STATUSES = (Status.NEW, Status.CONTACTED, Status.QUALIFIED)

    code = models.CharField(max_length=24, unique=True)
    name = models.CharField("Customer name", max_length=160)
    phone = models.CharField(max_length=32, blank=True)
    phone_normalized = models.CharField(max_length=20, blank=True, db_index=True)
    email = models.EmailField(blank=True)
    email_normalized = models.CharField(max_length=254, blank=True, db_index=True)
    company = models.CharField(max_length=160, blank=True)
    city = models.CharField(max_length=80, blank=True)
    interest = models.CharField(max_length=200, blank=True, help_text="Service, course or job the lead asked about")
    contact = models.ForeignKey(Contact, null=True, blank=True, on_delete=models.SET_NULL, related_name="leads")
    account = models.ForeignKey("clients.Client", null=True, blank=True, on_delete=models.SET_NULL,
                                related_name="leads")
    source = models.ForeignKey(LeadSource, null=True, blank=True, on_delete=models.PROTECT, related_name="leads")
    campaign = models.ForeignKey("marketing.Campaign", null=True, blank=True, on_delete=models.SET_NULL,
                                 related_name="leads")
    utm = models.JSONField(default=dict, blank=True, help_text="utm_source, utm_medium, utm_campaign, …")
    origin_department = models.ForeignKey("orgs.Department", null=True, blank=True, on_delete=models.SET_NULL,
                                          related_name="+", help_text="Department that generated the lead "
                                                                      "(e.g. Central Sales), keeps view access")
    pipeline = models.ForeignKey(Pipeline, on_delete=models.PROTECT, related_name="leads")
    stage = models.ForeignKey(PipelineStage, on_delete=models.PROTECT, related_name="leads")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.NEW, db_index=True)
    priority = models.CharField(max_length=6, choices=Priority.choices, default=Priority.MEDIUM)
    expected_revenue = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    score = models.SmallIntegerField(default=0)
    notes = models.TextField(blank=True)
    tags = models.ManyToManyField(Tag, blank=True, related_name="leads")
    lost_reason = models.ForeignKey(LostReason, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    lost_note = models.TextField(blank=True)
    next_action = models.CharField(max_length=200, blank=True)
    next_follow_up_at = models.DateTimeField(null=True, blank=True, db_index=True)
    last_contacted_at = models.DateTimeField(null=True, blank=True)
    first_contact_due_at = models.DateTimeField(null=True, blank=True)
    first_contacted_at = models.DateTimeField(null=True, blank=True)
    sla_breached_at = models.DateTimeField(null=True, blank=True)
    assigned_at = models.DateTimeField(null=True, blank=True)
    stage_entered_at = models.DateTimeField(null=True, blank=True)
    converted_at = models.DateTimeField(null=True, blank=True)
    closed_at = models.DateTimeField(null=True, blank=True)
    import_job = models.ForeignKey("crm.ImportJob", null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="leads")
    merged_into = models.ForeignKey("self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    objects = AliveManager()
    all_objects = SoftDeleteQuerySet.as_manager()

    scope_spec = ScopeSpec(
        module="leads",
        owners={"view": ("owner", "created_by"), "*": ("owner",)},
        department="department", business_unit="business_unit", team="team", organisation="organisation",
        view_departments=("origin_department",),
    )

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            GinIndex(OpClass(Upper("name"), name="gin_trgm_ops"), name="lead_name_trgm"),
            models.Index(fields=["department", "status"]),
            models.Index(fields=["owner", "status"]),
            models.Index(fields=["pipeline", "stage"]),
        ]

    def __str__(self) -> str:
        return f"{self.code} {self.name}"

    @property
    def is_open(self) -> bool:
        return self.status in self.OPEN_STATUSES and self.deleted_at is None


class LeadContact(TimeStampedModel):
    """Another person to reach about a lead (a parent, a colleague, the accounts desk). Access follows the lead."""

    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="extra_contacts")
    name = models.CharField(max_length=160)
    phone = models.CharField(max_length=32, blank=True)
    email = models.EmailField(blank=True)
    note = models.CharField(max_length=200, blank=True, help_text="Who they are, e.g. father, purchase manager")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")

    class Meta:
        ordering = ["name", "pk"]

    def __str__(self) -> str:
        return self.name


class LeadAssignment(models.Model):
    class Method(models.TextChoices):
        MANUAL = "MANUAL", "Manual"
        CREATED = "CREATED", "On creation"
        ROUND_ROBIN = "ROUND_ROBIN", "Round robin"
        LOAD = "LOAD", "Lowest workload"
        RULE = "RULE", "Distribution rule"
        IMPORT = "IMPORT", "Import"
        APPROVAL = "APPROVAL", "Approved request"
        TRANSFER = "TRANSFER", "Department transfer"

    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="assignments")
    from_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                  related_name="+")
    to_user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                related_name="+")
    from_department = models.ForeignKey("orgs.Department", null=True, blank=True, on_delete=models.SET_NULL,
                                        related_name="+")
    to_department = models.ForeignKey("orgs.Department", null=True, blank=True, on_delete=models.SET_NULL,
                                      related_name="+")
    to_business_unit = models.ForeignKey("orgs.BusinessUnit", null=True, blank=True, on_delete=models.SET_NULL,
                                         related_name="+")
    method = models.CharField(max_length=12, choices=Method.choices, default=Method.MANUAL)
    reason = models.CharField(max_length=300, blank=True)
    assigned_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                    related_name="+")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]


class LeadStageHistory(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="stage_history")
    pipeline = models.ForeignKey(Pipeline, on_delete=models.CASCADE, related_name="+")
    from_stage = models.ForeignKey(PipelineStage, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")
    to_stage = models.ForeignKey(PipelineStage, on_delete=models.CASCADE, related_name="+")
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")
    entered_at = models.DateTimeField(db_index=True)
    left_at = models.DateTimeField(null=True, blank=True)
    duration_seconds = models.PositiveBigIntegerField(null=True, blank=True)

    class Meta:
        ordering = ["-entered_at"]


class Activity(OrgOwnedModel):
    """Calls, meetings, emails, WhatsApp messages, notes, follow-ups and tasks (SRS Module 3)."""

    class Kind(models.TextChoices):
        FOLLOW_UP = "FOLLOW_UP", "Follow-up"
        CALL = "CALL", "Call"
        MEETING = "MEETING", "Meeting"
        VISIT = "VISIT", "Visit"
        EMAIL = "EMAIL", "Email"
        WHATSAPP = "WHATSAPP", "WhatsApp"
        SMS = "SMS", "SMS"
        NOTE = "NOTE", "Note"
        FEEDBACK = "FEEDBACK", "Feedback"
        TASK = "TASK", "Task"

    class Status(models.TextChoices):
        PLANNED = "PLANNED", "Planned"
        DONE = "DONE", "Done"
        CANCELLED = "CANCELLED", "Cancelled"

    class Outcome(models.TextChoices):
        CONNECTED = "CONNECTED", "Connected"
        NO_ANSWER = "NO_ANSWER", "No answer"
        BUSY = "BUSY", "Busy"
        CALLBACK = "CALLBACK", "Asked to call back"
        WRONG_NUMBER = "WRONG_NUMBER", "Wrong number"
        INTERESTED = "INTERESTED", "Interested"
        NOT_INTERESTED = "NOT_INTERESTED", "Not interested"

    CONTACT_KINDS = (Kind.CALL, Kind.MEETING, Kind.VISIT, Kind.EMAIL, Kind.WHATSAPP, Kind.SMS, Kind.FOLLOW_UP)

    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.FOLLOW_UP, db_index=True)
    subject = models.CharField(max_length=200)
    body = models.TextField(blank=True)
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.CASCADE, related_name="activities")
    contact = models.ForeignKey(Contact, null=True, blank=True, on_delete=models.CASCADE, related_name="activities")
    account = models.ForeignKey("clients.Client", null=True, blank=True, on_delete=models.CASCADE,
                                related_name="crm_activities")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PLANNED, db_index=True)
    due_at = models.DateTimeField(null=True, blank=True, db_index=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    completed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                     related_name="+")
    outcome = models.CharField(max_length=14, choices=Outcome.choices, blank=True)
    direction = models.CharField(max_length=3, choices=[("OUT", "Outgoing"), ("IN", "Incoming")], blank=True)
    duration_minutes = models.PositiveIntegerField(null=True, blank=True)
    location = models.CharField(max_length=200, blank=True)
    rating = models.PositiveSmallIntegerField(null=True, blank=True, help_text="Feedback score 1–5")
    is_personal = models.BooleanField(default=False, help_text="Personal task: visible to its owner only")
    is_next_step = models.BooleanField(default=False, help_text="Mirrors the lead's next action and follow-up date")
    reminded_at = models.DateTimeField(null=True, blank=True)
    escalated_at = models.DateTimeField(null=True, blank=True)

    scope_spec = ScopeSpec(
        module="activities",
        owners={"view": ("owner", "created_by", "lead__owner"), "*": ("owner", "created_by")},
        department="department", business_unit="business_unit", team="team", organisation="organisation",
    )

    class Meta:
        ordering = ["due_at", "-created_at"]
        indexes = [models.Index(fields=["owner", "status", "due_at"])]

    def __str__(self) -> str:
        return self.subject


def import_path(instance, filename):
    import uuid
    from pathlib import Path

    return f"imports/{uuid.uuid4().hex}{Path(filename).suffix.lower()[:6]}"


class ImportJob(TimeStampedModel):
    """CSV/Excel import with column mapping, preview, duplicate handling and rollback."""

    class Status(models.TextChoices):
        UPLOADED = "UPLOADED", "Uploaded"
        RUNNING = "RUNNING", "Importing"
        COMPLETED = "COMPLETED", "Completed"
        FAILED = "FAILED", "Failed"
        ROLLED_BACK = "ROLLED_BACK", "Rolled back"

    class Duplicates(models.TextChoices):
        SKIP = "SKIP", "Skip duplicates"
        UPDATE = "UPDATE", "Update the existing lead"
        CREATE = "CREATE", "Import anyway"

    entity = models.CharField(max_length=20, default="leads")
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.UPLOADED)
    file = models.FileField(upload_to=import_path, max_length=300)
    original_name = models.CharField(max_length=255)
    headers = models.JSONField(default=list, blank=True)
    sample = models.JSONField(default=list, blank=True)
    total_rows = models.PositiveIntegerField(default=0)
    mapping = models.JSONField(default=dict, blank=True, help_text="lead field → column header")
    options = models.JSONField(default=dict, blank=True)
    department = models.ForeignKey("orgs.Department", null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name="+")
    processed_rows = models.PositiveIntegerField(default=0)
    created_count = models.PositiveIntegerField(default=0)
    updated_count = models.PositiveIntegerField(default=0)
    duplicate_count = models.PositiveIntegerField(default=0)
    error_count = models.PositiveIntegerField(default=0)
    errors = models.JSONField(default=list, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    finished_at = models.DateTimeField(null=True, blank=True)
    rolled_back_at = models.DateTimeField(null=True, blank=True)

    scope_spec = ScopeSpec(module="leads", owners={"*": ("created_by",)}, department="department")

    class Meta:
        ordering = ["-created_at"]
