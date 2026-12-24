"""The lead list's filter builder: a list of ``{field, op, value}`` conditions, all of which must hold.

Fields and operators are whitelisted here; a condition never reaches the ORM by name. The caller passes a queryset
already scoped to what the viewer may see, so a filter can only narrow it."""

import json
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db.models import Count, IntegerField, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Activity, Lead, LeadAssignment, LeadStageHistory, PipelineStage

MAX_CONDITIONS = 12
MAX_LENGTH = 8000  # characters of JSON; keeps a hand-made request from sending something enormous
MAX_ID = 2 ** 63 - 1

# key: (label, type, model lookup)
FIELDS = {
    "stage": ("Stage", "choice", "stage_id"),
    "source": ("Source", "choice", "source_id"),
    "owner": ("Assigned to", "choice", "owner_id"),
    "created_by": ("Created by", "choice", "created_by_id"),
    "campaign": ("Campaign", "choice", "campaign_id"),
    "lost_reason": ("Lost reason", "choice", "lost_reason_id"),
    "import_job": ("Import batch", "choice", "import_job_id"),
    "tag": ("Tag", "choice", "tags"),
    "interest": ("Interested in", "text", "interest"),
    "city": ("City", "text", "city"),
    "company": ("Company", "text", "company"),
    "created_at": ("Created", "date", "created_at"),
    "assigned_at": ("Assigned", "date", "assigned_at"),
    "stage_entered_at": ("Entered stage", "date", "stage_entered_at"),
    "next_follow_up_at": ("Next follow-up", "date", "next_follow_up_at"),
    "last_contacted_at": ("Last contacted", "date", "last_contacted_at"),
    "expected_revenue": ("Expected value", "number", "expected_revenue"),
    "calls": ("Calls made", "number", "f_calls"),
    "call_minutes": ("Minutes on calls", "number", "f_call_minutes"),
    "reassignments": ("Times reassigned", "number", "f_reassignments"),
    "untouched_days": ("Days without contact", "number", None),
    "reopened": ("Was reopened", "bool", None),
}
OPS = {
    "choice": ("is", "is_not", "empty", "not_empty"),
    "text": ("contains", "not_contains", "empty", "not_empty"),
    "date": ("on", "before", "after", "empty", "not_empty"),
    "number": ("gte", "lte", "eq"),
    "bool": ("is",),
}


def catalogue(acc) -> list[dict]:
    return [{"key": k, "label": label, "type": kind, "ops": list(OPS[kind])} for k, (label, kind, _) in FIELDS.items()
            if k != "expected_revenue" or acc.can_view_field("leads.expected_revenue")]


def _bad(msg):
    raise ValidationError({"conditions": msg})


def parse(raw: str) -> list[dict]:
    if len(raw) > MAX_LENGTH:
        _bad("These filters are too long.")
    try:
        items = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        _bad("Filters could not be read.")
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        _bad("Filters must be a list of conditions.")
    if len(items) > MAX_CONDITIONS:
        _bad(f"Use at most {MAX_CONDITIONS} conditions.")
    return items


def _choice_ids(value, label):
    out = []
    for v in value if isinstance(value, list) else [value]:
        try:
            n = int(v) if isinstance(v, (int, str)) and not isinstance(v, bool) else 0
        except ValueError:
            n = 0
        if not 0 < n <= MAX_ID:
            _bad(f"“{label}” has an unknown value.")
        out.append(n)
    return out


def _per_lead(qs, aggregate):
    """An aggregate over a lead's related rows as a subquery, so several never multiply each other's rows."""
    return Coalesce(Subquery(qs.filter(lead=OuterRef("pk")).order_by().values("lead").annotate(n=aggregate)
                             .values("n"), output_field=IntegerField()), 0)


def _annotate(qs, field):
    calls = Activity.objects.filter(kind=Activity.Kind.CALL, status=Activity.Status.DONE)
    if field == "calls":
        return qs.annotate(f_calls=_per_lead(calls, Count("pk")))
    if field == "call_minutes":
        return qs.annotate(f_call_minutes=_per_lead(calls, Sum("duration_minutes")))
    if field == "reassignments":
        return qs.annotate(f_reassignments=_per_lead(LeadAssignment.objects.filter(from_user__isnull=False),
                                                     Count("pk")))
    return qs


def _empty(lookup, kind):
    return Q(**{lookup: ""}) if kind == "text" else Q(**{f"{lookup}__isnull": True})


def _condition(qs, field, op, value):
    label, kind, lookup = FIELDS[field]
    if op in ("empty", "not_empty"):
        q = _empty(lookup, kind)
        return qs.filter(q) if op == "empty" else qs.exclude(q)
    if kind == "bool":
        if value not in (True, False, "true", "false"):
            _bad(f"Choose yes or no for “{label}”.")
        reopened = LeadStageHistory.objects.filter(
            from_stage__kind__in=[PipelineStage.Kind.WON, PipelineStage.Kind.LOST],
            to_stage__kind=PipelineStage.Kind.OPEN).values("lead_id")
        return qs.filter(pk__in=reopened) if value in (True, "true") else qs.exclude(pk__in=reopened)
    if value in (None, "", []):
        _bad(f"Choose a value for “{label}”.")
    if kind == "choice":
        ids = _choice_ids(value, label)
        # Tags go through a subquery: a join would repeat leads that carry several of them.
        q = Q(pk__in=Lead.tags.through.objects.filter(tag_id__in=ids).values("lead_id")) if field == "tag" \
            else Q(**{f"{lookup}__in": ids})
        if op == "is":
            return qs.filter(q)
        # "is not X" includes leads where the field is blank.
        return qs.exclude(q) if field == "tag" else qs.filter(~q | Q(**{f"{lookup}__isnull": True}))
    if kind == "text":
        if not isinstance(value, (str, int, float)) or "\0" in str(value):
            _bad(f"“{label}” needs some text.")
        q = Q(**{f"{lookup}__icontains": str(value)[:200]})
        return qs.filter(q) if op == "contains" else qs.exclude(q)
    if kind == "date":
        try:
            day = date.fromisoformat(str(value))
        except ValueError:
            _bad(f"“{label}” needs a date.")
        return qs.filter(**{f"{lookup}__date{ {'on': '', 'before': '__lt', 'after': '__gt'}[op] }": day})
    try:
        n = Decimal(str(value))
    except InvalidOperation:
        n = None
    if n is None or not n.is_finite() or abs(n) > 10 ** 12:
        _bad(f"“{label}” needs a number.")
    if field != "expected_revenue" and n != n.to_integral_value():
        _bad(f"“{label}” needs a whole number.")
    if field == "untouched_days":
        if not 0 <= n <= 36500:
            _bad(f"“{label}” needs a number of days.")
        # Never contacted counts from when the lead arrived.
        qs = qs.annotate(f_touched=Coalesce("last_contacted_at", "created_at"))
        now, days = timezone.now(), int(n)
        since = now - timedelta(days=days)
        if op == "gte":
            return qs.filter(f_touched__lte=since)
        newer = Q(f_touched__gt=since - timedelta(days=1))
        return qs.filter(newer) if op == "lte" else qs.filter(newer, f_touched__lte=since)
    return _annotate(qs, field).filter(**{lookup if op == "eq" else f"{lookup}__{op}": n})


def apply(qs, raw: str, acc):
    for item in parse(raw):
        field, op = item.get("field"), item.get("op")
        if not isinstance(field, str) or field not in FIELDS:
            _bad("Choose a field to filter on.")
        if field == "expected_revenue" and not acc.can_view_field("leads.expected_revenue"):
            _bad("You can't filter on expected value.")
        if op not in OPS[FIELDS[field][1]]:
            _bad(f"Choose a condition for “{FIELDS[field][0]}”.")
        qs = _condition(qs, field, op, item.get("value"))
    return qs
