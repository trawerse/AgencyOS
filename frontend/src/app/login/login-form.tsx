"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CaretRightIcon, CircleNotchIcon } from "@phosphor-icons/react";
import { api, ApiError } from "@/lib/api";
import type { Me } from "@/lib/types";
import { roleTone } from "@/lib/meta";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Logo } from "@/components/shell/sidebar";

const SHOW_DEMO = process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS !== "false";
const DEMO_PASSWORD = "Agency@2026";
const DEMO = [
  { id: 1, initials: "MK", email: "admin@agencyos.dev", name: "Maya Kapoor", role: "administrator", roleName: "Administrator", note: "Everything: roles, settings, audit log" },
  { id: 2, initials: "SG", email: "coo@agencyos.dev", name: "Shalini Gupta", role: "coo", roleName: "COO", note: "Every operating department" },
  { id: 3, initials: "ST", email: "sara@agencyos.dev", name: "Sara Thomas", role: "department_head", roleName: "Department head", note: "FyndAds: Agency and Academy" },
  { id: 4, initials: "AM", email: "arjun@agencyos.dev", name: "Arjun Mehta", role: "department_head", roleName: "Department head", note: "Fynd Tech: IT projects and academy" },
  { id: 5, initials: "PN", email: "hr@agencyos.dev", name: "Priya Nair", role: "hr_executive", roleName: "HR executive", note: "People, attendance and leave" },
  { id: 6, initials: "RV", email: "rahul@agencyos.dev", name: "Rahul Verma", role: "developer", roleName: "Developer", note: "Own tasks, time and leave" },
  { id: 7, initials: "KS", email: "kabir@agencyos.dev", name: "Kabir Sethi", role: "central_sales_head", roleName: "Central Sales head", note: "Campaigns and lead routing for every division" },
  { id: 8, initials: "AR", email: "aisha@agencyos.dev", name: "Aisha Rahman", role: "sales_executive", roleName: "Sales executive", note: "Own FyndAds Agency leads and follow-ups" },
  { id: 9, initials: "DM", email: "divya@agencyos.dev", name: "Divya Menon", role: "business_unit_head", roleName: "Business unit head", note: "FyndAds Academy: courses, batches, fees" },
  { id: 10, initials: "NV", email: "nisha@agencyos.dev", name: "Nisha Varghese", role: "counsellor", roleName: "Counsellor", note: "Academy admissions and fee collection" },
  { id: 11, initials: "MP", email: "manoj@agencyos.dev", name: "Manoj Pillai", role: "trainer", roleName: "Trainer", note: "Own batches: attendance and marks" },
];

type LoginResult = Me | { mfa_required: true; mfa_token: string };

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");

  function done(me: Me) {
    qc.setQueryData(["me"], me);
    const next = params.get("next");
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
  }

  async function signIn(e: string, p: string) {
    setError(null);
    setLoading(e);
    try {
      const res = await api.post<LoginResult>("/auth/login", { email: e, password: p });
      if ("mfa_required" in res) {
        setChallenge(res.mfa_token);
        setLoading(null);
        return;
      }
      done(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to reach the server.");
      setLoading(null);
    }
  }

  async function verify() {
    setError(null);
    setLoading("mfa");
    try {
      done(await api.post<Me>("/auth/login/mfa", { mfa_token: challenge, code: code.trim() }));
    } catch (err) {
      if (err instanceof ApiError && err.code === "mfa_expired") setChallenge(null);
      setError(err instanceof ApiError ? err.field("code") ?? err.message : "Unable to reach the server.");
      setLoading(null);
    }
  }

  if (challenge) {
    return (
      <div className="w-full max-w-[320px]">
        <div className="flex flex-col items-center text-center">
          <Logo className="size-12 rounded-[10px] [&_svg]:size-7" />
          <h1 className="mt-5 text-[22px] leading-tight font-semibold">Two-step verification</h1>
          <p className="mt-1 text-[14px] text-muted">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
        </div>
        <form className="mt-8 flex flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); if (code.trim()) verify(); }}>
          <Field label="Verification code">
            <Input autoFocus inputMode="text" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)}
              placeholder="123456" aria-invalid={!!error || undefined} className="h-9 tracking-widest tabular" />
          </Field>
          {error && <p role="alert" className="text-[12px] text-danger-fg animate-fade">{error}</p>}
          <Button type="submit" variant="primary" size="lg" className="mt-1 w-full" disabled={!code.trim() || !!loading} loading={loading === "mfa"}>Verify</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => { setChallenge(null); setCode(""); setError(null); }}>Use a different account</Button>
        </form>
      </div>
    );
  }

  const canSubmit = email.trim() && password;
  const busy = loading === email.trim() && !!loading;

  return (
    <div className="w-full max-w-[320px]">
      <div className="flex flex-col items-center text-center">
        <Logo className="size-12 rounded-[10px] [&_svg]:size-7" />
        <h1 className="mt-5 text-[22px] leading-tight font-semibold">Log in to Trawerse ERP</h1>
        <p className="mt-1 text-[14px] text-muted">Every division, team and record in one place.</p>
      </div>

      <form className="mt-8 flex flex-col gap-3" onSubmit={(ev) => { ev.preventDefault(); if (canSubmit) signIn(email.trim(), password); }}>
        <Field label="Email">
          <Input type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter your email address…" aria-invalid={!!error || undefined} className="h-9" />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password…" aria-invalid={!!error || undefined} className="h-9" />
        </Field>
        {error && <p role="alert" className="text-[12px] text-danger-fg animate-fade">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="mt-1 w-full" disabled={!canSubmit || !!loading} loading={busy}>Continue</Button>
      </form>

      {SHOW_DEMO && (
        <div className="mt-10">
          <p className="pb-1 text-[12px] font-medium text-subtle">Try a demo account</p>
          <div className="rows">
            {DEMO.map((d) => (
              <button
                key={d.email}
                type="button"
                disabled={!!loading}
                onClick={() => signIn(d.email, DEMO_PASSWORD)}
                className="flex w-full items-center gap-2.5 px-1 py-2 text-left hover-fill disabled:opacity-60"
              >
                <Avatar user={d} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-medium">{d.name}</span>
                    <Badge tone={roleTone(d.role)}>{d.roleName}</Badge>
                  </div>
                  <p className="truncate text-[12px] text-muted">{d.note}</p>
                </div>
                {loading === d.email ? <CircleNotchIcon className="size-4 animate-spin text-subtle" /> : <CaretRightIcon className="size-4 text-subtle" />}
              </button>
            ))}
          </div>
          <p className="mt-3 text-center text-[12px] text-subtle">Demo password: <span className="text-muted">{DEMO_PASSWORD}</span></p>
        </div>
      )}
    </div>
  );
}
