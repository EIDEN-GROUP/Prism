"use client";
import { LoadError } from "@/components/app/load-error";

/** Catches what the pages' own error screen can't: a failure in the app's header, or while signing in. */
export default function RootError(p: { error: unknown; retry: () => void }) {
  return <LoadError {...p} full />;
}
