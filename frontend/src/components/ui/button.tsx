"use client";

import { createContext, forwardRef, useContext, type ButtonHTMLAttributes } from "react";
import { CircleNotchIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline" | "tinted";
type Size = "sm" | "md" | "lg" | "icon" | "icon-sm";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
  tinted: "bg-primary-soft text-primary hover:bg-[rgba(35,131,226,0.2)]",
  secondary: "text-foreground shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-hover active:bg-active",
  outline: "text-foreground shadow-[inset_0_0_0_1px_var(--border-strong)] hover:bg-hover active:bg-active",
  ghost: "text-muted hover:bg-hover hover:text-foreground active:bg-active",
  danger: "text-danger-fg shadow-[inset_0_0_0_1px_rgba(235,87,87,0.5)] hover:bg-[rgba(235,87,87,0.1)]",
};
const sizes: Record<Size, string> = {
  sm: "h-7 px-2 text-[14px] gap-1.5 rounded-md",
  md: "h-8 px-3 text-[14px] gap-1.5 rounded-md",
  lg: "h-9 px-4 text-[14px] gap-2 rounded-md",
  icon: "size-7 rounded-md",
  "icon-sm": "size-6 rounded-md",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  /**
   * What still has to be filled in before this action can run, e.g. `[!title.trim() && "Enter a title"]`.
   * Prefer this to `disabled` for incomplete forms: the button stays clickable, and clicking it says what's
   * missing and moves to the first empty required field.
   */
  missing?: Missing | Missing[];
}

type Missing = string | false | null | undefined;

/** Where a blocked button puts its message. Dialogs provide a slot in their footer; elsewhere it's a toast. */
export const BlockedMessage = createContext<(message: string) => void>((message) => {
  toast.error(message, { id: "missing-field" });
});

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isEmpty(el: Control) {
  return el instanceof HTMLInputElement && el.type === "checkbox" ? !el.checked : !el.value.trim();
}

/** Focus and mark the first empty required control in the button's form or dialog. */
function focusFirstMissing(button: HTMLButtonElement) {
  const scope = button.form ?? button.closest("[role=dialog]");
  if (!scope) return;
  for (const el of scope.querySelectorAll<HTMLElement>("[data-required], [aria-required=true]")) {
    // A field can pair a search box with the select that holds the value: the select is the one to fill in.
    const control = (el.matches("input, select, textarea") ? el : el.querySelector("select") ?? el.querySelector("input, textarea")) as Control | null;
    if (!control || control.disabled || !isEmpty(control)) continue;
    control.setAttribute("aria-invalid", "true");
    control.addEventListener("input", () => control.removeAttribute("aria-invalid"), { once: true });
    control.focus();
    return;
  }
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "secondary", size = "md", loading, disabled, missing, onClick, children, type = "button", ...props },
  ref,
) {
  const showBlocked = useContext(BlockedMessage);
  const blockedBy = (Array.isArray(missing) ? missing : [missing]).find(Boolean);
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      onClick={(e) => {
        if (!blockedBy) return onClick?.(e);
        e.preventDefault(); // Also stops Enter in a field, which submits by clicking the form's submit button.
        focusFirstMissing(e.currentTarget);
        showBlocked(blockedBy);
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap select-none",
        "transition-colors duration-[20ms] ease-in",
        "disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && <CircleNotchIcon className="animate-spin" />}
      {children}
    </button>
  );
});
