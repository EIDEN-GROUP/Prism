"use client";
import { LoadError } from "@/components/app/load-error";

export default function AppError(p: { error: unknown; retry: () => void }) {
  return <LoadError {...p} />;
}
