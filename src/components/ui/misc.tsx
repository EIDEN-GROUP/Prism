"use client";
import * as T from "@radix-ui/react-tooltip";
import { cn, initials } from "@/lib/utils";

export function Tip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <T.Root delayDuration={250}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded-sm bg-ink px-2.5 py-1.5 text-xs text-white shadow-pop">
          {content}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
export const TipProvider = T.Provider;

const hues = ["bg-cyan-soft text-cyan", "bg-azure-soft text-azure", "bg-lime text-lime-ink", "bg-violet-soft text-violet", "bg-amber-soft text-amber", "bg-red-soft text-red"];
export function Avatar({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  const h = [...name].reduce((s, c) => s + c.charCodeAt(0), 0) % hues.length;
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-medium", hues[h], className)}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38) }}
      aria-hidden
    >
      {initials(name) || "?"}
    </span>
  );
}

export function Checkbox({ checked, indeterminate, onChange, label, className }: { checked: boolean; indeterminate?: boolean; onChange: (v: boolean) => void; label: string; className?: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = Boolean(indeterminate);
      }}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className={cn("size-4 cursor-pointer rounded border-line-2 accent-azure", className)}
    />
  );
}
