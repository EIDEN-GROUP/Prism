export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <div className="mb-6 flex items-end justify-between">
        <div className="space-y-2"><div className="skeleton h-8 w-48" /><div className="skeleton h-4 w-72" /></div>
        <div className="skeleton h-9 w-40" />
      </div>
      <div className="skeleton mb-6 h-24 w-full rounded-lg" />
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="skeleton h-80 rounded-lg" />
        <div className="skeleton h-80 rounded-lg" />
      </div>
    </div>
  );
}
