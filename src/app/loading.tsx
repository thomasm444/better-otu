export default function Loading() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-canvas px-4 py-12 font-sans">
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-4 py-2.5 text-xs font-medium text-ink-muted shadow-[var(--shadow-sm)]"
      >
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line-strong border-t-accent-ink"
        />
        <span>Loading Better OTU&hellip;</span>
      </div>
    </main>
  );
}
