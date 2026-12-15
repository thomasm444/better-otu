"use client";

import { useEscapeClose } from "@/hooks/use-backdrop-close";

const MISMATCH_SNOOZE_KEY = "better-otu:plan-schedule-mismatch-snooze-until";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function isPlanScheduleMismatchSnoozed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(MISMATCH_SNOOZE_KEY);
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && Date.now() < until;
  } catch {
    return false;
  }
}

export function snoozePlanScheduleMismatchOneDay(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      MISMATCH_SNOOZE_KEY,
      String(Date.now() + ONE_DAY_MS),
    );
  } catch {
    // Ignore storage errors
  }
}

export function courseSetsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export interface PlanScheduleMismatchPopupProps {
  open: boolean;
  details: string;
  onClose: () => void;
  onSnoozeOneDay: () => void;
}

/**
 * Top-center warning popup shown when the Course Schedule and Degree Plan
 * have different courses, with options to close or snooze for 1 day across both.
 */
export function PlanScheduleMismatchPopup({
  open,
  details,
  onClose,
  onSnoozeOneDay,
}: PlanScheduleMismatchPopupProps) {
  useEscapeClose(onClose, open);
  if (!open) return null;

  return (
    <div
      role="alertdialog"
      aria-labelledby="plan-schedule-mismatch-title"
      aria-describedby="plan-schedule-mismatch-desc"
      className="fixed top-4 left-1/2 z-[1400] w-[min(92vw,30rem)] -translate-x-1/2 rounded-2xl border border-amber-300/90 bg-surface/95 p-3.5 shadow-xl ring-1 ring-black/5 backdrop-blur-md dark:border-amber-700/80 dark:ring-white/10"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-sm font-semibold text-amber-800 dark:bg-amber-950/80 dark:text-amber-300"
        >
          ⚠
        </span>
        <div className="min-w-0 flex-1">
          <h3
            id="plan-schedule-mismatch-title"
            className="text-xs font-semibold text-ink"
          >
            Course Schedule &amp; Degree Plan don&apos;t match
          </h3>
          <p
            id="plan-schedule-mismatch-desc"
            className="mt-0.5 text-[11.5px] leading-snug text-ink-secondary"
          >
            {details}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onSnoozeOneDay}
              className="rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
            >
              Don&apos;t show for 1 day
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-amber-700 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
