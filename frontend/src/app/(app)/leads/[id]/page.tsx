"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowsLeftRightIcon, BuildingsIcon, GraduationCapIcon, IdentificationBadgeIcon, StudentIcon, CalendarIcon, ChatCircleTextIcon, CircleHalfIcon, CurrencyInrIcon, DotsThreeIcon, EnvelopeIcon, FlagIcon, FunnelIcon, GlobeIcon, MapPinIcon, MegaphoneIcon, PhoneIcon, PlusIcon, SealCheckIcon, TagIcon, TrashIcon, TrophyIcon, UserIcon, UserSwitchIcon, WarningIcon, WhatsappLogoIcon, XCircleIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ACTIVITY_KIND, COLOR_TONE, OUTCOME, useCrmMeta, type Activity, type Lead, type Stage, type TimelineItem } from "@/lib/crm";
import { fmtDate, fmtRelative } from "@/lib/format";
import { RequireCapability } from "@/components/shell/guard";
import { Crumb } from "@/components/shell/crumb";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ConfirmDialog, EmptyState, Prop, Skeleton } from "@/components/ui/misc";
import { Attachments } from "@/features/records/attachments";
import { FollowUp, LeadStatusBadge, Money, PriorityBadge } from "@/features/crm/bits";
import { AssignDialog, CompleteActivityDialog, LogActivityDialog, LostDialog, ScheduleDialog } from "@/features/crm/lead-actions";
import { LeadContacts } from "@/features/crm/lead-contacts";
import { AdmitDialog } from "@/features/academy/dialogs";
import { StudentDialog } from "@/features/admissions/dialogs";
import { CandidateDialog } from "@/features/recruitment/dialogs";
import { LeadQuotations } from "@/features/sales/related";
import { hasPermission, useMe } from "@/lib/session";
import { useRouteParam } from "@/lib/route-param";

export default function LeadPage() {
  return <RequireCapability cap="view_leads"><LeadDetail /></RequireCapability>;
}

function LeadDetail() {
  const id = useRouteParam();
  const lid = Number(id);
  const router = useRouter();
  const qc = useQueryClient();
  const meta = useCrmMeta();
  const lead = useQuery({ queryKey: ["lead", lid], queryFn: () => api.get<Lead>(`/crm/leads/${lid}`) });
  const timeline = useQuery({ queryKey: ["lead-timeline", lid], queryFn: () => api.get<TimelineItem[]>(`/crm/leads/${lid}/timeline`), enabled: !!lead.data });
  const [logging, setLogging] = useState<null | "CALL" | "WHATSAPP" | "NOTE" | "MEETING" | "VISIT">(null);
  const [scheduling, setScheduling] = useState(false);
  const [assign, setAssign] = useState<null | "assign" | "transfer">(null);
  const [lostStage, setLostStage] = useState<Stage | null>(null);
  const [completing, setCompleting] = useState<Activity | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [admitting, setAdmitting] = useState(false);
  const [registering, setRegistering] = useState<null | "candidate" | "student">(null);
  const me = useMe();
  const refresh = () => { qc.invalidateQueries({ queryKey: ["lead", lid] }); qc.invalidateQueries({ queryKey: ["lead-timeline", lid] }); qc.invalidateQueries({ queryKey: ["leads"] }); };
  const move = useMutation({
    mutationFn: (stage: Stage) => api.post<Lead>(`/crm/leads/${lid}/move`, { stage_id: stage.id, version: lead.data?.version }),
    onSuccess: (l) => { toast.success(`Moved to ${l.stage.name}`); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const del = useMutation({ mutationFn: () => api.del(`/crm/leads/${lid}`), onSuccess: () => { toast.success("Lead deleted"); router.replace("/leads"); } });

  if (lead.isError) return <EmptyState className="py-24" icon={<FunnelIcon />} title="Lead not found" description="It may have been merged, deleted, or moved to a division you can't see." action={<Link href="/leads"><Button>Back to leads</Button></Link>} />;
  const l = lead.data;
  if (!l) return <div className="space-y-4"><Skeleton className="h-12 w-72" /><Skeleton className="h-64 max-w-xl" /></div>;
  const pipeline = meta.data?.pipelines.find((p) => p.id === l.pipeline_id);
  const stages = pipeline?.stages ?? [];
  const open = l.status !== "WON" && l.status !== "LOST";
  const canAdmit = open && !!me.features?.academy && hasPermission(me, "academy.create");
  // Job-consultancy leads become candidates; education-consultancy leads become students (assumption A3.6).
  const dcode = l.department?.code ?? "";
  const canCandidate = ["FJC", "FAJ"].includes(dcode) && !!me.features?.recruitment && hasPermission(me, "recruitment.create");
  const canStudent = ["SAC", "IEC"].includes(dcode) && !!me.features?.admissions && hasPermission(me, "admissions.create");
  const can = l.permissions;
  const planned = (timeline.data ?? []).filter((i): i is Extract<TimelineItem, { type: "activity" }> => i.type === "activity" && i.activity.status === "PLANNED")
    .map((i) => i.activity).sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const history = (timeline.data ?? []).filter((i) => !(i.type === "activity" && i.activity.status === "PLANNED"));
  const pick = (s: Stage) => (s.kind === "LOST" ? setLostStage(s) : move.mutate(s));
  const phoneDigits = l.phone.replace(/\D/g, "");

  return (
    <div>
      <Crumb label={`${l.code} ${l.name}`} />
      <header>
        <p className="font-mono text-[13px] text-muted">{l.code}</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <h1 className="min-w-0 text-[32px] leading-[1.2] font-bold sm:text-[40px]">{l.name}</h1>
          <div className="flex flex-wrap gap-1">
            {can.edit && <Button size="sm" variant="ghost" onClick={() => setLogging("CALL")}><PhoneIcon /> Log call</Button>}
            {can.edit && <Button size="sm" variant="ghost" onClick={() => setScheduling(true)}><PlusIcon /> Schedule</Button>}
            {can.edit && open && <Button size="sm" variant="primary" onClick={() => api.post(`/crm/leads/${lid}/convert`).then(() => { toast.success("Converted"); refresh(); }, (e) => toast.error(errorMessage(e)))}><TrophyIcon /> Convert</Button>}
            {(can.edit || can.assign || can.transfer || can.delete) && (
              <Menu>
                <MenuTrigger asChild><Button size="icon" variant="ghost" aria-label="More"><DotsThreeIcon /></Button></MenuTrigger>
                <MenuContent>
                  {can.edit && <MenuItem onSelect={() => setLogging("WHATSAPP")}><WhatsappLogoIcon /> Log WhatsApp</MenuItem>}
                  {can.edit && <MenuItem onSelect={() => setLogging("MEETING")}><CalendarIcon /> Log meeting</MenuItem>}
                  {can.edit && <MenuItem onSelect={() => setLogging("VISIT")}><MapPinIcon /> Log visit</MenuItem>}
                  {can.edit && <MenuItem onSelect={() => setLogging("NOTE")}><ChatCircleTextIcon /> Add note</MenuItem>}
                  {canAdmit && <MenuItem onSelect={() => setAdmitting(true)}><GraduationCapIcon /> Admit to academy…</MenuItem>}
                  {canCandidate && <MenuItem onSelect={() => setRegistering("candidate")}><IdentificationBadgeIcon /> Register as candidate…</MenuItem>}
                  {canStudent && <MenuItem onSelect={() => setRegistering("student")}><StudentIcon /> Register as student…</MenuItem>}
                  <MenuSeparator />
                  {(can.assign || can.request_reassignment) && <MenuItem onSelect={() => setAssign("assign")}><UserSwitchIcon /> {can.assign ? "Reassign…" : "Request reassignment…"}</MenuItem>}
                  {(can.transfer || can.edit) && <MenuItem onSelect={() => setAssign("transfer")}><ArrowsLeftRightIcon /> {can.transfer ? "Transfer to department…" : "Request transfer…"}</MenuItem>}
                  {can.edit && open && stages.find((s) => s.kind === "LOST") && <MenuItem onSelect={() => setLostStage(stages.find((s) => s.kind === "LOST")!)}><XCircleIcon /> Mark as lost…</MenuItem>}
                  {can.delete && <><MenuSeparator /><MenuItem onSelect={() => setDeleting(true)} danger><TrashIcon /> Delete</MenuItem></>}
                </MenuContent>
              </Menu>
            )}
          </div>
        </div>
      </header>

      {/* Stage bar: Notion-style status steps; click to move. */}
      {stages.length > 0 && (
        <div className="mt-5 flex gap-1 overflow-x-auto pb-1 scrollbar-none" role="list" aria-label="Pipeline stages">
          {stages.filter((s) => s.kind !== "LOST" || l.stage.id === s.id).map((s) => {
            const current = s.id === l.stage.id;
            const currentPos = stages.find((x) => x.id === l.stage.id)?.position ?? -1;
            const passed = s.position < currentPos && l.stage.kind !== "LOST";
            return (
              <button key={s.id} role="listitem" type="button" disabled={!can.edit || current || move.isPending} onClick={() => pick(s)}
                title={s.required_fields.length ? `Needs: ${s.required_fields.join(", ")}` : undefined}
                className={cn("h-7 shrink-0 rounded-md px-2.5 text-[13px] whitespace-nowrap transition-colors duration-[20ms] disabled:cursor-default",
                  current ? "bg-foreground font-medium text-background" : passed ? "bg-active text-foreground hover:bg-hover" : "text-muted hover:bg-hover")}>
                {s.name}
              </button>
            );
          })}
        </div>
      )}

      {l.sla_breached_at && !l.first_contacted_at && (
        <Callout className="mt-4 max-w-3xl" tone="red" icon={<WarningIcon />}>First contact was due {fmtRelative(l.first_contact_due_at!)}. Call now and log it.</Callout>
      )}
      {l.status === "LOST" && <Callout className="mt-4 max-w-3xl" icon={<XCircleIcon />}>Lost · {l.lost_reason?.name}{l.lost_note && ` — ${l.lost_note}`}</Callout>}

      <div className="mt-6 grid gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="-ml-1.5 flex flex-col">
          <Prop icon={<CircleHalfIcon />} label="Status"><span className="flex items-center gap-1.5"><LeadStatusBadge status={l.status} /><Badge tone={COLOR_TONE[l.stage.color]}>{l.stage.name}</Badge></span></Prop>
          <Prop icon={<CalendarIcon />} label="Next follow-up"><FollowUp at={l.next_follow_up_at} state={l.follow_up_state} action={l.next_action} /></Prop>
          <Prop icon={<UserIcon />} label="Owner">{l.owner ? <span className="flex items-center gap-1.5"><Avatar user={l.owner} size="xs" />{l.owner.full_name}</span> : <span className="text-subtle">Unassigned</span>}</Prop>
          <Prop icon={<PhoneIcon />} label="Phone">{l.phone ? <span className="flex items-center gap-2"><a href={`tel:${l.phone}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{l.phone}</a>{phoneDigits && <a href={`https://wa.me/${phoneDigits}`} target="_blank" rel="noreferrer" className="text-muted hover:text-foreground" aria-label="WhatsApp"><WhatsappLogoIcon className="size-4" /></a>}</span> : <span className="text-subtle">Empty</span>}</Prop>
          <Prop icon={<EnvelopeIcon />} label="Email">{l.email ? <a href={`mailto:${l.email}`} className="truncate underline decoration-[var(--border-strong)] underline-offset-2">{l.email}</a> : <span className="text-subtle">Empty</span>}</Prop>
          {l.company && <Prop icon={<BuildingsIcon />} label="Company">{l.company}</Prop>}
          {l.city && <Prop icon={<MapPinIcon />} label="City">{l.city}</Prop>}
          <Prop icon={<SealCheckIcon />} label="Interested in">{l.interest || <span className="text-subtle">Empty</span>}</Prop>
          {l.expected_revenue !== undefined && <Prop icon={<CurrencyInrIcon />} label="Expected value"><Money value={l.expected_revenue} /></Prop>}
          <Prop icon={<FlagIcon />} label="Priority"><PriorityBadge priority={l.priority} /></Prop>
          <Prop icon={<BuildingsIcon />} label="Division">{[l.department?.name, l.business_unit?.name].filter(Boolean).join(" › ")}</Prop>
          {l.origin_department && <Prop icon={<MegaphoneIcon />} label="Raised by">{l.origin_department.name}</Prop>}
          <Prop icon={<GlobeIcon />} label="Source">{l.source?.name ?? <span className="text-subtle">Unknown</span>}{l.campaign && <span className="ml-1.5 text-muted">· {l.campaign.name}</span>}</Prop>
          {l.tags.length > 0 && <Prop icon={<TagIcon />} label="Tags"><span className="flex flex-wrap gap-1">{l.tags.map((t) => <Badge key={t.id} tone={COLOR_TONE[t.color]}>{t.name}</Badge>)}</span></Prop>}
          {l.contact && <Prop icon={<UserIcon />} label="Contact"><Link href={`/contacts/${l.contact.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{l.contact.name}</Link></Prop>}
          {l.account && <Prop icon={<BuildingsIcon />} label="Customer"><Link href={`/clients/${l.account.id}`} className="underline decoration-[var(--border-strong)] underline-offset-2">{l.account.name}</Link></Prop>}
          <Prop icon={<CalendarIcon />} label="Created">{fmtDate(l.created_at, "d MMM yyyy, h:mm a")}{l.created_by && <span className="ml-1 text-muted">by {l.created_by.full_name}</span>}</Prop>
          {l.notes && <Callout className="mt-4" icon={<ChatCircleTextIcon />}><p className="whitespace-pre-wrap">{l.notes}</p></Callout>}
          <LeadContacts leadId={l.id} canEdit={can.edit} />
          <div className="mt-8"><Attachments entity="crm.lead" objectId={l.id} canUpload={can.edit} /></div>
          <LeadQuotations lead={l} />
        </div>

        <div className="min-w-0">
          <h2 className="mb-2 text-[12px] font-medium text-subtle">Planned</h2>
          {planned.length === 0 ? <p className="mb-6 px-1 text-[14px] text-subtle">{open ? "Nothing planned. Every open lead needs a next step." : "Nothing planned."}</p> : (
            <div className="rows mb-6">
              {planned.map((a) => (
                <div key={a.id} className="flex items-center gap-2 px-1 py-2 text-[14px]">
                  <button type="button" disabled={!a.can_edit} onClick={() => setCompleting(a)} aria-label="Mark done"
                    className="flex size-[18px] shrink-0 items-center justify-center rounded-full shadow-[inset_0_0_0_1.5px_var(--border-strong)] hover:bg-hover disabled:opacity-40" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{a.subject}{a.is_next_step && <Badge tone="blue" className="ml-1.5">Next step</Badge>}</span>
                    <span className={cn("text-[12px]", a.is_overdue ? "text-danger-fg" : "text-muted")}>{ACTIVITY_KIND[a.kind]} · {a.due_at ? fmtDate(a.due_at, "d MMM, h:mm a") : "No date"} · {a.owner?.full_name ?? "—"}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
          <h2 className="mb-2 text-[12px] font-medium text-subtle">History</h2>
          {!timeline.data ? <Skeleton className="h-40" /> : <Timeline items={history} />}
        </div>
      </div>

      {logging && <LogActivityDialog lead={l} kind={logging} open={!!logging} onOpenChange={(o) => !o && setLogging(null)} />}
      <ScheduleDialog lead={l} open={scheduling} onOpenChange={setScheduling} />
      {assign && <AssignDialog lead={l} mode={assign} open={!!assign} onOpenChange={(o) => !o && setAssign(null)} />}
      <LostDialog lead={l} stage={lostStage} open={!!lostStage} onOpenChange={(o) => !o && setLostStage(null)} />
      {canAdmit && <AdmitDialog open={admitting} onOpenChange={setAdmitting} defaults={{ lead_id: l.id, interest: l.interest }} />}
      {registering === "candidate" && <CandidateDialog open onOpenChange={() => setRegistering(null)} lead={{ id: l.id, name: l.name }} departmentId={l.department?.id} />}
      {registering === "student" && <StudentDialog open onOpenChange={() => setRegistering(null)} lead={{ id: l.id, name: l.name }} departmentId={l.department?.id} />}
      <CompleteActivityDialog activity={completing} open={!!completing} onOpenChange={(o) => !o && setCompleting(null)} />
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} title={`Delete ${l.code}?`} description="It moves to the lead bin, where it can be restored. Its planned follow-ups are cancelled." confirmLabel="Delete" danger reversible loading={del.isPending} onConfirm={() => del.mutate()} />
    </div>
  );
}

function Timeline({ items }: { items: TimelineItem[] }) {
  if (!items.length) return <p className="px-1 text-[14px] text-subtle">No history yet.</p>;
  return (
    <ol className="flex flex-col gap-4">
      {items.map((i, n) => (
        <li key={`${i.type}-${n}`} className="text-[14px]">
          <TimelineEntry item={i} />
          <p className="text-[12px] text-subtle">{fmtDate(i.at, "d MMM yyyy, h:mm a")}</p>
        </li>
      ))}
    </ol>
  );
}

function TimelineEntry({ item: i }: { item: TimelineItem }) {
  if (i.type === "activity") {
    const a = i.activity;
    return (
      <div>
        <p><span className="font-medium">{ACTIVITY_KIND[a.kind]}</span>{a.status === "CANCELLED" && <span className="text-muted"> (cancelled)</span>} · {a.subject}
          {a.outcome && <Badge tone={a.outcome === "INTERESTED" ? "green" : a.outcome === "NOT_INTERESTED" ? "red" : "neutral"} className="ml-1.5">{OUTCOME[a.outcome] ?? a.outcome}</Badge>}
          {a.rating && <span className="ml-1.5 text-warning">{"★".repeat(a.rating)}</span>}
        </p>
        {a.body && <p className="mt-0.5 whitespace-pre-wrap text-muted">{a.body}</p>}
        <p className="text-[12px] text-muted">{a.completed_by?.full_name ?? a.owner?.full_name}{a.duration_minutes ? ` · ${a.duration_minutes} min` : ""}</p>
      </div>
    );
  }
  if (i.type === "stage") {
    const s = i.stage;
    return <p>{s.from_stage ? <>Moved from <span className="font-medium">{s.from_stage}</span> to <span className="font-medium">{s.to_stage}</span></> : <>Created in <span className="font-medium">{s.to_stage}</span></>}{s.changed_by && <span className="text-muted"> · {s.changed_by.full_name}</span>}</p>;
  }
  if (i.type === "assignment") {
    const a = i.assignment;
    const where = a.from_department && a.to_department && a.from_department !== a.to_department ? ` (${a.from_department} → ${a.to_department})` : "";
    return (
      <div>
        <p>{a.to_user ? <>Assigned to <span className="font-medium">{a.to_user.full_name}</span></> : "Unassigned"}{a.from_user && <span className="text-muted"> from {a.from_user.full_name}</span>}{where}<span className="text-muted"> · {a.method.toLowerCase().replace("_", " ")}{a.assigned_by ? ` by ${a.assigned_by.full_name}` : ""}</span></p>
        {a.reason && <p className="text-muted">“{a.reason}”</p>}
      </div>
    );
  }
  const c = i.change;
  return <p>{c.verb === "lead.merged" ? <>Merged {String(c.meta?.merged ?? "a duplicate")} into this lead</> : <>Edited {Object.keys(c.changes ?? {}).join(", ").replaceAll("_", " ")}</>}<span className="text-muted"> · {c.actor}</span></p>;
}
