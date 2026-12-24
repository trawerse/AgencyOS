# Requirements traceability matrix

Every SRS line item (`docs/FyndBiz_360_SRS.md`) and every Part C item from the build brief, mapped to a stage, the
models, endpoints and screens that satisfy it, and its status.

**Status:** ✅ done · ◐ partly done (the note says what remains) · ☐ planned
**Endpoints** are relative to `/api/`. **Screens** are web routes; 📱 marks a mobile screen (Stage 5).

## 1. Project objective (SRS §1)

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 1.1 | Centralised lead management | 1 | `crm.Lead` | `crm/leads` | `/leads`, `/leads/{id}` | ✅ |
| 1.2 | Department-wise sales pipelines | 1 | `crm.Pipeline`, `PipelineStage` | `crm/pipelines`, `crm/stages`, `crm/leads/board` | `/pipeline`, `/settings/sales` | ✅ leads act as deals (no separate Deal model yet) |
| 1.3 | Customer and student management | 1 | `crm.Contact`, `ContactRelationship`, `clients.Client` (account), `academy.Student` | `crm/contacts`, `clients`, `academy/students` | `/contacts`, `/clients`, `/academy` | ✅ |
| 1.4 | Candidate and employer management | 3 | `recruitment.Candidate`, `Employer`; `admissions.Applicant` (education students) | `recruitment/*`, `admissions/*` | `/recruitment`, `/admissions` | ✅ |
| 1.5 | Academy and course management | 1 | `academy.*` | `academy/*` | `/academy`, `/academy/students/{id}`, `/academy/batches/{id}` | ✅ |
| 1.6 | IT project management | 2 | `projects.*` | `projects`, `tasks`, `milestones`, … | `/projects` | ◐ projects/tasks exist; IT extensions in Stage 2 |
| 1.7 | Employee and HR management | 0/4 | `accounts.User`, `hr.EmployeeProfile`, `Shift`, `SalaryStructure`, `PayrollRun`, `Payslip`, `Review`, `Separation`, `EmployeeDocument` | `hr/*`, `payroll/*` | `/hr`, `/payroll` | ✅ |
| 1.8 | Finance and accounts management | 4 | `finance.*` (double-entry ledger) | `finance/*` | `/finance/*` | ✅ |
| 1.9 | Task and follow-up automation | 1 | `automation.AutomationRule`, `AutomationRun`, `crm.Activity` (follow-ups) | `automation/rules`, `crm/planner`, `crm/activities` | `/settings/automation`, `/follow-ups` | ✅ |
| 1.10 | Department-wise KPI tracking | 4 | `kpi.KPIDefinition`, `KPIEntry`, `marketing.SalesTarget.kpi` | `kpi/scorecard`, `kpi/definitions`, `kpi/entries` | `/kpi` | ✅ |
| 1.11 | CEO and COO dashboards | 4 | `reports.DashboardGrant` | `dashboards/company`, `dashboards/operations`, `dashboards/grants` | `/dashboards` | ✅ |
| 1.12 | Real-time reports and analytics | 4 | `reports.ReportJob` | `analytics/reports[/<key>]`, `analytics/jobs` | `/reports/centre` | ✅ 18 reports |
| 1.13 | Multiple departments, teams, employees, BUs and management levels | 0 | `orgs.*`, `rbac.Role.level` | `departments`, `business-units`, `teams` | `/settings/organisation` | ✅ |
| 1.14 | All information accessible according to permissions | 0 | `rbac.*` | every endpoint | — | ✅ |

## 2. Organisational structure (SRS §2)

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 2.1 | FyndBiz Global as parent organisation | 0 | `orgs.Organisation` | `organisation`, `organisation/tree` | `/settings/organisation` | ✅ |
| 2.2 | Management levels: CEO, COO, Directors/Shareholders, Central Dept Heads, Dept Heads, Team Leaders, Employees | 0 | `rbac.Role.level` | `roles` | `/settings/roles` | ✅ |
| 2.3 | Dept 1 FyndAds Digital Marketing with Agency and Academy BUs | 0 | `orgs.Department`, `BusinessUnit` (seed) | `departments`, `business-units` | `/settings/organisation` | ✅ |
| 2.4 | Dept 2 Fynd Tech with IT & Software Solutions and Fynd Tech Academy BUs | 0 | same | same | same | ✅ |
| 2.5 | Depts 3–8: Job Consultancy, Abroad Job Consultancy, Study Abroad, India Education, Central Sales & Marketing, Finance & Accounts | 0 | same | same | same | ✅ |
| 2.6 | Academies report under their parent departments | 0 | `BusinessUnit.department`, `kind=ACADEMY` | — | org tree | ✅ |
| 2.7 | Academies have independent employees, students, courses, batches, fees, KPIs and reports | 0/1/4 | `academy.Academy` → `BusinessUnit`; every academy record carries `business_unit`; academy KPIs on the unit | `academy/*`, `kpi/scorecard?level=business_unit` | `/academy`, `/kpi` | ✅ |

## 3. Platforms (SRS §3)

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 3.1 | Web app on desktops, laptops, tablets, modern browsers | 0 | — | — | all routes responsive | ✅ |
| 3.2 | Android/iOS app (shared cross-platform) | 5 | — | same API | 📱 `mobile/` (Expo) | ☐ |
| 3.3 | Mobile: secure login | 0/5 | `accounts.UserSession` | `auth/token`, `auth/token/refresh` | 📱 login | ◐ JWT API done; app in Stage 5 |
| 3.4 | Mobile: employee dashboard | 5 | — | `dashboard` | 📱 home | ☐ |
| 3.5 | Mobile: lead creation and assignment | 5 | `crm.Lead` | `leads` | 📱 leads | ☐ |
| 3.6 | Mobile: call and meeting records | 5 | `crm.Activity` | `activities` | 📱 log activity | ☐ |
| 3.7 | Mobile: follow-up reminders | 5 | `crm.FollowUp` | `followups` + push | 📱 today | ☐ |
| 3.8 | Mobile: task management | 5 | `projects.Task`, `core.Task` | `tasks` | 📱 tasks | ☐ |
| 3.9 | Mobile: attendance and leave requests | 5 | `attendance.*` | `attendance`, `leave` | 📱 attendance | ☐ |
| 3.10 | Mobile: student and candidate records per permissions | 5 | `academy.Student`, `recruitment.Candidate` | scoped lists | 📱 records | ☐ |
| 3.11 | Mobile: payment status updates | 5 | `finance.Receipt`, `academy.FeeInstallment` | `payments` | 📱 payments | ☐ |
| 3.12 | Mobile: notifications | 5 | `core.Notification`, `core.PushDevice` | `notifications`, `devices` | 📱 inbox | ☐ |
| 3.13 | Mobile: daily activity reports | 5 | `crm.Activity` | `reports/daily-activity` | 📱 report | ☐ |
| 3.14 | Mobile: management dashboards by access level | 5 | — | `dashboard?view=…` | 📱 dashboards | ☐ |
| 3.15 | One central backend and database for all platforms | 0 | — | — | — | ✅ |
| 3.16 | Safe offline sync when connectivity returns | 5 | `core.IdempotencyKey`, `version` fields | `sync/*` | 📱 offline queue | ◐ `version` concurrency done; queue in Stage 5 |

## 4. Roles and permissions (SRS §4)

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 4.1 | RBAC with data-level restrictions | 0 | `rbac.*`, `ScopeSpec` | all | — | ✅ |
| 4.2 | Roles: CEO, COO, Director/Shareholder, Central Sales Head, Finance Head, Department Head, Team Leader, Sales Executive, Counsellor, Recruitment Executive, Trainer, Project Manager, Developer, HR Executive, Accounts Executive, Employee | 0 | `rbac.Role` (seeded) | `roles` | `/settings/roles` | ✅ |
| 4.3 | Admins can create new roles | 0 | `rbac.Role` | `POST roles` | `/settings/roles` | ✅ |
| 4.4 | View, create, edit and delete access | 0 | `rbac.Permission`, `RolePermission` | `roles/{id}`, `roles/{id}/grants` | role editor | ✅ |
| 4.5 | Export, approve and assign access | 0 | same | same | same | ✅ |
| 4.6 | Financial visibility | 0 | `rbac.FieldPermission` (financial fields) | same | role editor → Fields | ✅ |
| 4.7 | Report visibility | 0 | `reports.view` grant | same | same | ✅ |
| 4.8 | Department visibility | 0 | `org.view` + scopes, `UserDepartmentAccess` | `users/{id}/department-access` | person page → Access | ✅ |
| 4.9 | Employee visibility | 0 | `people.view` scope | — | — | ✅ |
| 4.10 | Data transfer permissions | 0 | `*.transfer` actions | — | role editor | ◐ permission exists; bulk transfer tool ships with leads in Stage 1 |
| 4.11 | Module-, record- and field-level permissions | 0 | `RolePermission`, `ScopeSpec`, `RecordShare`, `FieldPermission` | — | — | ✅ |
| 4.12 | CEO sees all authorised company data | 0 | seed grants `all` | — | — | ✅ |
| 4.13 | COO sees operational data across departments | 0 | seed grants `all` on operational modules | — | — | ✅ |
| 4.14 | FyndAds Head sees Agency and Academy | 0 | department-scope grant anchored on FyndAds | — | — | ✅ (leak tests) |
| 4.15 | Fynd Tech Head sees IT projects and Fynd Tech Academy | 0 | department-scope grant anchored on Fynd Tech | — | — | ✅ (leak tests) |
| 4.16 | FyndAds Agency team sees agency clients and leads only | 0 | BU-scope grant anchored on Agency | — | — | ✅ (leak tests) |
| 4.17 | FyndAds Academy team sees academy students and courses only | 0/1 | BU-scope grant anchored on `academy.Academy` | `academy/*` | `/academy` | ✅ `academy/tests`, demo user `divya` |
| 4.18 | Fynd Tech Academy team sees academy students and training records only | 0/2 | BU-scope grant anchored on Fynd Tech Academy | `academy/*` | `/academy` | ✅ `projects/tests/test_separation.py`, demo user `tanvi` |
| 4.19 | Finance team sees authorised financial records across divisions | 0/4 | `finance.*` grants `all`; department-scoped accountants | `finance/*` | `/finance` | ✅ `finance/tests/test_finance.py` |
| 4.20 | Employees see their own assigned records | 0 | `own` scope | — | — | ✅ |
| 4.21 | Cross-department collaboration through explicit sharing, without blanket access | 0 | `rbac.RecordShare` | `shares` | Share dialog on records | ✅ |

## 5. Core modules (SRS §5)

### Module 1 — Lead management

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.1.1 | Create leads | 1 | `crm.Lead` | `POST crm/leads` | `/leads` new-lead dialog | ✅ |
| 5.1.2 | Import leads from Excel and CSV with mapping and preview | 1 | `crm.ImportJob` | `crm/imports` (+ `preview`, `run`, `rollback`, `errors.csv`, `template`) | `/leads/import` | ✅ |
| 5.1.3 | Lead source tracking | 1 | `crm.LeadSource`, `Lead.utm_*`, `Lead.campaign` | `crm/sources` | lead form, `/settings/sales` | ✅ |
| 5.1.4 | Duplicate detection (normalised phone/email) and merge | 1 | `Lead.phone_normalised`, `email_normalised` (`crm/normalize.py`) | `crm/leads/duplicates`, `crm/leads/{id}/merge` | duplicate banner on lead form and lead page | ✅ |
| 5.1.5 | Automatic lead IDs per department (e.g. `FA-L-000123`) | 1 | `core.NumberSequence` | — | — | ✅ `{dept prefix}-L-{n:06}` |
| 5.1.6 | Assign and reassign with permission and reason | 1 | `crm.LeadAssignment`; `approvals` kind `LEAD_REASSIGNMENT` | `crm/leads/{id}/assign`, `crm/leads/{id}/transfer` | assign and transfer dialogs | ✅ |
| 5.1.7 | Department and sub-unit selection | 1 | `Lead.department`, `business_unit` | — | lead form | ✅ |
| 5.1.8 | Priority and status | 1 | `Lead.priority`, `status` | — | — | ✅ |
| 5.1.9 | Notes, call records, communication references | 1 | `crm.Activity` (NOTE/CALL/MEETING/EMAIL/WHATSAPP/SMS/TASK) | `crm/leads/{id}/log`, `crm/leads/{id}/timeline` | lead page timeline | ✅ |
| 5.1.10 | Follow-up scheduling and lead history | 1 | `crm.Activity` (scheduled), `LeadStageHistory`, `core.ActivityLog` | `crm/activities`, `crm/leads/{id}/timeline` | lead page, `/follow-ups` | ✅ |
| 5.1.11 | Lost reason tracking (controlled list) and conversion | 1 | `crm.LostReason`, `Lead.converted_at`, `won_from` | `crm/leads/{id}/convert`, `crm/lost-reasons` | lost dialog, `/settings/sales` | ✅ |
| 5.1.12 | Mandatory fields: ID, name, phone, email, source, department, sub-unit, assignee, status, priority, created, last contact, next follow-up, expected revenue, notes, lost reason | 1 | `crm.Lead` | — | — | ✅ |
| 5.1.13 | Lead bin: see and restore deleted leads | 6 | `Lead.deleted_at` | `crm/leads/bin`, `crm/leads/restore` | `/leads/bin` | ✅ merged and erased people are never listed |
| 5.1.14 | Bulk change of stage, source and interest | 6 | — | `crm/leads/bulk` | `/leads` | ✅ |
| 5.1.15 | Filter builder (22 fields, combined conditions, saved in views) | 6 | `crm/filters.py` | `crm/leads?conditions=` | `/leads` Filters | ✅ |
| 5.1.16 | Extra contacts on a lead; visits | 6 | `crm.LeadContact`, `Activity.kind=VISIT` | `crm/leads/{id}/contacts` | lead page | ✅ |
| 5.1.17 | Call report; leads by service; top performers | 6 | `crm.Activity`, `Lead.interest` | `crm/reports/calls`, `dashboards/department` | `/follow-ups` Calls tab, department dashboard | ✅ from calls people log; automatic call tracking is 11.12 |

### Module 2 — Sales and pipelines

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.2.1 | Each department has its own pipeline | 1 | `crm.Pipeline` (dept/BU) | `crm/pipelines` | `/pipeline` | ✅ |
| 5.2.2 | Authorised admins create and edit stages (probability, required fields, won/lost) | 1 | `crm.PipelineStage` | `crm/pipelines/{id}/stages`, `reorder`, `crm/stages` | `/settings/sales` | ✅ stages in use are archived, not deleted |
| 5.2.3 | FyndAds Agency pipeline (13 stages, verbatim) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.4 | FyndAds Academy pipeline (17 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.5 | Fynd Tech IT & Software pipeline (17 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.6 | Fynd Tech Academy pipeline (17 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.7 | Job Consultancy pipeline (14 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.8 | Abroad Job Consultancy pipeline (16 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.9 | Study Abroad pipeline (16 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.10 | India Education pipeline (14 stages) | 1 | seed | — | — | ✅ seeded by `crm/templates.py` |
| 5.2.11 | Kanban (dnd-kit) and table views; stage history with time in stage | 1 | `crm.LeadStageHistory` | `crm/leads/{id}/move`, `crm/leads/board` | `/pipeline` board, `/leads` table | ✅ |

### Module 3 — Follow-ups and activities

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.3.1 | Call and meeting reminders | 1 | `crm.Activity(kind=CALL/MEETING)` + rule `followup.due` | `crm/activities` | `/follow-ups` | ✅ |
| 5.3.2 | Email follow-up and WhatsApp activity records | 1 | `crm.Activity(kind=EMAIL/WHATSAPP/SMS)` | same | timeline | ✅ recorded only; sending is Stage 5 |
| 5.3.3 | Personal and department tasks | 1 | `crm.Activity(kind=TASK, is_personal)`, `projects.Task` | `crm/activities` | `/follow-ups`, `/my-work` | ✅ |
| 5.3.4 | Overdue follow-up alerts | 1 | rule `followup.overdue` + Celery beat | — | notifications | ✅ |
| 5.3.5 | Daily work planning and activity history | 1 | — | `crm/planner?date=` | `/follow-ups`, `/dashboard?view=me` | ✅ |
| 5.3.6 | Follow-up completion reports | 1 | — | `crm/reports/follow-ups` | `/follow-ups` Completion tab | ✅ |
| 5.3.7 | Every active lead has a next action and follow-up date (enforced on save) | 1 | `crm.services` | — | — | ✅ |
| 5.3.8 | First-contact SLA (30 min in working hours, per department, calendar-aware) | 1 | `orgs.Holiday`, `orgs/calendar.py`, `Department.settings` | — | SLA badge on leads | ✅ |

### Module 4 — Customers and contacts

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.4.1 | Customer profiles and contact history | 1 | `crm.Contact` | `crm/contacts`, `crm/contacts/{id}/history` | `/contacts`, `/contacts/{id}` | ✅ |
| 5.4.2 | Business accounts | 1 | `clients.Client` serves as the account (A1.4) | `clients` | `/clients` | ✅ |
| 5.4.3 | Student, candidate and employer profiles | 1/3 | `academy.Student`, `recruitment.Candidate`, `Employer`, `admissions.Applicant` | `academy/students`, `recruitment/candidates`, `recruitment/employers`, `admissions/students` | `/academy/students/{id}`, `/recruitment/candidates/{id}`, `/recruitment/employers`, `/admissions/students/{id}` | ✅ |
| 5.4.4 | Communication history | 1 | `crm.Activity` | `crm/contacts/{id}/history` | `/contacts/{id}` | ✅ |
| 5.4.5 | Previous purchases and services | 1/4 | won leads, academy enrolments, invoices | `crm/contacts/{id}/history` | `/contacts/{id}` | ✅ |
| 5.4.6 | Outstanding balances, feedback, documents | 1/4 | `academy.Enrolment` balance, `finance.Invoice.balance`, `Activity.rating`, `core.Attachment` | — | student page, `/finance/invoices` | ✅ |
| 5.4.7 | One person, many divisions, no duplicates, separate per-division transactions and access | 1 | `crm.Contact` + `crm.ContactRelationship` | `crm/contacts` | `/contacts/{id}` | ✅ |

### Module 5 — Academy management

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.5.1 | Two independent academies | 1 | `academy.Academy` → `BusinessUnit` | `academy/academies` | `/academy` | ✅ |
| 5.5.2 | Courses: categories, descriptions, fees, duration | 1 | `academy.Course`, `CourseCategory`, `CourseModule` | `academy/courses`, `academy/academies/{id}/categories` | `/academy?tab=courses` | ✅ |
| 5.5.3 | Trainer and student management | 1 | `academy.Trainer`, `Student` | `academy/academies/{id}/trainers`, `academy/students` | `/academy` | ✅ |
| 5.5.4 | Student registration and profiles | 1 | `academy.Student`, `Enrolment` | `academy/admissions` | admit dialog, `/academy/students/{id}` | ✅ |
| 5.5.5 | Batch creation and allocation | 1 | `academy.Batch`, `Enrolment.batch` | `academy/batches`, `academy/enrolments/{id}/allocate` | `/academy/batches/{id}` | ✅ |
| 5.5.6 | Attendance and timetable | 1 | `academy.Session`, `StudentAttendance` | `academy/batches/{id}/generate-sessions`, `sessions`, `attendance` | batch page | ✅ list view; calendar view deferred (C.26) |
| 5.5.7 | Assignments, assessments, exam records | 1 | `academy.Assessment`, `AssessmentResult` | `academy/batches/{id}/assessments`, `results` | batch page | ✅ |
| 5.5.8 | Certificates (PDF, verification code/QR) | 1 | `academy.Certificate` | `academy/enrolments/{id}/certificate`, `academy/certificates/{id}/pdf`, `public/certificates/{code}` | `/verify/{code}` (public) | ✅ |
| 5.5.9 | Fee tracking, instalments, refunds | 1 | `academy.FeeInstallment`, `FeePayment`, `Refund` | `academy/enrolments/{id}/pay`, `discount`, `refund`, `schedule` | student page | ✅ discounts and refunds go through approvals |
| 5.5.10 | Performance, placement assistance, alumni | 1 | `Enrolment.final_score`, `academy.Placement` | `academy/placements` | student page | ✅ |
| 5.5.11 | Independent revenue, expense, student and performance reports per academy | 1/4 | `academy.AcademyExpense`; ledger lines carry `business_unit` | `academy/academies/{id}/report`, `finance/reports/pl?business_unit=` | `/academy?tab=report`, `/finance/reports` | ✅ |

### Module 6 — Recruitment

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.6.1 | Candidate registration and profile | 3 | `recruitment.Candidate` (on a `crm.Contact`, optionally from a lead) | `recruitment/candidates`, `…/{id}/consent`, `…/{id}/status` | `/recruitment/candidates`, `/recruitment/candidates/{id}`, lead → "Register as candidate" | ✅ |
| 5.6.2 | Resume, skills, experience, qualifications | 3 | `Skill`, `CandidateExperience`, `CandidateQualification`, `documents.PersonDocument` (CV) | `recruitment/skills`, `candidates/{id}/experiences`, `qualifications`, `approve-resume`, `documents` | candidate page (Profile, Documents tabs) | ✅ |
| 5.6.3 | Location preference and job category | 3 | `Candidate.preferred_locations`, `categories`, `JobCategory` | `recruitment/categories`, `candidates` filters | candidate dialog, list filters | ✅ |
| 5.6.4 | Employer database and vacancies | 3 | `Employer` (verification, replacement guarantee), `Vacancy` (draft → open → filled/closed) | `recruitment/employers`, `…/{id}/verify`, `recruitment/vacancies`, `…/{id}/status` | `/recruitment/employers`, `/recruitment/vacancies`, `/recruitment/vacancies/{id}` | ✅ |
| 5.6.5 | Requirements and scored candidate–vacancy matching | 3 | `VacancyRequirement`, `recruitment/matching.py` | `vacancies/{id}/matches`, `candidates/{id}/matches` | vacancy page "Matches", shortlist dialog with score breakdown | ✅ |
| 5.6.6 | Shortlisting, interviews, feedback | 3 | `Application` (shortlisted → submitted → interview → offered → joined), `Interview`, `InterviewFeedback` | `recruitment/applications`, `…/{id}/stage`, `…/{id}/interviews`, `recruitment/interviews`, `…/{id}/reschedule`, `close`, `feedback` | `/recruitment/interviews`, candidate and vacancy pages | ✅ |
| 5.6.7 | Offer, joining, placement tracking | 3 | `Offer`, `Placement`, `PlacementCheckIn` | `applications/{id}/offer`, `offer/respond`, `join`, `recruitment/placements`, `…/{id}/check_in`, `left` | `/recruitment/placements` | ✅ day 7/30/90 check-ins and replacement guarantee |
| 5.6.8 | Candidate follow-up and employer relationships | 3 | `crm.Activity` on the candidate's contact, `Employer.status`, `PlacementCheckIn` | `crm/activities`, `recruitment/employers` | candidate page, `/recruitment/employers` | ✅ |
| 5.6.9 | Abroad: documents, eligibility, visa process and decision, travel | 3 | `documents.ChecklistTemplate`, `PersonDocument`, `recruitment.VisaCase`, `admissions.StudentVisa`, `Candidate` eligibility | `candidates/{id}/documents`, `documents/apply-checklist`, `eligibility`, `recruitment/visas`, `…/{id}/status`, `travel`, `admissions/visas` | candidate/student Documents and Visa tabs, `/recruitment/visas`, `/admissions/visas`, `/settings/documents` | ✅ |
| 5.6.10 | Registration fees recorded separately with configurable legal note | 3 | `recruitment.RegistrationFee` (legal note, acknowledgement, per-division cap), `SystemSetting` `recruitment.fee_policy` | `candidates/{id}/fees`, `fee-policy`, `recruitment/fees`, `…/{id}/pay`, `fee-status` | candidate Fees tab, `/recruitment/fees` | ✅ separate from finance until Stage 4 posts them |

### Module 7 — IT project management

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.7.1 | Client project creation | 0/2 | `projects.Project` (+ billing type, contract value, hourly rate, QA flag, delivered/maintenance dates) | `projects` | `/projects`, project settings | ✅ also from an accepted quotation (`sales/quotations/{id}/start-project`) |
| 5.7.2 | Quotation and contract details | 2 | `sales.Quotation`, `QuotationLine`, `Contract` | `sales/quotations` (+ submit, send, decide, revise, cancel, pdf, start-project, summary), `sales/contracts` (+ submit, sign, end) | `/quotations`, `/quotations/[id]`, `/contracts/[id]`, lead and client pages | ✅ GST totals, payment plan, approval (dept head; contracts dept head → COO), revisions, expiry, PDF |
| 5.7.3 | Advance payments | 2/4 | `projects.ProjectPayment`, `ProjectReceipt` → `finance.Invoice` | `project-payments` (+ receive, cancel) | project → Finance | ✅ GST invoices raised from the schedule |
| 5.7.4 | Project managers and developer assignment | 0 | `Project.manager`, `members` | — | — | ✅ |
| 5.7.5 | Task allocation, milestones, deadlines | 0/2 | `Task.milestone`, `projects.Milestone` | `milestones` (+ complete, reopen, reorder) | project → Milestones; task panel | ✅ overdue milestones alert the PM and department head |
| 5.7.6 | Development status, testing and QA | 2 | `Task.qa_status`, `qa_by`, `qa_note`; `Project.qa_required` | `tasks/{id}/qa` | task panel → Testing | ✅ QA gate before Done; tester ≠ assignee; failure can log a bug |
| 5.7.7 | Bug tracking and client approval | 2 | `projects.Issue`, `Deliverable` | `issues` (+ move, activity), `deliverables` (+ submit, decide) | project → Bugs, Deliverables | ✅ verify by someone other than the fixer; client decisions with rating |
| 5.7.8 | Delivery, maintenance, support tickets (SLA) | 2 | `support.SupportTicket`, `TicketReply`, `SlaPolicy`; `Contract` (MAINTENANCE/SUPPORT) | `support/tickets` (+ replies, status, assign, priority, rate, raise-bug, summary), `support/sla-policies` | `/support`, `/support/[id]`, project → Support, Settings → Support SLAs | ✅ working-hours or 24×7 clocks, pause while waiting on client, breach escalation, auto-close, CSAT |
| 5.7.9 | Project profitability | 2 | — | `projects/{id}/profitability`, `projects/portfolio` | project → Finance, Projects → Portfolio, department dashboard | ✅ revenue (fixed/T&M/retainer) vs labour + approved expenses; per-person cost only with `people.hourly_cost` |

### Module 8 — HR and employees

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.8.1 | Profiles, IDs, department, team, designation | 0 | `accounts.User` (+`team`, `business_unit`) | `users` | `/people` | ✅ |
| 5.8.2 | Joining date and employment status | 0/4 | `User.joined_on`, `hr.EmployeeProfile.status` (probation → confirmed → notice → left) | `hr/employees/{id}/confirm` | `/hr/{id}` | ✅ |
| 5.8.3 | Attendance, leave and shifts | 0/4 | `attendance.*`, `hr.Shift` (late after grace) | `hr/shifts` | `/hr/shifts` | ✅ |
| 5.8.4 | Task allocation and performance reviews | 4 | `hr.Review` (draft → shared → acknowledged) | `hr/reviews` (+ share, acknowledge) | `/hr/reviews` | ✅ |
| 5.8.5 | Salary structure and payroll preparation | 4 | `hr.SalaryStructure` (approved), `PayrollRun`, `Payslip` | `hr/employees/{id}/salary`, `payroll/runs` (+ recompute, submit) | `/hr/{id}?tab=salary`, `/payroll` | ✅ |
| 5.8.6 | Salary payable, paid, pending | 4 | `PayrollRun.status`, salary payable account | `payroll/runs/{id}/pay`, report `salary-pending` | `/payroll/{id}` | ✅ |
| 5.8.7 | Documents, resignation, exit clearance | 4 | `hr.EmployeeDocument`, `Separation`, `ClearanceItem` | `hr/employees/{id}/documents`, `hr/separations` (+ accept, clearance, complete, withdraw) | `/hr/{id}?tab=documents`, `/hr/separations` | ✅ |
| 5.8.8 | Restricted access to sensitive employee and payroll data | 0 | `FieldPermission` | — | — | ✅ engine; payroll fields registered |

### Module 9 — Finance and accounts

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.9.1 | Income, expenses, customer invoices, supplier bills | 4 | `finance.Invoice`, `Bill`, `JournalEntry` | `finance/invoices`, `finance/bills` | `/finance/invoices`, `/finance/bills` | ✅ |
| 5.9.2 | Receivables, payables, receipts, payment vouchers | 4 | `Receipt`, `Payment` | `finance/receipts`, `finance/payments`, `finance/reports/ageing` | `/finance/receipts`, `/finance/payments` | ✅ |
| 5.9.3 | Refunds; department-wise revenue and expenses | 4 | credit notes, refund vouchers; lines carry department/BU | `finance/reports/pl?by_department=1` | `/finance/reports` | ✅ |
| 5.9.4 | Salary payable and salary payments | 4 | `PayrollRun` → journal (approve posts, pay clears) | `payroll/runs/{id}/pay` | `/payroll/{id}` | ✅ |
| 5.9.5 | Petty cash, bank and cash accounts | 4 | `finance.Account` kinds BANK/CASH/PETTY_CASH | `finance/accounts`, `finance/payments` (TRANSFER) | `/finance/accounts` | ✅ |
| 5.9.6 | Budgets and financial approvals | 4 | `finance.Budget`, `approvals.*` (bills, expenses over threshold, manual journals, payroll, salaries) | `finance/budgets` | `/finance/budgets`, `/approvals` | ✅ |
| 5.9.7 | P&L, cash flow and collection reports | 4 | — | `finance/reports/*` | `/finance/reports` | ✅ |
| 5.9.8 | Every transaction linked to department, BU and source record | 4 | `JournalEntry.department`, `business_unit`, `source_*` | — | journal sheet | ✅ |
| 5.9.9 | Audit trail; no silent delete or overwrite; reversal/adjustment only | 0/4 | immutable `ActivityLog`; DB trigger locks posted entries | `finance/journals/{id}/reverse` | `/finance/journals` | ✅ `test_posted_entries_and_lines_are_immutable_in_the_database` |
| 5.9.10 | Review against Indian accounting, GST, statutory rules | 4 | — | — | — | ◐ implemented per A4.x; needs review by a CA before go-live |

### Module 10 — Central sales and marketing

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.10.1 | Central lead generation and distribution (round-robin, load, rules) | 1 | `marketing.DistributionRule` | `marketing/distribution-rules` (+ `test`) | `/central-sales?tab=distribution` | ✅ |
| 5.10.2 | Campaigns and source/UTM tracking | 1 | `marketing.Campaign` | `marketing/campaigns` | `/central-sales?tab=campaigns` | ✅ |
| 5.10.3 | Sales targets and team activities | 1/4 | `marketing.SalesTarget` | `targets` | `/central-sales?tab=targets` | ✅ |
| 5.10.4 | Department lead allocation and campaign performance | 1 | `marketing/metrics.py` | `marketing/campaigns` (per-row stats), `crm/leads/summary` | campaigns tab | ✅ |
| 5.10.5 | Conversion reports, cost per lead, CAC | 1 | `marketing/metrics.py` | `marketing/campaigns` (`cost_per_lead`, `cac`, conversion) | campaigns tab | ✅ |
| 5.10.6 | Central Sales supports divisions without taking ownership unless authorised | 0/1 | `RecordShare`; cross-department creation needs ALL-scope `leads.transfer` | — | — | ✅ |

### Module 11 — Reports and analytics

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.11.1 | Daily, weekly, monthly department reports | 4 | `reports.registry` | `analytics/reports/department?interval=` | `/reports/centre` | ✅ |
| 5.11.2 | Employee performance and sales conversion | 4 | — | `employee-performance`, `sales-conversion` | `/reports/centre` | ✅ |
| 5.11.3 | Lead source performance, follow-up completion | 1 | — | `crm/reports/follow-ups`, `dashboards/department` | `/follow-ups`, `/dashboard?view=department` | ✅ |
| 5.11.4 | Revenue collection, pending payments | 4 | — | `collections`, `pending-payments` | `/reports/centre` | ✅ |
| 5.11.5 | Department expenses, academy admissions | 4 | — | `department-expenses`, `academy-admissions` | `/reports/centre` | ✅ |
| 5.11.6 | Student fee collection, candidate placements | 4 | — | `student-fees`, `candidate-placements` | `/reports/centre` | ✅ |
| 5.11.7 | IT project status, employee attendance, salary pending | 0/4 | — | `it-projects`, `attendance`, `salary-pending` | `/reports/centre` | ✅ |
| 5.11.8 | Budget vs actual, P&L | 4 | — | `budget-vs-actual`, `profit-and-loss` | `/reports/centre` | ✅ |
| 5.11.9 | Filters: date, department, employee, team, BU | 4 | `registry.Params` | all reports | `/reports/centre` | ✅ |
| 5.11.10 | Background generation; CSV/XLSX/PDF export behind export permission | 4 | `reports.ReportJob` (Celery) | `analytics/jobs` (+ download), `?export=` | `/reports/centre` | ✅ |

### Module 12 — Notifications and automation

| ID | Requirement | Stage | Models | Endpoints | Screens | Status |
|---|---|---|---|---|---|---|
| 5.12.1 | New lead → notify assignee | 1 | `automation.AutomationRule` (seed) | `automation/rules` | `/settings/automation` | ✅ |
| 5.12.2 | Lead assigned → notify department head | 1 | same | same | same | ✅ |
| 5.12.3 | No contact within SLA → alert team leader | 1 | same + beat | same | same | ✅ |
| 5.12.4 | Follow-up due → reminder | 1 | same | same | same | ✅ |
| 5.12.5 | Follow-up overdue → escalate to department head | 1 | same | same | same | ✅ |
| 5.12.6 | Proposal sent → create follow-up task | 1 | same | same | same | ✅ |
| 5.12.7 | Deal won → notify Finance and Operations | 1 | same | same | same | ✅ |
| 5.12.8 | Payment overdue → notify accounts staff | 4 | `finance.Reminder`, `dunning.run` | Celery beat `payment-reminders` | — | ✅ invoices and instalments, escalation from day 15 |
| 5.12.9 | New student admission → notify academy team | 1 | same | same | same | ✅ |
| 5.12.10 | Interview scheduled → notify candidate owner | 3 | same | same | same | ✅ plus rules for expiring documents, visa decisions, joinings and confirmed admissions |
| 5.12.11 | Project deadline approaching → notify PM | 2 | same | same | same | ✅ plus rules for overdue milestones, client deliverable decisions, new tickets and missed ticket SLAs |
| 5.12.12 | Leave request → notify approving manager | 0 | rule `leave.requested` | `leave` | — | ✅ now runs through the rules engine |
| 5.12.13 | In-app, push, email, messaging channels | 1/5 | `core.Notification`, `NotificationPreference` | `notifications`, `notifications/preferences` | `/notifications` | ◐ in-app and email with per-kind preferences; push and messaging in Stage 5 |
| 5.12.14 | All automation rules configurable | 1 | `AutomationRule` (trigger, params, conditions, actions), `AutomationRun` | `automation/rules`, `runs`, `catalogue` | `/settings/automation` | ✅ |

## 6. Database (SRS §6)

| ID | Requirement | Stage | Models | Status |
|---|---|---|---|---|
| 6.1.1 | React/Next.js web, React Native mobile, Django, PostgreSQL | 0 | — | ✅ |
| 6.1.2 | Redis for cache and background jobs | 0 | `config/celery.py` | ✅ |
| 6.1.3 | Secure object storage | 0 | `core.Attachment`, `django-storages` | ✅ |
| 6.1.4 | REST API with OpenAPI | 0 | `drf-spectacular` | ✅ |
| 6.1.5 | Token auth with refresh rotation | 0 | `simplejwt` + `UserSession` | ✅ |
| 6.1.6 | SQL reporting layer and dashboard service | 4 | `reports.registry`, `reports.dashboards` | ✅ |
| 6.2.1 | organisations, departments, business_units, teams | 0 | `orgs.*` | ✅ |
| 6.2.2 | employees, users | 0/4 | `accounts.User`, `hr.EmployeeProfile` | ✅ |
| 6.2.3 | roles, permissions, role_permissions, user_roles, user_department_access | 0 | `rbac.*` | ✅ |
| 6.2.4 | approval_rules | 1 | `approvals.ApprovalPolicy`, `ApprovalStep` | ✅ |
| 6.2.5 | CRM tables (leads … lead_tags) | 1 | `crm.*` | ✅ |
| 6.2.6 | Sales tables (deals … renewals) | 1/2 | leads act as deals; `sales.Quotation`, `QuotationLine`, `Contract` | ✅ renewals are revised contracts with new end dates |
| 6.2.7 | Academy tables (academies … fee_installments) | 1 | `academy.*` | ✅ |
| 6.2.8 | Recruitment tables (candidates … placements) | 3 | `recruitment.*`, `documents.*`, `admissions.*` | ✅ |
| 6.2.9 | Project tables (projects … time_logs) | 0/2 | `projects.Project`, `Task`, `Milestone`, `Deliverable`, `Issue`, `ProjectPayment`, `ProjectReceipt`, `ProjectExpense`; `support.*`; `timesheets.TimeEntry` | ✅ |
| 6.2.10 | HR tables (employee_profiles … employee_reviews) | 0/4 | `attendance.*`, `hr.*` | ✅ |
| 6.2.11 | Finance tables (chart_of_accounts … financial_approvals) | 4 | `finance.*` | ✅ |
| 6.2.12 | notifications, notification_preferences, tasks | 0/1 | `core.Notification`, `NotificationPreference`, `crm.Activity`, `projects.Task` | ✅ |
| 6.2.13 | automation_rules | 1 | `automation.AutomationRule`, `AutomationRun` | ✅ |
| 6.2.14 | audit_logs, login_sessions | 0 | `core.ActivityLog`, `accounts.UserSession`, `LoginEvent` | ✅ |
| 6.2.15 | api_keys, integration_settings | 5 | `integrations.*` | ☐ |
| 6.2.16 | system_settings | 0 | `core.SystemSetting` | ✅ |
| 6.2.17 | import_jobs, export_jobs | 1/4 | `crm.ImportJob`, `reports.ReportJob` | ✅ |
| 6.3 | Relationships listed in §6.3 | 0–4 | FKs per stage | ◐ org/department/BU/team/employee/role relationships done |
| 6.4.1 | Unique ID on every main record | 0 | bigint PK + human codes | ✅ |
| 6.4.2 | `organisation_id` on organisation-owned data | 0 | `OrgOwnedModel`; added to users, departments, clients, projects | ✅ |
| 6.4.3 | `department_id`, `business_unit_id` where relevant | 0 | same | ✅ |
| 6.4.4 | `created_by`, `updated_by`, `created_at`, `updated_at` | 0 | `AuditedModel` | ✅ |
| 6.4.5 | UTC storage, local display | 0 | `USE_TZ`, `Organisation.timezone` | ✅ |
| 6.4.6 | Controlled status values | 0 | `TextChoices` | ✅ |
| 6.4.7 | FKs and DB constraints | 0 | — | ✅ |
| 6.4.8 | Auditable financial transactions | 4 | immutable journal, reversal only | ✅ |
| 6.4.9 | No plaintext passwords | 0 | Argon2 | ✅ |
| 6.4.10 | Protected document storage, no public links | 0 | `core.Attachment` + signed URLs | ✅ |
| 6.4.11 | Soft delete only where suitable | 0 | `SoftDeleteModel` (opt-in) | ✅ |
| 6.4.12 | Restricted access to personal and sensitive data | 0 | `FieldPermission` | ✅ |
| 6.4.13 | Backups and recovery | 6 | `ops/backup` | ☐ |

## 7. Screens (SRS §7)

| ID | Requirement | Stage | Screens | Status |
|---|---|---|---|---|
| 7.1 | Navigation (Dashboard … Settings), shown only when permitted | 0–4 | sidebar driven by `permissions` + `features` | ◐ permission-driven; items appear as modules ship |
| 7.2 | CEO dashboard (all metrics in §7.2) | 4 | `/dashboards?b=ceo` | ✅ `reports/tests/test_reports.py` |
| 7.3 | COO dashboard (§7.3) | 4 | `/dashboards?b=coo` | ✅ |
| 7.4 | Department Head dashboard (§7.4) | 1 | `dashboards/department` → `/dashboard?view=department` | ✅ |
| 7.5 | Employee dashboard (§7.5) | 1 | `dashboards/me` → `/dashboard?view=me` | ✅ |
| 7.6 | Directors see only explicitly authorised widgets | 4 | `reports.DashboardGrant`, `/dashboards?b=access` | ✅ |

## 8. KPIs (SRS §8)

| ID | Requirement | Stage | Models | Status |
|---|---|---|---|---|
| 8.1 | Monthly and quarterly targets per department, BU, team, employee | 4 | `marketing.SalesTarget` (metric or KPI) | ✅ |
| 8.2 | KPI lists for 8 divisions (seeded) | 4 | `kpi.defaults`, `kpi.KPIDefinition` | ✅ |
| 8.3 | 5 formulas (conversion, follow-up completion, target achievement, collection efficiency, task completion) | 4 | FORMULA KPIs, sandboxed evaluator | ✅ |
| 8.4 | Custom KPI definitions | 4 | KPI builder (`/kpi?tab=definitions`) | ✅ |
| 8.5 | No double counting of leads in consolidated reports | 4 | distinct `crm.Contact` in company totals | ✅ `test_a_person_enquiring_with_two_divisions_is_one_company_lead` |
| 8.6 | 30-day baseline before targets are reviewed | 4 | `SalesTarget.is_baseline`, `kpi/definitions/{id}/baseline` | ✅ |

## 9. Approvals (SRS §9)

| ID | Requirement | Stage | Models | Status |
|---|---|---|---|---|
| 9.1 | Configurable workflows: expense, discount, refund, leave, salary, purchase, quotation, contract, lead reassignment, financial adjustment | 1 | `approvals.ApprovalPolicy`, `ApprovalStep`, `ApprovalRequest`, `ApprovalAction` | ◐ all ten kinds have policies; discount, refund, lead reassignment, expense, purchase and financial adjustment run end to end; leave keeps its own flow, salary/quotation/contract wait for their modules |
| 9.2 | Record requester, approver, dates, amount, decision, comments, documents | 1 | same + `core.Attachment` | ✅ |
| 9.3 | Configurable thresholds aligned to delegation of authority | 1 | `ApprovalPolicy.min_amount/max_amount`, multi-step | ✅ |
| 9.4 | Delegation while an approver is on leave | 1 | `approvals.ApprovalDelegation` | ✅ `/settings/approvals` |
| 9.5 | Timesheet approval migrated onto the engine | 1 | — | ☐ deferred; still scoped by RBAC |

## 10. Security (SRS §10)

| ID | Requirement | Stage | Implementation | Status |
|---|---|---|---|---|
| 10.1 | HTTPS | 0/6 | `SECURE_*` settings, HSTS, proxy header | ✅ config; TLS termination at deploy |
| 10.2 | Secure password hashing | 0 | Argon2id | ✅ |
| 10.3 | MFA for privileged accounts | 0 | TOTP + recovery codes; enforced for `Role.is_privileged` | ✅ |
| 10.4 | Role- and record-level access control | 0 | `rbac` engine | ✅ |
| 10.5 | Session expiry and login history | 0 | idle and absolute timeouts; `LoginEvent` | ✅ |
| 10.6 | Failed-login monitoring and audit trail | 0 | lockout after 5 failures / 15 min; immutable `ActivityLog` | ✅ |
| 10.7 | Secure file access | 0 | private storage, signed expiring URLs, scope-checked | ✅ |
| 10.8 | Database encryption and protected backups | 0/6 | Fernet for secrets; encrypted backups in Stage 6 | ◐ |
| 10.9 | API authentication and rate limiting | 0 | session/JWT; DRF throttles | ✅ |
| 10.10 | Input validation and OWASP protections | 0/6 | serializers, CSRF, CSP and security review in Stage 6 | ◐ |
| 10.11 | Secure mobile token storage; device/session revocation | 0/5 | `UserSession` revocation (done); SecureStore in app (Stage 5) | ◐ |
| 10.12 | Regular security testing | 6 | — | ☐ |
| 10.13 | Sensitive data only for authorised users | 0 | field permissions | ✅ |
| 10.14 | Privacy notice, retention policy, consent, access/deletion requests | 6 | `privacy.*` (DPDP) | ☐ |

## 11. Integrations (SRS §11)

| ID | Requirement | Stage | Status |
|---|---|---|---|
| 11.0 | Integration framework (provider interface, encrypted credentials, signed webhooks, retry queue, logs) | 5 | ☐ (Fernet helper ready) |
| 11.1 | WhatsApp Business Platform | 5 | ☐ |
| 11.2 | Email services (SMTP/SES + inbound) | 5 | ☐ |
| 11.3 | SMS gateway | 5 | ☐ |
| 11.4 | Payment gateway (Razorpay) | 4/5 | ◐ `finance.gateway` with signed webhooks and test mode; live keys at go-live |
| 11.5 | Google Calendar | 5 | ☐ |
| 11.6 | Google Workspace | 5 | ☐ |
| 11.7 | Microsoft 365 | 5 | ☐ |
| 11.8 | Accounting / GST systems | 5 | ☐ |
| 11.9 | Cloud file storage | 0 | ✅ S3-compatible storage |
| 11.10 | Website enquiry forms | 1/5 | ☐ |
| 11.11 | Meta lead forms | 5 | ☐ |
| 11.12 | Telephony / call tracking | 5 | ☐ |
| 11.13 | Each adapter behind a feature flag | 0/5 | ◐ feature flags done |

## 12. Non-functional (SRS §12)

| ID | Requirement | Stage | Status |
|---|---|---|---|
| 12.1 | Screens load in 2–3 s | 6 | ☐ load test in Stage 6 |
| 12.2 | Responsive search and filters | 0 | ✅ trigram indexes |
| 12.3 | Background report generation | 4 | ✅ `reports.jobs` |
| 12.4 | Concurrent users per agreed capacity | 6 | ☐ |
| 12.5 | 99.5% availability | 6 | ☐ |
| 12.6 | Monitoring and incident alerts | 0/6 | ◐ health checks, Sentry, JSON logs |
| 12.7 | Automated backups | 6 | ☐ |
| 12.8 | Disaster recovery plan | 6 | ☐ |
| 12.9 | New departments, BUs, teams and employees without redevelopment | 0 | ✅ through the UI |
| 12.10 | Documented APIs | 0 | ✅ OpenAPI |
| 12.11 | Version-controlled source | 0 | ✅ |
| 12.12 | Automated tests | 0 | ✅ |
| 12.13 | Dev, staging, prod environments | 6 | ☐ |
| 12.14 | Technical docs and deployment procedures | 0/6 | ◐ |

## 13–15. Phases, team, ownership (SRS §13–§15)

| ID | Requirement | Stage | Status |
|---|---|---|---|
| 13.x | Phased delivery | — | Follows the brief's stages 0–6 |
| 14.x | Team composition | — | Out of scope for software |
| 15.1 | Ownership of source, schema, docs | 0 | ✅ in repo |
| 15.2 | Cloud, domain, deployment, credentials not tied to personal accounts | 6 | ◐ `.env.example` lists every secret |
| 15.3 | Third-party licence disclosure | 6 | ☐ `docs/licences.md` |
| 15.4 | Backup and handover procedures | 6 | ☐ `docs/handover.md` |

## 16. Acceptance criteria (SRS §16)

| # | Criterion | Stage | Evidence | Status |
|---|---|---|---|---|
| 1 | Secure login | 0 | `accounts/tests` (lockout, MFA, sessions, JWT) | ✅ |
| 2 | Roles and permissions work | 0 | `rbac/tests` | ✅ |
| 3 | Departments and sub-units configured | 0 | seed + `core/tests/test_platform.py::OrgTests`, `core/tests/test_seed.py` | ✅ |
| 4 | FyndAds Academy separate from Agency | 0/1 | `rbac/tests/test_visibility.py`, `academy/tests/test_academy.py` | ✅ |
| 5 | Fynd Tech Academy separate from IT projects | 0/2 | `projects/tests/test_separation.py` (academy head gets 404 on IT projects, quotations, tickets; IT team can't see courses; Fynd Tech head sees both) | ✅ |
| 6 | Every department has its own pipeline | 1 | `crm/tests/test_leads.py`, `core/tests/test_seed.py` | ✅ |
| 7 | Leads assigned/reassigned with authorisation | 1 | `crm/tests/test_leads.py` (assign, transfer, approval) | ✅ |
| 8 | Follow-ups and reminders work | 1 | `crm/tests/test_leads.py`, `automation/tests/test_automation.py` | ✅ |
| 9 | Academy admissions and fees tracked | 1 | `academy/tests/test_academy.py` | ✅ |
| 10 | Candidates and vacancies tracked | 3 | `recruitment/tests/test_recruitment.py`, `admissions/tests/test_admissions.py`, `documents/tests/test_documents.py` (flow, denial, cross-division leak) | ✅ |
| 11 | IT projects and milestones tracked | 2 | `projects/tests/test_delivery.py`, `test_separation.py`, `sales/tests`, `support/tests` | ✅ |
| 12 | Finance entries auditable | 4 | `finance/tests/test_finance.py` (immutability trigger, balanced posting, reversal only, period lock, approvals) | ✅ |
| 13 | CEO/COO dashboards consolidate correctly | 4 | `reports/tests/test_reports.py::test_ceo_dashboard_consolidates_correctly` | ✅ |
| 14 | Department heads cannot access unauthorised records | 0 | leak tests | ✅ for existing modules; repeated per module |
| 15 | Mobile and web sync | 5 | | ☐ |
| 16 | Backups and recovery tested | 6 | | ☐ |
| 17 | Reports reconcile with records | 4 | `reports/tests/test_reports.py::test_reports_reconcile_with_the_ledger_and_records`, `finance/tests/test_finance.py::test_statements_reconcile` | ✅ |
| 18 | Security testing and UAT complete | 6 | | ☐ |

## Part C — items the SRS does not mention

### Platform

| ID | Item | Stage | Implementation | Status |
|---|---|---|---|---|
| C.1 | Redis + Celery worker and beat | 0 | `config/celery.py`, compose `worker`, `beat` | ✅ |
| C.2 | OpenAPI schema + generated TS types | 0 | `/api/schema`, `pnpm gen:api` | ✅ |
| C.3 | Object storage, virus scanning, size/type limits | 0 | `core.Attachment`, `core.scanning` (ClamAV) | ✅ |
| C.4 | Global search (Ctrl+K), permission-scoped, FTS + trigram | 0 | `core.search` providers | ✅ |
| C.5 | Saved views, column chooser, bulk actions | 1 | `core.SavedView`, `crm/leads/bulk` | ✅ on leads |
| C.6 | Custom fields per module and department | 0 | `core.CustomFieldDefinition`, `custom_data` | ✅ |
| C.7 | Tags, @mentions, comments, timeline on every record | 1 | `crm.Tag`, lead timeline | ◐ tags and timeline on leads; comments and @mentions deferred |
| C.8 | Import/export jobs with progress, error report, rollback | 1 | `crm.ImportJob` | ✅ imports; exports are synchronous CSV |
| C.9 | Feature flags per department | 0 | `core.FeatureFlag` | ✅ |
| C.10 | Idempotency keys; optimistic concurrency | 0/2 | `version` + 409; `core.IdempotencyKey` + `Idempotency-Key` header on fee and project receipts | ✅ (sync endpoints reuse it in Stage 5) |
| C.11 | Health checks, structured logs, Sentry, queue monitoring | 0 | `/api/health/ready`, JSON logs, Sentry | ✅ (queue dashboards in Stage 6) |

### India-specific finance and compliance

| ID | Item | Stage | Status |
|---|---|---|---|
| C.12 | GST: GSTIN, HSN/SAC, CGST/SGST/IGST, tax invoice/credit/debit notes, GSTR-1/3B, e-invoice, e-way bill ready | 4 | ✅ GSTIN on org, clients, suppliers; place-of-supply split; GSTR-1/3B summaries. e-invoice IRN/e-way bill deferred (A4.3) |
| C.13 | TDS on vendors; PF, ESI, PT, TDS on salary; payslips; Form 16 data | 4 | ✅ `hr/payroll.py`, bill TDS, `hr/employees/{id}/form16` |
| C.14 | INR lakh/crore formatting, April–March FY, number series per FY | 0/4 | ✅ `INV/2026-27/00001`, `RCT/…`, `PV/…`, `JV/…` |
| C.15 | Financial period close/lock | 4 | ✅ `finance.FinancialPeriod`, `/finance/periods` |
| C.16 | DPDP Act 2023: consent, rights requests, retention purge, breach log | 6 | ☐ |

### Business features

| ID | Item | Stage | Status |
|---|---|---|---|
| C.17 | Lead capture forms, UTM, rules-based lead scoring | 1 | ◐ UTM and `Lead.score` field; web capture forms and scoring rules deferred |
| C.18 | Email/WhatsApp/SMS template library | 1/5 | ☐ |
| C.19 | Quotation → invoice → receipt with branded PDFs | 2/4 | ✅ quotation, tax invoice and payslip PDFs |
| C.20 | Razorpay payment links with webhook reconciliation | 4 | ✅ `finance.gateway`, `/finance/payment-links`, `/pay/{token}` |
| C.21 | Fee/payment reminders and dunning | 4 | ✅ `finance.dunning`, one reminder per step |
| C.22 | Client/student/candidate self-service portal | 4 | ✅ `portal.*`, `/portal`, `/portal-access` |
| C.23 | Document checklists with expiry tracking | 3 | ✅ `documents.*`, `/settings/documents`, `document.expiring` rule |
| C.24 | Sales commissions, referral/partner tracking | 4 | ✅ `commissions.*`, `/finance/commissions` |
| C.25 | Holiday and working-hours calendars per department | 1 | ✅ `orgs.Holiday`, `orgs/calendar.py` |
| C.26 | Calendar view with Google/Microsoft sync | 1/5 | ☐ deferred to Stage 5 |
| C.27 | Org chart view | 0 | ✅ `/settings/organisation` tree |
| C.28 | Spreadsheet migration tooling | 6 | ☐ |
| C.29 | Onboarding help; demo seed for every division and role | 0+ | ◐ seed covers the org and every role; extended each stage |
| C.30 | Multi-language-ready strings | 6 | ☐ |
| C.31 | WCAG 2.1 AA; phone/tablet/laptop layouts | 0+ | ◐ existing screens responsive; audit in Stage 6 |
