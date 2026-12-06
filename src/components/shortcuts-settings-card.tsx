"use client";

import React, { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { useBackdropClose } from "@/hooks/use-backdrop-close";
import { createClient } from "@/lib/supabase/client";
import {
  DEFAULT_SHORTCUTS,
  MOUSE_INTERACTIONS,
  SHORTCUT_DEFINITIONS,
  captureShortcutFromEvent,
  formatShortcutDisplay,
  getStoredShortcuts,
  loadShortcutsFromProfile,
  saveShortcutsToProfile,
  setStoredShortcuts,
  type ShortcutActionId,
  type ShortcutMap,
  type ShortcutTabId,
} from "@/lib/shortcuts";

const TABS: Array<{ id: ShortcutTabId; label: string }> = [
  { id: "schedule", label: "Schedule" },
  { id: "map", label: "Campus Map" },
  { id: "planner", label: "Degree Planner" },
];

export function ShortcutsSettingsCard() {
  const { user, authReady } = useAuth();
  const supabase = useMemo(() => createClient(), []);
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ShortcutTabId>("schedule");
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() =>
    getStoredShortcuts(),
  );
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "local" | "error"
  >("idle");

  const closeModal = () => {
    setRecordingId(null);
    setIsOpen(false);
  };
  const backdropProps = useBackdropClose(closeModal);

  useEffect(() => {
    setShortcuts(getStoredShortcuts());
  }, []);

  useEffect(() => {
    if (!authReady || !user?.id) return;
    let active = true;
    loadShortcutsFromProfile(supabase, user.id)
      .then((loaded) => {
        if (active) setShortcuts(loaded);
      })
      .catch(() => {
        // Fallback to locally stored shortcuts if column isn't migrated yet
      });
    return () => {
      active = false;
    };
  }, [authReady, user?.id, supabase]);

  const persistNext = async (next: ShortcutMap) => {
    setShortcuts(next);
    if (!user?.id) {
      setStoredShortcuts(next);
      setSaveState("local");
      return;
    }
    setSaveState("saving");
    try {
      await saveShortcutsToProfile(supabase, user.id, next);
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordingId) {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          setRecordingId(null);
          return;
        }

        const captured = captureShortcutFromEvent(e);
        if (!captured) return;

        const next: ShortcutMap = { ...shortcuts, [recordingId]: captured };
        setRecordingId(null);
        void persistNext(next);
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, recordingId, shortcuts, user?.id]);

  const tabKeyboardShortcuts = useMemo(
    () => SHORTCUT_DEFINITIONS.filter((s) => s.tab === activeTab),
    [activeTab],
  );
  const tabMouseInteractions = useMemo(
    () => MOUSE_INTERACTIONS.filter((m) => m.tab === activeTab),
    [activeTab],
  );

  const hasCustomizations = useMemo(
    () =>
      (Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]).some(
        (k) => shortcuts[k] !== DEFAULT_SHORTCUTS[k],
      ),
    [shortcuts],
  );

  return (
    <>
      {/* Single-row trigger in Settings */}
      <section className="rounded-xl border border-line bg-surface shadow-[var(--shadow-sm)]">
        <div className="flex items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">Keyboard &amp; Mouse</p>
            <p className="mt-0.5 text-sm font-medium text-ink">
              Shortcuts &amp; Controls
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface"
          >
            <span>Customize</span>
          </button>
        </div>
      </section>

      {/* Popout Modal (rendered inline so it is a direct child of Settings and closes with it) */}
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-modal-title"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          {...backdropProps}
        >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            >
              {/* Modal Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2
                      id="shortcuts-modal-title"
                      className="text-base font-semibold text-ink"
                    >
                      Shortcuts
                    </h2>
                    {saveState === "saving" && (
                      <span className="text-[11px] text-ink-muted">
                        Saving...
                      </span>
                    )}
                    {saveState === "saved" && (
                      <span className="text-[11px] font-medium text-positive">
                        Saved to profile
                      </span>
                    )}
                    {saveState === "local" && (
                      <span className="text-[11px] text-ink-muted">
                        Saved locally
                      </span>
                    )}
                    {saveState === "error" && (
                      <span className="text-[11px] text-danger">
                        Saved locally (profile sync failed)
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Click any key badge to rebind it, or view all shortcuts for
                    each page.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {hasCustomizations && (
                    <button
                      type="button"
                      onClick={() => {
                        setRecordingId(null);
                        void persistNext({ ...DEFAULT_SHORTCUTS });
                      }}
                      className="rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink"
                    >
                      Reset defaults
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={closeModal}
                    aria-label="Close shortcuts"
                    className="rounded-lg p-1 text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
                  >
                    &times;
                  </button>
                </div>
              </div>

              {/* 3 Tabs */}
              <div className="shrink-0 border-b border-line-subtle bg-surface-subtle/40 px-5 py-2.5">
                <div
                  role="tablist"
                  aria-label="Shortcut categories"
                  className="grid w-full grid-cols-3 rounded-lg border border-line bg-surface-subtle p-0.5 text-xs font-medium"
                >
                  {TABS.map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setRecordingId(null);
                          setActiveTab(tab.id);
                        }}
                        className={`rounded-md px-2.5 py-1.5 transition-colors ${
                          active
                            ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                            : "text-ink-muted hover:text-ink"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Body */}
              <div className="min-h-0 flex-1 divide-y divide-line-subtle overflow-y-auto">
                {/* Editable Keyboard Shortcuts */}
                <div className="px-5 py-3.5">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Keyboard Shortcuts
                  </p>
                  <div className="divide-y divide-line-subtle">
                    {tabKeyboardShortcuts.map((item) => {
                      const binding = shortcuts[item.id] ?? item.defaultBinding;
                      const isRecording = recordingId === item.id;
                      const isCustom = binding !== item.defaultBinding;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-4 py-2.5 first:pt-1 last:pb-1"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-ink">
                              {item.label}
                            </p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                              {item.description}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isCustom && !isRecording && (
                              <button
                                type="button"
                                onClick={() => {
                                  void persistNext({
                                    ...shortcuts,
                                    [item.id]: item.defaultBinding,
                                  });
                                }}
                                title={`Reset to ${formatShortcutDisplay(item.defaultBinding)}`}
                                className="rounded px-1.5 py-0.5 text-[10.5px] text-ink-muted hover:bg-surface-subtle hover:text-ink"
                              >
                                Reset
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setRecordingId(isRecording ? null : item.id)
                              }
                              title={
                                isRecording
                                  ? "Press any key (or Esc to cancel)"
                                  : "Click to change shortcut"
                              }
                              className={`min-w-[3.25rem] rounded-lg border px-2.5 py-1 text-center font-mono text-[11px] font-semibold transition-colors ${
                                isRecording
                                  ? "border-accent bg-accent-soft text-accent-ink ring-2 ring-accent/30"
                                  : "border-line bg-surface-subtle text-ink hover:border-line-strong hover:bg-surface"
                              }`}
                            >
                              {isRecording
                                ? "Press key..."
                                : formatShortcutDisplay(binding)}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Mouse & Interactive Controls */}
                <div className="px-5 py-3.5">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Navigation &amp; Mouse Controls
                  </p>
                  <div className="divide-y divide-line-subtle">
                    {tabMouseInteractions.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-4 py-2.5 first:pt-1 last:pb-1"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-ink">
                            {item.label}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                            {item.description}
                          </p>
                        </div>
                        <span className="shrink-0 whitespace-nowrap rounded-lg border border-line bg-surface-subtle px-2 py-1 font-mono text-[10.5px] font-medium text-ink-secondary">
                          {item.keys}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
      )}
    </>
  );
}
