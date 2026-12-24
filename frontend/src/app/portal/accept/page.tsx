"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { ApiError, errorMessage } from "@/lib/api";
import { portal, setPortalToken } from "@/lib/portal";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export default function AcceptPage() {
  return <Suspense><Accept /></Suspense>;
}

/** Landing page of the invitation email: choose a password. */
function Accept() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const accept = useMutation({
    mutationFn: () => portal.post<{ token: string }>("/portal/auth/accept", { token, password }),
    meta: { form: true },
    onSuccess: (r) => { setPortalToken(r.token); router.replace("/portal/home"); },
  });
  const mismatch = again !== "" && again !== password;
  const fieldErr = accept.error instanceof ApiError ? (accept.error.body as { password?: string[] } | undefined)?.password?.join(" ") : undefined;
  return (
    <div className="flex min-h-dvh items-center justify-center px-6 py-16">
      <form className="w-full max-w-[380px]" onSubmit={(e) => { e.preventDefault(); if (!mismatch) accept.mutate(); }}>
        <p className="text-[12px] font-medium tracking-wide text-subtle uppercase">Customer portal</p>
        <h1 className="mt-2 text-[28px] font-bold">Set your password</h1>
        {!token ? <p className="mt-3 text-[15px] text-muted">This link is incomplete. Open it again from your invitation email.</p> : (
          <div className="mt-6 grid gap-3">
            <Field label="Password" error={fieldErr} hint="At least 8 characters; not just numbers."><Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Field label="Repeat it" error={mismatch ? "The passwords don't match." : undefined}><Input type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
            {accept.isError && !fieldErr && <p className="text-[13px] text-danger-fg">{errorMessage(accept.error)}</p>}
            <Button type="submit" variant="primary" loading={accept.isPending} className="mt-1 w-full justify-center">Continue</Button>
          </div>
        )}
      </form>
    </div>
  );
}
