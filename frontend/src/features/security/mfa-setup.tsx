"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CopyIcon, DownloadSimpleIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { MfaSetup } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

/** Enrol an authenticator: scan the QR code, confirm a code, then keep the recovery codes. */
export function MfaSetupFlow({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = useMutation({
    mutationFn: () => api.post<MfaSetup>("/auth/mfa/setup"),
    onSuccess: setSetup,
    onError: (e) => setError(errorMessage(e)),
  });
  const confirm = useMutation({
    mutationFn: () => api.post<{ recovery_codes: string[] }>("/auth/mfa/confirm", { code: code.trim() }),
    onSuccess: (d) => { setCodes(d.recovery_codes); setError(null); },
    onError: (e) => setError(e instanceof ApiError ? e.field("code") ?? e.message : errorMessage(e)),
  });

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;

  if (!setup) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-[14px] text-muted">Use an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
        <Button variant="primary" size="sm" loading={start.isPending} onClick={() => start.mutate()}>Set up authenticator</Button>
        {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
      </div>
    );
  }

  return (
    <div className="grid gap-6 sm:grid-cols-[200px_minmax(0,1fr)]">
      <div className="rounded-lg border border-[var(--border)] bg-white p-2 [&_svg]:h-auto [&_svg]:w-full" aria-label="QR code" dangerouslySetInnerHTML={{ __html: setup.qr_svg }} />
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (code.trim()) confirm.mutate(); }}>
        <p className="text-[14px]">1. Scan the QR code with your authenticator app.</p>
        <p className="text-[13px] text-muted">Can&apos;t scan? Enter this key: <code className="font-mono text-[12px] break-all text-foreground">{setup.secret}</code></p>
        <p className="text-[14px]">2. Enter the 6-digit code it shows.</p>
        <Field label="Verification code" required error={error ?? undefined}>
          <Input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" className="max-w-40 tracking-widest tabular" />
        </Field>
        <Button type="submit" variant="primary" size="sm" className="w-fit" loading={confirm.isPending} missing={code.trim().length < 6 && "Enter the 6-digit code"}>Verify and turn on</Button>
      </form>
    </div>
  );
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join("\n");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14px]">Save these recovery codes somewhere safe. Each works once if you lose your phone. They won&apos;t be shown again.</p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg bg-[var(--callout)] px-4 py-3 font-mono text-[13px] sm:w-fit">
        {codes.map((c) => <span key={c}>{c}</span>)}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(text).then(() => toast.success("Copied"))}><CopyIcon /> Copy</Button>
        <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`} download="trawerse-erp-recovery-codes.txt"><Button size="sm" variant="ghost"><DownloadSimpleIcon /> Download</Button></a>
        <Button size="sm" variant="primary" onClick={onDone}>I&apos;ve saved them</Button>
      </div>
    </div>
  );
}
