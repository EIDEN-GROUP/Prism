export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <div className="mb-6 flex items-end justify-between">
        <div className="space-y-2"><div className="skeleton h-8 w-48" /><div className="skeleton h-4 w-72" /></div>
        <div className="skeleton h-9 w-40" />
      </div>
      <div className="skeleton mb-4 h-80 w-full rounded-xl" />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="skeleton h-64 rounded-xl" />
        <div className="skeleton h-64 rounded-xl" />
      </div>
    </div>
  );
}
