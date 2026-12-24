"""Employee (SRS §7.5) and Department Head (§7.4) dashboards. Every number comes from querysets already scoped to
what the viewer may see, so a dashboard can never show more than the lists behind it."""

from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.db.models import Count, Min, Q, Sum
from django.db.models.functions import Lower, Trim
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.core.flags import feature_required
from apps.core.models import Notification
from apps.orgs.models import BusinessUnit, Department
from apps.rbac.drf import requires
from apps.rbac.engine import access_for
from apps.rbac.registry import ALL, BUSINESS_UNIT, DEPARTMENT, TEAM

from apps.marketing.models import SalesTarget

from .models import Activity, ContactRelationship, Lead, Pipeline
from .serializers import ActivitySerializer, LeadListSerializer

ZERO = Decimal("0")
A = Activity.Status


def _bounds(day: date):
    start = timezone.make_aware(datetime.combine(day, time.min))
    return start, start + timedelta(days=1)


def _period(request) -> tuple[date, date]:
    today = timezone.localdate()
    try:
        start = date.fromisoformat(request.query_params.get("start") or today.replace(day=1).isoformat())
        end = date.fromisoformat(request.query_params.get("end") or today.isoformat())
    except ValueError:
        raise ValidationError("Dates must be YYYY-MM-DD.")
    if end < start:
        raise ValidationError({"end": "The end date is before the start date."})
    return start, end


def _rate(num, den):
    return round(num * 100 / den, 1) if den else None


def _targets(qs):
    from apps.marketing.metrics import progress
    from apps.marketing.models import SalesTarget

    today = timezone.localdate()
    month = today.replace(day=1)
    quarter = today.replace(day=1, month=((today.month - 1) // 3) * 3 + 1)
    out = []
    for t in qs.filter(Q(period=SalesTarget.Period.MONTH, period_start=month) |
                       Q(period=SalesTarget.Period.QUARTER, period_start=quarter)).select_related(
            "user", "team", "business_unit", "department"):
        out.append({"id": t.pk, "metric": t.metric, "metric_label": t.get_metric_display(), "period": t.period,
                    "target": str(t.target_value), "is_baseline": t.is_baseline, "level": t.level,
                    "for": (t.user.full_name if t.user_id else t.team.name if t.team_id else
                            t.business_unit.name if t.business_unit_id else t.department.name), **progress(t)})
    return out


class EmployeeDashboardView(APIView):
    permission_classes = [feature_required("crm", "academy", "central-sales")]

    def get(self, request):
        from apps.attendance.models import AttendanceRecord, LeaveRequest
        from apps.attendance.services import leave_balance

        user = request.user
        acc = access_for(user)
        today = timezone.localdate()
        start, end = _bounds(today)
        now = timezone.now()
        ctx = {"request": request}
        mine = Lead.objects.filter(owner=user)
        open_ = mine.filter(status__in=Lead.OPEN_STATUSES)
        acts = Activity.objects.filter(owner=user).select_related("lead", "owner", "completed_by", "created_by")
        planned = acts.filter(status=A.PLANNED)
        done_today = acts.filter(status=A.DONE, completed_at__gte=start, completed_at__lt=end)
        last30 = now - timedelta(days=30)
        assigned30 = mine.filter(assigned_at__gte=last30)
        due30 = acts.filter(due_at__gte=last30, due_at__lt=now).exclude(status=A.CANCELLED) \
            .exclude(kind__in=[Activity.Kind.NOTE, Activity.Kind.FEEDBACK])
        firsts = [(l.first_contacted_at - l.assigned_at).total_seconds() / 60
                  for l in assigned30.filter(first_contacted_at__isnull=False).only("first_contacted_at", "assigned_at")
                  if l.assigned_at and l.first_contacted_at >= l.assigned_at]
        rels = ContactRelationship.objects.filter(owner=user, is_active=True).values("kind").annotate(n=Count("pk"))
        out = {
            "leads": {
                "open": open_.count(), "new_today": mine.filter(created_at__gte=start).count(),
                "by_status": {r["status"]: r["n"] for r in mine.values("status").annotate(n=Count("pk"))},
                "sla_at_risk": LeadListSerializer(open_.filter(status=Lead.Status.NEW, first_contacted_at__isnull=True)
                                                  .order_by("first_contact_due_at")[:5], many=True, context=ctx).data,
            },
            "relationships": {r["kind"]: r["n"] for r in rels},
            "follow_ups": {
                "today": ActivitySerializer(planned.filter(due_at__gte=start, due_at__lt=end).order_by("due_at")[:15],
                                            many=True, context=ctx).data,
                "overdue_count": planned.filter(due_at__lt=now).count(),
                "overdue": ActivitySerializer(planned.filter(due_at__lt=now).order_by("due_at")[:10], many=True,
                                              context=ctx).data,
            },
            "meetings": ActivitySerializer(planned.filter(kind=Activity.Kind.MEETING, due_at__gte=start,
                                                          due_at__lt=end + timedelta(days=7)).order_by("due_at")[:10],
                                           many=True, context=ctx).data,
            "tasks_open": planned.filter(kind=Activity.Kind.TASK).count(),
            "activity_today": {r["kind"]: r["n"] for r in done_today.values("kind").annotate(n=Count("pk"))},
            "performance": {
                "assigned_30d": assigned30.count(),
                "converted_30d": mine.filter(converted_at__gte=last30).count(),
                "conversion_rate": _rate(mine.filter(converted_at__gte=last30).count(),
                                         mine.filter(Q(converted_at__gte=last30) | Q(status=Lead.Status.LOST,
                                                                                      closed_at__gte=last30)).count()),
                "follow_up_completion": _rate(due30.filter(status=A.DONE).count(), due30.count()),
                "avg_first_response_minutes": round(sum(firsts) / len(firsts)) if firsts else None,
            },
            "targets": _targets(SalesTarget.objects.filter(user=user)) if acc.has("kpi.view") else [],
            "attendance": None, "leave": None,
            "notifications": {"unread": Notification.objects.filter(recipient=user, read_at__isnull=True).count()},
        }
        rec = AttendanceRecord.objects.filter(user=user, date=today).first()
        on_leave = LeaveRequest.objects.filter(user=user, status=LeaveRequest.Status.APPROVED, start_date__lte=today,
                                               end_date__gte=today).exists()
        out["attendance"] = {"status": rec.status if rec else ("ON_LEAVE" if on_leave else None),
                             "check_in": rec.check_in if rec else None, "check_out": rec.check_out if rec else None}
        out["leave"] = [b for b in leave_balance(user) if b.get("allowance")]
        if acc.has("academy.view"):
            from apps.academy.models import Batch, FeeInstallment, Student

            out["academy"] = {
                "my_students": Student.objects.filter(owner=user, status=Student.Status.ACTIVE).count(),
                "my_batches": Batch.objects.filter(trainer=user, status__in=["PLANNED", "ONGOING"]).count(),
                "fees_overdue": FeeInstallment.objects.filter(enrolment__owner=user, status="OVERDUE").count()
                if acc.can_view_field("academy.fees") else None,
            }
        return Response(out)


def _departments_for(acc, user):
    """Departments (and units) this person may open a dashboard for."""
    if acc.superuser or acc.level("dashboards.view") >= ALL:
        return Department.objects.filter(is_active=True)
    ids = {user.department_id} if user.department_id else set()
    for g in acc.grants.get("dashboards.view", ()):
        if g.level >= DEPARTMENT:
            ids |= g.departments
        if g.level >= BUSINESS_UNIT:
            ids |= set(BusinessUnit.objects.filter(pk__in=g.business_units).values_list("department_id", flat=True))
    return Department.objects.filter(pk__in=ids, is_active=True)


class DepartmentDashboardView(APIView):
    permission_classes = [feature_required("crm", "academy", "central-sales"), requires("dashboards.view", min_scope=TEAM)]

    def get(self, request):
        user = request.user
        acc = access_for(user)
        depts = _departments_for(acc, user)
        dept_id = request.query_params.get("department")
        dept = depts.filter(pk=dept_id).first() if dept_id else depts.filter(pk=user.department_id).first() \
            or depts.first()
        if dept is None:
            raise PermissionDenied("You don't oversee a department.")
        bu = BusinessUnit.objects.filter(pk=request.query_params.get("business_unit"), department=dept).first() \
            if request.query_params.get("business_unit") else None
        start, end = _period(request)
        p_start, _ = _bounds(start)
        _, p_end = _bounds(end)
        now = timezone.now()
        ctx = {"request": request}
        see_value = acc.can_view_field("leads.expected_revenue")
        see_fees = acc.can_view_field("academy.fees")

        leads = acc.filter(Lead.objects.all(), "view").filter(department=dept)
        acts = acc.filter(Activity.objects.all(), "view").filter(department=dept)
        if bu is not None:
            leads, acts = leads.filter(business_unit=bu), acts.filter(business_unit=bu)
        new = leads.filter(created_at__gte=p_start, created_at__lt=p_end)
        won = leads.filter(converted_at__gte=p_start, converted_at__lt=p_end)
        lost = leads.filter(status=Lead.Status.LOST, closed_at__gte=p_start, closed_at__lt=p_end)
        qualified = new.filter(status__in=[Lead.Status.QUALIFIED, Lead.Status.WON]).count() + \
            won.exclude(created_at__gte=p_start).count()
        open_ = leads.filter(status__in=Lead.OPEN_STATUSES)
        due = acts.filter(due_at__gte=p_start, due_at__lt=min(p_end, now)).exclude(status=A.CANCELLED) \
            .exclude(kind__in=[Activity.Kind.NOTE, Activity.Kind.FEEDBACK])
        planned = acts.filter(status=A.PLANNED)
        t_start, t_end = _bounds(timezone.localdate())

        collections = None
        coll_by_bu = {}
        if see_fees and acc.has("academy.view"):
            from apps.academy.models import FeePayment

            from apps.academy.models import Enrolment

            pays = acc.filter(Enrolment.objects.all(), "view").filter(department=dept)
            fp = FeePayment.objects.filter(enrolment__in=pays, paid_on__gte=start, paid_on__lte=end)
            if bu is not None:
                fp = fp.filter(enrolment__business_unit=bu)
            collections = str(fp.aggregate(t=Sum("amount"))["t"] or ZERO)
            coll_by_bu = {r["enrolment__business_unit_id"]: r["t"] for r in
                          fp.values("enrolment__business_unit_id").annotate(t=Sum("amount"))}

        units = []
        for u in dept.business_units.filter(is_active=True):
            if bu is not None and u.pk != bu.pk:
                continue
            ul = leads.filter(business_unit=u)
            row = {"id": u.pk, "name": u.name, "kind": u.kind,
                   "new": ul.filter(created_at__gte=p_start, created_at__lt=p_end).count(),
                   "open": ul.filter(status__in=Lead.OPEN_STATUSES).count(),
                   "won": ul.filter(converted_at__gte=p_start, converted_at__lt=p_end).count()}
            if see_value:
                row["revenue"] = str(ul.filter(converted_at__gte=p_start, converted_at__lt=p_end)
                                     .aggregate(t=Sum("expected_revenue"))["t"] or ZERO)
            if collections is not None:
                row["collections"] = str(coll_by_bu.get(u.pk) or ZERO)
            units.append(row)

        people_q = acc.users_q("leads.view")
        people = User.objects.filter(is_active=True, department=dept)
        if bu is not None:
            people = people.filter(business_unit=bu)
        if people_q is not None:
            people = people.filter(people_q)
        stats = {r["owner_id"]: r for r in leads.values("owner_id").annotate(
            open=Count("pk", filter=Q(status__in=Lead.OPEN_STATUSES)),
            assigned=Count("pk", filter=Q(assigned_at__gte=p_start, assigned_at__lt=p_end)),
            won=Count("pk", filter=Q(converted_at__gte=p_start, converted_at__lt=p_end)),
            revenue=Sum("expected_revenue", filter=Q(converted_at__gte=p_start, converted_at__lt=p_end)))}
        astats = {r["owner_id"]: r for r in acts.values("owner_id").annotate(
            due=Count("pk", filter=Q(due_at__gte=p_start, due_at__lt=min(p_end, now)) & ~Q(status=A.CANCELLED)),
            done=Count("pk", filter=Q(status=A.DONE, due_at__gte=p_start, due_at__lt=min(p_end, now))),
            overdue=Count("pk", filter=Q(status=A.PLANNED, due_at__lt=now)),
            calls=Count("pk", filter=Q(kind=Activity.Kind.CALL, status=A.DONE, completed_at__gte=p_start,
                                       completed_at__lt=p_end)),
            meetings=Count("pk", filter=Q(kind=Activity.Kind.MEETING, status=A.DONE, completed_at__gte=p_start,
                                          completed_at__lt=p_end)))}
        from apps.attendance.models import AttendanceRecord, LeaveRequest

        today = timezone.localdate()
        present = dict(AttendanceRecord.objects.filter(user__in=people, date=today).values_list("user_id", "status"))
        # No attendance record but approved leave covering today reads as on leave (same rule as the personal view).
        on_leave = set(LeaveRequest.objects.filter(user__in=people, status=LeaveRequest.Status.APPROVED,
                                                   start_date__lte=today, end_date__gte=today)
                       .values_list("user_id", flat=True))
        present.update({uid: "ON_LEAVE" for uid in on_leave if uid not in present})
        members = []
        for u in people.select_related("team").order_by("first_name"):
            s, a = stats.get(u.pk, {}), astats.get(u.pk, {})
            row = {"id": u.pk, "full_name": u.full_name, "initials": u.initials, "job_title": u.job_title,
                   "team": u.team.name if u.team_id else None, "open": s.get("open", 0),
                   "assigned": s.get("assigned", 0), "won": s.get("won", 0), "calls": a.get("calls", 0),
                   "meetings": a.get("meetings", 0), "overdue": a.get("overdue", 0),
                   "follow_up_completion": _rate(a.get("done", 0), a.get("due", 0)),
                   "attendance": present.get(u.pk)}
            if see_value:
                row["revenue"] = str(s.get("revenue") or ZERO)
            members.append(row)

        pipelines = []
        for p in Pipeline.objects.filter(department=dept, is_active=True).prefetch_related("stages"):
            if bu is not None and p.business_unit_id not in (None, bu.pk):
                continue
            counts = {r["stage_id"]: r for r in leads.filter(pipeline=p).values("stage_id").annotate(
                n=Count("pk"), v=Sum("expected_revenue"))}
            pipelines.append({"id": p.pk, "name": p.name, "stages": [
                {"id": s.pk, "name": s.name, "kind": s.kind, "color": s.color, "count": counts.get(s.pk, {}).get("n", 0),
                 **({"value": str(counts.get(s.pk, {}).get("v") or ZERO)} if see_value else {})}
                for s in sorted(p.stages.all(), key=lambda s: s.position) if not s.is_archived]})

        from apps.approvals.models import ApprovalRequest

        targets_qs = acc.filter(SalesTarget.objects.filter(department=dept, user__isnull=True), "view") \
            if acc.has("kpi.view") else SalesTarget.objects.none()
        if bu is not None:
            targets_qs = targets_qs.filter(Q(business_unit=bu) | Q(business_unit__isnull=True))
        out = {
            "department": {"id": dept.pk, "name": dept.name, "code": dept.code},
            "business_unit": {"id": bu.pk, "name": bu.name} if bu else None,
            "departments": [{"id": d.pk, "name": d.name, "units": [{"id": u.pk, "name": u.name}
                                                                    for u in d.business_units.filter(is_active=True)]}
                            for d in depts],
            "period": {"start": start.isoformat(), "end": end.isoformat()},
            "overview": {
                "new_leads": new.count(), "open_leads": open_.count(), "unassigned": open_.filter(owner__isnull=True).count(),
                "won": won.count(), "lost": lost.count(),
                "conversion_rate": _rate(won.count(), qualified or (won.count() + lost.count())),
                "revenue": str(won.aggregate(t=Sum("expected_revenue"))["t"] or ZERO) if see_value else None,
                "pipeline_value": str(open_.aggregate(t=Sum("expected_revenue"))["t"] or ZERO) if see_value else None,
                "collections": collections,
                "sla_breached": open_.filter(sla_breached_at__isnull=False, first_contacted_at__isnull=True).count(),
                "team_size": len(members),
            },
            "units": units,
            "members": members,
            "pipelines": pipelines,
            "follow_ups": {
                "due_today": planned.filter(due_at__gte=t_start, due_at__lt=t_end).count(),
                "overdue": planned.filter(due_at__lt=now).count(),
                "completed": due.filter(status=A.DONE).count(), "due": due.count(),
                "completion": _rate(due.filter(status=A.DONE).count(), due.count()),
            },
            "meetings": ActivitySerializer(planned.filter(kind=Activity.Kind.MEETING, due_at__gte=now,
                                                          due_at__lt=now + timedelta(days=7))
                                           .select_related("owner", "lead").order_by("due_at")[:10],
                                           many=True, context=ctx).data,
            "pending_tasks": planned.filter(kind=Activity.Kind.TASK).count(),
            "pending_approvals": ApprovalRequest.objects.filter(status="PENDING", pending_approvers=user).count(),
            "new_leads": LeadListSerializer(new.select_related("owner", "stage", "source", "department",
                                                               "business_unit").prefetch_related("tags")
                                            .order_by("-created_at")[:8], many=True, context=ctx).data,
            "targets": _targets(targets_qs),
            "sources": [{"name": r["source__name"] or "Unknown", "leads": r["n"], "won": r["w"]}
                        for r in new.values("source__name").annotate(
                n=Count("pk"), w=Count("pk", filter=Q(status=Lead.Status.WON))).order_by("-n")[:8]],
            # "Interested in" is typed by hand, so differences in case and spacing are folded together.
            "services": [{"name": r["label"].strip() or "Not recorded", "leads": r["n"], "won": r["w"],
                          "conversion_rate": _rate(r["w"], r["n"])}
                         for r in new.order_by().annotate(service=Lower(Trim("interest"))).values("service").annotate(
                label=Min("interest"), n=Count("pk"), w=Count("pk", filter=Q(status=Lead.Status.WON)))
                         .order_by("-n", "service")[:8]],
        }
        return Response(out)
