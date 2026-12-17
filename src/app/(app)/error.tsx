"use client";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useT } from "@/lib/i18n/client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  return (
    <Panel className="mx-auto mt-10 max-w-lg p-8 text-center">
      <p className="font-display text-xl font-semibold">{t("common.error")}</p>
      {error.digest && <p className="num mt-2 text-xs text-mute">Ref. {error.digest}</p>}
      <Button className="mt-6" variant="primary" onClick={reset}><RotateCcw className="size-4" />Retry</Button>
    </Panel>
  );
}
