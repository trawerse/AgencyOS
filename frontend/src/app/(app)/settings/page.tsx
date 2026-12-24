"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MonitorIcon, MoonIcon, SunIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { roleTone, SCOPE_LABEL } from "@/lib/meta";
import { useMe } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import type { Capability } from "@/lib/types";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/misc";
import { Section } from "@/features/settings/section";

const CAP_LABELS: Record<Capability, string> = {
  manage_users: "Manage people", manage_departments: "Manage departments", view_clients: "View clients", manage_clients: "Manage clients",
  view_projects: "Access projects", create_projects: "Create projects", log_time: "Log time", approve_timesheets: "Approve timesheets",
  approve_leave: "Approve leave", view_team_attendance: "View team attendance", edit_attendance: "Correct attendance",
  view_reports: "View reports", view_audit_log: "View audit log", review_tasks: "Review tasks",
  manage_roles: "Manage roles", view_roles: "View roles", manage_settings: "Change system settings", view_org: "View organisation",
  view_leads: "Work with leads", create_leads: "Add leads", import_leads: "Import leads", view_pipelines: "View pipelines",
  manage_pipelines: "Set up pipelines", view_contacts: "View contacts", view_activities: "Plan follow-ups", view_academy: "Academy",
  view_marketing: "Campaigns & routing", view_targets: "Targets", view_approvals: "Oversee approvals",
  manage_approval_policies: "Set approval rules", manage_automation: "Automation rules", view_department_dashboard: "Department dashboard",
  view_sales: "Quotations & contracts", view_support: "Support tickets",
  view_recruitment: "Recruitment", view_admissions: "Education admissions",
  view_finance: "Finance", view_finance_company: "Company-wide finance", approve_finance: "Approve finance",
  view_hr: "HR records", manage_hr: "Manage HR", view_payroll: "Payroll", run_payroll: "Run payroll",
  view_kpi: "KPIs", manage_kpi: "Define KPIs", view_company_dashboard: "Company dashboard",
  view_privacy: "Privacy & data protection", manage_privacy: "Manage privacy requests",
};

export default function SettingsPage() {
  const me = useMe();
  const qc = useQueryClient();
  const { theme, setTheme } = useTheme();
  const [profile, setProfile] = useState({ first_name: me.first_name, last_name: me.last_name, phone: me.phone });
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});

  const saveProfile = useMutation({
    mutationFn: () => api.patch("/auth/me", profile),
    onSuccess: () => { toast.success("Profile saved"); qc.invalidateQueries({ queryKey: ["me"] }); },
  });
  const changePw = useMutation({
    mutationFn: () => {
      if (pw.new_password !== pw.confirm) throw new ApiError(400, { detail: "Passwords don't match", errors: { confirm: ["Passwords don't match"] } });
      return api.post("/auth/password", { current_password: pw.current_password, new_password: pw.new_password });
    },
    meta: { form: true },
    onSuccess: () => { toast.success("Password updated"); setPw({ current_password: "", new_password: "", confirm: "" }); setPwErrors({}); },
    onError: (e) => e instanceof ApiError && setPwErrors(Object.fromEntries(Object.entries(e.fieldErrors).map(([k, v]) => [k, v[0]]))),
  });

  return (
    <div className="max-w-3xl">
      <div className="flex flex-col gap-12">
        <Section title="My profile">
          <div className="mb-5 flex items-center gap-3">
            <Avatar user={me} size="lg" />
            <div className="min-w-0"><p className="truncate text-[14px] font-medium">{me.full_name}</p><p className="truncate text-[12px] text-muted">{me.email}</p></div>
            <Badge tone={roleTone(me.role)} className="ml-auto">{me.role_name}</Badge>
          </div>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveProfile.mutate(); }}>
            <Field label="First name"><Input value={profile.first_name} onChange={(e) => setProfile({ ...profile, first_name: e.target.value })} /></Field>
            <Field label="Last name"><Input value={profile.last_name} onChange={(e) => setProfile({ ...profile, last_name: e.target.value })} /></Field>
            <Field label="Phone"><Input value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></Field>
            <Field label="Job title" hint="Managed by HR"><Input value={me.job_title} disabled /></Field>
            <div className="sm:col-span-2"><Button variant="primary" size="sm" type="submit" loading={saveProfile.isPending}>Update</Button></div>
          </form>
        </Section>

        <Section title="Password">
          <form className="grid gap-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); changePw.mutate(); }}>
            <Field label="Current password" required error={pwErrors.current_password}><Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
            <Field label="New password" required error={pwErrors.new_password}><Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
            <Field label="Confirm" error={pwErrors.confirm}><Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            <div className="sm:col-span-3"><Button size="sm" type="submit" loading={changePw.isPending} missing={[!pw.current_password && "Enter your current password", !pw.new_password && "Enter a new password"]}>Change password</Button></div>
          </form>
        </Section>

        <Section title="Preferences">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[14px]">Appearance</p>
              <p className="text-[12px] text-muted">Customize how Trawerse ERP looks on your device.</p>
            </div>
            <Segmented value={theme} onChange={setTheme} options={[
              { value: "light", label: "Light", icon: <SunIcon /> },
              { value: "dark", label: "Dark", icon: <MoonIcon /> },
              { value: "system", label: "System", icon: <MonitorIcon /> },
            ]} />
          </div>
        </Section>

        <Section title="Your access">
          <p className="mb-3 text-[14px] text-muted">Your roles:</p>
          <div className="mb-4 flex flex-wrap gap-1.5">
            {me.roles.map((r) => <Badge key={`${r.id}-${r.department}-${r.business_unit}`} tone={roleTone(r.code)}>{r.name}{(r.business_unit || r.department || r.team) && ` · ${r.business_unit || r.department || r.team}`}</Badge>)}
          </div>
          <p className="mb-3 text-[14px] text-muted">So you can:</p>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(CAP_LABELS) as Capability[]).filter((c) => me.capabilities[c]).map((c) => <Badge key={c} tone="neutral">{CAP_LABELS[c]}</Badge>)}
          </div>
          <details className="mt-4 text-[13px]">
            <summary className="cursor-pointer text-muted hover:text-foreground">All permissions and their scope</summary>
            <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
              {Object.entries(me.permissions).map(([code, scope]) => (
                <div key={code} className="flex justify-between gap-3 py-0.5"><span className="font-mono text-[12px]">{code}</span><span className="text-muted">{SCOPE_LABEL[scope]}</span></div>
              ))}
            </div>
          </details>
        </Section>
      </div>
    </div>
  );
}
