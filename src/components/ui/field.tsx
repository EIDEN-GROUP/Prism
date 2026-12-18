import { cloneElement, forwardRef, isValidElement, useId } from "react";
import { cn } from "@/lib/utils";

const base =
  "w-full rounded-md border border-line bg-white px-3 text-sm text-ink placeholder:text-mute/80 transition-colors hover:border-line-2 focus:border-azure focus:outline-none focus:ring-2 focus:ring-azure/15 disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...p },
  ref,
) {
  return <input ref={ref} className={cn(base, "h-10", className)} {...p} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...p },
  ref,
) {
  return <textarea ref={ref} className={cn(base, "min-h-20 py-2 leading-relaxed", className)} {...p} />;
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...p },
  ref,
) {
  return (
    <select
      ref={ref}
      className={cn(
        base,
        "h-10 appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2356657a%22 stroke-width=%222%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:12px] bg-[right_10px_center] bg-no-repeat pr-8",
        className,
      )}
      {...p}
    >
      {children}
    </select>
  );
});

export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1.5 block text-[13px] font-medium text-ink-2", className)} {...p} />;
}

export function Field({ label, hint, error, children, className }: { label?: string; hint?: string; error?: string; children: React.ReactNode; className?: string }) {
  const id = useId();
  const note = error ?? hint;
  // Ties the label and the hint to the control, so clicking the label focuses it and screen readers say both.
  const control = isValidElement<React.HTMLAttributes<HTMLElement>>(children) ? cloneElement(children, { id, "aria-describedby": note ? `${id}-note` : undefined }) : children;
  return (
    <div className={className}>
      {label && <Label htmlFor={id}>{label}</Label>}
      {control}
      {note && <p id={`${id}-note`} className={cn("mt-1 text-xs", error ? "text-red" : "text-mute")}>{note}</p>}
    </div>
  );
}
