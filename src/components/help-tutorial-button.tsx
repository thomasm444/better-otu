"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

type TutorialTopic = "schedule" | "map" | "planner";

const TOPICS: {
  id: TutorialTopic;
  title: string;
  subtitle: string;
}[] = [
  {
    id: "schedule",
    title: "Course Schedule",
    subtitle: "Build your weekly timetable",
  },
  {
    id: "map",
    title: "Campus Map",
    subtitle: "Find rooms & check availability",
  },
  {
    id: "planner",
    title: "Degree Planner",
    subtitle: "Plan your courses term by term",
  },
];

export function HelpTutorialButton() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<TutorialTopic | null>(null);
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    if (open) {
      setIsAnimating(false);
      return;
    }

    const intervalMs = pathname === "/" ? 30_000 : 120_000;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const triggerPulse = () => {
      setIsAnimating(true);
      timeoutId = setTimeout(() => setIsAnimating(false), 1200);
    };

    const intervalId = setInterval(triggerPulse, intervalMs);
    return () => {
      clearInterval(intervalId);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [pathname, open]);

  const activeTopic = TOPICS.find((t) => t.id === selected) ?? null;

  return (
    <div className="fixed right-5 bottom-12 z-50 flex flex-col items-end gap-2.5">
      {open && (
        <div className="w-72 rounded-2xl border border-line bg-surface p-3.5 shadow-2xl">
          {activeTopic ? (
            <>
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="rounded-md px-1.5 py-0.5 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
                >
                  &larr; Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setSelected(null);
                  }}
                  aria-label="Close tutorial"
                  className="rounded-md px-1.5 py-0.5 text-xs text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
                >
                  ✕
                </button>
              </div>

              <h3 className="text-sm font-semibold text-ink">
                {activeTopic.title} Tutorial
              </h3>
              <div className="mt-2 rounded-xl border border-dashed border-line bg-surface-subtle/60 p-4 text-xs text-ink-secondary">
                Tutorial instructions for {activeTopic.title} will go here.
              </div>
            </>
          ) : (
            <>
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Need help?</h3>
                  <p className="text-[11px] text-ink-muted">
                    Choose a tutorial to get started
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close help menu"
                  className="rounded-md px-1.5 py-0.5 text-xs text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                {TOPICS.map((topic) => (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => setSelected(topic.id)}
                    className="flex items-center justify-between rounded-xl border border-line-subtle bg-surface-subtle/50 px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-surface-subtle"
                  >
                    <div>
                      <div className="text-xs font-semibold text-ink">
                        {topic.title}
                      </div>
                      <div className="text-[11px] text-ink-muted">
                        {topic.subtitle}
                      </div>
                    </div>
                    <span className="text-xs text-ink-muted">&rarr;</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen((prev) => !prev);
          if (open) setSelected(null);
        }}
        title="Confused? Click for a tutorial"
        aria-label="Open page tutorial"
        className={`flex h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-lg transition-transform hover:scale-105 hover:border-line-strong hover:bg-surface-subtle active:scale-95 ${
          !open && isAnimating ? "animate-bounce" : ""
        }`}
      >
        <span className="relative flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-white">
          {!open && isAnimating && (
            <span className="absolute inset-0 animate-ping rounded-full bg-accent/40" />
          )}
          <span className="relative">?</span>
        </span>
        <span>Help</span>
      </button>
    </div>
  );
}
