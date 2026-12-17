"use client";
import * as D from "@radix-ui/react-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  side,
  className,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** "right" renders a full-height sheet. */
  side?: "right";
  className?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-[3px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
              />
            </D.Overlay>
            <D.Content asChild forceMount>
              <motion.div
                className={cn(
                  "fixed z-50 flex flex-col bg-card shadow-pop focus:outline-none",
                  side === "right"
                    ? "inset-y-0 right-0 w-full max-w-lg sm:inset-y-3 sm:right-3 sm:rounded-xl"
                    : "left-1/2 top-[12vh] max-h-[76vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl",
                  className,
                )}
                initial={side === "right" ? { x: 40, opacity: 0 } : { y: 12, opacity: 0, scale: 0.98 }}
                animate={side === "right" ? { x: 0, opacity: 1 } : { y: 0, opacity: 1, scale: 1 }}
                exit={side === "right" ? { x: 40, opacity: 0 } : { y: 8, opacity: 0, scale: 0.98 }}
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
              >
                <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
                  <div>
                    <D.Title className="font-display text-lg font-semibold">{title}</D.Title>
                    {description ? (
                      <D.Description className="mt-1 text-[13px] text-mute">{description}</D.Description>
                    ) : (
                      <D.Description className="sr-only">{title}</D.Description>
                    )}
                  </div>
                  <D.Close className="rounded-sm p-1.5 text-mute hover:bg-paper-2 hover:text-ink" aria-label="Close">
                    <X className="size-4" />
                  </D.Close>
                </div>
                <div className="scrollbar-thin flex-1 overflow-y-auto px-6 py-5">{children}</div>
              </motion.div>
            </D.Content>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  );
}
