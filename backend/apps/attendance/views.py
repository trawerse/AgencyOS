from datetime import date

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.accounts.models import User
from apps.rbac.engine import access_for
from apps.rbac.engine import can as has_permission
from apps.rbac.registry import ALL
from apps.rbac.services import company_wide_holders
from apps.core.capabilities import can
from apps.core.exceptions import Conflict
from apps.core.models import Notification
from apps.automation.engine import emit
from apps.automation.models import Trigger
from apps.core.services import log_activity, notify

from . import services
from .models import AttendancePunch, AttendanceRecord, LeaveRequest
from .serializers import AttendanceRulesSerializer, AttendanceSerializer, LeaveRequestSerializer
from .services import can_review_leave, leave_balance, requested_days


def _date(v, field):
    if not v:
        return None
    try:
        return date.fromisoformat(v)
    except ValueError:
        raise ValidationError({field: "Use YYYY-MM-DD."})


def attendance_scope_ids(user, code: str = "attendance.view") -> set[int] | None:
    """People whose attendance (or leave) the viewer can see. ``None`` means everyone."""
    q = access_for(user).users_q(code)
    if q is None:
        return None
    return {user.pk} | set(User.objects.filter(q).values_list("pk", flat=True))


class AttendanceViewSet(mixins.ListModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    serializer_class = AttendanceSerializer
    filterset_fields = ["status", "mode"]
    ordering_fields = ["date", "check_in"]

    def get_queryset(self):
        user, p = self.request.user, self.request.query_params
        qs = AttendanceRecord.objects.select_related("user", "edited_by")
        if self.action in ("update", "partial_update"):  # correcting: anyone the editor's role covers
            ids = attendance_scope_ids(user, "attendance.edit")
            return qs if ids is None else qs.filter(user_id__in=ids)
        if p.get("scope") == "team" and can(user, "view_team_attendance"):
            ids = attendance_scope_ids(user)
            if ids is not None:
                qs = qs.filter(user_id__in=ids)
            if uid := p.get("user"):
                qs = qs.filter(user_id=uid)
        else:
            qs = qs.filter(user=user)
        if d := _date(p.get("date_from"), "date_from"):
            qs = qs.filter(date__gte=d)
        if d := _date(p.get("date_to"), "date_to"):
            qs = qs.filter(date__lte=d)
        return qs

    def perform_update(self, serializer):
        if not can(self.request.user, "edit_attendance"):
            raise PermissionDenied("Only HR or administrators can correct attendance.")
        if not (serializer.validated_data.get("note") or "").strip():
            raise ValidationError({"note": "Add a note explaining the correction."})
        rec = serializer.save(edited_by=self.request.user)
        services.judge(rec, keep_status=True)  # HR decides the status; lateness and overtime follow the times
        rec.save(update_fields=services.JUDGED)
        log_activity(self.request.user, "attendance.corrected", rec, label=f"{rec.user.full_name} · {rec.date}")
        notify(rec.user, actor=self.request.user, kind=Notification.Kind.ATTENDANCE, link="/attendance",
               title=f"Your attendance for {rec.date:%b %d} was corrected", body=rec.note)

    @action(detail=False, methods=["get"])
    def today(self, request):
        today = timezone.localdate()
        rec = AttendanceRecord.objects.filter(user=request.user, date=today).first()
        on_leave = LeaveRequest.objects.filter(
            user=request.user, status=LeaveRequest.Status.APPROVED, start_date__lte=today, end_date__gte=today
        ).exists()
        return Response({
            "record": AttendanceSerializer(rec).data if rec else None,
            "on_leave": on_leave,
            "workday_start": services.day_hours(request.user, today, services.shift_for(request.user),
                                                services.rules())[0].isoformat(),
            "server_time": timezone.now().isoformat(),
        })

    @action(detail=False, methods=["post"], url_path="check-in")
    def check_in(self, request):
        now = timezone.now()
        today = timezone.localdate()
        mode = request.data.get("mode", AttendanceRecord.Mode.OFFICE)
        if mode not in AttendanceRecord.Mode.values:
            raise ValidationError({"mode": "Choose office or remote."})
        rec = AttendanceRecord(user=request.user, date=today, check_in=now, mode=mode,
                               note=(request.data.get("note") or "")[:255])
        services.judge(rec)
        try:
            with transaction.atomic():
                rec.save(force_insert=True)
        except IntegrityError:
            raise Conflict("You've already checked in today.")
        return Response(AttendanceSerializer(rec).data, status=201)

    @action(detail=False, methods=["post"], url_path="check-out")
    def check_out(self, request):
        rec = AttendanceRecord.objects.filter(user=request.user, date=timezone.localdate()).first()
        if rec is None or rec.check_in is None:
            raise Conflict("You haven't checked in today.")
        if rec.check_out:
            raise Conflict("You've already checked out today.")
        rec.check_out = timezone.now()
        services.judge(rec)
        rec.save(update_fields=["check_out", *services.JUDGED, "updated_at"])
        return Response(AttendanceSerializer(rec).data)

    @action(detail=False, methods=["get"])
    def logs(self, request):
        """Every scan a machine sent for one person (yourself unless ``user`` is given), newest first."""
        p = request.query_params
        uid = p.get("user") or str(request.user.pk)
        if not uid.isdigit():
            raise ValidationError({"user": "Choose a person."})
        if int(uid) != request.user.pk:
            ids = attendance_scope_ids(request.user) if can(request.user, "view_team_attendance") else set()
            if ids is not None and int(uid) not in ids:
                raise PermissionDenied("You can't view this person's attendance.")
        qs = AttendancePunch.objects.filter(user_id=uid, work_date__isnull=False).select_related("device")
        if d := _date(p.get("date_from"), "date_from"):
            qs = qs.filter(work_date__gte=d)
        if d := _date(p.get("date_to"), "date_to"):
            qs = qs.filter(work_date__lte=d)
        return Response([{"id": x.pk, "date": x.work_date.isoformat(), "at": x.punched_at.isoformat(),
                          "device": x.device.name} for x in qs[:2000]])

    @action(detail=False, methods=["get", "put"])
    def rules(self, request):
        if not has_permission(request.user, "attendance.edit", ALL):
            raise PermissionDenied("Only people who can correct attendance company-wide can manage its rules.")
        if request.method == "PUT":
            ser = AttendanceRulesSerializer(data=request.data)
            ser.is_valid(raise_exception=True)
            before = services.rules()
            with transaction.atomic():
                after = services.save_rules(request.user, ser.validated_data)
                n = services.rejudge(AttendanceRecord.objects.all())
                log_activity(request.user, "attendance.rules_changed", request.user, label="Attendance rules", days=n,
                             changes={k: [before.get(k), v] for k, v in after.items() if before.get(k) != v})
        return Response(services.rules())

    @action(detail=False, methods=["get"])
    def board(self, request):
        """Who's in on a given day: one row per person in the viewer's scope."""
        if not can(request.user, "view_team_attendance"):
            raise PermissionDenied("You can't view team attendance.")
        day = _date(request.query_params.get("date"), "date") or timezone.localdate()
        ids = attendance_scope_ids(request.user)
        people = User.objects.filter(is_active=True).select_related("department")
        if ids is not None:
            people = people.filter(pk__in=ids)
        records = {r.user_id: r for r in AttendanceRecord.objects.filter(date=day, user__in=people)}
        leaves = {
            l.user_id: l for l in LeaveRequest.objects.filter(
                status=LeaveRequest.Status.APPROVED, start_date__lte=day, end_date__gte=day, user__in=people)
        }
        r = services.rules()
        ruled, window = services.rules_apply(r, day), services.half_day_window(r)
        rows, summary = [], {"present": 0, "late": 0, "on_leave": 0, "not_in": 0, "remote": 0}
        for person in people:
            rec, leave = records.get(person.pk), leaves.get(person.pk)
            if leave:
                state = "ON_LEAVE"; summary["on_leave"] += 1
            elif rec:
                state = rec.status
                late = rec.status == AttendanceRecord.Status.LATE or rec.late_minutes > 0
                summary["not_in" if rec.status == AttendanceRecord.Status.ABSENT else "late" if late else "present"] += 1
                summary["remote"] += rec.mode == AttendanceRecord.Mode.REMOTE
            else:
                state = "NOT_IN"; summary["not_in"] += 1
            rows.append({
                "user": {"id": person.pk, "full_name": person.full_name, "initials": person.initials,
                         "job_title": person.job_title,
                         "department": person.department.name if person.department else None},
                "state": state,
                "record": AttendanceSerializer(rec).data if rec else None,
                "leave_type": leave.leave_type if leave else None,
                # One machine can't tell in from out, so HR should look at days that seem to lack a scan.
                "missing": None if leave or not rec or rec.edited_by_id or not rec.check_in else
                           "IN" if ruled and rec.late_minutes > window else
                           "OUT" if not rec.check_out and day < timezone.localdate() else None,
            })
        order = {"LATE": 1, "PRESENT": 0, "HALF_DAY": 2, "ON_LEAVE": 3, "NOT_IN": 4}
        rows.sort(key=lambda r: (order.get(r["state"], 5), r["user"]["full_name"]))
        return Response({"date": day.isoformat(), "summary": summary, "rows": rows})


class LeaveRequestViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                          viewsets.GenericViewSet):
    serializer_class = LeaveRequestSerializer
    filterset_fields = ["status", "leave_type"]
    ordering_fields = ["start_date", "created_at"]

    def get_queryset(self):
        user, scope = self.request.user, self.request.query_params.get("scope", "mine")
        qs = LeaveRequest.objects.select_related("user", "reviewer")
        if scope == "approvals":
            qs = access_for(user).filter(qs.filter(status=LeaveRequest.Status.PENDING).exclude(user=user), "approve")
        elif scope == "team":
            ids = attendance_scope_ids(user, "leave.view")
            if ids is not None:
                qs = qs.filter(user_id__in=ids)
        elif self.action == "list":
            qs = qs.filter(user=user)
        else:
            qs = access_for(user).filter(qs, "view")
        return qs

    def perform_create(self, serializer):
        user, data = self.request.user, serializer.validated_data
        days = requested_days(data["start_date"], data["end_date"], data.get("half_day", False))
        if days <= 0:
            raise ValidationError({"start_date": "The selected range has no working days."})
        overlap = LeaveRequest.objects.filter(
            user=user, status__in=[LeaveRequest.Status.PENDING, LeaveRequest.Status.APPROVED],
            start_date__lte=data["end_date"], end_date__gte=data["start_date"],
        )
        if overlap.exists():
            raise ValidationError({"start_date": "You already have leave booked in this period."})
        if data["leave_type"] != LeaveRequest.Type.UNPAID:
            bal = next(b for b in leave_balance(user, data["start_date"].year) if b["type"] == data["leave_type"])
            if float(days) > bal["remaining"]:
                raise ValidationError({"leave_type": f"Only {bal['remaining']:g} {bal['label'].lower()} days left."})
        leave = serializer.save(user=user, days=days)
        log_activity(user, "leave.requested", leave, label=f"{leave.get_leave_type_display()} · {days} day(s)")
        # The reporting manager (when they can approve it) plus HR, who approve leave company-wide.
        approvers = set(company_wide_holders("leave.approve", exclude_user=user, exclude=("administrator", "ceo", "coo")))
        if user.manager and user.manager.is_active and access_for(user.manager).can("approve", leave):
            approvers.add(user.manager)
        # Routed through the "leave request" automation rule (SRS Module 12), so admins can change who hears.
        emit(Trigger.LEAVE_REQUESTED, leave, actor=user, approvers=approvers, days=f"{days:g}",
             leave_type=leave.get_leave_type_display().lower(), assignee=user, link="/approvals?tab=leave")

    def _decide(self, request, status_):
        with transaction.atomic():
            leave = LeaveRequest.objects.select_for_update().select_related("user").get(pk=self.get_object().pk)
            if not can_review_leave(request.user, leave):
                raise PermissionDenied("You can't review this request.")
            if leave.status != LeaveRequest.Status.PENDING:
                raise Conflict("This request has already been decided.")
            note = (request.data.get("note") or "").strip()
            if status_ == LeaveRequest.Status.REJECTED and not note:
                raise ValidationError({"note": "Give a reason for declining."})
            leave.status, leave.reviewer, leave.reviewed_at, leave.review_note = status_, request.user, timezone.now(), note
            leave.save()
        verb = "approved" if status_ == LeaveRequest.Status.APPROVED else "declined"
        log_activity(request.user, f"leave.{verb}", leave, label=f"{leave.user.full_name} · {leave.days} day(s)")
        notify(leave.user, actor=request.user, kind=Notification.Kind.LEAVE, link="/leave",
               title=f"Your leave for {leave.start_date:%b %d} was {verb}", body=note)
        return Response(LeaveRequestSerializer(leave, context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        return self._decide(request, LeaveRequest.Status.APPROVED)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        return self._decide(request, LeaveRequest.Status.REJECTED)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        leave = self.get_object()
        ser = LeaveRequestSerializer(leave, context={"request": request})
        if not ser.get_can_cancel(leave):
            raise Conflict("This request can no longer be cancelled.")
        leave.status = LeaveRequest.Status.CANCELLED
        leave.save(update_fields=["status", "updated_at"])
        log_activity(request.user, "leave.cancelled", leave)
        return Response(LeaveRequestSerializer(leave, context={"request": request}).data)

    @action(detail=False, methods=["get"])
    def balance(self, request):
        target = request.user
        if uid := request.query_params.get("user"):
            ids = attendance_scope_ids(request.user, "leave.view")
            if ids is not None and int(uid) not in ids:
                raise PermissionDenied("You can't view this balance.")
            target = User.objects.get(pk=uid)
        return Response(leave_balance(target))
