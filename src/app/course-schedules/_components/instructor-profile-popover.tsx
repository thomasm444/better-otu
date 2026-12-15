"use client";

import React, { useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { useBackdropClose, useEscapeClose } from "@/hooks/use-backdrop-close";
import {
  DAYS_OF_WEEK,
  formatTimeDisplay,
  type ProfessorSalaryRecord,
  type ScheduleCourseGroup,
  type ScheduleSection,
  type SectionRmpInfo,
} from "../types";
import { SalaryLineChart } from "./salary-line-chart";

export interface InstructorProfileState {
  name: string;
  courseCode: string;
  rmp: SectionRmpInfo | null;
  salaries: ProfessorSalaryRecord[];
  anchor: { left: number; top?: number; bottom?: number };
}

interface TaughtSectionItem {
  course: ScheduleCourseGroup;
  section: ScheduleSection;
  crn: string;
  component: string;
  sequenceNumber: string;
  enrolled: number | null;
  capacity: number | null;
}

function buildTaughtSections(
  professorName: string,
  rmpLegacyId: number | null | undefined,
  courses: Iterable<ScheduleCourseGroup> | undefined,
): TaughtSectionItem[] {
  if (!courses) return [];
  const normTarget = professorName.trim().toLowerCase();
  const out: TaughtSectionItem[] = [];

  for (const course of courses) {
    for (const sec of course.sections) {
      const secName = (sec.instructor ?? "").trim().toLowerCase();
      const matchesById =
        rmpLegacyId != null &&
        sec.rmp?.legacyId != null &&
        sec.rmp.legacyId === rmpLegacyId;
      const matchesByName = Boolean(normTarget && secName === normTarget);
      if (!matchesById && !matchesByName) continue;

      const capacity =
        typeof sec.maximumEnrollment === "number" &&
        Number.isFinite(sec.maximumEnrollment)
          ? sec.maximumEnrollment
          : null;
      const enrolled =
        capacity !== null &&
        typeof sec.seatsAvailable === "number" &&
        Number.isFinite(sec.seatsAvailable)
          ? Math.max(0, capacity - sec.seatsAvailable)
          : null;

      out.push({
        course,
        section: sec,
        crn: sec.crn,
        component: sec.component,
        sequenceNumber: sec.sequenceNumber ?? "",
        enrolled,
        capacity,
      });
    }
  }

  out.sort(
    (a, b) =>
      a.course.courseCode.localeCompare(b.course.courseCode, "en") ||
      a.crn.localeCompare(b.crn, "en"),
  );
  return out;
}

export function buildProfProfileAnchor(rect: DOMRect): {
  left: number;
  top?: number;
  bottom?: number;
} {
  const estimatedHeight = 380;
  const spaceBelow = window.innerHeight - rect.bottom;
  const spaceAbove = rect.top;
  const placeBelow = spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - 384));
  return placeBelow
    ? {
        left,
        top: Math.max(
          12,
          Math.min(rect.bottom + 6, window.innerHeight - estimatedHeight - 12),
        ),
      }
    : {
        left,
        bottom: Math.max(
          12,
          Math.min(
            window.innerHeight - rect.top + 6,
            window.innerHeight - estimatedHeight - 12,
          ),
        ),
      };
}

function formatDayTimeSummary(sec: ScheduleSection): string {
  if (sec.meetings.length === 0) {
    return sec.isAsync ? "Async / No fixed time" : "TBA";
  }
  const dayLabelMap = new Map(DAYS_OF_WEEK.map((d) => [d.key, d.fullLabel]));
  const parts = sec.meetings.map((m) => {
    const dayName = dayLabelMap.get(m.day) ?? m.day;
    return `${dayName} · ${formatTimeDisplay(m.startTime)} – ${formatTimeDisplay(m.endTime)}`;
  });
  return [...new Set(parts)].join(", ");
}

function formatRoomSummary(sec: ScheduleSection): string {
  const rooms = sec.meetings
    .map((m) => m.location)
    .filter((r): r is string => Boolean(r && r !== "TBA"));
  if (rooms.length > 0) return [...new Set(rooms)].join(", ");
  if (sec.isOnline) return "Online";
  return "TBA";
}

function CompactSalarySparkline({
  records,
  isDown,
}: {
  records: ProfessorSalaryRecord[];
  isDown: boolean;
}) {
  const gradId = useId();
  if (records.length < 2) return null;

  const w = 64;
  const h = 24;
  const padY = 3;
  const vals = records.map((r) => r.salaryPaid);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;

  const points = records.map((r, idx) => {
    const x = (idx / (records.length - 1)) * w;
    const y = h - padY - ((r.salaryPaid - min) / span) * (h - padY * 2);
    return { x, y };
  });

  const linePoints = points
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaPoints = `0,${h} ${linePoints} ${w},${h}`;
  const baseLineY = points[0].y;
  const strokeColor = isDown ? "#ef4444" : "#10b981";

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-6 w-14 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity={0.32} />
          <stop offset="100%" stopColor={strokeColor} stopOpacity={0} />
        </linearGradient>
      </defs>
      <line
        x1={0}
        y1={baseLineY}
        x2={w}
        y2={baseLineY}
        stroke={strokeColor}
        strokeOpacity={0.5}
        strokeWidth={1}
        strokeDasharray="2 2"
      />
      <polygon points={areaPoints} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
    </svg>
  );
}

export function InstructorProfilePopover({
  profile,
  courses,
  onClose,
}: {
  profile: InstructorProfileState | null;
  courses?: Iterable<ScheduleCourseGroup>;
  onClose: () => void;
}) {
  const backdropProps = useBackdropClose(onClose);
  const [openSalaryKey, setOpenSalaryKey] = useState<string | null>(null);
  const [selectedSectionKey, setSelectedSectionKey] = useState<string | null>(
    null,
  );
  const profileKey = profile ? `${profile.name}:${profile.courseCode}` : null;
  const salaryExpanded = profileKey !== null && openSalaryKey === profileKey;

  const taughtSections = useMemo(
    () =>
      profile
        ? buildTaughtSections(profile.name, profile.rmp?.legacyId, courses)
        : [],
    [profile, courses],
  );

  const selectedSection = useMemo(() => {
    if (!selectedSectionKey || !profileKey) return null;
    return (
      taughtSections.find(
        (item) => `${profileKey}:${item.crn}` === selectedSectionKey,
      ) ?? null
    );
  }, [selectedSectionKey, profileKey, taughtSections]);

  useEscapeClose(() => setSelectedSectionKey(null), Boolean(selectedSection));
  useEscapeClose(onClose, Boolean(profile) && !selectedSection);

  const salarySeries = useMemo(() => {
    if (!profile) return [];
    const byYear = new Map<number, ProfessorSalaryRecord>();
    for (const rec of profile.salaries) {
      if (!Number.isFinite(rec.calendarYear) || !Number.isFinite(rec.salaryPaid)) {
        continue;
      }
      const existing = byYear.get(rec.calendarYear);
      if (!existing || rec.salaryPaid > existing.salaryPaid) {
        byYear.set(rec.calendarYear, rec);
      }
    }
    return Array.from(byYear.values()).sort(
      (a, b) => a.calendarYear - b.calendarYear,
    );
  }, [profile]);

  const uniqueCourseCount = useMemo(
    () => new Set(taughtSections.map((s) => s.course.courseCode)).size,
    [taughtSections],
  );

  if (!profile || typeof document === "undefined") return null;

  const rating = profile.rmp?.avgRating ?? null;
  const ratingBadgeClass =
    rating == null
      ? "bg-surface-subtle text-ink-muted"
      : rating >= 4.0
        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
        : rating >= 3.0
          ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
          : "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300";

  const latestWithNames = [...profile.salaries]
    .reverse()
    .find((s) => s.firstName && s.lastName);
  const toSlug = (v: string) => v.trim().toLowerCase().replace(/\s+/g, "-");
  const sunshineUrl =
    latestWithNames?.firstName && latestWithNames?.lastName
      ? `https://www.ontariosunshinelist.com/people/${toSlug(latestWithNames.firstName)}-${toSlug(latestWithNames.lastName)}/ontario-tech-university`
      : null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[60]" {...backdropProps} />
      <div
        style={{
          left: profile.anchor.left,
          top: profile.anchor.top,
          bottom: profile.anchor.bottom,
        }}
        className="fixed z-[70] max-h-[calc(100vh-24px)] w-[372px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-line bg-surface p-3 text-ink shadow-[var(--shadow-lg)] ring-1 ring-black/5 dark:ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2">
          <div className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
              Instructor · {profile.courseCode}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-ink">
                {profile.name}
              </h3>
              {rating !== null && (
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${ratingBadgeClass}`}
                >
                  ★ {rating.toFixed(1)}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close professor profile"
            className="rounded-lg px-1.5 py-0.5 text-sm text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
          >
            &times;
          </button>
        </div>

        {/* Top 2-Column Row: Blank PFP (left) + Ratings & Salary (right) */}
        <div className="mt-2.5 grid grid-cols-[96px_1fr] gap-2">
          {/* Blank PFP Placeholder */}
          <div
            aria-label="Instructor photo placeholder"
            className="flex min-h-[120px] items-center justify-center rounded-xl border border-line-subtle bg-surface-subtle/60"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="h-10 w-10 text-ink-muted/35"
              stroke="currentColor"
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20a8 8 0 0 1 16 0" />
            </svg>
          </div>

          {/* Right Column: Ratings + Salary */}
          <div className="min-w-0 space-y-2">
            {/* Ratings */}
            <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Ratings
                </span>
                {profile.rmp?.legacyId && (
                  <a
                    href={`https://www.ratemyprofessors.com/professor/${profile.rmp.legacyId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] font-medium text-accent-ink hover:underline"
                  >
                    RMP ↗
                  </a>
                )}
              </div>
              {profile.rmp && profile.rmp.avgRating !== null ? (
                <div className="mt-1 grid grid-cols-3 gap-1 text-center">
                  <div className="rounded-md border border-line-subtle bg-surface py-1">
                    <div className="font-mono text-xs font-bold text-ink tabular-nums">
                      {profile.rmp.avgRating.toFixed(1)}
                    </div>
                    <div className="text-[9px] text-ink-muted">Quality</div>
                  </div>
                  <div className="rounded-md border border-line-subtle bg-surface py-1">
                    <div className="font-mono text-xs font-bold text-ink tabular-nums">
                      {profile.rmp.avgDifficulty !== null
                        ? profile.rmp.avgDifficulty.toFixed(1)
                        : "—"}
                    </div>
                    <div className="text-[9px] text-ink-muted">Diff</div>
                  </div>
                  <div className="rounded-md border border-line-subtle bg-surface py-1">
                    <div className="font-mono text-xs font-bold text-ink tabular-nums">
                      {profile.rmp.wouldTakeAgainPercent !== null
                        ? `${Math.round(profile.rmp.wouldTakeAgainPercent)}%`
                        : "—"}
                    </div>
                    <div className="text-[9px] text-ink-muted">Again</div>
                  </div>
                  <div className="col-span-3 text-[9.5px] text-ink-muted">
                    {profile.rmp.numRatings} rating
                    {profile.rmp.numRatings === 1 ? "" : "s"}
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-ink-muted">
                  No RMP rating available.
                </p>
              )}
            </div>

            {/* Compact Salary Sparkline Row (click for full chart) */}
            <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2">
              {salarySeries.length === 0 ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Salary
                  </span>
                  <span className="text-[10.5px] text-ink-muted">No data</span>
                </div>
              ) : (() => {
                const first = salarySeries[0];
                const latest = salarySeries[salarySeries.length - 1];
                const pct =
                  first.salaryPaid > 0
                    ? ((latest.salaryPaid - first.salaryPaid) /
                        first.salaryPaid) *
                      100
                    : 0;
                const isDown = pct < -0.05;
                const formattedLatest = latest.salaryPaid.toLocaleString(
                  "en-CA",
                  {
                    style: "currency",
                    currency: "CAD",
                    maximumFractionDigits: 0,
                  },
                );
                const pctLabel = `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;

                return (
                  <>
                    <button
                      type="button"
                      aria-expanded={salaryExpanded}
                      onClick={() =>
                        setOpenSalaryKey((prev) =>
                          prev === profileKey ? null : profileKey,
                        )
                      }
                      title="Click for full salary chart"
                      className="flex w-full items-center justify-between gap-2 text-left transition-opacity hover:opacity-85"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Salary
                        </div>
                        <div className="text-[10px] text-ink-muted tabular-nums">
                          {first.calendarYear === latest.calendarYear
                            ? latest.calendarYear
                            : `${first.calendarYear}–${String(latest.calendarYear).slice(-2)}`}
                        </div>
                      </div>

                      <CompactSalarySparkline
                        records={salarySeries}
                        isDown={isDown}
                      />

                      <div className="shrink-0 text-right">
                        <div className="font-mono text-xs font-bold text-ink tabular-nums">
                          {formattedLatest}
                        </div>
                        <span
                          className={`inline-block rounded px-1 py-0.2 font-mono text-[9.5px] font-semibold tabular-nums ${
                            isDown
                              ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                              : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          }`}
                        >
                          {pctLabel}
                        </span>
                      </div>
                    </button>

                    {salaryExpanded && (
                      <div className="mt-2 border-t border-line-subtle pt-1.5">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-ink-muted">
                          <span>Ontario Sunshine List</span>
                          {sunshineUrl && (
                            <a
                              href={sunshineUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-accent-ink hover:underline"
                            >
                              View ↗
                            </a>
                          )}
                        </div>
                        <SalaryLineChart salaries={profile.salaries} />
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Bottom Full-Width Scrollable Classes List */}
        <div className="mt-2 rounded-xl border border-line-subtle bg-surface-subtle/60 p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Classes
            </span>
            {taughtSections.length > 0 && (
              <span className="text-[10px] font-medium text-ink-muted tabular-nums">
                {uniqueCourseCount} course
                {uniqueCourseCount === 1 ? "" : "s"} · {taughtSections.length}{" "}
                sec
              </span>
            )}
          </div>

          {taughtSections.length === 0 ? (
            <p className="mt-1 text-[11px] text-ink-muted">
              No classes found for this semester.
            </p>
          ) : (
            <div className="mt-1.5 max-h-28 space-y-1 overflow-y-auto pr-0.5">
              {taughtSections.map((item) => {
                const isFull =
                  item.enrolled !== null &&
                  item.capacity !== null &&
                  item.enrolled >= item.capacity;
                return (
                  <button
                    key={item.crn}
                    type="button"
                    onClick={() =>
                      setSelectedSectionKey(`${profileKey}:${item.crn}`)
                    }
                    title={`${item.course.courseCode} · ${item.course.title} (${item.component} ${item.sequenceNumber} · CRN ${item.crn})`}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-line-subtle bg-surface px-2 py-1 text-left text-[11px] transition-colors hover:border-line-strong hover:bg-surface-subtle"
                  >
                    <div className="flex min-w-0 items-baseline gap-1.5">
                      <span className="font-code shrink-0 font-semibold text-ink">
                        {item.course.courseCode}
                      </span>
                      <span className="truncate font-normal text-ink-muted">
                        {item.course.title}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] font-medium tabular-nums">
                      {(item.section.waitCount ?? 0) > 0 && (
                        <span className="mr-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                          WL {item.section.waitCount}
                          {item.section.waitCapacity != null
                            ? `/${item.section.waitCapacity}`
                            : ""}
                        </span>
                      )}
                      <span
                        className={
                          isFull
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-ink-secondary"
                        }
                      >
                        {item.enrolled !== null && item.capacity !== null
                          ? `${item.enrolled}/${item.capacity}`
                          : item.capacity !== null
                            ? `—/${item.capacity}`
                            : "—"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Course / Section Details Modal */}
      {selectedSection && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="prof-section-modal-title"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedSectionKey(null);
          }}
        >
          <div
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent-ink">
                    {selectedSection.section.component}
                  </span>
                  <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-ink-secondary">
                    {selectedSection.section.weekPattern === "week1"
                      ? "Week 1"
                      : selectedSection.section.weekPattern === "week2"
                        ? "Week 2"
                        : "Every Week"}
                  </span>
                </div>
                <h3
                  id="prof-section-modal-title"
                  className="font-code mt-1.5 text-base font-bold text-ink"
                >
                  {selectedSection.course.courseCode}
                </h3>
                <p className="text-xs text-ink-secondary">
                  {selectedSection.course.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSectionKey(null)}
                aria-label="Close course details"
                className="rounded-lg p-1 text-sm text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                &times;
              </button>
            </div>

            <div className="mt-3 space-y-2 border-t border-line-subtle pt-3 text-xs">
              <div className="flex justify-between gap-4">
                <span className="text-ink-muted">Day &amp; Time</span>
                <span className="text-right font-medium text-ink">
                  {formatDayTimeSummary(selectedSection.section)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-ink-muted">Room</span>
                <span className="text-right font-medium text-ink">
                  {formatRoomSummary(selectedSection.section)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-ink-muted">Instructor</span>
                <span className="text-right font-medium text-ink">
                  {profile.name}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-ink-muted">Enrollment</span>
                <span className="font-mono font-medium text-ink tabular-nums">
                  {selectedSection.enrolled !== null &&
                  selectedSection.capacity !== null
                    ? `${selectedSection.enrolled} / ${selectedSection.capacity}`
                    : selectedSection.capacity !== null
                      ? `— / ${selectedSection.capacity}`
                      : "—"}
                  {(selectedSection.section.waitCount ?? 0) > 0 && (
                    <span className="ml-2 text-amber-600 dark:text-amber-400">
                      (WL {selectedSection.section.waitCount}
                      {selectedSection.section.waitCapacity != null
                        ? `/${selectedSection.section.waitCapacity}`
                        : ""}
                      )
                    </span>
                  )}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-ink-muted">CRN</span>
                <span className="font-mono font-medium text-ink">
                  {selectedSection.crn}
                </span>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3 text-[11px] text-ink-muted">
              <span>
                {[
                  `${selectedSection.course.creditHours} cr`,
                  selectedSection.course.subjectName,
                  selectedSection.course.level
                    ? `${selectedSection.course.level}-level`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {selectedSection.course.calendarUrl && (
                <a
                  href={selectedSection.course.calendarUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-accent-ink hover:underline"
                >
                  Academic Calendar ↗
                </a>
              )}
            </div>

            {selectedSection.course.description && (
              <p className="mt-2.5 text-xs leading-relaxed text-ink-secondary">
                {selectedSection.course.description}
              </p>
            )}

            {selectedSection.course.prerequisiteText && (
              <p className="mt-2 text-[11px] text-ink-muted">
                <strong className="font-semibold text-ink-secondary">
                  Prerequisites:{" "}
                </strong>
                {selectedSection.course.prerequisiteText}
              </p>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedSectionKey(null)}
                className="rounded-xl bg-accent px-3.5 py-1.5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}
