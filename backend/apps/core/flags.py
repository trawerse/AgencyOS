"""Feature flags: ``is_enabled("crm.leads", user)``."""

from .models import FeatureFlag

# Flags created on migrate (all off): each module ships dark and is switched on per department.
DEFAULT_FLAGS = [
    ("crm", "CRM: leads, pipelines & contacts", "Stage 1 CRM modules."),
    ("academy", "Academy management", "Courses, batches, students and fees."),
    ("central-sales", "Central sales & marketing", "Campaigns and lead distribution."),
    ("it-projects", "IT project extensions", "Quotations, milestones, issues, tickets."),
    ("recruitment", "Recruitment", "Candidates, employers, vacancies, visas."),
    ("admissions", "Education admissions", "Study abroad and India education: students, applications, visas."),
    ("finance", "Finance & accounts", "Ledger, invoices, receipts, GST."),
    ("hr", "HR records", "Employee records, shifts, reviews, documents and exits."),
    ("payroll", "Payroll", "Salary structures and payroll runs."),
    ("kpi", "KPIs & targets", "KPI definitions, targets and the scorecard."),
    ("client-portal", "Self-service portal", "Client, student and candidate portal."),
    ("integrations.whatsapp", "WhatsApp Business", "Requires a confirmed WhatsApp Business account."),
    ("integrations.sms", "SMS gateway", "Requires a contracted SMS provider."),
    ("integrations.razorpay", "Razorpay payments", "Payment links and webhook reconciliation."),
    ("integrations.meta-leads", "Meta lead ads", "Import leads from Facebook and Instagram forms."),
    ("integrations.biometric", "Attendance devices", "eSSL/ZKTeco machines send punches to attendance."),
    ("mobile-app", "Mobile app access", "Allow sign-in from the mobile app."),
]


def ensure_defaults() -> None:
    for key, name, description in DEFAULT_FLAGS:
        FeatureFlag.objects.get_or_create(key=key, defaults={"name": name, "description": description})


def enabled_for(user) -> dict[str, bool]:
    flags = FeatureFlag.objects.prefetch_related("departments", "business_units", "users")
    out = {}
    for f in flags:
        out[f.key] = bool(
            f.enabled
            or (user.department_id and any(d.pk == user.department_id for d in f.departments.all()))
            or (getattr(user, "business_unit_id", None) and any(b.pk == user.business_unit_id for b in f.business_units.all()))
            or any(u.pk == user.pk for u in f.users.all())
        )
    return out


def is_enabled(key: str, user) -> bool:
    cached = getattr(user, "_feature_flags", None)
    if cached is None:
        cached = enabled_for(user)
        try:
            user._feature_flags = cached
        except AttributeError:
            pass
    return cached.get(key, False)


def feature_required(*keys: str):
    """DRF permission: the module is switched on for this user (any of ``keys``)."""
    from rest_framework.permissions import BasePermission

    class _Feature(BasePermission):
        message = "This module isn't switched on for you yet. Ask an administrator (Settings → Features)."

        def has_permission(self, request, view):
            user = request.user
            return bool(user and user.is_authenticated and any(is_enabled(k, user) for k in keys))

    _Feature.__name__ = "Feature_" + "_".join(k.replace("-", "_") for k in keys)
    return _Feature
