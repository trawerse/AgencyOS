from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.routers import DefaultRouter

from apps.academy import views as academy
from apps.accounts import views as accounts
from apps.approvals import views as approvals
from apps.automation import views as automation
from apps.crm import dashboards as crm_dash
from apps.crm import views as crm
from apps.marketing import views as marketing
from apps.attendance import device_views
from apps.attendance import views as attendance
from apps.clients.views import ClientViewSet
from apps.core import views as core
from apps.orgs import views as orgs
from apps.projects import delivery_views as delivery
from apps.projects import views as projects
from apps.sales import views as sales
from apps.support import views as support
from apps.documents import views as documents
from apps.recruitment import views as recruitment
from apps.admissions import views as admissions
from apps.finance import pay_views as finance_pay
from apps.commissions import views as commissions
from apps.portal import staff_views as portal_staff
from apps.portal import views as portal
from apps.finance import views as finance
from apps.hr import views as hr
from apps.kpi import views as kpi
from apps.privacy import views as privacy
from apps.reports import views as reports
from apps.rbac import views as rbac
from apps.timesheets import views as timesheets

router = DefaultRouter(trailing_slash=False)
# Platform
router.register("auth/sessions", accounts.MySessionsViewSet, basename="my-session")
router.register("users", accounts.UserViewSet, basename="user")
router.register("departments", orgs.DepartmentViewSet, basename="department")
router.register("business-units", orgs.BusinessUnitViewSet, basename="business-unit")
router.register("teams", orgs.TeamViewSet, basename="team")
router.register("roles", rbac.RoleViewSet, basename="role")
router.register("attachments", core.AttachmentViewSet, basename="attachment")
router.register("settings/custom-fields", core.CustomFieldDefinitionViewSet, basename="custom-field")
router.register("settings/features", core.FeatureFlagViewSet, basename="feature-flag")
router.register("settings/system", core.SystemSettingViewSet, basename="system-setting")
router.register("notifications", core.NotificationViewSet, basename="notification")
router.register("audit-log", core.ActivityLogViewSet, basename="audit-log")
# Work management (Agency OS)
router.register("clients", ClientViewSet, basename="client")
router.register("projects", projects.ProjectViewSet, basename="project")
router.register("tasks", projects.TaskViewSet, basename="task")
router.register("checklist", projects.ChecklistItemViewSet, basename="checklist")
router.register("comments", projects.CommentViewSet, basename="comment")
router.register("time-entries", timesheets.TimeEntryViewSet, basename="time-entry")
router.register("timesheets", timesheets.TimesheetViewSet, basename="timesheet")
# Before "attendance", whose detail route would otherwise match these names.
router.register("attendance/devices", device_views.DeviceViewSet, basename="attendance-device")
router.register("attendance/enrolments", device_views.EnrolmentViewSet, basename="attendance-enrolment")
router.register("attendance/punches", device_views.PunchViewSet, basename="attendance-punch")
router.register("attendance", attendance.AttendanceViewSet, basename="attendance")
router.register("leave", attendance.LeaveRequestViewSet, basename="leave")
router.register("saved-views", core.SavedViewViewSet, basename="saved-view")
# CRM (Stage 1)
router.register("crm/leads", crm.LeadViewSet, basename="lead")
router.register("crm/contacts", crm.ContactViewSet, basename="contact")
router.register("crm/activities", crm.ActivityViewSet, basename="crm-activity")
router.register("crm/pipelines", crm.PipelineViewSet, basename="pipeline")
router.register("crm/stages", crm.StageViewSet, basename="pipeline-stage")
router.register("crm/sources", crm.LeadSourceViewSet, basename="lead-source")
router.register("crm/lost-reasons", crm.LostReasonViewSet, basename="lost-reason")
router.register("crm/tags", crm.TagViewSet, basename="tag")
router.register("crm/imports", crm.ImportJobViewSet, basename="lead-import")
# Central sales & marketing
router.register("marketing/campaigns", marketing.CampaignViewSet, basename="campaign")
router.register("marketing/distribution-rules", marketing.DistributionRuleViewSet, basename="distribution-rule")
router.register("targets", marketing.SalesTargetViewSet, basename="sales-target")
# Academy
router.register("academy/academies", academy.AcademyViewSet, basename="academy")
router.register("academy/courses", academy.CourseViewSet, basename="course")
router.register("academy/batches", academy.BatchViewSet, basename="batch")
router.register("academy/students", academy.StudentViewSet, basename="student")
router.register("academy/enrolments", academy.EnrolmentViewSet, basename="enrolment")
router.register("academy/placements", academy.PlacementViewSet, basename="placement")
router.register("academy/expenses", academy.ExpenseViewSet, basename="academy-expense")
# Approvals and automation
router.register("approvals/requests", approvals.ApprovalRequestViewSet, basename="approval-request")
router.register("approvals/policies", approvals.ApprovalPolicyViewSet, basename="approval-policy")
router.register("approvals/delegations", approvals.ApprovalDelegationViewSet, basename="approval-delegation")
router.register("automation/rules", automation.AutomationRuleViewSet, basename="automation-rule")
# Stage 2: IT projects, quotations & contracts, support
router.register("milestones", delivery.MilestoneViewSet, basename="milestone")
router.register("deliverables", delivery.DeliverableViewSet, basename="deliverable")
router.register("issues", delivery.IssueViewSet, basename="issue")
router.register("project-payments", delivery.PaymentViewSet, basename="project-payment")
router.register("project-expenses", delivery.ExpenseViewSet, basename="project-expense")
router.register("sales/quotations", sales.QuotationViewSet, basename="quotation")
router.register("sales/contracts", sales.ContractViewSet, basename="contract")
router.register("support/tickets", support.TicketViewSet, basename="ticket")
router.register("support/sla-policies", support.SlaPolicyViewSet, basename="sla-policy")
# Stage 3: recruitment, education admissions, document checklists and visas
router.register("documents/types", documents.DocumentTypeViewSet, basename="document-type")
router.register("documents/checklists", documents.ChecklistTemplateViewSet, basename="document-checklist")
router.register("recruitment/categories", recruitment.JobCategoryViewSet, basename="job-category")
router.register("recruitment/skills", recruitment.SkillViewSet, basename="skill")
router.register("recruitment/candidates", recruitment.CandidateViewSet, basename="candidate")
router.register("recruitment/employers", recruitment.EmployerViewSet, basename="employer")
router.register("recruitment/vacancies", recruitment.VacancyViewSet, basename="vacancy")
router.register("recruitment/applications", recruitment.ApplicationViewSet, basename="application")
router.register("recruitment/interviews", recruitment.InterviewViewSet, basename="interview")
router.register("recruitment/placements", recruitment.PlacementViewSet, basename="recruitment-placement")
router.register("recruitment/fees", recruitment.FeeViewSet, basename="candidate-fee")
router.register("recruitment/visas", recruitment.VisaViewSet, basename="visa")
router.register("admissions/institutions", admissions.InstitutionViewSet, basename="institution")
router.register("admissions/programs", admissions.ProgramViewSet, basename="program")
router.register("admissions/students", admissions.ApplicantViewSet, basename="edu-student")
router.register("admissions/applications", admissions.AdmissionViewSet, basename="admission")
router.register("admissions/fees", admissions.ServiceFeeViewSet, basename="service-fee")
router.register("admissions/visas", admissions.StudentVisaViewSet, basename="student-visa")
router.register("finance/accounts", finance.AccountViewSet, basename="fin-account")
router.register("finance/tax-rates", finance.TaxRateViewSet, basename="fin-tax-rate")
router.register("finance/items", finance.ItemViewSet, basename="fin-item")
router.register("finance/periods", finance.PeriodViewSet, basename="fin-period")
router.register("finance/journals", finance.JournalViewSet, basename="fin-journal")
router.register("finance/vendors", finance.VendorViewSet, basename="fin-vendor")
router.register("finance/invoices", finance.InvoiceViewSet, basename="fin-invoice")
router.register("finance/receipts", finance.ReceiptViewSet, basename="fin-receipt")
router.register("finance/bills", finance.BillViewSet, basename="fin-bill")
router.register("finance/payments", finance.PaymentViewSet, basename="fin-payment")
router.register("finance/budgets", finance.BudgetViewSet, basename="fin-budget")
router.register("commissions/plans", commissions.PlanViewSet, basename="commission-plan")
router.register("commissions/partners", commissions.PartnerViewSet, basename="partner")
router.register("commissions/referrals", commissions.ReferralViewSet, basename="referral")
router.register("commissions", commissions.CommissionViewSet, basename="commission")
router.register("portal-accounts", portal_staff.PortalAccountViewSet, basename="portal-account")
router.register("finance/payment-links", finance_pay.PaymentLinkViewSet, basename="fin-payment-link")
router.register("analytics/jobs", reports.ReportJobViewSet, basename="report-job")
router.register("kpi/definitions", kpi.KPIDefinitionViewSet, basename="kpi-definition")
router.register("kpi/entries", kpi.KPIEntryViewSet, basename="kpi-entry")
router.register("privacy/requests", privacy.DataRequestViewSet, basename="privacy-request")
router.register("privacy/breaches", privacy.BreachViewSet, basename="privacy-breach")
router.register("privacy/notices", privacy.NoticeViewSet, basename="privacy-notice")
router.register("hr/shifts", hr.ShiftViewSet, basename="hr-shift")
router.register("hr/employees", hr.EmployeeViewSet, basename="hr-employee")
router.register("hr/salaries", hr.SalaryStructureViewSet, basename="hr-salary")
router.register("hr/reviews", hr.ReviewViewSet, basename="hr-review")
router.register("hr/separations", hr.SeparationViewSet, basename="hr-separation")
router.register("payroll/runs", hr.PayrollRunViewSet, basename="payroll-run")
router.register("payroll/payslips", hr.PayslipViewSet, basename="payslip")

auth = [
    path("csrf", accounts.CsrfView.as_view()),
    path("login", accounts.LoginView.as_view()),
    path("login/mfa", accounts.LoginMfaView.as_view()),
    path("logout", accounts.LogoutView.as_view()),
    path("me", accounts.MeView.as_view()),
    path("password", accounts.ChangePasswordView.as_view()),
    path("mfa", accounts.MfaStatusView.as_view()),
    path("mfa/setup", accounts.MfaSetupView.as_view()),
    path("mfa/confirm", accounts.MfaConfirmView.as_view()),
    path("mfa/disable", accounts.MfaDisableView.as_view()),
    path("mfa/recovery-codes", accounts.MfaRecoveryCodesView.as_view()),
    path("login-history", accounts.MyLoginHistoryView.as_view()),
    # Mobile app (JWT)
    path("token", accounts.TokenObtainView.as_view()),
    path("token/mfa", accounts.TokenMfaView.as_view()),
    path("token/refresh", accounts.TokenRefreshView.as_view()),
    path("token/revoke", accounts.TokenRevokeView.as_view()),
]

api = [
    path("auth/", include(auth)),
    path("organisation", orgs.OrganisationView.as_view()),
    path("organisation/tree", orgs.OrgTreeView.as_view()),
    path("rbac/catalogue", rbac.CatalogueView.as_view()),
    path("shares", rbac.ShareView.as_view()),
    path("features", core.MyFeaturesView.as_view()),
    path("files/<str:token>", core.FileDownloadView.as_view(), name="file-download"),
    path("dashboard", core.DashboardView.as_view()),
    path("dashboards/me", crm_dash.EmployeeDashboardView.as_view()),
    path("dashboards/department", crm_dash.DepartmentDashboardView.as_view()),
    path("recruitment/summary", recruitment.SummaryView.as_view()),
    path("admissions/summary", admissions.SummaryView.as_view()),
    path("finance/summary", finance.SummaryView.as_view()),
    path("portal/auth/accept", portal.AcceptView.as_view()),
    path("portal/auth/login", portal.LoginView.as_view()),
    path("portal/auth/logout", portal.LogoutView.as_view()),
    path("portal/me", portal.MeView.as_view()),
    path("portal/invoices", portal.InvoicesView.as_view()),
    path("portal/invoices/<int:pk>/pdf", portal.InvoicePdfView.as_view()),
    path("portal/invoices/<int:pk>/pay", portal.InvoicePayView.as_view()),
    path("portal/fees", portal.FeesView.as_view()),
    path("portal/fees/<int:pk>/pay", portal.FeePayView.as_view()),
    path("portal/certificates", portal.CertificatesView.as_view()),
    path("portal/certificates/<int:pk>/pdf", portal.CertificatePdfView.as_view()),
    path("portal/applications", portal.ApplicationsView.as_view()),
    path("portal/documents", portal.DocumentsView.as_view()),
    path("portal/documents/<str:kind>/<int:pk>/upload", portal.DocumentUploadView.as_view()),
    path("payments/razorpay/webhook", finance_pay.RazorpayWebhookView.as_view()),
    path("pay/<str:token>", finance_pay.PublicPayView.as_view()),
    path("pay/<str:token>/test-payment", finance_pay.PublicTestPayView.as_view()),
    path("kpi/scorecard", kpi.ScorecardView.as_view()),
    path("privacy/consents", privacy.ConsentView.as_view()),
    path("privacy/retention", privacy.RetentionView.as_view()),
    path("privacy/summary", privacy.SummaryView.as_view()),
    path("privacy/people", privacy.PeopleLookupView.as_view()),
    path("privacy/notice", privacy.PublicNoticeView.as_view()),
    path("analytics/reports", reports.ReportCatalogueView.as_view()),
    path("analytics/reports/<str:key>", reports.ReportRunView.as_view()),
    path("dashboards/company", reports.CompanyDashboardView.as_view()),
    path("dashboards/operations", reports.OperationsDashboardView.as_view()),
    path("dashboards/grants", reports.DashboardGrantView.as_view()),
    path("finance/reports/<str:name>", finance.ReportView.as_view()),
    path("crm/meta", crm.CrmMetaView.as_view()),
    path("crm/planner", crm.PlannerView.as_view()),
    path("crm/reports/follow-ups", crm.FollowUpReportView.as_view()),
    path("crm/reports/calls", crm.CallReportView.as_view()),
    path("academy/admissions", academy.AdmissionView.as_view()),
    path("academy/certificates/<int:pk>/pdf", academy.CertificatePdfView.as_view()),
    path("public/certificates/<str:code>", academy.CertificateVerifyView.as_view()),
    path("notifications/preferences", core.NotificationPreferencesView.as_view()),
    path("search", core.SearchView.as_view()),
    path("reports/<str:report>", core.ReportsView.as_view()),
    path("health", core.HealthView.as_view()),
    path("health/ready", core.ReadyView.as_view()),
    path("schema", SpectacularAPIView.as_view(), name="schema"),
    path("docs", SpectacularSwaggerView.as_view(url_name="schema"), name="api-docs"),
    path("", include(router.urls)),
]

urlpatterns = [
    path("api/", include(api)),
    path("admin/", admin.site.urls),
    # Attendance machines (eSSL/ZKTeco push protocol). The paths are fixed by the machines' firmware.
    re_path(r"^iclock/(?P<endpoint>[a-z]+)(?:\.aspx)?$", device_views.push),
]

if settings.FRONTEND_DIR:
    # Single-server hosting: the exported Next.js app (apps/core/frontend.py). Must stay last.
    from apps.core import frontend

    urlpatterns.append(re_path(r"^(?!api/|admin/|static/)(?P<path>.*)$", frontend.serve))
