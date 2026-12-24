import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

/** Notion input: warm translucent fill, 1px inset ring, blue focus ring. */
const field =
  "w-full rounded-md border-0 bg-input px-2.5 text-[14px] text-foreground shadow-input placeholder:text-subtle " +
  "transition-shadow duration-100 focus:outline-none " +
  "focus:shadow-[inset_0_0_0_1px_rgba(35,131,226,0.57),0_0_0_2px_rgba(35,131,226,0.35)] " +
  "disabled:cursor-not-allowed disabled:opacity-50 " +
  "aria-invalid:shadow-[inset_0_0_0_1px_var(--danger),0_0_0_2px_rgba(235,87,87,0.25)]";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props }, ref,
) {
  return <input ref={ref} className={cn(field, "h-8", className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, rows = 3, ...props }, ref,
) {
  return <textarea ref={ref} rows={rows} className={cn(field, "resize-y py-1.5 leading-relaxed", className)} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...props }, ref,
) {
  return (
    <div className={cn("relative", className)}>
      <select ref={ref} className={cn(field, "h-8 cursor-pointer appearance-none pr-7")} {...props}>
        {children}
      </select>
      <CaretDownIcon className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-subtle" />
    </div>
  );
});

export function Field({
  label, error, hint, children, className, required,
}: {
  label?: string; error?: string; hint?: string; children: React.ReactNode; className?: string; required?: boolean;
}) {
  return (
    <label data-required={required || undefined} className={cn("flex flex-col gap-1", className)}>
      {label && (
        <span className="text-[12px] text-muted">
          {label}
          {required && <span className="ml-0.5 text-danger-fg">*</span>}
        </span>
      )}
      {children}
      {error ? (
        <span className="text-[12px] text-danger-fg">{error}</span>
      ) : hint ? (
        <span className="text-[12px] text-subtle">{hint}</span>
      ) : null}
    </label>
  );
}

/** Round checkbox: 16px circle, blue with a white tick when checked. */
export function Checkbox({ checked, onChange, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className={cn("ui-checkbox", className)}
      {...props}
    />
  );
}

/** Notion toggle switch. */
export function Switch({
  checked, onCheckedChange, disabled, label,
}: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-[14px] w-[26px] shrink-0 rounded-full p-[2px] transition-colors duration-200 disabled:opacity-50",
        checked ? "bg-primary" : "bg-[rgba(135,131,120,0.3)]",
      )}
    >
      <span
        className={cn(
          "block size-[10px] rounded-full bg-white transition-transform duration-200 ease-out",
          checked && "translate-x-[12px]",
        )}
      />
    </button>
  );
}
