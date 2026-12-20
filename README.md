# Trawerse ERP (built on Agency OS)

The operations platform for FyndBiz Global. Agency OS (people, departments, clients, projects and tasks, timesheets,
attendance, leave, approvals and reports) is being extended stage by stage into Trawerse ERP, following
[`docs/FyndBiz_360_SRS.md`](docs/FyndBiz_360_SRS.md). **Stage 0 (platform & access control), Stage 1 (CRM, Central Sales, Academy, automation and approvals) and
Stage 2 (Fynd Tech IT projects: quotations, contracts, milestones, QA, bugs, deliverables, payments, support and
profitability) and Stage 3 (Job Consultancy, Abroad Jobs, Study Abroad and India Education: candidates, employers,
vacancies, matching, interviews, placements, document checklists, visas and admissions) are complete.** The UI
follows Notion's look and feel.

| Layer | Stack |
|---|---|
| Backend | Python 3.12, Django 6, Django REST Framework, PostgreSQL 16 |
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS 4, TanStack Query, Radix UI, dnd-kit |
| Auth | Django session cookie + CSRF for the web (Next.js proxies `/api/*`, so there is one origin). JWT for the mobile app. TOTP MFA. |
| Platform | Redis (cache + Celery broker), Celery worker and beat, S3-compatible storage (MinIO locally), optional ClamAV, OpenAPI (drf-spectacular), Sentry |

```
backend/    Django project (config/) and apps: core (platform services), orgs, rbac, accounts, clients,
            projects, timesheets, attendance, crm, marketing, academy, approvals, automation, sales, support,
            documents, recruitment, admissions
frontend/   Next.js app (src/app routes, src/features domain UI, src/components/ui primitives)
docs/       SRS, build plan, architecture, traceability matrix, assumptions
docker-compose.yml   Postgres + Redis + API + Celery + UI (MinIO and ClamAV as optional profiles)
```

## Running locally

**1. Database.** Start any PostgreSQL 16. For example:

```bash
docker run -d --name agencyos-db -p 5435:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=agencyos_django postgres:16-alpine
```

**2. Backend** (port 8000):

```bash
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # then edit DATABASE_URL / secret if needed
python manage.py migrate
python manage.py seed_demo      # optional demo data (--reset to wipe and re-seed)
python manage.py runserver 127.0.0.1:8000
# optional, for background jobs (virus scans, expiring grants, pruning); needs REDIS_URL set:
celery -A config worker -l info   &   celery -A config beat -l info
```

Without Redis everything still works: the cache is in-process, and no jobs run unless you set `CELERY_TASK_ALWAYS_EAGER=true`.
API docs are at http://localhost:8000/api/docs (OpenAPI schema at `/api/schema`).
Regenerate the frontend's API types with `cd frontend && pnpm gen:api`.

**3. Frontend** (port 3005):

```bash
cd frontend
pnpm install
cp .env.example .env.local      # BACKEND_URL=http://127.0.0.1:8000
pnpm dev
```

Open http://localhost:3005. If you serve the UI on another origin or port, add it to `CSRF_TRUSTED_ORIGINS` in `backend/.env` and restart Django.

### With Docker

```bash
./deploy/init-env.sh                 # once: writes .env with random secrets (never commit it)
docker compose up --build            # migrations run automatically before the API starts
docker compose exec backend python manage.py seed_demo
# open http://localhost:3005
# optional: docker compose --profile s3 --profile scan up   (see the header of docker-compose.yml)
```

The containers run with `DJANGO_DEBUG=false`, so the development MFA code `000000` is not accepted there: demo
accounts that need an authenticator must enrol one. Accounts without MFA (for example `rahul@agencyos.dev`) sign
in directly.

## Production, CI and deployment

Every pull request runs the checks in `.github/workflows/ci.yml` (tests, lint, type check, builds, dependency
audit, and a full Docker stack smoke test). Every push to `main` builds the images, pushes them to GitHub
Container Registry and deploys them to the production server behind Caddy (automatic HTTPS). Server setup,
secrets, backups and rollbacks: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

To host it on a server that already runs other sites behind Nginx (for example the Hetzner server), see
[`docs/HETZNER.md`](docs/HETZNER.md).

## Demo accounts

All accounts use the password `Agency@2026`. The login page shows one-click demo buttons unless `NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS=false`.
The seed builds the FyndBiz Global structure: 8 SRS departments plus HR & Administration, with FyndAds Agency / Academy
and Fynd Tech IT & Software Solutions / Fynd Tech Academy as business units, and four teams.

| Role (scope) | Email |
|---|---|
| Administrator | admin@agencyos.dev |
| CEO · COO · Director | ceo@, coo@, director@agencyos.dev |
| Department head: FyndAds (Agency + Academy) | sara@agencyos.dev |
| Department head: Fynd Tech (IT + Academy) | arjun@agencyos.dev |
| Department head: Job Consultancy (FJC) · Abroad Jobs (FAJ) | imran@, rashid@agencyos.dev |
| Department head: Study Abroad (SAC) · India Education (IEC) | nandini@, suresh@agencyos.dev |
| Central Sales head · Sales executive | kabir@, yash@agencyos.dev |
| Sales executives: FyndAds Agency (Client Services team) | aisha@, arun@agencyos.dev |
| Business development: Fynd Tech IT (quotations, contracts) | sanjay@agencyos.dev |
| Head, FyndAds Academy (business-unit head) | divya@agencyos.dev |
| Head, Fynd Tech Academy (business-unit head; sees no IT projects) | tanvi@agencyos.dev |
| Finance head · Accounts executive (records project receipts) | anita@, deepak@agencyos.dev |
| HR executive | hr@, farah@agencyos.dev |
| Team leader + project manager | rohan@ (Brand & Design), leela@ (Client Services) agencyos.dev |
| Academy counsellor · trainer (FyndAds Academy) | nisha@, manoj@agencyos.dev |
| Trainer (Fynd Tech Academy) | pooja@agencyos.dev |
| Recruitment executive: FJC · FAJ | lakshmi@, joseph@agencyos.dev |
| Education counsellor: SAC · IEC | reena@, fathima@agencyos.dev |
| Developer (`sneha@` is QA on the Bluepeak patient app) | rahul@, neha@, kiran@, aditya@, sneha@, zoya@agencyos.dev |
| Employee | ananya@, isha@, tara@, vikram@, meera@, dev@, nikhil@, omkar@, riya@agencyos.dev |

**Privileged roles must set up two-step verification (an authenticator app) on first sign-in.** For a quick local demo,
set `MFA_REQUIRED_FOR_PRIVILEGED=false` in `backend/.env`. `rahul@` has a task in every workflow state and a returned
timesheet. `karan@` is deactivated. `kiran@` (Fynd Tech) sees one FyndAds project through an explicit share, and `kabir@` has
30 days of extra access to Study Abroad.

**Customer portal** (`/portal`): `student.demo@example.com` / `Agency@2026`, a FyndAds Academy student with fee
instalments to pay in test mode. Open payment links are listed at `/finance/payment-links`; each opens the public pay page.

## Roles and access

Access is configurable (Settings → Roles & permissions). Nothing in the code checks a role name: every decision goes
through `backend/apps/rbac/engine.py`.

- **Permissions** are `module.action` pairs (`projects.edit`, `leave.approve`, `reports.export`). There are 26 modules (111 permissions), including
  the later-stage ones, so roles can be prepared before a module ships.
- **Each grant has a scope**: own records → team → business unit → department → whole organisation.
- **Role assignments are anchored.** Sara is a *Department Head* anchored to FyndAds, so she sees FyndAds Agency and Academy
  records and nothing from Fynd Tech.
- **Sensitive fields** (hourly cost, salary, bank, fees, revenue…) have separate view/edit permissions. Hidden fields are
  removed from API responses, and writing one without edit access is refused.
- **Sharing**: a record can be shared with a person, team or department, as view or edit, optionally until a date.
  **Additional department access** can be granted per person, also time-limited.
- **Guard rails**: you can grant or edit only access you already hold. Nobody changes their own roles. HR can't
  edit an administrator.
- The 17 seeded roles cover SRS §4.2. The four Agency OS roles were migrated as Admin → Administrator, HR → HR Executive,
  Manager → Team Leader + Project Manager, Employee → Employee.

Defaults and their rationale are in [`docs/assumptions.md`](docs/assumptions.md). The design is in
[`docs/architecture.md`](docs/architecture.md), and SRS coverage in [`docs/traceability.md`](docs/traceability.md).

## Security

- Argon2 password hashing. Lockout after 5 failed attempts in 15 minutes. Login history for every attempt.
- TOTP two-step verification with recovery codes. It is required for privileged roles; admins can reset it.
- Per-device sessions you can see and revoke (Settings → Security). A password change signs out other devices.
- The mobile API uses 15-minute JWTs with rotating, revocable refresh tokens (`/api/auth/token*`, behind the `mobile-app` flag).
- The audit log is append-only at database level. Each entry records field-level changes, IP, device and request id.
- Files are private and get signed links that expire after 5 minutes, with access re-checked on download. Uploads are
  type/size-checked and can be scanned by ClamAV.

## Workflows

**Tasks**: `Backlog → To do → In progress → In review → Done`, plus `Changes requested`.
- Assignees can move their own tasks forward as far as *In review*.
- Only the project manager or an admin can mark a task *Done* or request changes. A change request needs a note.
- Every transition is written to the activity log and notifies the people involved.
- Assignees can edit only the description, dates, labels and estimate of their tasks.

**Timesheets**: weeks start on Monday and move `Draft → Submitted → Approved / Rejected`.
- Submitted and approved weeks are locked.
- A submission can be recalled until it is reviewed.
- Time entries are validated: you must be a project member, the project must not be closed, dates can't be in the future, and the daily total is capped at 16 hours.

**Attendance and leave**: one check-in/out per day.
- A check-in after 09:30 is marked *late*; a day under 4 hours worked is a *half day*.
- Leave requests are checked against balances (Annual 18, Sick 10, Casual 8, Unpaid) and against overlapping requests.
- Leave is approved by the employee's manager, HR or an admin.

**Leads and pipelines** (`/leads`, `/pipeline`, `/contacts`, `/follow-ups`): every department has its own pipeline
(Settings → Sales).
- Leads get a code such as `FA-L-000123`. They are de-duplicated on normalised phone and email, and can be merged.
- An open lead must have a next action and a follow-up date. Moving it to a lost stage needs a lost reason.
- First contact is due within 30 working minutes (department calendar and holidays apply). A breach alerts the team leader.
- Reassigning someone else's lead without `leads.assign` raises an approval request. Moving a lead to another
  department needs `leads.transfer`.
- Bulk import from CSV/Excel (`/leads/import`) has column mapping, a preview, duplicate handling, an error file and rollback.
- One person is one contact across divisions, with a relationship per division.

**Central Sales** (`/central-sales`): campaigns with spend, cost per lead and CAC; distribution rules (round robin,
lowest workload, fixed) with a dry-run tester; and sales targets.

**Academy** (`/academy`): two independent academies. A lead converts to a student through admission. Courses, batches,
sessions with attendance, assessments, fee instalments, payments, and discounts and refunds through approvals. Completion
issues a certificate PDF that anyone can check at `/verify/{code}`.

**Automation** (Settings → Automation): the twelve SRS §5.12 rules, each with a trigger, conditions and actions. Scheduled
rules run on Celery beat, and every run is logged. Delivery preferences per notification kind are under `/notifications`.

**Approvals** (`/approvals`, Settings → Approvals): a delegation-of-authority matrix by request kind and amount band,
multi-step approvals (manager, department head or a named role), comments, and delegation while away.

**IT projects** (Fynd Tech, feature flag `it-projects`):
- *Quotations* (`/quotations`): lines, discount, GST and a payment plan. Above the approval band a quotation goes to
  `/approvals` before it can be sent. The client accepts or declines it; an accepted quotation starts the project, with
  its billing terms and payment schedule.
- *Contracts* (Contracts tab): development, maintenance or support. Approval, then the client's signature makes it
  active; a maintenance contract sets the project's maintenance period and can carry its own SLA.
- *Project views*: Milestones, Deliverables (submit, then client accepts or rejects), Bugs (severity, status flow,
  linked tasks), Finance (payment schedule, receipts, expenses through approvals, profitability for people who can see
  revenue) and Support.
- *QA gate*: on projects that require QA, a task needs a QA pass before the manager can mark it *Done*. A QA fail
  returns it with a note and can raise a bug.
- *Support* (`/support`, Settings → Support SLAs): tickets with response and resolve clocks in working hours, paused
  while waiting on the client. A breach escalates once. Internal notes stay private. Resolving needs a note; the client's
  CSAT can be recorded afterwards. A ticket can raise a bug in its project.
- *Portfolio* (Projects → Portfolio, and the Department dashboard): health, milestone progress, overdue payments, open
  bugs and margin across IT projects.
- Fynd Tech Academy is separate: its head (`tanvi@`) sees courses and students but no IT project, quotation or ticket.

**Recruitment** (FJC and FAJ, feature flag `recruitment`, `/recruitment`):
- *Candidates*: registered from a lead or directly, with experience, qualifications, skills, preferences and consent.
  The division's document checklist is applied on registration. A recruiter verifies the profile before it goes to an employer.
- *Employers and vacancies*: employers are verified; vacancies have requirements and a match list scored 0–100.
- *Applications*: shortlisted → submitted → interview (with feedback) → offered → joined. Scheduling an interview notifies
  the candidate's owner. Joining creates the placement with day 7/30/90 check-ins and the replacement guarantee.
- *Overseas (FAJ)*: every required document verified (passport valid 6+ months) before the candidate is eligible; the visa
  case records submission, biometrics, the decision and travel before joining.
- *Candidate fees*: separate from employer fees, receipted, with the configurable legal note and acknowledgement; FAJ
  fees are capped (₹30,000 a candidate by default).

**Admissions** (SAC and IEC, feature flag `admissions`, `/admissions`): education students from leads, counselling
sessions, a catalogue of institutions and programmes, applications through offer, acceptance, fee and confirmation
(confirming one withdraws the others), student visas for study abroad and service fees with part payments.

**Document checklists** (Settings → Document checklists): checklists per division and track, with validity rules.
Documents are recorded, verified, rejected or waived; expiring documents warn their owner 30 days ahead.

**Finance** (`/finance`, feature flag `finance`): a double-entry ledger with an Indian SME chart of accounts.
- *Invoices and credit notes*: GST split by place of supply (CGST+SGST in-state, IGST otherwise), per-FY numbers, PDFs,
  cancellation by reversal. *Receipts* settle invoices and record TDS deducted by the customer.
- *Supplier bills* with input GST and TDS go through approval, then post and become payable. *Payments* cover bills,
  expenses (approval above ₹5,000) and transfers between bank, cash and petty cash.
- *Journals* (manual entries need approval for accountants), *budgets* per department and account, *periods* that can
  be closed and re-opened, and *statements*: P&L, balance sheet, trial balance, cash flow, ageing, collections, budget
  versus actual and GSTR-1/3B summaries.
- *Payment links* on invoices and fee instalments, reconciled once through a signed webhook (test mode until Razorpay
  keys are set). Reminders go out 3 days before the due date, on it, then 7, 15 and 30 days after, escalating from day 15.
- *Commissions*: plans per department or unit, partners and referrals; commissions accrue on collections, then are
  approved (posting the expense) and paid.

**HR and payroll** (`/hr`, `/payroll`): employee records with encrypted PAN and bank details, shifts, documents,
probation and confirmation, reviews (draft, shared, acknowledged), separations with a clearance checklist. Salary
structures need approval. Monthly payroll computes loss of pay, PF, ESI, professional tax and TDS, then goes for
approval (posting salaries) and payment. Everyone sees their own payslips and a Form 16 projection.

**KPIs** (`/kpi`): scorecards for the company, a department, unit, team or person by month or quarter, against last
period and targets. Standard KPIs for every division are seeded; the builder adds measured, formula or manual KPIs.
Targets (Central Sales → Targets) can point at any KPI and suggest a figure from the last 90 days.

**Dashboards** (`/dashboard`, `/dashboards`): *My day* for employees and *Department* for department heads. The CEO and
COO dashboards consolidate finance, sales, people, divisions and operations; directors see only the widgets granted to them.

**Reports** (`/reports/centre`): 18 reports with date, department and unit filters, CSV/XLSX/PDF export, and background
generation for large ones.

**Customer portal** (`/portal`, feature flag `client-portal`): staff invite a contact from `/portal-access`. Customers see
their invoices, fees, certificates, application status and requested documents. They can pay online and upload documents.

## Tests and checks

```bash
cd backend && python manage.py test               # 330 tests: API, permission-leak, security, platform, CRM, academy, approvals, automation, IT delivery, sales, support, documents, recruitment, admissions, finance, payments, HR and payroll, KPIs, reports, portal, commissions
cd frontend && pnpm typecheck && pnpm lint && pnpm build
```

## Production notes

- Set `DJANGO_DEBUG=false`, a long random `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS`.
- Serve over HTTPS. When not in debug mode, cookies are `Secure` by default.
- The backend image runs migrations, then starts gunicorn; whitenoise serves static files.
- The frontend builds as a standalone Next.js server. `BACKEND_URL` is read **at build time**, because rewrites are compiled into the build.
