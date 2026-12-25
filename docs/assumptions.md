# Assumptions and configurable defaults

Where the SRS is silent or ambiguous, Trawerse ERP picks a default, makes it configurable where practical, and records it here. Each entry: what was assumed, why, and how to change it.

## Stage 0: platform, organisation and access control

### Organisation structure

| # | Assumption | Why | How to change |
|---|---|---|---|
| A0.1 | **One organisation per installation** (FyndBiz Global). Every organisation-owned table carries `organisation_id`, but the UI does not switch between organisations. | SRS §2 describes one parent organisation. The column keeps a future multi-tenant split cheap. | Add organisations in Django admin; a switcher would be new work. |
| A0.2 | **A ninth department, "HR & Administration" (central),** is seeded in addition to the eight in SRS §2.2. | HR staff need a home department. The SRS lists HR as a module, not a department. | Rename, merge or delete it in Settings → Organisation. |
| A0.3 | The legacy Agency OS departments map as follows: Engineering → Fynd Tech / IT & Software Solutions; Design, Marketing and Client Services → FyndAds Digital Marketing / FyndAds Agency (as teams); People Ops → HR & Administration. | The existing agency work is digital marketing and software delivery. | The data migration only creates the default organisation. The seed applies this mapping. On real data, move people and projects in the UI. |
| A0.4 | **Business units are one level deep.** Teams can sit under a department or a business unit. | SRS §2.2 shows only one sub-level (Agency / Academy). | — |
| A0.5 | The default **financial year starts in April** and the currency is **INR**. Both are stored on `Organisation`. | Indian statutory year. | Settings → Organisation. |

### Roles and scoping

| # | Assumption | Why | How to change |
|---|---|---|---|
| A0.6 | **Scopes are ordered:** own < team < business unit < department < organisation. A grant covers everything narrower. | This matches the SRS §4.3 visibility examples. | Fixed in the engine. Per-role scope is editable. |
| A0.7 | **"Team" scope means:** me + my direct and indirect reports + members of teams I lead (or that the role is anchored to). | SRS doesn't define team membership. Agency OS already used reporting lines, and SRS §2 adds teams. | Set `Team.lead` and `User.manager`. |
| A0.8 | **Roles are anchored.** A role assignment may name a department, business unit and/or team. If it names none, it applies to the person's own department/business unit. | SRS §4.3: a "FyndAds Head" and a "Fynd Tech Head" share one role but see different data. | Person → Access & security → Edit roles. |
| A0.9 | **Legacy roles map to seeded roles:** Admin → Administrator; HR → HR Executive; Manager → Team Leader + Project Manager; Employee → Employee (Developer for engineers in the demo seed). Migration `rbac.0002` applies the mapping and keeps it reversible. | Existing users keep exactly what they could do before. | Edit roles per person afterwards. |
| A0.10 | **People directory:** every role can see the names, titles and departments of everyone (`people.view = all`). Sensitive fields (cost, salary, bank, identity) are separate field permissions. | Agency OS already had an organisation-wide directory, and collaboration needs it. | Lower `people.view` in the role editor. |
| A0.11 | **Self-service is always on:** everyone may view their own attendance, leave and timesheets, whatever their role grants. | Employees must see their own records (SRS §4.3). | Not configurable (by design). |
| A0.12 | **Privilege-escalation guard:** you can grant a role, edit a role's permissions or edit a person only within your own access. Own-scope grants on ordinary modules are exempt, so HR can create employees. Nobody can change their own roles or edit a role they hold. | Standard RBAC safety. The SRS asks for "authorised administrators". | Not configurable. |
| A0.13 | **Directors / Shareholders** start with organisation and directory view only. Reports and records are shared with them explicitly (role grants or record shares). | SRS: "only explicitly authorised reports". | Edit the Director role or share records. |
| A0.14 | **Privileged roles** (`is_privileged`) are the ones that must use MFA: Administrator, CEO, COO, Director, central heads, department heads, HR and Accounts. | SRS §10.3 says "privileged accounts" without a list. These roles can see sensitive data across people. | Edit roles in Django admin (`is_privileged`); disable enforcement globally with `MFA_REQUIRED_FOR_PRIVILEGED=false`. |
| A0.15 | **Sharing a record never widens module access:** the recipient must already hold `<module>.view` at some scope. A share then adds that one record. | Keeps "no blanket access" (SRS §4.4) and stops sharing from switching modules on. | — |
| A0.16 | **Only editors can share** a record. A share gives "can view" or "can edit" and may expire. Shares can target a person, a team or a department. | Notion-style sharing. | — |
| A0.17 | **Additional department access** (`UserDepartmentAccess`) widens a person's department-scope grants to another department or business unit. It is granted by `rbac.edit` holders, optionally with an expiry. | SRS §4.2 "department visibility" control. | Person → Access & security. |

### Authentication and security

| # | Default | Setting |
|---|---|---|
| A0.18 | Lockout after **5 failed attempts in 15 minutes**, for **15 minutes**. Wrong MFA codes count too. An admin can unlock early. | `LOGIN_LOCKOUT_*` |
| A0.19 | Web sessions end after **8 hours idle** or **7 days** total. | `SESSION_IDLE_MINUTES`, `SESSION_MAX_AGE_SECONDS` |
| A0.20 | Mobile: **15-minute access tokens** and **30-day rotating refresh tokens**. Each device is a revocable session. Mobile sign-in is behind the `mobile-app` feature flag. | `JWT_*`, feature flag |
| A0.21 | MFA is **TOTP** (RFC 6238, any authenticator app) plus **10 single-use recovery codes**. SMS/email OTP is not offered (SIM-swap risk, and no confirmed provider). | — |
| A0.22 | Changing your password signs out every other session. Resetting someone's MFA signs them out everywhere. | — |
| A0.23 | Passwords are hashed with **Argon2id**. Older PBKDF2 hashes upgrade on next sign-in. | `PASSWORD_HASHERS` |
| A0.24 | Login history is kept for **365 days**; revoked session rows for 90 days (nightly pruning task). | `prune_security_events` |

### Audit, files, custom fields, flags

| # | Assumption | How to change |
|---|---|---|
| A0.25 | The **audit log is append-only at database level** (trigger). The only bypass is `apps.core.audit.allow_purge()`, used by the demo reset and future retention jobs. | — |
| A0.26 | Audit entries for department-owned records carry `department_id`. **Department-scoped audit viewers** see entries for their departments plus actions by their team. | Role editor → Audit log. |
| A0.27 | Uploads: **25 MB max**, an allow-list of office/image/archive types, and a magic-byte check against the extension. Executables are refused. | `UPLOAD_MAX_MB`, `UPLOAD_ALLOWED_EXTENSIONS` |
| A0.28 | **Virus scanning is optional** (ClamAV via `CLAMAV_HOST`). Without a scanner, files are marked "not scanned" and downloadable. Set `UPLOAD_SCAN_REQUIRED=true` to block downloads until a file is scanned clean. | env |
| A0.29 | **Download links expire after 5 minutes.** By default they stream through the API, which re-checks access, so private buckets never need to be reachable from browsers. | `FILE_URL_TTL_SECONDS`, `S3_PRESIGNED_DOWNLOADS` |
| A0.30 | Custom fields are stored in a JSON column (`custom_data`) and validated against definitions. Deleting a definition **archives** it, and existing values are kept. A field's key and record type are fixed once created. | Settings → Custom fields |
| A0.31 | Feature flags for every later-stage module ship **off**. A flag can be turned on for everyone, or for chosen departments, business units or people. | Settings → Features |
| A0.32 | **Optimistic concurrency** applies to clients and projects now (`version` field, 409 on conflict). New modules adopt it through `AuditedModel`. Older clients that send no version are not blocked. | — |
| A0.33 | Global search uses Postgres trigram similarity plus substring match, up to 5 results per type (8 for tasks). Results are always filtered by the same scoping as the lists. | — |
| A0.34 | Product name in the UI: **Trawerse ERP**. The repository, database and demo emails (`@agencyos.dev`) keep their Agency OS names so existing environments keep working. | — |

## Stage 1: CRM, Central Sales, Academy, automation and approvals

### Leads, contacts and pipelines

| # | Assumption | Why | How to change |
|---|---|---|---|
| A1.1 | **Leads act as deals.** A lead moves through its department's pipeline until a won or lost stage. Won leads record `converted_at` and, when converted from another lead, `won_from`. No separate Deal or Quotation model exists yet. | The SRS pipelines run from enquiry to closure on one record. A second record would duplicate every stage. | Quotations and contracts arrive with Finance (Stage 4). |
| A1.2 | **Contacts are shared across divisions.** One person is one `Contact`, matched on normalised phone (E.164, default +91) or lower-cased email. Each division's relationship is a `ContactRelationship` row, and each division's leads, students and access stay separate. | SRS §5.4: "one person, many divisions, no duplicates". | — |
| A1.3 | **Lead codes** are `{department prefix}-L-{000123}`, numbered per department by `core.NumberSequence`. Codes are never reused, even after a delete. | SRS §5.1 example `FA-L-000123`. | Department prefix in Settings → Organisation. |
| A1.4 | **`clients.Client` serves as the business account.** Leads and contacts link to it, and the existing `/clients` screens stay. | Avoids migrating live client and project data into a new table. | — |
| A1.5 | **Every open lead must have a next action and a follow-up date.** Saving without them is refused. Won and lost leads are exempt. | SRS §5.3 rule. | Not configurable (by design). |
| A1.6 | **First-contact SLA: 30 working minutes.** The default working week is Mon–Sat 09:30–18:30 IST, Sunday off. Department holidays (`orgs.Holiday`) and organisation-wide holidays pause the clock. | SRS §5.3 states 30 minutes without defining working time. | `Department.settings.first_contact_minutes` and `working_hours`; holidays in Settings → Organisation. |
| A1.7 | **Moving to a lost stage needs a lost reason** from the controlled list. Moving to a won stage marks the lead converted. A stage that is in use is archived instead of deleted. | Keeps history and reports intact. | Settings → Sales. |
| A1.8 | **A lead's creator keeps read-only access after a transfer** to another department. Editing passes to the new owner. | The creator needs to follow the outcome without being able to change it. | — |
| A1.9 | **Creating a lead in another department needs an ALL-scope `leads.transfer` grant.** This is the Central Sales role. Reassignment inside a department needs `leads.assign`. Reassigning someone else's lead without that grant creates a `LEAD_REASSIGNMENT` approval request instead. | SRS §5.10: Central Sales supports divisions without taking ownership unless authorised. | Role editor. |
| A1.10 | **Imports:** at most **10,000 rows** per file. Duplicates are skipped, updated or created, as chosen in the wizard. A completed import can be rolled back, which soft-deletes the leads it created. | Keeps imports inside one background job. | `crm/imports.py` `MAX_ROWS`. |
| A1.11 | **WhatsApp, SMS and email activities are recorded, not sent.** | No messaging provider is confirmed yet. | Stage 5 integrations. |
| A1.12 | **`Lead.score` exists, but no scoring rules run yet.** Web capture forms are deferred too. | Scoring rules need real conversion data to tune. | Later stage. |

### Central Sales

| # | Assumption | How to change |
|---|---|---|
| A1.13 | Distribution rules run **in position order; the first match wins**. Methods are round robin (default), lowest open-lead workload, or fixed. "Only present" skips people who haven't checked in or who are on leave. Leads matching no rule stay with their creator. | Central Sales → Lead distribution; the **Test** button dry-runs a lead. |
| A1.14 | Cost per lead = campaign spend ÷ leads. CAC = spend ÷ won leads. Both are blank when spend is zero. | — |

### Academy

| # | Assumption | How to change |
|---|---|---|
| A1.15 | Each academy is anchored to one `BusinessUnit` of kind ACADEMY. Academy staff get BU-scoped grants, so the FyndAds Academy and Fynd Tech Academy teams see only their own students, courses and fees. | Role anchoring in Person → Access & security. |
| A1.16 | **Discounts and refunds always go through approvals.** Payments are recorded directly. | Settings → Approvals. |
| A1.17 | A **certificate** is issued only for a completed enrolment, with a random verification code. Anyone can check `/verify/{code}` without signing in. The page fetches from the Next server, so the anonymous throttle (`THROTTLE_ANON`, 60/min) is shared by every visitor behind that server. | Raise `THROTTLE_ANON` or call the API directly. |
| A1.18 | Attendance marks are Present, Late, Absent and Excused. Late and Excused count towards the attendance percentage; Absent does not. | — |

### Automation and approvals

| # | Assumption | How to change |
|---|---|---|
| A1.19 | Twelve **system automation rules** are seeded, one per SRS §5.12 trigger. They can be edited and switched off, but not deleted. Scheduled triggers (SLA, follow-up due and overdue, payment overdue, project deadline) run on Celery beat. | Settings → Automation. |
| A1.20 | The **default delegation-of-authority matrix** (INR) is shown below. Approver types are the requester's manager, the department head, or a named role. | Settings → Approvals. |
| A1.21 | A delegation lets the delegate decide the delegator's approvals during its date range, optionally for chosen request kinds only. The action records who decided on whose behalf. | Settings → Approvals → Delegation. |
| A1.22 | **Leave keeps its existing approval flow** and notifies through the automation engine. Timesheet approval stays on RBAC (SRS §9.5 deferred). | — |
| A1.23 | Demo users with privileged roles must set up MFA on first sign-in, like real ones. Turn this off for local demos with `MFA_REQUIRED_FOR_PRIVILEGED=false`. | env |

Default matrix (A1.20):

| Kind | Amount band | Steps |
|---|---|---|
| Lead reassignment | any | Manager |
| Discount | ≤ ₹5,000 · ₹5,000–25,000 · > ₹25,000 | Manager · + Dept head · + COO |
| Refund | any | Dept head → Finance head |
| Expense | ≤ ₹10,000 · > ₹10,000 | Manager · + Dept head → Finance head |
| Purchase | ≤ ₹50,000 · > ₹50,000 | Dept head · + Finance head → CEO |
| Quotation / Contract | any | Dept head / Dept head → COO |
| Salary change | any | Dept head → HR → CEO |
| Financial adjustment | any | Finance head → CEO |
| Leave | any | Manager |

## Stage 2 — Fynd Tech, Fynd Tech Academy, IT projects

### Separation and access

| # | Assumption | How to change |
|---|---|---|
| A2.1 | **Fynd Tech Academy gets its own head** (demo: Tanvi Shah, business-unit head anchored on FTAC). Academy staff have no `projects.*`, `sales.*` or `support.*` grants, so IT projects, quotations and tickets return 404 for them; the Fynd Tech department head sees both units. | Roles & permissions. |
| A2.2 | **Project money is one sensitive field**, `projects.revenue`: contract value, hourly rate, milestone amounts, the payment schedule, receipts and profitability. Department heads edit it; finance and accounts view it organisation-wide; PMs and developers don't see it. Developers can still claim expenses. | Roles & permissions → field access. |
| A2.3 | Per-person **labour cost** on the profitability view needs `people.hourly_cost` as well; without it hours show but rates don't. | Same. |
| A2.4 | The IT delivery screens (milestones, deliverables, bugs, finance, support, quotations, portfolio) sit behind the existing `it-projects` feature flag, which the demo seed switches on. | Settings → Features. |

### Quotations and contracts

| # | Assumption | How to change |
|---|---|---|
| A2.5 | Quotations are numbered **`{DEPT}-Q-{FY}-0001`** per department and financial year; contracts `{DEPT}-C-{FY}-0001`. A revision keeps the base number with `/R2`, `/R3`…, and cancels the one it replaces. | `sales/services.py`. |
| A2.6 | Prices exclude GST. **GST is one rate on the taxable value** (subtotal − discount), default 18%, SAC 998314. CGST/SGST vs IGST split and tax invoices arrive with Finance in Stage 4. | Per quotation. |
| A2.7 | Every quotation is **approved by the department head before it's sent**; contracts by the department head then the COO (A1.20 matrix). A rejection or withdrawal returns it to draft with the comment. | Settings → Approvals. |
| A2.8 | A sent quotation is **valid 30 days** unless a date is set; expired ones are marked by the nightly scheduler. Clients' accept/decline is recorded by staff (no client portal yet). | Per quotation. |
| A2.9 | The **payment plan must total 100%**. Starting a project from an accepted quotation creates the payment schedule: the advance falls due on the start date, milestone and final payments when their milestone completes (or a set date). The project's contract value is the taxable value. | — |
| A2.10 | A signed **maintenance contract sets the project's maintenance period**, and its SLA policy then applies to that project's tickets. | Contract → Edit. |

### Delivery

| # | Assumption | How to change |
|---|---|---|
| A2.11 | Projects started from quotations **require QA**: a task can't move to Done without a QA pass, the tester can't be the assignee (unless they manage the project), and a failed check sends the task back to "changes requested". Rework resets QA. | Project settings → "Tasks need a QA pass". |
| A2.12 | A milestone that **needs client approval** can only be completed once all its deliverables are approved by the client, recorded by the PM with the client's name and an optional 1–5 rating. | Per milestone. |
| A2.13 | Bugs follow Open → Fixing → Fixed → Closed; a fix is **verified by someone other than the fixer**; reopening or "won't fix" needs a reason; only the PM marks "won't fix". | — |
| A2.14 | Project health is **Off track** if the project is past its due date, two or more milestones are overdue or two or more critical bugs are open; **At risk** with one of either; otherwise **On track**. | `projects/delivery.py::health`. |
| A2.15 | **Revenue** is the contract value (fixed price or retainer) or billable hours × hourly rate (T&M). **Cost** is logged hours × each person's hourly cost plus approved project expenses. Margin is revenue − cost to date. | — |
| A2.16 | Project expense claims go through the **Expense** approval kind (manager, then department head and finance above ₹10,000). | Settings → Approvals. |

### Support

| # | Assumption | How to change |
|---|---|---|
| A2.17 | Ticket numbers are **`{DEPT}-TKT-000001`**. Priorities P1–P4. Two policies are seeded: **Standard support** (default, working hours: P1 1h/8h, P2 4h/18h, P3 9h/45h, P4 18h/90h) and **Premium AMC** (24×7). Policy choice: the active support/maintenance contract's policy, else the department default, else the organisation default. | Settings → Support SLAs. |
| A2.18 | The response clock stops at the **first public reply**; internal notes don't count. "Waiting on client" **pauses** the resolution clock and gives the time back on resume. | — |
| A2.19 | A missed target **escalates once** (per clock) to the department head, PM and assignee; resolved tickets **auto-close after 3 days** (`ticket_auto_close_days`). | Automation rules; department settings. |
| A2.20 | New tickets are assigned to the **project manager** unless someone else is chosen; assignees must be on the project. Clients don't log in yet; staff raise tickets for them. | — |

### Platform

| # | Assumption | How to change |
|---|---|---|
| A2.21 | Money-recording endpoints (fee payments, project receipts) accept an **`Idempotency-Key`** header; a repeat within 48 hours replays the first response instead of recording twice. Keys are pruned every 6 hours. | `core/idempotency.py`. |
| A2.22 | The approvals engine now allows **several handlers per request kind**, chosen by the subject's model (EXPENSE serves both general and project expenses). Withdrawing a request runs the rejection handlers so the subject returns to draft. | — |

## Stage 3 — Job Consultancy, Abroad Jobs, Study Abroad, India Education

### Divisions and access

| # | Assumption | How to change |
|---|---|---|
| A3.1 | **Recruitment** serves FJC (domestic) and FAJ (overseas); **admissions** serves SAC (study abroad) and IEC (India). The track follows the department: `recruitment.abroad_departments` (default `FAJ`) and `admissions.abroad_departments` (default `SAC`). | System settings. |
| A3.2 | Records are scoped to their division like leads: recruiters and counsellors see their own and shared records, heads see the division, the COO sees all. Engineers, academy staff and other divisions get 404 on recruitment and admissions records. | Roles & permissions. |
| A3.3 | The **catalogue** (employers, vacancies, institutions, programmes, job categories, skills) is visible to everyone in the division, not just its owner, so any recruiter can shortlist against any open vacancy. | Roles & permissions. |
| A3.4 | The screens sit behind the `recruitment` and `admissions` feature flags and the `view_recruitment` / `view_admissions` capabilities; the demo seed switches both flags on. | Settings → Features. |

### Candidates, vacancies and placements

| # | Assumption | How to change |
|---|---|---|
| A3.5 | A candidate or student is a **profile on a `crm.Contact`**, so one person is never duplicated across divisions. Candidate consent (to share the CV with employers) is recorded with time and user. | — |
| A3.6 | A lead converts by **department**: FJC/FAJ leads become candidates, SAC/IEC leads become education students. The lead stays as it is; the new profile links back to it. | — |
| A3.7 | **Matching** scores 0–100 from weighted fits: experience 4, qualification 3, location 2, category 2, salary 1, plus each vacancy requirement's own weight. Near misses earn part credit (one qualification level short, willing to relocate, salary up to 15% over). Missing a mandatory criterion makes the candidate ineligible, and ineligible candidates rank below eligible ones. | `recruitment.match_weights`; per requirement. |
| A3.8 | Application stages run Shortlisted → Submitted → Interview → Offered → Joined, with Rejected/Withdrawn from any open stage. A vacancy is **filled** when its openings are all joined; the candidate's other open applications stay open. | — |
| A3.9 | Each joining creates **check-ins on days 7, 30 and 90** and, if the employer gives one, a replacement-guarantee date. A candidate leaving inside the guarantee is flagged for replacement. | `recruitment.check_in_days`; employer's replacement days. |
| A3.10 | Interview feedback takes written strengths, a recommendation (Strong yes … Strong no) and an optional 1–5 rating, from the panel or the employer. | — |

### Fees

| # | Assumption | How to change |
|---|---|---|
| A3.11 | **Candidate fees are recorded separately** from employer fees, each with a receipt (`{DEPT}/RF/{FY}/0001`). The legal note (Emigration Act, 1983 for overseas) is copied onto each fee, and the candidate must acknowledge it first. **Not legal advice:** confirm the limits with counsel. | `recruitment.fee_policy` (`legal_note`, `require_acknowledgement`). |
| A3.12 | FAJ may charge one candidate **at most ₹30,000 in total** across all fees; FJC has no cap. Waived and refunded fees don't count. | `recruitment.fee_policy.caps`. |
| A3.13 | Student service fees allow part payments with receipts `{DEPT}/SF/{FY}/0001`. Payment endpoints honour `Idempotency-Key`. Fees post to the ledger in Stage 4. | — |

### Documents and visas (Part C.23)

| # | Assumption | How to change |
|---|---|---|
| A3.14 | Four **recommended checklists** are loaded by the seed (domestic candidate, overseas candidate, study abroad, India admission). A checklist applies to every new candidate or student of its division and track; a country checklist adds its documents when a student applies to that country. | Settings → Document checklists. |
| A3.15 | A document is Pending → Received → Verified (or Rejected / Waived); it can't be verified if it expires before its required validity (passport: 6 months for overseas). The **expiry sweep** marks expired documents and warns the owner 30 days ahead. | Checklist item; automation rule `days_before`. |
| A3.16 | An overseas candidate is **eligible** only when every required document is verified; marking them not eligible needs a reason. A profile goes to an employer only once it is verified and the candidate has consented; overseas, it also needs the eligibility check and a verified demand letter on the vacancy. An overseas candidate can't join until the destination visa is approved and travel is recorded. | — |
| A3.17 | Visa cases run Preparing → Submitted → Biometrics / interview → Under review → Approved or Refused (or Withdrawn). Travel is recorded on an approved case. A refusal doesn't close the application, so a new case can be opened. | — |

### Admissions

| # | Assumption | How to change |
|---|---|---|
| A3.18 | Admission applications run Shortlisted → Submitted → Conditional / unconditional offer → Accepted → Fee paid → Confirmed (or Rejected, Withdrawn, Deferred). **Confirming one admission withdraws the student's other open applications.** Abroad confirmation needs the approved student visa; marking an abroad student joined needs the recorded travel. | — |
| A3.19 | Partner institutions carry a commission %, visible only with the `admissions.fees` field permission. Commission invoicing is Stage 4. | Roles & permissions → field access. |

### Automation

| # | Assumption | How to change |
|---|---|---|
| A3.20 | Seeded rules: interview scheduled → candidate owner; document expiring → record owner; visa decided → owner and department head; candidate joined → accounts and department head; admission confirmed → owner and department head. As before, **the person who acted isn't notified**. | Settings → Automation. |
| A3.21 | The per-candidate application list includes each application's interviews (the vacancy-wide list doesn't, to stay fast). | — |

## Stage 4 — HR and payroll, Finance, portals and payments, dashboards, KPIs and reports

### Finance and GST (Part C.12, C.14, C.15)

| # | Assumption | How to change |
|---|---|---|
| A4.1 | **One double-entry ledger** for the whole organisation. Every invoice, receipt, bill, payment, fee, payroll run and commission posts a balanced journal entry tagged with department, business unit and source record. Posted entries and lines are locked by a database trigger; they can only be corrected by a reversal. | — |
| A4.2 | **GST follows the place of supply.** When it matches the organisation's state code, tax splits into CGST and SGST; otherwise it is IGST. The place of supply defaults from the client's GSTIN or state. Prices exclude GST. | Client form → GSTIN/state; invoice → place of supply. |
| A4.3 | **GSTR-1 and GSTR-3B are summaries**, not filed returns. e-invoice (IRN/QR) and e-way bills are not generated; invoices carry everything those need. | Deferred to the integrations stage. |
| A4.4 | Number series run per financial year (April–March): `INV/2026-27/00001`, `CN/…`, `RCT/…`, `PV/…`, `JV/2026-27/000001`. A cancelled document keeps its number and posts a reversal. | — |
| A4.5 | **Closing a period** (a month) stops posting into it. Approvals that land in a closed month book into today instead. Re-opening a period needs finance approval rights and is logged. | `/finance/periods`. |
| A4.6 | Supplier bills always need approval. Expense vouchers above **₹5,000** need approval (`finance.expense_approval_above`). Manual journals by accountants need approval. Nobody approves their own. | System settings. |
| A4.7 | TDS on suppliers is deducted at the supplier's section and rate on the taxable value. TDS deducted by customers on receipts is booked as TDS receivable. | Supplier record. |
| A4.8 | The chart of accounts is seeded with Indian SME defaults (bank, cash, petty cash, GST input/output, TDS, salary payable, PF/ESI/PT payable, commission payable). Accounts in use can be switched off but not deleted. | `/finance/accounts`. |

### Payroll (Part C.13)

| # | Assumption | How to change |
|---|---|---|
| A4.9 | **Loss of pay** counts approved unpaid leave (half-day leave counts 0.5) and days marked absent without leave. A half-day attendance mark counts 0.5. Days before joining or after the last working day also count. Pay is pro-rated over calendar days. | — |
| A4.10 | **PF** is 12% of earned basic, capped at a ₹15,000 wage ceiling, for both employee and employer. Admin and EDLI charges aren't computed. **ESI** applies when the full monthly gross is ₹21,000 or less: 0.75% employee, 3.25% employer. | `hr/payroll.py` constants. |
| A4.11 | **Professional tax** has slabs for Kerala and Tamil Nadu (half-yearly, charged monthly) and Karnataka and Maharashtra (monthly, with Maharashtra's February top-up). Other states get no PT. | Add slabs in `hr/payroll.py`. |
| A4.12 | **TDS on salary** is the year's tax on the projected annual salary, divided by twelve. The new regime uses Budget 2025 slabs, a ₹75,000 standard deduction, the 87A rebate up to ₹12 lakh with marginal relief, and 4% cess. The old regime only allows employee PF under 80C. Other declarations (HRA exemption, 80D, …) aren't collected. A salary structure can fix a monthly TDS figure instead. | Salary structure → monthly TDS. |
| A4.13 | Form 16 is a **Part B style projection** from approved payslips; the TRACES certificate remains the legal document. | — |
| A4.14 | Payroll runs are company-wide, one per month, never for a future month. A run is computed, submitted, approved (posting salary expense and payables), then paid from a bank account. People without an approved salary or with no paid days are left out and listed. | — |
| A4.15 | Salary structures need approval and take effect from their date; nobody sets their own salary. PAN and bank account numbers are encrypted at rest and shown as the last four digits only. | Roles → field access. |

### Attendance devices

| # | Assumption | How to change |
|---|---|---|
| A4.26 | **Biometric machines** (eSSL/ZKTeco) push punches to `/iclock/`. First punch is check-in, last is check-out. The protocol has no authentication, so machines need HR approval and can be tied to an internet address. Fingerprints and photos are never stored. See [`BIOMETRIC.md`](BIOMETRIC.md). | Settings → Attendance devices; `integrations.biometric` flag. |

### Payments, reminders, portal and commissions (Part C.20–C.22, C.24)

| # | Assumption | How to change |
|---|---|---|
| A4.16 | **Payment links run in test mode** until Razorpay keys are set and the `integrations.razorpay` flag is on. Test mode has a local pay page that sends the same signed webhook a real payment would. Links last 15 days. Webhook events are deduplicated, so a payment is reconciled once. | `RAZORPAY_*` environment variables + feature flag. |
| A4.17 | **Reminders** go out 3 days before the due date, on the due date, then 7, 15 and 30 days after (`REMINDER_DAYS`). Each step is sent once per invoice or instalment and carries the pay link. From day 15 (`REMINDER_ESCALATE_FROM`) the owner and department head are also told. | Environment variables. |
| A4.18 | The **customer portal** is for an existing CRM contact, invited by staff who can edit their record. It uses its own token (12 hours), never the staff session. 5 failed sign-ins lock it for 15 minutes. It shows invoices (not drafts), fees, certificates, application status and requested documents. Internal notes, ID numbers and verification notes never appear. | `/portal-access`; `client-portal` flag. |
| A4.19 | A portal upload attaches the file to the requested document and marks it received. Staff still verify it. | — |
| A4.20 | **Commissions** accrue on money collected, not on invoices. The base is receipt amount plus TDS (GST included) for invoices, and the fee paid for academy fees. The earner is the client's account manager (else the contact owner) or the enrolment owner. The most specific plan wins: unit, then department, then company. | Commission plans. |
| A4.21 | **One referring partner per contact.** Partners earn at their own rate on that contact's collections. A referral can't be removed once its commissions are approved. Approval posts the expense and payable; paying clears it. | `/finance/commissions`. |

### Dashboards, KPIs and reports (SRS §7, §8, §5.11)

| # | Assumption | How to change |
|---|---|---|
| A4.22 | The CEO and COO dashboards need company-wide dashboard access. Finance widgets also need company-wide finance access. Directors without it see only the widgets granted to them by a role administrator. | `/dashboards?b=access`. |
| A4.23 | Company lead totals count **each person once** across divisions (by CRM contact); department rows count per department. | — |
| A4.24 | KPIs are **measured, formula or manual**. Formulas use other KPI keys with arithmetic only (sandboxed); division by zero gives no value. A target's suggested figure is the last 90 days scaled to a month; a target can be marked as a baseline during the first 30 days. | `/kpi`. |
| A4.25 | Reports show only rows the viewer could see in the underlying lists. Previews show up to 1,000 rows. Direct export works up to 2,000 rows; bigger exports run in the background, at most five at a time per person. | — |
