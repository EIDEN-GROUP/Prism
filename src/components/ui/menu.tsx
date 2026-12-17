"use client";
import * as M from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuContent({ className, align = "end", ...p }: M.DropdownMenuContentProps) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        className={cn(
          "z-50 min-w-48 rounded-lg bg-card p-1.5 shadow-pop data-[state=open]:animate-in data-[side=bottom]:origin-top",
          "origin-[var(--radix-dropdown-menu-content-transform-origin)] transition-[opacity,transform] data-[state=closed]:opacity-0",
          className,
        )}
        {...p}
      />
    </M.Portal>
  );
}
export function MenuItem({ className, ...p }: M.DropdownMenuItemProps) {
  return (
    <M.Item
      className={cn(
        "flex cursor-default items-center gap-2 rounded-sm px-2.5 py-2 text-[13px] text-ink outline-none data-[highlighted]:bg-paper-2 data-[disabled]:opacity-50",
        className,
      )}
      {...p}
    />
  );
}
export const MenuSeparator = () => <M.Separator className="my-1 h-px bg-line" />;
export function MenuLabel({ className, ...p }: M.DropdownMenuLabelProps) {
  return <M.Label className={cn("px-2.5 py-1 text-xs text-mute", className)} {...p} />;
}
