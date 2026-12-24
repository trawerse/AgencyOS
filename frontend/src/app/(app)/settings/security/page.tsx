"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DesktopIcon, DeviceMobileIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { fmtRelative } from "@/lib/format";
import type { LoginEvent, MfaStatus, Paginated, UserSession } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { LoginHistory } from "@/features/people/access-panel";
import { MfaSetupFlow, RecoveryCodes } from "@/features/security/mfa-setup";
import { Section } from "@/features/settings/section";

export default function SecuritySettingsPage() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["mfa"], queryFn: () => api.get<MfaStatus>("/auth/mfa") });
  const sessions = useQuery({
    queryKey: ["my-sessions"],
    queryFn: () => api.get<Paginated<UserSession> | UserSession[]>("/auth/sessions"),
    select: (d) => (Array.isArray(d) ? d : d.results),
  });
  const history = useQuery({ queryKey: ["my-logins"], queryFn: () => api.get<LoginEvent[]>("/auth/login-history") });
  const [enrolling, setEnrolling] = useState(false);
  const [prompt, setPrompt] = useState<null | "disable" | "codes">(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["mfa"] }); qc.invalidateQueries({ queryKey: ["me"] }); };

  const revoke = useMutation({
    mutationFn: (id: number | "others") => id === "others" ? api.post("/auth/sessions/revoke-others") : api.post(`/auth/sessions/${id}/revoke`),
    onSuccess: () => { toast.success("Signed out"); qc.invalidateQueries({ queryKey: ["my-sessions"] }); },
  });

  const s = status.data;
  return (
    <div className="flex max-w-3xl flex-col gap-12">
      <Section title="Two-step verification" description="A code from your phone in addition to your password."
        action={s && (s.enrolled ? <Badge tone="green">On</Badge> : <Badge tone={s.required ? "red" : "neutral"}>{s.required ? "Required for your role" : "Off"}</Badge>)}>
        {!s ? <Skeleton className="h-16" /> : s.enrolled ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-[14px] text-muted">{s.recovery_codes_left} of 10 recovery codes left.</p>
            <Button size="sm" variant="ghost" onClick={() => setPrompt("codes")}>New recovery codes</Button>
            {!s.required && <Button size="sm" variant="ghost" className="text-danger-fg" onClick={() => setPrompt("disable")}>Turn off</Button>}
          </div>
        ) : enrolling ? <MfaSetupFlow onDone={() => { setEnrolling(false); refresh(); }} /> : (
          <Button size="sm" variant="primary" onClick={() => setEnrolling(true)}>Turn on</Button>
        )}
      </Section>

      <Section title="Where you're signed in" action={(sessions.data?.length ?? 0) > 1 && <Button size="sm" variant="ghost" onClick={() => revoke.mutate("others")}>Sign out other sessions</Button>}>
        {!sessions.data ? <Skeleton className="h-16" /> : (
          <div className="rows">
            {sessions.data.filter((x) => !x.revoked_at).map((x) => (
              <div key={x.id} className="flex min-h-[40px] items-center gap-3 px-1 py-1.5 text-[14px]">
                {x.kind === "MOBILE" ? <DeviceMobileIcon className="size-[18px] text-subtle" /> : <DesktopIcon className="size-[18px] text-subtle" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate">{x.device_name || "Unknown device"} {x.is_current && <Badge tone="blue" className="ml-1">This device</Badge>}</p>
                  <p className="truncate text-[12px] text-muted">{x.ip ?? "Unknown IP"} · active {fmtRelative(x.last_seen_at)}</p>
                </div>
                {!x.is_current && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(x.id)}>Sign out</Button>}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Recent sign-in activity" description="Report anything you don't recognise to an administrator.">
        {!history.data ? <Skeleton className="h-24" /> : <LoginHistory events={history.data.slice(0, 20)} />}
      </Section>

      <ConfirmWithCode mode={prompt} onClose={() => setPrompt(null)} onChanged={refresh} />
    </div>
  );
}

/** Turning MFA off needs the password; new recovery codes need a current code. */
function ConfirmWithCode({ mode, onClose, onChanged }: { mode: null | "disable" | "codes"; onClose: () => void; onChanged: () => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const run = useMutation({
    mutationFn: () => mode === "disable"
      ? api.post("/auth/mfa/disable", { password: value })
      : api.post<{ recovery_codes: string[] }>("/auth/mfa/recovery-codes", { code: value.trim() }),
    onSuccess: (d) => {
      onChanged();
      if (mode === "codes" && d) setCodes((d as { recovery_codes: string[] }).recovery_codes);
      else { toast.success("Two-step verification turned off"); close(); }
    },
    onError: (e) => setError(e instanceof ApiError ? e.field("password") ?? e.field("code") ?? e.message : errorMessage(e)),
  });
  function close() { setValue(""); setError(null); setCodes(null); onClose(); }
  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && close()} size="sm"
      title={mode === "disable" ? "Turn off two-step verification?" : "Generate new recovery codes"}
      description={codes ? undefined : mode === "disable" ? "Enter your password to confirm." : "Your old codes stop working. Enter a code from your authenticator."}
      footer={codes ? undefined : <><Button variant="ghost" onClick={close}>Cancel</Button><Button variant={mode === "disable" ? "danger" : "primary"} loading={run.isPending} missing={!value && (mode === "disable" ? "Enter your password" : "Enter the verification code")} onClick={() => run.mutate()}>Confirm</Button></>}>
      {codes ? <RecoveryCodes codes={codes} onDone={close} /> : (
        <Field label={mode === "disable" ? "Password" : "Verification code"} required error={error ?? undefined}>
          <Input autoFocus type={mode === "disable" ? "password" : "text"} value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      )}
    </Dialog>
  );
}
