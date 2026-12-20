# Trawerse ERP — Architecture

Trawerse ERP extends Agency OS. It keeps the existing stack and adds what the SRS needs. This page covers the plan, the
design decisions behind Stage 0, and where each concern lives in the code.

## Runtime

```
            ┌──────────────┐      /api/* rewrite      ┌──────────────────────────┐
 Browser ──▶│ Next.js 16   │ ───────────────────────▶ │ Django 6 + DRF (gunicorn)│──▶ PostgreSQL 16
            │ (App Router) │   session cookie + CSRF  │  • REST API  /api/…      │     (pg_trgm, FTS)
            └──────────────┘                          │  • OpenAPI   /api/schema │
 Mobile (Expo, Stage 5) ── JWT access + rotating ───▶ │  • Admin     /admin/     │──▶ Redis (cache, broker)
                          refresh tokens              └────────────┬─────────────┘
                                                                   │ tasks
                                              ┌────────────────────┴───────────────┐
                                              │ Celery worker + beat               │──▶ S3 / MinIO (private
                                              │ (SLA timers, scans, reports, purge)│     files, signed URLs)
                                              └────────────────────────────────────┘     ClamAV (optional)
```

| Concern | Choice |
|---|---|
| Web auth | Django session + CSRF (unchanged). Optional TOTP second step. |
| Mobile auth | `simplejwt` access (15 min) + refresh (30 days, rotated, blacklisted after use), tied to a revocable `UserSession`. |
| Passwords | Argon2id first; old PBKDF2 hashes upgrade on next login. |
| Background work | Celery 5 with Redis. `CELERY_TASK_ALWAYS_EAGER=true` runs tasks inline when no broker is available (tests, quick local runs). |
| Files | `django-storages` S3 backend (MinIO locally) with private ACL and presigned URLs; filesystem fallback serves through a signed, expiring `/api/files/<token>` route. |
| API docs | `drf-spectacular` → `/api/schema` (OpenAPI 3), `/api/docs`; TypeScript types generated into `frontend/src/lib/api-schema.d.ts`. |
| Search | Postgres `pg_trgm` trigram indexes and `icontains`, through per-module providers that reuse permission scoping. |
| Observability | `/api/health` (liveness), `/api/health/ready` (DB, cache, broker, storage), JSON logs with request IDs, Sentry when `SENTRY_DSN` is set. |

## Backend apps

| App | Owns | Stage |
|---|---|---|
| `core` | Abstract base models, request context, immutable audit log, notifications, custom fields, feature flags, attachments and scanning, global search registry, health, Celery tasks, encryption helpers | 0 |
| `orgs` | Organisation → Department → Business Unit → Team | 0 |
| `rbac` | Permission catalogue, roles, grants with scopes, field permissions, user roles with anchors, extra department access, record sharing, the scoping engine | 0 |
| `accounts` | Users, MFA (TOTP + recovery codes), login history, lockout, sessions and devices, JWT | 0 (extended) |
| `clients`, `projects`, `timesheets`, `attendance` | Existing modules, now scoped by the engine | 0 (migrated) |
| `crm` | Pipelines and stages (from `templates.py`), contacts and division relationships, leads (deals), assignments, stage history, activities and follow-ups, imports, lead sources, lost reasons, tags, dashboards (`dashboards.py`) | 1 |
| `marketing` | Campaigns and their metrics, distribution rules (`distribution.py`), sales targets | 1 |
| `academy` | Academies (anchored to a business unit), courses, trainers, batches, students, enrolments, fees, sessions and attendance, assessments, certificates, placements, expenses | 1 |
| `approvals` | Policy matrix, multi-step requests, actions, delegations. `engine.py` exposes `submit()` and `register(kind, on_approved=…)`; modules plug in their own effects | 1 |
| `automation` | Rules (trigger → conditions → actions) and runs. `engine.emit()` for event triggers; Celery beat for scheduled ones | 1 |
| `orgs` (extended) | Holidays and `calendar.py` (working hours, SLA deadlines) | 1 |
| `projects` (extended) | IT delivery: billing terms, milestones, deliverables and client sign-off, bugs (`Issue`), the task QA gate, payment schedule, receipts, expenses, profitability and the portfolio view (`delivery.py`, `billing.py`) | 2 |
| `sales` | Quotations with lines and payment plans (approval above the policy band, send, accept, decline, start project), contracts (development, maintenance, support) with approval and signature | 2 |
| `support` | Support tickets with numbering, SLA policies (department default or per contract), business-hours response and resolve clocks, pause while waiting on the client, breach escalation, internal notes, CSAT, raise-bug into the project | 2 |
| `documents` | Document types, checklists per division and track (`defaults.py` presets), person documents with validity and expiry, the abstract `VisaCaseBase`, and the expiry sweep registry | 3 |
| `recruitment` | Candidates (on contacts), experience, qualifications, skills, employers, vacancies and requirements, matching (`matching.py`), applications, interviews and feedback, offers, placements and check-ins, candidate fees, overseas visa cases | 3 |
| `admissions` | Institutions, programmes, education students (on contacts), counselling sessions, admission applications, service fees and payments, student visas | 3 |
| `finance` | Chart of accounts and the double-entry ledger (`ledger.py`: `post`, `post_once`, `reverse`, period lock), GST invoices and credit notes, receipts, supplier bills with TDS, payment vouchers, manual journals, budgets, financial periods, statements and GST summaries (`reports.py`), PDFs, the payment gateway (`gateway.py`) and dunning (`dunning.py`) | 4 |
| `hr` | Employee profiles (encrypted PAN and bank), shifts, employee documents, salary structures, the payroll engine (`payroll.py`: LOP, PF, ESI, PT, TDS, Form 16), payroll runs and payslips, reviews, separations and clearance | 4 |
| `kpi` | KPI definitions (measured, formula, manual), the source catalogue (`sources.py`), the engine (`engine.py`: scoped values, sandboxed formulas, baselines), manual entries, seeded division lists (`defaults.py`) | 4 |
| `reports` | Report registry (`registry.py`, 18 reports), background exports (`ReportJob`, CSV/XLSX/PDF), CEO/COO dashboard widgets (`dashboards.py`) and per-director widget grants | 4 |
| `portal` | Customer portal accounts, invitations, its own signed token authentication (`auth.py`), customer endpoints and the staff invite views | 4 |
| `commissions` | Commission plans, partners, referrals, accrual from collections, approval and payment through the ledger | 4 |
| `integrations`, `mobile/` | Provider framework and adapters, Expo app with offline sync | 5 |

Business rules live in `services.py` or `workflow.py`. Views stay thin: scope, validate, call a service, audit.

## Access control (Stage 0)

Every authorization question is answered by `apps/rbac/engine.py`. Nothing checks a role name.

**Catalogue.** `apps/rbac/registry.py` declares every module, the actions it supports (`view`, `create`, `edit`,
`delete`, `export`, `approve`, `assign`, `import`, `transfer`) and every sensitive field (`people.hourly_cost`,
`clients.monthly_retainer`, …). `post_migrate` syncs it into `rbac_permission` and `rbac_fieldpolicy`. Modules from
later stages are registered now, so roles can be configured before the module ships.

**Roles are data.** `Role` rows, seeded with the 16 SRS roles plus *Administrator*. Admins create, edit and archive
roles in Settings → Roles. A `RolePermission` grant carries a **scope**:

| Scope | A record is in scope when… |
|---|---|
| `own` | the user is one of the record's owner fields for that action (for example the project manager or a member) |
| `team` | an owner is the user, someone who reports to them (recursively), or a member of a team they lead |
| `business_unit` | the record's business unit is the grant's anchor BU, or one listed in the user's extra access |
| `department` | the record's department is the grant's anchor department, or one listed in the user's extra access |
| `all` | the record belongs to the user's organisation |

**Anchors.** `UserRole(user, role, department?, business_unit?, team?)` anchors each grant. A Department Head role
anchored to *FyndAds* gives department scope over FyndAds only, even if the same person also trains in Fynd Tech Academy.
Without an anchor the user's own department, BU and team are used. `UserDepartmentAccess` adds more departments or BUs
to department- and BU-scoped grants, with an optional expiry.

**Scoping in one place.** Each scoped model declares a `ScopeSpec`:

```python
class Project(...):
    scope_spec = ScopeSpec(module="projects",
                           owners={"view": ("manager", "members"), "*": ("manager",)},
                           department="department", business_unit="business_unit")
```

`Project.objects.visible_to(user, "view")` builds one `Q` from the user's grants, plus records explicitly shared with
the user, their teams or their department. `engine.can(user, "edit", obj)` runs the same filter on one row, so list
and detail access cannot diverge. Existing views call `access_for(user).filter(...)` in `get_queryset` and
`requires("module.action")` as a permission class. New modules (Stage 1+) use `rbac.drf.ScopedViewSetMixin`, which
bundles the module check, queryset scope, object check, field filtering and audit entry.

**Field-level permissions.** `FieldPermission(role, field, can_view, can_edit)`. Serializers that list
`sensitive_fields` drop fields the viewer can't see and reject writes they can't make. Fields flagged `self_visible`
(own salary or own hourly cost) are always visible to the person they describe.

**Record sharing.** `RecordShare(record, user|team|department, read|edit, expires_at)` grants access to one record and
nothing else. Only people who can edit the record can share it, and never above their own access.

**Privilege escalation guard.** A user can grant a role only when they already hold every permission in it at the
same scope or wider. Own-scope grants on ordinary modules are exempt, so HR can hand out *Employee*. They can only edit
a user whose administrative access (people, roles, settings, audit, org, integrations, automation) is within their own.
This replaces the old "HR cannot edit admins" rule.

**Request flow.** `RequestContextMiddleware` assigns a request id and captures IP and user agent for audit entries.
`SessionSecurityMiddleware` enforces session revocation, idle timeout and mandatory MFA enrolment. Mobile requests
authenticate with `SessionBoundJWTAuthentication`, whose tokens die with their device session.

**Compatibility.** `/api/auth/me` still returns `capabilities` (the 13 original keys plus new ones), now derived from
grants. It also returns `permissions` (`code → scope`), `roles`, `features` and the MFA state.

## Stage 1 flow

- **Events.** Services call `automation.engine.emit(trigger, record, actor=…)` as part of the write. The engine matches
  enabled rules, evaluates conditions, runs actions (`notify`, `escalate`, `create_task`, `set_field`, and
  `send_message`, which is recorded only until Stage 5) and logs an `AutomationRun`, with a dedupe key for scheduled sweeps. Time-based triggers (SLA, follow-up due/overdue, payment overdue, project deadline) are swept by
  Celery beat.
- **Approvals.** A module calls `approvals.engine.submit(kind, requester, subject, amount, department)`. The engine picks
  the matching policy, resolves each step's approvers (including delegates), and calls the module's registered
  `on_approved` hook when the last step approves. Lead reassignment and academy discounts and refunds use it.
- **Numbering.** `core.NumberSequence` hands out gap-tolerant codes per department under a row lock.
- **Public endpoint.** `public/certificates/{code}` is the only anonymous data endpoint. It is throttled and returns only
  the certificate number, holder's name, course, academy, issue date, grade and whether it was revoked.

## Stage 2 flow

- **Lead to project.** A Fynd Tech lead gets a quotation (`sales`). Above the approval band it goes through
  `approvals` (`quotation` kind) before it can be sent. An accepted quotation starts a project: the client is created or
  reused, billing terms and the payment plan are copied, and an advance becomes the first scheduled payment.
- **Delivery.** Tasks can belong to a milestone. On projects with `qa_required`, a task needs a QA pass before the
  manager can mark it *Done*; a QA fail can raise a bug. Deliverables are submitted, then accepted or rejected with a note.
  Milestone completion drives the project's delivery figures and health.
- **Money.** Payments are scheduled per milestone or date; receipts are recorded against them by finance. Recording a
  receipt honours the `Idempotency-Key` header (`core.idempotency`), so a retried request never records twice.
  Expenses go through approvals. Profitability uses received revenue minus approved expenses and logged cost, and is
  only returned to users with the `projects.revenue` field permission.
- **Support.** Tickets pick the contract's SLA policy, else the department default. Clocks use the department's working
  calendar and stop while *Waiting on client*. A scheduled sweep escalates each breach once and auto-closes resolved
  tickets after the grace period.
- **Separation.** Fynd Tech Academy is its own business unit: its head sees academy records only, and IT project, quotation
  and ticket endpoints return 404 to them (SRS acceptance criterion 5).
- **Approvals with several handlers.** One request kind can be shared: the expense kind serves both manual expense
  requests and project expenses. `register(kind, …, model=…)` keeps one handler per subject model and calls the one that matches the
  request's subject. Quotations and contracts have kinds of their own.

## Stage 3 flow

- **Lead to candidate or student.** An FJC/FAJ lead becomes a candidate, an SAC/IEC lead an education student; both
  are profiles on the lead's contact. The division's checklists are applied on creation (`documents.apply_checklist`).
- **Matching to joining.** A vacancy's requirements score candidates (`recruitment/matching.py`). Shortlisting creates an
  application, which moves through submitted, interview (with feedback), offered and joined. Scheduling an interview emits
  `recruitment.interview_scheduled` (SRS 5.12.10). Joining creates the placement and its check-ins and emits
  `placement.joined`.
- **Overseas.** FAJ candidates need every required document verified before they can be marked eligible; a visa case
  follows the accepted offer and records the decision and travel. Study-abroad students get a student visa case before
  confirmation. Both visa models extend `documents.VisaCaseBase`.
- **Documents.** Each app registers its document model with `documents.services.register()`; the scheduled sweep marks
  expired documents and emits `document.expiring` ahead of time (Part C.23).
- **Fees.** Candidate fees copy the legal note, need an acknowledgement and respect per-division caps; student service
  fees allow part payments. Both use per-FY receipt series and the `Idempotency-Key` header.

## Stage 4 flow

- **Money always goes through the ledger.** Documents call `ledger.post_once(source, purpose, build)`, which builds a
  balanced `Draft`, checks the period is open and posts exactly once per source and purpose. Cancelling posts a
  reversal. A Postgres trigger refuses changes to posted entries. Academy fees, recruitment and admissions fees,
  project receipts, payroll and commissions all post this way, so the trial balance always balances.
- **Approvals drive posting.** Supplier bills, large expenses, manual journals, salary structures and payroll runs go
  through `approvals.engine`; the registered `on_approved` handler posts.
- **Collect.** An invoice or fee instalment gets a payment link (`gateway.link_for_*`). The provider's signed webhook
  (`/api/payments/razorpay/webhook`, or the test-mode pay page) is verified, stored once in `GatewayEvent`, and
  reconciled through `finance.services.record_receipt` or `academy.record_payment`. The daily `send_payment_reminders`
  task sends the dunning steps with the link.
- **Payroll.** A run computes payslips from approved salary structures, attendance and leave. Submit, then approval
  posts the salary expense and the statutory payables; paying posts the bank transfer. Payslips appear to employees only
  after approval.
- **Measure.** KPI definitions are evaluated live at company, department, unit, team or person scope. Targets
  (`marketing.SalesTarget`) can point at a KPI. Dashboards and reports read the same ledger and records, so they
  reconcile with the lists.
- **Customers.** The portal authenticates with `Authorization: Portal <token>` (salt `fyndbiz.portal.session`, 12 h),
  separate from staff sessions. Everything it shows is filtered to that contact (and their client company).

## Data rules (SRS §6.4)

- `core.base.TimeStampedModel`, `AuditedModel` (`created_by`, `updated_by`, `version`) and `OrgOwnedModel`
  (`organisation`, `department`, `business_unit`, `team`, `owner`, `custom_data`). New modules inherit them.
- Optimistic concurrency: send `version` (or `If-Match`); a stale write returns 409.
- Statuses are `TextChoices` or lookup tables. Times are stored in UTC and shown in `Asia/Kolkata` by default.
- `core.ActivityLog` is append-only. A Postgres trigger rejects `UPDATE` and `DELETE` unless a maintenance flag is set
  for the transaction (used by the demo reset and, later, by the retention purge). Rows record actor, IP, user agent,
  request ID and a field-level diff.
- Secrets (TOTP seeds, integration credentials) are encrypted at rest with Fernet (`FIELD_ENCRYPTION_KEY`).

## Delivery stages

See `docs/traceability.md` for the line-by-line mapping and `docs/assumptions.md` for defaults chosen where the SRS is
silent.
