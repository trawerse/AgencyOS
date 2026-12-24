"use client";

import { CaretDownIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Textarea, Field } from "./input";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("shimmer rounded-lg", className)} />;
}

export function EmptyState({
  icon, title, description, action, className,
}: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center animate-fade", className)}>
      {icon && <div className="mb-3 text-subtle [&_svg]:size-8">{icon}</div>}
      <p className="text-[14px] font-medium text-muted">{title}</p>
      {description && <p className="mt-1 max-w-sm text-[14px] text-subtle">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Plain gray icon, the way Notion shows page icons inline. */
export function IconTile({ children, size = "md", className }: { color?: string; children: React.ReactNode; size?: "sm" | "md" | "lg"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center text-muted",
        size === "sm" && "size-5 [&_svg]:size-4",
        size === "md" && "size-6 [&_svg]:size-[18px]",
        size === "lg" && "size-8 [&_svg]:size-6",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Notion page header: large page icon, 40px bold title, actions on the right. */
export function PageHeader({
  title, description, actions, children, icon,
}: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4">
      {icon && <div className="text-muted [&_svg]:size-[52px] max-sm:[&_svg]:size-10 [@media(max-height:520px)]:hidden">{icon}</div>}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[32px] leading-[1.2] font-bold sm:text-[40px]">{title}</h1>
          {description && <p className="mt-1.5 text-[16px] text-muted">{description}</p>}
        </div>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

const tabCls = (on: boolean) =>
  cn(
    "relative flex h-[34px] shrink-0 items-center gap-1.5 px-0.5 text-[14px] whitespace-nowrap transition-colors duration-[20ms] [&_svg]:size-4",
    "after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:rounded-full",
    on ? "font-medium text-foreground after:bg-foreground" : "text-muted hover:text-foreground",
  );

/** Notion database view tabs: text tabs on a hairline, active one underlined. */
export function Tabs({
  value, onValueChange, items, className,
}: {
  value: string;
  onValueChange: (v: string) => void;
  items: { value: string; label: React.ReactNode; count?: number }[];
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setEdge({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    // Bring the active tab into view when the bar is wider than the page.
    const active = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (active && (active.offsetLeft + active.offsetWidth > el.clientWidth || active.offsetLeft < el.scrollLeft)) {
      el.scrollLeft = active.offsetLeft - 24;
    }
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
  }, [value, items.length]);
  const fade = edge.left && edge.right ? "[mask-image:linear-gradient(to_right,transparent,black_28px,black_calc(100%-28px),transparent)]"
    : edge.right ? "[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)]"
    : edge.left ? "[mask-image:linear-gradient(to_right,transparent,black_28px)]" : "";
  return (
    <div ref={ref} className={cn("overflow-x-auto shadow-[inset_0_-1px_0_var(--border)] scrollbar-none", fade, className)}>
      <div role="tablist" className="flex gap-4">
        {items.map((it) => {
          const on = it.value === value;
          return (
            <button key={it.value} type="button" role="tab" aria-selected={on} onClick={() => onValueChange(it.value)} className={tabCls(on)}>
              {it.label}
              {it.count !== undefined && it.count > 0 && <span className="text-[12px] text-subtle tabular">{it.count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Compact view switcher (Notion's view tabs with icons). */
export function Segmented<T extends string>({
  value, onChange, options, size = "md",
}: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode; icon?: React.ReactNode }[]; size?: "sm" | "md" }) {
  return (
    <div className="flex w-fit max-w-full gap-0.5 overflow-x-auto scrollbar-none">
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors duration-[20ms] [&_svg]:size-4",
              size === "md" ? "h-7 px-2 text-[14px]" : "h-6 px-1.5 text-[13px]",
              on ? "bg-active font-medium text-foreground" : "text-muted hover:bg-hover",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Confirmation dialog with an optional required note (used for rejections / change requests). */
export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel = "Confirm", danger, noteLabel, noteRequired, reversible, onConfirm, loading,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  noteLabel?: string;
  noteRequired?: boolean;
  /** Leaves out the "can't be undone" line. */
  reversible?: boolean;
  loading?: boolean;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => { if (!o) setNote(""); onOpenChange(o); }}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            className={danger ? "bg-danger text-white shadow-none hover:bg-[rgb(222,70,70)]" : undefined}
            missing={noteRequired && !note.trim() && `Fill in “${noteLabel ?? "Note"}” first`}
            loading={loading}
            onClick={() => { onConfirm(note); }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {noteLabel ? (
        <Field label={noteLabel} required={noteRequired}>
          <Textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} rows={4} />
        </Field>
      ) : reversible ? null : (
        <p className="text-[14px] text-muted">This action can&apos;t be undone.</p>
      )}
    </Dialog>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex items-center font-sans text-[12px] text-subtle">{children}</kbd>;
}

/** Notion database toolbar: view tabs on the left, filters and "New" on the right, hairline below. */
export function ViewBar({ views, children, className }: { views?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1.5 pb-1.5 shadow-[inset_0_-1px_0_var(--border)]", className)}>
      {views && <div className="min-w-0">{views}</div>}
      {children && <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">{children}</div>}
    </div>
  );
}

/** Notion page property row: icon + gray label, value on the right. */
export function Prop({ icon, label, children, className }: { icon?: React.ReactNode; label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-[34px] items-start gap-1 text-[14px]", className)}>
      <div className="flex h-[34px] w-[140px] shrink-0 items-center gap-1.5 px-1.5 text-muted sm:w-[160px] [&_svg]:size-4 [&_svg]:shrink-0">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex min-h-[34px] min-w-0 flex-1 items-center px-1.5 py-1">{children}</div>
    </div>
  );
}

/** Small inline search field used in database toolbars. */
export function SearchInput({ value, onChange, placeholder = "Search", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <label className={cn("relative flex h-7 w-full items-center sm:w-48", className)}>
      <MagnifyingGlassIcon className="pointer-events-none absolute left-2 size-3.5 text-subtle" aria-hidden />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-7 w-full rounded-md bg-transparent pr-2 pl-7 text-[14px] text-foreground placeholder:text-subtle transition-colors duration-[20ms] hover:bg-hover focus:bg-input focus:shadow-input focus:outline-none"
      />
    </label>
  );
}

/** Borderless select styled like a Notion toolbar button ("Status: All ▾"). */
export function FilterSelect({ value, onChange, children, className, label }: { value: string; onChange: (v: string) => void; children: React.ReactNode; className?: string; label?: string }) {
  return (
    <span className={cn("relative inline-flex h-7 items-center", className)}>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-full cursor-pointer appearance-none rounded-md bg-transparent pr-6 pl-2 text-[14px] text-muted transition-colors duration-[20ms] hover:bg-hover focus:outline-none dark:[&>option]:bg-[rgb(37,37,37)]"
      >
        {children}
      </select>
      <CaretDownIcon className="pointer-events-none absolute right-1.5 size-3 text-subtle" aria-hidden />
    </span>
  );
}
