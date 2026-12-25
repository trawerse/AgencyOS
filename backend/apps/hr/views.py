from datetime import date

from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.core.flags import feature_required
from apps.core.idempotency import idempotent
from apps.core.numbering import financial_year
from apps.core.services import diff_instance, log_activity, snapshot
from apps.documents.models import ChecklistTemplate
from apps.documents.views import DocumentActionsMixin
from apps.rbac.engine import access_for
from apps.rbac.registry import ALL

from . import payroll, services
from .models import (ClearanceItem, EmployeeDocument, EmployeeProfile, PayrollRun, Payslip, Review, SalaryStructure,
                     Separation, Shift)
from .serializers import (SALARY, EmployeeProfileSerializer, PayrollRunSerializer, PayslipSerializer, ReviewSerializer,
                          SalaryStructureSerializer, SeparationSerializer, ShiftSerializer)

HR = feature_required("hr")
PAYROLL = feature_required("payroll")


def _date(v, field):
    if v in (None, ""):
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise ValidationError({field: "Use YYYY-MM-DD."})


class _Scoped:
    permission_classes = [IsAuthenticated, HR]
    model = None

    @property
    def acc(self):
        return access_for(self.request.user)

    def scoped(self, qs=None):
        return self.acc.filter(qs if qs is not None else self.model.objects.all(), "view")

    def need(self, action, obj, msg="You can't do that with this record."):
        if not self.acc.can(action, obj):
            raise PermissionDenied(msg)


# ------------------------------------------------------------------ shifts
class ShiftViewSet(viewsets.ModelViewSet):
    """Working hours. Everyone reads them; company-wide HR editors change them."""

    permission_classes = [IsAuthenticated, HR]
    serializer_class = ShiftSerializer
    pagination_class = None
    queryset = Shift.objects.all()

    def _editor(self):
        acc = access_for(self.request.user)
        if not (acc.superuser or acc.level("hr.edit") >= ALL):
            raise PermissionDenied("Only company-wide HR editors change shifts.")

    def _one_default(self, s):
        if s.is_default:
            Shift.objects.exclude(pk=s.pk).update(is_default=False)

    def perform_create(self, serializer):
        self._editor()
        s = serializer.save()
        self._one_default(s)
        log_activity(self.request.user, "shift.created", s, label=s.name)

    def perform_update(self, serializer):
        self._editor()
        s = serializer.save()
        self._one_default(s)
        log_activity(self.request.user, "shift.updated", s, label=s.name)

    def perform_destroy(self, s):
        self._editor()
        if s.employees.exists():
            raise ValidationError("People are on this shift; move them first or switch it off.")
        log_activity(self.request.user, "shift.deleted", s, label=s.name)
        s.delete()


# ------------------------------------------------------------------ employees
class EmployeeViewSet(DocumentActionsMixin, _Scoped, mixins.ListModelMixin, mixins.RetrieveModelMixin,
                      mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """HR records, addressed by the person's user id. Everyone sees their own; HR sees the people in scope."""

    model = EmployeeProfile
    serializer_class = EmployeeProfileSerializer
    lookup_field = "user_id"
    lookup_url_kwarg = "pk"
    search_fields = ["user__first_name", "user__last_name", "user__email", "user__employee_code"]
    doc_model, doc_owner_field, identity_field = EmployeeDocument, "employee", "people.id_documents"

    def checklist_args(self, obj):
        return {"department": obj.user.department, "applies_to": ChecklistTemplate.AppliesTo.EMPLOYEE,
                "track": "", "country": ""}

    def get_queryset(self):
        services.ensure_profiles()
        p = self.request.query_params
        qs = self.scoped().select_related("user", "user__department", "shift")
        if v := p.get("status"):
            qs = qs.filter(status__in=v.split(","))
        else:
            qs = qs.exclude(status=EmployeeProfile.Status.SEPARATED)
        if v := p.get("department"):
            qs = qs.filter(user__department_id=v)
        if v := p.get("shift"):
            qs = qs.filter(shift_id=v)
        return qs

    @action(detail=False, methods=["get"])
    def me(self, request):
        return Response(self.get_serializer(services.profile_for(request.user)).data)

    def perform_update(self, serializer):
        obj = serializer.instance
        self.need("edit", obj)
        acc = self.acc
        data = serializer.validated_data
        guards = {"pan": "people.id_documents", "uan": "people.id_documents", "esi_number": "people.id_documents",
                  "bank_account": "people.bank_details", "bank_name": "people.bank_details",
                  "bank_ifsc": "people.bank_details", "pt_state": SALARY, "tax_regime": SALARY}
        for f, key in guards.items():
            if f in data and not acc.can_edit_field(key):
                raise PermissionDenied(f"You aren't allowed to change {f.replace('_', ' ')}.")
        before = snapshot(obj)
        pan, bank = data.pop("pan", None), data.pop("bank_account", None)
        if "bank_ifsc" in data:
            ifsc = data["bank_ifsc"].strip().upper()
            if ifsc and (len(ifsc) != 11 or ifsc[4] != "0"):
                raise ValidationError({"bank_ifsc": "An IFSC has 11 characters, the fifth is 0 (e.g. SBIN0001234)."})
            data["bank_ifsc"] = ifsc
        if pan is not None:
            services.set_secret(obj, "pan", pan)
        if bank is not None:
            services.set_secret(obj, "bank_account", bank)
        obj = serializer.save(updated_by=self.request.user)
        if pan is not None or bank is not None:
            obj.save(update_fields=["pan", "pan_last4", "bank_account", "bank_account_last4"])
        changes = diff_instance(before, obj)
        for secret in ("pan", "bank_account"):
            if secret in changes:
                changes[secret] = ["•••", "•••"]
        log_activity(self.request.user, "hr.profile_updated", obj, label=obj.user.full_name, changes=changes)
        if "gender" in changes:  # the check-out time can depend on it
            from apps.attendance.models import AttendanceRecord
            from apps.attendance.services import rejudge

            rejudge(AttendanceRecord.objects.filter(user=obj.user))

    @action(detail=True, methods=["post"])
    def confirm(self, request, pk=None):
        obj = self.get_object()
        self.need("edit", obj)
        if obj.status != EmployeeProfile.Status.PROBATION:
            raise ValidationError("Only someone on probation can be confirmed.")
        obj.status, obj.confirmed_on = EmployeeProfile.Status.CONFIRMED, _date(request.data.get("on"), "on") or \
            timezone.localdate()
        obj.save(update_fields=["status", "confirmed_on", "updated_at"])
        log_activity(request.user, "hr.confirmed", obj, label=obj.user.full_name)
        return Response(self.get_serializer(obj).data)

    # --- salary
    @action(detail=True, methods=["get", "post"])
    def salary(self, request, pk=None):
        obj = self.get_object()
        acc = self.acc
        if not acc.can_view_field(SALARY, subject_user_id=obj.user_id):
            raise PermissionDenied("You aren't allowed to see salaries.")
        if request.method == "GET":
            rows = obj.salaries.all()
            current = services.current_structure(obj)
            return Response({"current": SalaryStructureSerializer(current).data if current else None,
                             "results": SalaryStructureSerializer(rows, many=True).data})
        if not (acc.has("payroll.create") and acc.can_edit_field(SALARY)) or request.user.pk == obj.user_id:
            raise PermissionDenied("You aren't allowed to set salaries.")
        ser = SalaryStructureSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        s = services.save_structure(obj, ser.validated_data, request.user)
        if request.data.get("submit"):
            s = services.submit_structure(s, request.user)
        return Response(SalaryStructureSerializer(s).data, status=201)

    @action(detail=True, methods=["get"])
    def form16(self, request, pk=None):
        obj = self.get_object()
        if not self.acc.can_view_field(SALARY, subject_user_id=obj.user_id):
            raise PermissionDenied("You aren't allowed to see salaries.")
        fy = request.query_params.get("fy") or financial_year(timezone.localdate())
        return Response(payroll.form16(obj, fy))


class SalaryStructureViewSet(mixins.RetrieveModelMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                             viewsets.GenericViewSet):
    """Change, submit or delete a draft structure (created from ``/hr/employees/{id}/salary``)."""

    permission_classes = [IsAuthenticated, PAYROLL]
    serializer_class = SalaryStructureSerializer

    def get_queryset(self):
        acc = access_for(self.request.user)
        qs = acc.filter(SalaryStructure.objects.select_related("employee__user"), "view")
        if not (acc.superuser or acc.fields.get(SALARY, (False, False))[0]):
            qs = qs.filter(employee__user=self.request.user)
        return qs

    def _editor(self, s):
        acc = access_for(self.request.user)
        if not (acc.can_edit_field(SALARY) and acc.has("payroll.edit")) or s.employee.user_id == self.request.user.pk:
            raise PermissionDenied("You aren't allowed to change salaries.")

    def perform_update(self, serializer):
        s = serializer.instance
        self._editor(s)
        services.save_structure(s.employee, serializer.validated_data, self.request.user, instance=s)

    def perform_destroy(self, s):
        self._editor(s)
        if s.status not in (SalaryStructure.Status.DRAFT, SalaryStructure.Status.REJECTED):
            raise ValidationError("Only a draft or rejected structure can be deleted.")
        log_activity(self.request.user, "salary.deleted", s.employee, label=s.employee.user.full_name)
        s.delete()

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        s = self.get_object()
        self._editor(s)
        return Response(SalaryStructureSerializer(services.submit_structure(s, request.user)).data)


# ------------------------------------------------------------------ payroll
class PayrollRunViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Monthly payroll. Runs are company-wide: they need payroll access for the whole company."""

    permission_classes = [IsAuthenticated, PAYROLL]
    serializer_class = PayrollRunSerializer

    def _company(self, code="payroll.view"):
        acc = access_for(self.request.user)
        if not (acc.superuser or acc.level(code) >= ALL):
            raise PermissionDenied("Payroll runs need company-wide payroll access.")
        return acc

    def get_queryset(self):
        self._company()
        qs = PayrollRun.objects.select_related("journal", "payment_journal", "pay_from")
        if v := self.request.query_params.get("status"):
            qs = qs.filter(status__in=v.split(","))
        if v := self.request.query_params.get("year"):
            qs = qs.filter(month__year=v)
        return qs

    def create(self, request):
        self._company("payroll.create")
        def go():
            run, skipped = payroll.prepare_run(request.data.get("month"), request.user)
            return Response({**PayrollRunSerializer(run).data, "skipped": skipped}, status=201)

        return idempotent(request, "payroll.prepare", go)

    @action(detail=True, methods=["post"])
    def recompute(self, request, pk=None):
        self._company("payroll.create")
        run = self.get_object()
        run, skipped = payroll.prepare_run(run.month, request.user)
        return Response({**PayrollRunSerializer(run).data, "skipped": skipped})

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        self._company("payroll.edit")
        return Response(PayrollRunSerializer(payroll.submit_run(self.get_object(), request.user)).data)

    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        from apps.finance.models import Account

        acc = access_for(request.user)
        if not (acc.superuser or (acc.level("payroll.approve") >= ALL and acc.has("finance.create"))):
            raise PermissionDenied("Paying salaries needs payroll approval and finance access.")
        run = self.get_object()
        pay_from = Account.objects.filter(pk=request.data.get("pay_from")).first()
        return idempotent(request, f"payroll.pay:{run.pk}", lambda: Response(PayrollRunSerializer(payroll.pay_run(
            run, request.user, pay_from=pay_from, paid_on=_date(request.data.get("paid_on"), "paid_on"),
            reference=(request.data.get("reference") or "")[:80])).data))

    @action(detail=True, methods=["get"])
    def payslips(self, request, pk=None):
        run = self.get_object()
        rows = run.payslips.select_related("employee__user", "employee__user__department", "department", "run")
        return Response(PayslipSerializer(rows, many=True).data)

    @action(detail=True, methods=["get"])
    def statutory(self, request, pk=None):
        """What the run owes to PF, ESI, professional tax and income tax, for the challans."""
        run = self.get_object()
        from django.db.models import Sum

        t = run.payslips.aggregate(pf_e=Sum("pf_employee"), pf_r=Sum("pf_employer"), esi_e=Sum("esi_employee"),
                                   esi_r=Sum("esi_employer"), pt=Sum("professional_tax"), tds=Sum("tds"))
        z = lambda v: str(v or 0)  # noqa: E731
        return Response({"month": run.month, "pf": {"employee": z(t["pf_e"]), "employer": z(t["pf_r"])},
                         "esi": {"employee": z(t["esi_e"]), "employer": z(t["esi_r"])},
                         "professional_tax": z(t["pt"]), "tds": z(t["tds"])})


class PayslipViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Payslips: everyone sees their own (once the run is approved); payroll staff see those in scope."""

    permission_classes = [IsAuthenticated, PAYROLL]
    serializer_class = PayslipSerializer

    def get_queryset(self):
        acc = access_for(self.request.user)
        qs = acc.filter(Payslip.objects.select_related("run", "employee__user", "employee__user__department",
                                                       "department"), "view")
        done = Q(run__status__in=[PayrollRun.Status.APPROVED, PayrollRun.Status.PAID])
        if not (acc.superuser or acc.has("payroll.create")):
            qs = qs.filter(done)
        if not (acc.superuser or acc.fields.get(SALARY, (False, False))[0]):
            qs = qs.filter(employee__user=self.request.user)
        p = self.request.query_params
        if p.get("mine") == "1":
            qs = qs.filter(employee__user=self.request.user)
        if v := p.get("employee"):
            qs = qs.filter(employee__user_id=v)
        if v := p.get("year"):
            qs = qs.filter(run__month__year=v)
        return qs.order_by("-run__month", "employee__user__first_name")

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        from .pdf import payslip_pdf

        slip = self.get_object()
        log_activity(request.user, "payslip.downloaded", slip.employee, label=slip.number)
        resp = HttpResponse(payslip_pdf(slip), content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{slip.number.replace("/", "-")}.pdf"'
        return resp


# ------------------------------------------------------------------ reviews
class ReviewViewSet(_Scoped, viewsets.ModelViewSet):
    model = Review
    serializer_class = ReviewSerializer

    def get_queryset(self):
        qs = self.scoped().select_related("employee__user", "employee__user__department", "reviewer")
        # A draft is the reviewer's until it's shared.
        qs = qs.exclude(Q(status=Review.Status.DRAFT) & Q(employee__user=self.request.user)
                        & ~Q(reviewer=self.request.user))
        p = self.request.query_params
        if v := p.get("employee"):
            qs = qs.filter(employee__user_id=v)
        if p.get("mine") == "1":
            qs = qs.filter(employee__user=self.request.user)
        if p.get("written") == "1":
            qs = qs.filter(reviewer=self.request.user)
        return qs

    def _may_review(self, profile):
        u = self.request.user
        if profile.user_id == u.pk:
            raise PermissionDenied("You can't review yourself.")
        if profile.user.manager_id == u.pk or (self.acc.has("hr.create") and self.acc.can("edit", profile)):
            return
        raise PermissionDenied("Only the person's manager or HR writes their review.")

    def perform_create(self, serializer):
        services.ensure_profiles()
        profile = get_object_or_404(self.acc.filter(EmployeeProfile.objects.select_related("user"), "view")
                                    | EmployeeProfile.objects.filter(user__manager=self.request.user),
                                    user_id=serializer.validated_data.pop("employee_id"))
        self._may_review(profile)
        r = serializer.save(employee=profile, reviewer=self.request.user, created_by=self.request.user,
                            updated_by=self.request.user)
        log_activity(self.request.user, "review.created", profile, label=profile.user.full_name, period=r.period)

    def perform_update(self, serializer):
        r = serializer.instance
        if r.reviewer_id != self.request.user.pk and not self.acc.can("edit", r):
            raise PermissionDenied("Only the reviewer changes the review.")
        if r.status != Review.Status.DRAFT:
            raise ValidationError("A shared review can't be changed.")
        serializer.validated_data.pop("employee_id", None)
        serializer.save(updated_by=self.request.user)

    def perform_destroy(self, r):
        if r.reviewer_id != self.request.user.pk or r.status != Review.Status.DRAFT:
            raise PermissionDenied("Only the reviewer deletes a draft review.")
        r.delete()

    @action(detail=True, methods=["post"])
    def share(self, request, pk=None):
        r = self.get_object()
        if r.reviewer_id != request.user.pk and not self.acc.can("edit", r):
            raise PermissionDenied("Only the reviewer shares the review.")
        return Response(self.get_serializer(services.share_review(r, request.user)).data)

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        r = services.acknowledge_review(self.get_object(), request.user, request.data.get("comment") or "")
        return Response(self.get_serializer(r).data)


# ------------------------------------------------------------------ separations
class SeparationViewSet(_Scoped, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                        viewsets.GenericViewSet):
    model = Separation
    serializer_class = SeparationSerializer

    def get_queryset(self):
        qs = self.scoped().select_related("employee__user", "employee__user__department", "accepted_by") \
            .prefetch_related("clearance__done_by")
        if v := self.request.query_params.get("status"):
            qs = qs.filter(status__in=v.split(","))
        return qs

    def create(self, request):
        services.ensure_profiles()
        uid = request.data.get("employee_id") or request.user.pk
        profile = services.profile_for(request.user) if str(uid) == str(request.user.pk) else \
            self.acc.filter(EmployeeProfile.objects.all(), "edit").filter(user_id=uid).first()
        if profile is None:
            raise PermissionDenied("You can't start a separation for this person.")
        if profile.user_id != request.user.pk and not self.acc.has("hr.create"):
            raise PermissionDenied("You can't start a separation for this person.")
        if profile.user_id == request.user.pk and request.data.get("kind", "RESIGNATION") != "RESIGNATION":
            raise ValidationError({"kind": "You can only resign."})
        data = {"kind": request.data.get("kind"), "reason": request.data.get("reason"),
                "notice_date": _date(request.data.get("notice_date"), "notice_date"),
                "last_working_day": _date(request.data.get("last_working_day"), "last_working_day")}
        sep = services.start_separation(profile, data, request.user)
        return Response(self.get_serializer(sep).data, status=201)

    def _manage(self):
        sep = self.get_object()
        if sep.employee.user_id == self.request.user.pk or not self.acc.can("edit", sep):
            raise PermissionDenied("HR manages separations.")
        return sep

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        sep = services.accept_separation(self._manage(), request.user,
                                         _date(request.data.get("last_working_day"), "last_working_day"))
        return Response(self.get_serializer(sep).data)

    @action(detail=True, methods=["post"], url_path=r"clearance/(?P<item_id>\d+)")
    def clearance(self, request, pk=None, item_id=None):
        sep = self._manage()
        item = get_object_or_404(ClearanceItem, pk=item_id, separation=sep)
        services.tick_clearance(item, request.user, bool(request.data.get("done")), request.data.get("note") or "")
        return Response(self.get_serializer(Separation.objects.get(pk=sep.pk)).data)

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        sep = services.complete_separation(self._manage(), request.user, request.data.get("exit_interview") or "")
        return Response(self.get_serializer(sep).data)

    @action(detail=True, methods=["post"])
    def withdraw(self, request, pk=None):
        sep = self.get_object()
        if sep.employee.user_id != request.user.pk and not self.acc.can("edit", sep):
            raise PermissionDenied("You can't withdraw this.")
        return Response(self.get_serializer(services.withdraw_separation(sep, request.user)).data)
