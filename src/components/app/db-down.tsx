export function DbDown({ reason }: { reason: string }) {
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold">Can&apos;t reach the database</h1>
      <p className="text-[13px] text-mute">The app started, but it couldn&apos;t connect to Postgres. Check DATABASE_URL in .env.local, then restart the server.</p>
      <p className="rounded-md border border-red/20 bg-red-soft px-3 py-2 text-[13px] text-red">{reason}</p>
      <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2">
        <li>Use the Supabase &ldquo;Session pooler&rdquo; connection string (port 5432) for DATABASE_URL.</li>
        <li>Make sure the host matches your project (Supabase → Connect).</li>
        <li>Run <code className="rounded bg-paper-2 px-1">npm run db:migrate</code> once if the tables don&apos;t exist yet.</li>
      </ul>
    </div>
  );
}
