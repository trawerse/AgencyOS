"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FingerprintIcon, PencilSimpleIcon, PlusIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { fmtDate, fmtRelative, fmtTime } from "@/lib/format";
import { useOnChange, usePeoplePicker } from "@/lib/hooks";
import type { Tone } from "@/lib/meta";
import type { Paginated, UserMini } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Section } from "@/features/settings/section";
import { errorsOf, type Errors } from "@/features/it/common";

type Direction = "AUTO" | "IN" | "OUT";
interface Device {
  id: number; name: string; serial_number: string; location: string; status: "PENDING" | "ACTIVE" | "BLOCKED"; direction: Direction;
  utc_offset_minutes: number; allowed_ips: string[]; import_from: string | null; online: boolean; last_seen_at: string | null;
  last_ip: string | null; refused_at: string | null; refused_ip: string | null;
}
interface Config { min_gap_minutes: number; server: { address: string; port: number; https: boolean } }
interface Enrolment { id: number; device_user_id: string; user: UserMini }
interface Unmatched { device_user_id: string; punches: number; last: string }
interface Punch { id: number; device_name: string; device_user_id: string; user: UserMini | null; punched_at: string; result: "APPLIED" | "UNMATCHED" | "BAD_CLOCK" }

const DIRECTION: Record<Direction, string> = { AUTO: "In and out", IN: "Entry only", OUT: "Exit only" };
const RESULT: Record<Punch["result"], { label: string; tone: Tone }> = {
  APPLIED: { label: "Counted", tone: "green" }, UNMATCHED: { label: "No person linked", tone: "amber" }, BAD_CLOCK: { label: "Device clock is ahead", tone: "red" },
};
const KEY = "attendance-devices";

export default function AttendanceDevicesPage() {
  const config = useQuery({ queryKey: [KEY, "config"], queryFn: () => api.get<Config>("/attendance/devices/config") });
  if (config.isError) return <EmptyState icon={<FingerprintIcon />} title="Couldn't load attendance devices" description={errorMessage(config.error)} />;
  if (!config.data) return <Skeleton className="h-60" />;
  return (
    <div className="flex flex-col gap-10">
      <Devices config={config.data} />
      <People />
      <Punches />
      <Rules key={config.data.min_gap_minutes} config={config.data} />
    </div>
  );
}

function deviceState(d: Device): { label: string; tone: Tone } {
  if (d.status === "PENDING") return { label: "Needs approval", tone: "amber" };
  if (d.status === "BLOCKED") return { label: "Blocked", tone: "red" };
  return d.online ? { label: "Online", tone: "green" } : { label: d.last_seen_at ? "Offline" : "Never connected", tone: "neutral" };
}

function Devices({ config }: { config: Config }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [KEY, "list"], queryFn: () => api.get<Device[]>("/attendance/devices"), refetchInterval: 30_000 });
  const [editing, setEditing] = useState<Device | "new" | null>(null);
  const act = useMutation({
    mutationFn: ({ id, action }: { id: number; action: "approve" | "block" }) => api.post<Device>(`/attendance/devices/${id}/${action}`),
    onSuccess: (d) => { toast.success(d.status === "ACTIVE" ? "Device approved" : "Device blocked"); qc.invalidateQueries({ queryKey: [KEY] }); },
  });
  const { address, port, https } = config.server;
  return (
    <Section title="Devices" description="eSSL and ZKTeco machines that send fingerprint, face or card scans here."
      action={<Button size="sm" variant="primary" onClick={() => setEditing("new")}><PlusIcon /> Add device</Button>}>
      <Callout icon={<FingerprintIcon />} className="mb-4">
        <p>On the machine, open <b>Menu → Comm. → Cloud Server Setting</b> (or <b>ADMS</b>) and enter:</p>
        <p className="mt-1 tabular">Server address <b>{address}</b> · Port <b>{port}</b> · HTTPS <b>{https ? "on" : "off"}</b></p>
        <p className="mt-1 text-[13px] text-muted">It then appears below. Check its serial number against the sticker on the machine before approving it.</p>
      </Callout>
      {q.isError ? <EmptyState title="Couldn't load devices" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-28" /> : q.data.length === 0 ? <EmptyState icon={<FingerprintIcon />} title="No devices yet" /> : (
        <Table hide={{ sm: [2, 3, 4] }}>
          <thead><tr><Th>Device</Th><Th>Serial number</Th><Th>Used for</Th><Th>Last contact</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>{q.data.map((d) => {
            const s = deviceState(d);
            return (
              <Tr key={d.id}>
                <Td><span className="font-medium">{d.name}</span>{d.location && <span className="block text-[12px] text-muted">{d.location}</span>}</Td>
                <Td className="tabular">{d.serial_number}</Td>
                <Td className="text-muted">{DIRECTION[d.direction]}</Td>
                <Td className="text-muted">
                  {d.last_seen_at ? `${fmtRelative(d.last_seen_at)}${d.last_ip ? ` from ${d.last_ip}` : ""}` : "—"}
                  {d.refused_at && <span className="block text-[12px] text-danger-fg">Refused from {d.refused_ip ?? "unknown address"}, {fmtRelative(d.refused_at)}</span>}
                </Td>
                <Td><Badge tone={s.tone}>{s.label}</Badge></Td>
                <Td align="right">
                  {d.status !== "ACTIVE" && <Button size="sm" variant="primary" loading={act.isPending && act.variables.id === d.id} onClick={() => act.mutate({ id: d.id, action: "approve" })}>{d.status === "PENDING" ? "Approve" : "Unblock"}</Button>}
                  {d.status !== "BLOCKED" && <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: d.id, action: "block" })}>Block</Button>}
                  <Button size="icon" variant="ghost" aria-label={`Edit ${d.name}`} onClick={() => setEditing(d)}><PencilSimpleIcon /></Button>
                </Td>
              </Tr>
            );
          })}</tbody>
        </Table>
      )}
      <DeviceDialog device={editing} onClose={() => setEditing(null)} />
    </Section>
  );
}

function DeviceDialog({ device, onClose }: { device: Device | "new" | null; onClose: () => void }) {
  const qc = useQueryClient();
  const d = device === "new" ? null : device;
  const init = () => ({
    name: d?.name ?? "", serial_number: d?.serial_number ?? "", location: d?.location ?? "", direction: d?.direction ?? "AUTO",
    offset: String(d?.utc_offset_minutes ?? 330), ips: d?.allowed_ips.join("\n") ?? "", import_from: d?.import_from ?? "",
  });
  const [f, setF] = useState(init);
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(device === "new" ? "new" : (d?.id ?? null), () => { setF(init()); setErrors({}); });
  const set = (k: keyof ReturnType<typeof init>) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const done = (message: string) => { toast.success(message); qc.invalidateQueries({ queryKey: [KEY] }); onClose(); };
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name, serial_number: f.serial_number, location: f.location, direction: f.direction, utc_offset_minutes: Number(f.offset),
        allowed_ips: f.ips.split(/[\s,]+/).filter(Boolean), import_from: f.import_from || null,
      };
      return d ? api.patch(`/attendance/devices/${d.id}`, body) : api.post("/attendance/devices", body);
    },
    meta: { form: true },
    onSuccess: () => done("Device saved"),
    onError: (e) => setErrors(errorsOf(e)),
  });
  const resend = useMutation({ mutationFn: () => api.post(`/attendance/devices/${d!.id}/resend`), onSuccess: () => done("Restart the device to resend its punches") });
  return (
    <Dialog open={!!device} onOpenChange={(o) => !o && onClose()} title={d ? d.name : "Add device"}
      footer={<>
        {d && <Button variant="ghost" className="mr-auto" loading={resend.isPending} onClick={() => resend.mutate()}>Resend old punches</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} missing={(!f.name.trim() || !f.serial_number.trim()) && "Fill in the name and serial number"} onClick={() => save.mutate()}>Save</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required error={errors.name}><Input value={f.name} onChange={set("name")} placeholder="Front door" /></Field>
        <Field label="Location" error={errors.location}><Input value={f.location} onChange={set("location")} placeholder="Kochi office" /></Field>
        <Field label="Serial number" required error={errors.serial_number} hint="On the sticker, or Menu → System Info"><Input value={f.serial_number} disabled={!!d} onChange={set("serial_number")} /></Field>
        <Field label="Used for" error={errors.direction}><Select value={f.direction} onChange={set("direction")}>{Object.entries(DIRECTION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Count punches from" error={errors.import_from} hint={d ? "Older punches in the device are skipped" : "Blank = from today"}><Input type="date" value={f.import_from} onChange={set("import_from")} /></Field>
        <Field label="Device clock (minutes ahead of UTC)" error={errors.utc_offset_minutes} hint="India is 330"><Input type="number" value={f.offset} onChange={set("offset")} /></Field>
        <Field className="sm:col-span-2" label="Only accept from these internet addresses" error={errors.allowed_ips} hint="Recommended if your office has a fixed address. One per line; blank accepts any."><Textarea rows={2} value={f.ips} onChange={set("ips")} placeholder="203.0.113.7" /></Field>
      </div>
      {errors.form && <p className="mt-3 text-[12px] text-danger-fg">{errors.form}</p>}
    </Dialog>
  );
}

function People() {
  const qc = useQueryClient();
  const links = useQuery({ queryKey: [KEY, "enrolments"], queryFn: () => api.get<Enrolment[]>("/attendance/enrolments") });
  const unmatched = useQuery({ queryKey: [KEY, "unmatched"], queryFn: () => api.get<Unmatched[]>("/attendance/punches/unmatched"), refetchInterval: 30_000 });
  const [adding, setAdding] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Enrolment | null>(null);
  const [wrong, setWrong] = useState(false);
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/attendance/enrolments/${id}`, wrong ? { wrong_person: "true" } : undefined),
    onSuccess: () => { toast.success("Link removed"); setRemoving(null); qc.invalidateQueries({ queryKey: [KEY] }); qc.invalidateQueries({ queryKey: ["attendance"] }); },
  });
  return (
    <Section title="People" description="Link each user number on the devices to a person. The same number must mean the same person on every device."
      action={<Button size="sm" onClick={() => setAdding("")}><PlusIcon /> Link person</Button>}>
      {!!unmatched.data?.length && (
        <Callout tone="yellow" className="mb-4">
          <p className="font-medium">These numbers have punches but no person</p>
          <div className="mt-2 flex flex-wrap gap-2">{unmatched.data.map((u) => (
            <Button key={u.device_user_id} size="sm" className="bg-background" onClick={() => setAdding(u.device_user_id)}>No. {u.device_user_id} · {u.punches} {u.punches === 1 ? "punch" : "punches"}</Button>
          ))}</div>
        </Callout>
      )}
      {links.isError ? <EmptyState title="Couldn't load people" description={errorMessage(links.error)} /> : !links.data ? <Skeleton className="h-28" /> : links.data.length === 0 ? <EmptyState title="Nobody linked yet" /> : (
        <Table>
          <thead><tr><Th>Person</Th><Th>Number on device</Th><Th /></tr></thead>
          <tbody>{links.data.map((e) => (
            <Tr key={e.id}><Td className="font-medium">{e.user.full_name}</Td><Td className="tabular">{e.device_user_id}</Td>
              <Td align="right"><Button size="sm" variant="ghost" onClick={() => { setWrong(false); setRemoving(e); }}>Remove</Button></Td></Tr>
          ))}</tbody>
        </Table>
      )}
      <LinkDialog number={adding} onClose={() => setAdding(null)} />
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} size="sm" title={`Remove the link for ${removing?.user.full_name ?? ""}?`}
        description={wrong ? "Punches counted for this number are taken off this person's attendance. Link the number to the right person to count them there. Days HR has corrected don't change." : "New punches with this number stop counting. Attendance already recorded stays."}
        footer={<><Button variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" loading={del.isPending} onClick={() => removing && del.mutate(removing.id)}>Remove</Button></>}>
        <label className="flex items-center gap-2 text-[14px]"><Checkbox checked={wrong} onChange={(e) => setWrong(e.target.checked)} /> This was the wrong person</label>
      </Dialog>
    </Section>
  );
}

function LinkDialog({ number, onClose }: { number: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const people = usePeoplePicker();
  const [f, setF] = useState({ device_user_id: "", user_id: "" });
  const [errors, setErrors] = useState<Errors>({});
  useOnChange(number, () => { setF({ device_user_id: number ?? "", user_id: "" }); setErrors({}); });
  const save = useMutation({
    mutationFn: () => api.post("/attendance/enrolments", { device_user_id: f.device_user_id, user_id: Number(f.user_id) }),
    meta: { form: true },
    onSuccess: () => { toast.success("Person linked"); qc.invalidateQueries({ queryKey: [KEY] }); qc.invalidateQueries({ queryKey: ["attendance"] }); onClose(); },
    onError: (e) => setErrors(errorsOf(e)),
  });
  return (
    <Dialog open={number !== null} onOpenChange={(o) => !o && onClose()} size="sm" title="Link person" description="Punches already received for this number are counted too."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} missing={(!f.device_user_id.trim() || !f.user_id) && "Choose a number and a person"} onClick={() => save.mutate()}>Link</Button></>}>
      <div className="grid gap-3">
        <Field label="Number on device" required error={errors.device_user_id}><Input value={f.device_user_id} onChange={(e) => setF({ ...f, device_user_id: e.target.value })} /></Field>
        <Field label="Person" required error={errors.user_id}>
          <Select value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })}>
            <option value="">Choose…</option>
            {(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

function Punches() {
  const q = useQuery({ queryKey: [KEY, "punches"], queryFn: () => api.get<Paginated<Punch>>("/attendance/punches", { page_size: 15 }), refetchInterval: 30_000 });
  return (
    <Section title="Latest punches" description="Exactly what the devices sent, newest first.">
      {q.isError ? <EmptyState title="Couldn't load punches" description={errorMessage(q.error)} /> : !q.data ? <Skeleton className="h-28" /> : q.data.results.length === 0 ? <EmptyState title="No punches received yet" /> : (
        <Table hide={{ sm: [3] }}>
          <thead><tr><Th>Time</Th><Th>Person</Th><Th>Device</Th><Th>Result</Th></tr></thead>
          <tbody>{q.data.results.map((p) => (
            <Tr key={p.id}>
              <Td className="tabular whitespace-nowrap">{fmtDate(p.punched_at, "d MMM")}, {fmtTime(p.punched_at)}</Td>
              <Td>{p.user?.full_name ?? <span className="text-muted">No. {p.device_user_id}</span>}</Td>
              <Td className="text-muted">{p.device_name}</Td>
              <Td><Badge tone={RESULT[p.result].tone}>{RESULT[p.result].label}</Badge></Td>
            </Tr>
          ))}</tbody>
        </Table>
      )}
    </Section>
  );
}

function Rules({ config }: { config: Config }) {
  const qc = useQueryClient();
  const [gap, setGap] = useState(String(config.min_gap_minutes));
  const save = useMutation({
    mutationFn: () => api.patch<Config>("/attendance/devices/config", { min_gap_minutes: Number(gap) }),
    onSuccess: (c) => { toast.success("Saved"); qc.setQueryData([KEY, "config"], c); },
  });
  return (
    <Section title="Rules" description="The first punch of the working day is check-in and the last is check-out. Late arrival comes from each person's shift (HR → Shifts).">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Ignore repeat scans within (minutes of arriving)"><Input type="number" min={1} max={240} value={gap} onChange={(e) => setGap(e.target.value)} /></Field>
        <Button loading={save.isPending} disabled={gap === String(config.min_gap_minutes)} onClick={() => save.mutate()}>Save</Button>
      </div>
    </Section>
  );
}
