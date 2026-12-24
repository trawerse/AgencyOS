import re

from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import User
from apps.core.custom_fields import CustomFieldsMixin
from apps.orgs.models import BusinessUnit, Department
from apps.accounts.serializers import DepartmentMiniSerializer, UserMiniSerializer
from apps.clients.models import Client
from apps.rbac.drf import FieldPermissionMixin

from .access import can_manage_project, task_permissions
from .models import (ChecklistItem, Comment, Deliverable, Issue, Milestone, Project, ProjectExpense, ProjectPayment,
                     ProjectReceipt, Task)


class ClientMiniSerializer(serializers.ModelSerializer):
    class Meta:
        model = Client
        fields = ["id", "name"]


class ProjectMiniSerializer(serializers.ModelSerializer):
    class Meta:
        model = Project
        fields = ["id", "name", "key", "color"]


class ProjectSerializer(FieldPermissionMixin, CustomFieldsMixin, serializers.ModelSerializer):
    custom_entity = "projects.project"
    sensitive_fields = {"contract_value": "projects.revenue", "hourly_rate": "projects.revenue"}
    lead_id = serializers.PrimaryKeyRelatedField(source="lead", read_only=True)
    milestone_total = serializers.IntegerField(read_only=True, default=0)
    milestone_done = serializers.IntegerField(read_only=True, default=0)
    open_issues = serializers.IntegerField(read_only=True, default=0)
    client = ClientMiniSerializer(read_only=True)
    client_id = serializers.PrimaryKeyRelatedField(source="client", queryset=Client.objects.all(), write_only=True)
    department = DepartmentMiniSerializer(read_only=True)
    department_id = serializers.PrimaryKeyRelatedField(
        source="department", queryset=Department.objects.all(), allow_null=True, required=False, write_only=True
    )
    business_unit = serializers.SerializerMethodField()
    business_unit_id = serializers.PrimaryKeyRelatedField(
        source="business_unit", queryset=BusinessUnit.objects.all(), allow_null=True, required=False, write_only=True
    )
    manager = UserMiniSerializer(read_only=True)
    manager_id = serializers.PrimaryKeyRelatedField(
        source="manager", queryset=User.objects.filter(is_active=True),
        required=False, write_only=True,
    )
    members = UserMiniSerializer(many=True, read_only=True)
    member_ids = serializers.PrimaryKeyRelatedField(
        source="members", queryset=User.objects.filter(is_active=True),
        many=True, required=False, write_only=True,
    )
    task_total = serializers.IntegerField(read_only=True, default=0)
    task_done = serializers.IntegerField(read_only=True, default=0)
    task_in_review = serializers.IntegerField(read_only=True, default=0)
    task_overdue = serializers.IntegerField(read_only=True, default=0)
    logged_minutes = serializers.IntegerField(read_only=True, default=0)
    can_manage = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = [
            "id", "name", "key", "description", "client", "client_id", "department", "department_id", "business_unit",
            "business_unit_id", "manager",
            "manager_id", "members", "member_ids", "status", "priority", "start_date", "due_date", "budget_hours",
            "billable", "color", "task_total", "task_done", "task_in_review", "task_overdue", "logged_minutes",
            "can_manage", "custom_fields", "version", "created_at", "updated_at",
            "billing_type", "contract_value", "hourly_rate", "lead_id", "qa_required", "delivered_on",
            "maintenance_until", "milestone_total", "milestone_done", "open_issues",
        ]

    version = serializers.IntegerField(read_only=True)

    def get_business_unit(self, obj):
        return {"id": obj.business_unit_id, "name": obj.business_unit.name} if obj.business_unit_id else None

    def get_can_manage(self, obj):
        return can_manage_project(self.context["request"].user, obj)

    def validate_key(self, value):
        value = value.upper().strip()
        if not re.fullmatch(r"[A-Z][A-Z0-9]{1,5}", value):
            raise serializers.ValidationError("Use 2–6 letters or digits, starting with a letter.")
        qs = Project.objects.filter(key=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Another project already uses this key.")
        return value

    def validate_color(self, value):
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise serializers.ValidationError("Use a hex colour like #6366f1.")
        return value

    def validate(self, attrs):
        attrs = super().validate(attrs)
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        due = attrs.get("due_date", getattr(self.instance, "due_date", None))
        if start and due and due < start:
            raise serializers.ValidationError({"due_date": "Due date must be after the start date."})
        if self.instance and "key" in attrs and attrs["key"] != self.instance.key and self.instance.tasks.exists():
            raise serializers.ValidationError({"key": "The key can't change once tasks exist."})
        dept = attrs.get("department", getattr(self.instance, "department", None))
        bu = attrs.get("business_unit", getattr(self.instance, "business_unit", None))
        if bu is not None and (dept is None or bu.department_id != dept.pk):
            raise serializers.ValidationError({"business_unit_id": "Pick a business unit of the project's department."})
        manager = attrs.get("manager")
        if manager is not None and not User.objects.with_permission("projects.edit").filter(pk=manager.pk).exists():
            raise serializers.ValidationError({"manager_id": f"{manager.full_name} can't manage projects."})
        members = attrs.get("members")
        if members:
            allowed = set(User.objects.with_permission("projects.view").values_list("pk", flat=True))
            blocked = [m.full_name for m in members if m.pk not in allowed]
            if blocked:
                raise serializers.ValidationError({"member_ids": f"No project access: {', '.join(blocked)}."})
        return attrs


class ChecklistItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChecklistItem
        fields = ["id", "title", "is_done", "position"]


class CommentSerializer(serializers.ModelSerializer):
    author = UserMiniSerializer(read_only=True)
    can_edit = serializers.SerializerMethodField()

    class Meta:
        model = Comment
        fields = ["id", "author", "kind", "body", "created_at", "edited_at", "can_edit"]
        read_only_fields = ["kind", "created_at", "edited_at"]

    def get_can_edit(self, obj):
        return obj.author_id == self.context["request"].user.pk

    def validate_body(self, value):
        if not value.strip():
            raise serializers.ValidationError("Comment cannot be empty.")
        return value.strip()


class TaskListSerializer(serializers.ModelSerializer):
    code = serializers.CharField(read_only=True)
    milestone = serializers.SerializerMethodField()
    project = ProjectMiniSerializer(read_only=True)
    assignee = UserMiniSerializer(read_only=True)
    checklist_total = serializers.IntegerField(read_only=True, default=0)
    checklist_done = serializers.IntegerField(read_only=True, default=0)
    comment_count = serializers.IntegerField(read_only=True, default=0)
    logged_minutes = serializers.IntegerField(read_only=True, default=0)
    is_overdue = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = [
            "id", "code", "number", "project", "title", "status", "priority", "assignee", "due_date",
            "estimate_hours", "labels", "position", "checklist_total", "checklist_done", "comment_count",
            "logged_minutes", "is_overdue", "updated_at", "milestone", "qa_status",
        ]

    def get_milestone(self, obj):
        return {"id": obj.milestone_id, "name": obj.milestone.name} if obj.milestone_id else None

    def get_is_overdue(self, obj):
        return bool(obj.due_date and obj.status != Task.Status.DONE and obj.due_date < timezone.localdate())


class TaskDetailSerializer(TaskListSerializer):
    reporter = UserMiniSerializer(read_only=True)
    checklist = ChecklistItemSerializer(many=True, read_only=True)
    permissions = serializers.SerializerMethodField()

    class Meta(TaskListSerializer.Meta):
        fields = TaskListSerializer.Meta.fields + [
            "description", "reporter", "start_date", "submitted_at", "completed_at", "created_at", "checklist",
            "permissions", "qa_by", "qa_at", "qa_note", "qa_required",
        ]

    qa_by = UserMiniSerializer(read_only=True)
    qa_required = serializers.BooleanField(source="project.qa_required", read_only=True)

    def get_permissions(self, obj):
        return task_permissions(self.context["request"].user, obj)


class TaskWriteSerializer(serializers.ModelSerializer):
    project_id = serializers.PrimaryKeyRelatedField(source="project", queryset=Project.objects.all())
    assignee_id = serializers.PrimaryKeyRelatedField(
        source="assignee", queryset=User.objects.filter(is_active=True), allow_null=True, required=False
    )
    labels = serializers.ListField(child=serializers.CharField(max_length=32), required=False, max_length=8)
    milestone_id = serializers.PrimaryKeyRelatedField(source="milestone", queryset=Milestone.objects.all(),
                                                      allow_null=True, required=False)

    class Meta:
        model = Task
        fields = [
            "project_id", "title", "description", "status", "priority", "assignee_id", "start_date", "due_date",
            "estimate_hours", "labels", "milestone_id",
        ]

    def validate_title(self, value):
        if not value.strip():
            raise serializers.ValidationError("Title is required.")
        return value.strip()

    def validate(self, attrs):
        project = attrs.get("project", getattr(self.instance, "project", None))
        if self.instance and "project" in attrs and attrs["project"].pk != self.instance.project_id:
            raise serializers.ValidationError({"project_id": "Tasks can't be moved between projects."})
        assignee = attrs.get("assignee")
        # People on the project, plus anyone who can manage it (an administrator or department head taking a task).
        if (assignee is not None and project is not None and not project.is_participant(assignee)
                and not can_manage_project(assignee, project)):
            raise serializers.ValidationError({"assignee_id": f"{assignee.full_name} is not on this project."})
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        due = attrs.get("due_date", getattr(self.instance, "due_date", None))
        if start and due and due < start:
            raise serializers.ValidationError({"due_date": "Due date must be after the start date."})
        if self.instance and "status" in attrs:
            raise serializers.ValidationError({"status": "Use the transition endpoint to change status."})
        milestone = attrs.get("milestone")
        if milestone is not None and project is not None and milestone.project_id != project.pk:
            raise serializers.ValidationError({"milestone_id": "That milestone belongs to another project."})
        return attrs


# ---------------------------------------------------------------------------- IT project extensions (Stage 2)
REVENUE = "projects.revenue"


class _ProjectChild(serializers.ModelSerializer):
    """``project_id`` on create only; the view checks the caller may change that project."""

    project_id = serializers.PrimaryKeyRelatedField(source="project", queryset=Project.objects.all())

    def validate_project_id(self, value):
        if self.instance is not None and value.pk != self.instance.project_id:
            raise serializers.ValidationError("Records can't move between projects.")
        return value


class MilestoneSerializer(FieldPermissionMixin, _ProjectChild):
    sensitive_fields = {"amount": REVENUE}
    task_total = serializers.IntegerField(read_only=True, default=0)
    task_done = serializers.IntegerField(read_only=True, default=0)
    deliverable_total = serializers.IntegerField(read_only=True, default=0)
    deliverable_approved = serializers.IntegerField(read_only=True, default=0)
    open_issues = serializers.IntegerField(read_only=True, default=0)
    on_time = serializers.BooleanField(read_only=True, allow_null=True)
    is_overdue = serializers.SerializerMethodField()

    class Meta:
        model = Milestone
        fields = ["id", "project_id", "name", "description", "position", "start_date", "due_date", "status",
                  "completed_on", "amount", "requires_client_approval", "task_total", "task_done",
                  "deliverable_total", "deliverable_approved", "open_issues", "on_time", "is_overdue", "created_at"]
        read_only_fields = ["status", "completed_on"]

    def get_is_overdue(self, obj):
        return bool(obj.due_date and obj.due_date < timezone.localdate()
                    and obj.status not in (Milestone.Status.COMPLETED, Milestone.Status.CANCELLED))

    def validate(self, attrs):
        attrs = super().validate(attrs)
        start = attrs.get("start_date", getattr(self.instance, "start_date", None))
        due = attrs.get("due_date", getattr(self.instance, "due_date", None))
        if start and due and due < start:
            raise serializers.ValidationError({"due_date": "Due date must be after the start date."})
        return attrs


class DeliverableSerializer(_ProjectChild):
    milestone_id = serializers.PrimaryKeyRelatedField(source="milestone", queryset=Milestone.objects.all(),
                                                      allow_null=True, required=False)
    milestone = serializers.SerializerMethodField()
    submitted_by = UserMiniSerializer(read_only=True)
    recorded_by = UserMiniSerializer(read_only=True)

    class Meta:
        model = Deliverable
        fields = ["id", "project_id", "milestone_id", "milestone", "title", "description", "due_date", "status",
                  "round", "submitted_at", "submitted_by", "decided_on", "decided_by_name", "decision_note",
                  "recorded_by", "rating", "created_at"]
        read_only_fields = ["status", "round", "submitted_at", "decided_on", "decided_by_name", "decision_note",
                            "rating"]

    def get_milestone(self, obj):
        return {"id": obj.milestone_id, "name": obj.milestone.name} if obj.milestone_id else None

    def validate(self, attrs):
        project = attrs.get("project", getattr(self.instance, "project", None))
        m = attrs.get("milestone")
        if m is not None and project is not None and m.project_id != project.pk:
            raise serializers.ValidationError({"milestone_id": "That milestone belongs to another project."})
        return attrs


class IssueSerializer(serializers.ModelSerializer):
    code = serializers.CharField(read_only=True)
    project = ProjectMiniSerializer(read_only=True)
    reported_by = UserMiniSerializer(read_only=True)
    assignee = UserMiniSerializer(read_only=True)
    fixed_by = UserMiniSerializer(read_only=True)
    closed_by = UserMiniSerializer(read_only=True)
    task = serializers.SerializerMethodField()
    milestone = serializers.SerializerMethodField()
    ticket_count = serializers.IntegerField(read_only=True, default=0)
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = Issue
        fields = ["id", "code", "number", "project", "title", "description", "steps", "severity", "status", "source",
                  "environment", "reported_by", "assignee", "task", "milestone", "fixed_by", "fixed_at",
                  "closed_by", "closed_at", "reopen_count", "ticket_count", "permissions", "created_at",
                  "updated_at"]

    def get_task(self, obj):
        return {"id": obj.task_id, "code": obj.task.code, "title": obj.task.title} if obj.task_id else None

    def get_milestone(self, obj):
        return {"id": obj.milestone_id, "name": obj.milestone.name} if obj.milestone_id else None

    def get_permissions(self, obj):
        from .access import can_manage_project, is_member

        user = self.context["request"].user
        manage = can_manage_project(user, obj.project)
        member = manage or is_member(user, obj.project)
        mine = obj.assignee_id == user.pk
        S = Issue.Status
        out = []
        if obj.status == S.OPEN and (manage or mine or (obj.assignee_id is None and member)):
            out.append("start")
        if obj.status in (S.OPEN, S.IN_PROGRESS) and (manage or mine or (obj.assignee_id is None and member)):
            out.append("fix")
        if obj.status == S.FIXED and member and (manage or obj.fixed_by_id != user.pk):
            out.append("verify")
        if obj.status in (S.FIXED, S.CLOSED, S.WONT_FIX) and member:
            out.append("reopen")
        if obj.status in (S.OPEN, S.IN_PROGRESS) and manage:
            out.append("wont_fix")
        return {"actions": out, "edit": manage or mine, "assign": manage}


class IssueWriteSerializer(serializers.ModelSerializer):
    project_id = serializers.PrimaryKeyRelatedField(source="project", queryset=Project.objects.all())
    assignee_id = serializers.PrimaryKeyRelatedField(source="assignee", queryset=User.objects.filter(is_active=True),
                                                     allow_null=True, required=False)
    task_id = serializers.PrimaryKeyRelatedField(source="task", queryset=Task.objects.all(), allow_null=True,
                                                 required=False)
    milestone_id = serializers.PrimaryKeyRelatedField(source="milestone", queryset=Milestone.objects.all(),
                                                      allow_null=True, required=False)

    class Meta:
        model = Issue
        fields = ["project_id", "title", "description", "steps", "severity", "source", "environment", "assignee_id",
                  "task_id", "milestone_id"]

    def validate(self, attrs):
        project = attrs.get("project", getattr(self.instance, "project", None))
        if self.instance is not None and "project" in attrs and attrs["project"].pk != self.instance.project_id:
            raise serializers.ValidationError({"project_id": "Bugs can't move between projects."})
        for key, label in (("task", "task_id"), ("milestone", "milestone_id")):
            v = attrs.get(key)
            if v is not None and v.project_id != project.pk:
                raise serializers.ValidationError({label: "It belongs to another project."})
        a = attrs.get("assignee")
        if a is not None and not project.is_participant(a):
            raise serializers.ValidationError({"assignee_id": f"{a.full_name} isn't on this project."})
        return attrs


class ReceiptSerializer(serializers.ModelSerializer):
    recorded_by = UserMiniSerializer(read_only=True)

    class Meta:
        model = ProjectReceipt
        fields = ["id", "number", "payment", "amount", "received_on", "mode", "reference", "recorded_by", "created_at"]


class PaymentSerializer(_ProjectChild):
    milestone_id = serializers.PrimaryKeyRelatedField(source="milestone", queryset=Milestone.objects.all(),
                                                      allow_null=True, required=False)
    milestone = serializers.SerializerMethodField()
    outstanding = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    receipts = ReceiptSerializer(many=True, read_only=True)

    class Meta:
        model = ProjectPayment
        fields = ["id", "project_id", "milestone_id", "milestone", "kind", "label", "amount", "due_date", "status",
                  "received_amount", "outstanding", "position", "receipts", "created_at"]
        read_only_fields = ["status", "received_amount"]

    def get_milestone(self, obj):
        return {"id": obj.milestone_id, "name": obj.milestone.name} if obj.milestone_id else None

    def validate(self, attrs):
        project = attrs.get("project", getattr(self.instance, "project", None))
        m = attrs.get("milestone")
        if m is not None and m.project_id != project.pk:
            raise serializers.ValidationError({"milestone_id": "That milestone belongs to another project."})
        amount = attrs.get("amount")
        if amount is not None and amount <= 0:
            raise serializers.ValidationError({"amount": "Enter an amount."})
        if self.instance is not None and amount is not None and amount < self.instance.received_amount:
            raise serializers.ValidationError({"amount": "It can't be less than what has been received."})
        return attrs


class ExpenseSerializer(serializers.ModelSerializer):
    project_id = serializers.PrimaryKeyRelatedField(source="project", read_only=True)
    submitted_by = UserMiniSerializer(read_only=True)
    approval_id = serializers.PrimaryKeyRelatedField(source="approval", read_only=True)

    class Meta:
        model = ProjectExpense
        fields = ["id", "project_id", "date", "category", "description", "vendor", "amount", "status", "submitted_by",
                  "approval_id", "decided_at", "created_at"]
        read_only_fields = ["status", "decided_at"]
