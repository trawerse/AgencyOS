import { useId } from "react";
import { CaretDownIcon, CaretUpDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

const BREAKPOINTS = { sm: 640, md: 768, lg: 1024, xl: 1280 } as const;
/** 1-based column numbers to hide while the viewport is narrower than each breakpoint. */
export type HideColumns = Partial<Record<keyof typeof BREAKPOINTS, number[]>>;

/** Database table in a soft rounded panel: gray header labels, hairlines between rows only.
 *  `hide` drops low-priority columns on smaller screens instead of scrolling sideways. */
export function Table({ children, className, hide }: { children: React.ReactNode; className?: string; hide?: HideColumns }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const css = hide ? hideCss(id, hide) : "";
  return (
    <div data-table={id} className={cn("overflow-x-auto rounded-xl bg-card px-1.5 pb-1.5 scrollbar-thin", className)}>
      {css && <style>{css}</style>}
      <table className="w-full border-separate border-spacing-0 text-[14px]">{children}</table>
    </div>
  );
}

/** Hides low-priority columns per breakpoint, and rounds the right-hand corners of the
 *  body on whichever column is still the last visible one at that width. */
function hideCss(id: string, hide: HideColumns) {
  const bps = (Object.keys(hide) as (keyof typeof BREAKPOINTS)[]).filter((bp) => hide[bp]?.length);
  return bps.map((bp) => {
    // Below this breakpoint, columns from every wider breakpoint are hidden too.
    const hidden = [...new Set(bps.filter((b) => BREAKPOINTS[b] >= BREAKPOINTS[bp]).flatMap((b) => hide[b]!))];
    const t = `[data-table="${id}"]`;
    const lastVisible = `td:not(:has(~ ${hidden.map((n) => `:not(:nth-child(${n}))`).join("")}))`;
    return `@media (max-width:${BREAKPOINTS[bp] - 0.02}px){`
      + `${hide[bp]!.map((n) => `${t} tr>:nth-child(${n})`).join(",")}{display:none}`
      + `${t} tbody tr:first-child>${lastVisible}{border-top-right-radius:var(--radius-lg)}`
      + `${t} tbody tr:last-child>${lastVisible}{border-bottom-right-radius:var(--radius-lg)}`
      + "}";
  }).join("");
}

const rowLine = "shadow-[inset_0_-1px_0_var(--border)] [tr:last-child>&]:shadow-none";

export function Th({ children, className, align = "left", icon }: { children?: React.ReactNode; className?: string; align?: "left" | "right" | "center"; icon?: React.ReactNode }) {
  return (
    <th
      className={cn(
        "h-10 px-3 text-[12px] font-medium whitespace-nowrap text-muted",
        align === "right" && "text-right", align === "center" && "text-center", align === "left" && "text-left",
        className,
      )}
    >
      {icon ? <span className="inline-flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-subtle">{icon}{children}</span> : children}
    </th>
  );
}

/** Column header that sorts when clicked. `dir` is null while another column is sorted. */
export function SortTh({ children, dir, onSort, align = "left" }: { children: React.ReactNode; dir: "asc" | "desc" | null; onSort: () => void; align?: "left" | "right" }) {
  const Icon = dir === "asc" ? CaretUpIcon : dir === "desc" ? CaretDownIcon : CaretUpDownIcon;
  return (
    <th aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}
      className={cn("h-10 px-3 text-[12px] font-medium whitespace-nowrap text-muted", align === "right" ? "text-right" : "text-left")}>
      <button type="button" onClick={onSort} className={cn("-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-hover", dir && "text-foreground")}>
        {children}<Icon className={cn("size-3 shrink-0", !dir && "text-subtle")} aria-hidden />
      </button>
    </th>
  );
}

export function Td({ children, className, align = "left", ...rest }: React.TdHTMLAttributes<HTMLTableCellElement> & { align?: "left" | "right" | "center" }) {
  return (
    <td
      className={cn(
        "h-11 bg-background px-3 py-2 align-middle transition-colors duration-[20ms]",
        "[tr:first-child>&:first-child]:rounded-tl-lg [tr:first-child>&:last-child]:rounded-tr-lg [tr:last-child>&:first-child]:rounded-bl-lg [tr:last-child>&:last-child]:rounded-br-lg",
        rowLine,
        align === "right" && "text-right tabular whitespace-nowrap", align === "center" && "text-center",
        className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}

export function Tr({ children, className, onClick }: { children: React.ReactNode; className?: string; onClick?: () => void }) {
  return (
    <tr
      onClick={onClick}
      className={cn("group", onClick && "cursor-pointer hover:[&>td]:bg-card-hover", className)}
    >
      {children}
    </tr>
  );
}
