"use client";

import { useState } from "react";
import { Dialog as D } from "radix-ui";
import { XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { BlockedMessage } from "./button";

/** Body and footer, with a line in the footer saying what's missing when an action is blocked. Unmounts with the dialog. */
function DialogBody({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  const [blocked, setBlocked] = useState<string | null>(null);
  return (
    <BlockedMessage.Provider value={setBlocked}>
      <div className="contents" onInput={() => setBlocked(null)}>
        <div className="overflow-y-auto px-6 py-4 scrollbar-thin">{children}</div>
        {(footer || blocked) && (
          <div className="flex flex-wrap justify-end gap-2 px-6 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {blocked && <p role="alert" className="mr-auto self-center text-[13px] text-danger-fg animate-fade">{blocked}</p>}
            {footer}
          </div>
        )}
      </div>
    </BlockedMessage.Provider>
  );
}

/** Notion modal: centred white panel on a dark scrim. Full-width sheet on phones. */
export function Dialog({
  open, onOpenChange, title, description, children, footer, size = "md",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] animate-fade" />
        <D.Content
          className={cn(
            "fixed bottom-0 left-1/2 z-50 flex max-h-[92dvh] w-full -translate-x-1/2 flex-col sm:top-[12vh] sm:bottom-auto sm:max-h-[76vh] sm:w-[calc(100vw-2rem)]",
            "rounded-t-xl bg-elevated shadow-pop sm:rounded-xl animate-dialog focus:outline-none",
            size === "sm" && "sm:max-w-[440px]", size === "md" && "sm:max-w-[540px]", size === "lg" && "sm:max-w-[720px]",
          )}
        >
          <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-1">
            <div className="min-w-0">
              <D.Title className="text-[18px] leading-tight font-semibold">{title}</D.Title>
              {description ? (
                <D.Description className="mt-1 text-[14px] text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{title}</D.Description>
              )}
            </div>
            <D.Close
              className="-mt-0.5 -mr-2 flex size-7 shrink-0 items-center justify-center rounded-md text-subtle transition-colors duration-[20ms] hover:bg-hover hover:text-foreground"
              aria-label="Close"
            >
              <XIcon className="size-[18px]" />
            </D.Close>
          </div>
          <DialogBody footer={footer}>{children}</DialogBody>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Notion side peek: full-height panel docked to the right, page stays visible. */
export function Sheet({
  open, onOpenChange, children, label,
}: { open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactNode; label: string }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <D.Portal>
        <D.Content
          onInteractOutside={(e) => {
            // Keep the peek open while using menus/dialogs it spawned.
            const t = e.target as HTMLElement | null;
            if (t?.closest("[data-radix-popper-content-wrapper],[role=dialog],[data-sonner-toaster]")) e.preventDefault();
          }}
          className={cn(
            "fixed inset-0 z-40 flex flex-col overflow-hidden bg-elevated shadow-peek animate-slide-in focus:outline-none",
            "sm:left-auto sm:w-[min(100vw,680px)] lg:w-[min(calc(100vw-260px),760px)]",
          )}
        >
          <D.Title className="sr-only">{label}</D.Title>
          <D.Description className="sr-only">{label}</D.Description>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
