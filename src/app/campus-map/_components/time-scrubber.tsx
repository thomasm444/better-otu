"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  addDaysIso,
  CAMPUS_MAP_MAX_DATE,
  CAMPUS_MAP_MIN_DATE,
  DAY_SHORT,
  formatShortIsoDate,
  getAcademicDayStatus,
  getDayOfWeekMon1,
  isDateInMapBounds,
  type WeekDayInfo,
} from "@/lib/campus-map-dates";
import {
  formatDuration,
  formatMinutesToTime,
  getLiveTorontoMapState,
  minutesToTimeInputValue,
  parseTimeInputToMinutes,
} from "../utils";

const DURATION_OPTIONS = [30, 60, 120, 180] as const;
const SLIDER_MIN_MINUTES = 480; // 8:00 AM
const SLIDER_MAX_MINUTES = 1380; // 11:00 PM (last 30-min slot: 11:00 PM - 11:30 PM)
const SLIDER_SPAN_MINUTES = SLIDER_MAX_MINUTES - SLIDER_MIN_MINUTES; // 900 min = 15h

/**
 * Evenly spaced 3-hour labels positioned at their exact offset along the
 * 8:00 AM – 11:00 PM (15-hour) range: 0%, 20%, 40%, 60%, 80%, 100%.
 */
const SLIDER_LABELS: ReadonlyArray<{
  minutes: number;
  label: string;
  align: "start" | "center" | "end";
}> = [
  { minutes: 480, label: "8 AM", align: "start" },
  { minutes: 660, label: "11 AM", align: "center" },
  { minutes: 840, label: "2 PM", align: "center" },
  { minutes: 1020, label: "5 PM", align: "center" },
  { minutes: 1200, label: "8 PM", align: "center" },
  { minutes: 1380, label: "11 PM", align: "end" },
];

/** Ruler tick marks every 30 minutes from 8:00 AM to 11:00 PM (hours taller). */
const SLIDER_RULER_MARKS: ReadonlyArray<{
  minutes: number;
  isHour: boolean;
}> = Array.from({ length: SLIDER_SPAN_MINUTES / 30 + 1 }, (_, i) => {
  const minutes = SLIDER_MIN_MINUTES + i * 30;
  return { minutes, isHour: minutes % 60 === 0 };
});
const WEEKDAY_HEADERS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MIN_YM = 2026 * 12 + 9; // September 2026
const MAX_YM = 2027 * 12 + 4; // April 2027

type YearMonth = { year: number; month: number };

function parseYearMonth(iso: string): YearMonth {
  const parts = iso.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
    return { year, month };
  }
  return { year: 2026, month: 9 };
}

export function buildCalendarCells(
  year: number,
  month: number,
): Array<{
  day: number;
  iso: string;
  inBounds: boolean;
  note?: string;
} | null> {
  const mm = String(month).padStart(2, "0");
  const firstIso = `${year}-${mm}-01`;
  const leadingBlanks = getDayOfWeekMon1(firstIso) - 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const cells: Array<{
    day: number;
    iso: string;
    inBounds: boolean;
    note?: string;
  } | null> = Array.from({ length: leadingBlanks }, () => null);

  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${mm}-${String(day).padStart(2, "0")}`;
    const inBounds = isDateInMapBounds(iso);
    const status = inBounds ? getAcademicDayStatus(iso) : null;
    cells.push({
      day,
      iso,
      inBounds,
      note: status?.note,
    });
  }
  return cells;
}

interface TimeScrubberProps {
  selectedIsoDate: string;
  selectedDayInfo: WeekDayInfo | null;
  currentDay: number;
  currentSlotStart: number;
  currentDuration: number;
  weekLoading: boolean;
  isOpen: boolean;
  isDrawerOpen: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onSelectDate: (isoDate: string) => void;
  onChangeSlotStart: (nextMinutes: number) => void;
  onChangeDuration: (dur: number) => void;
  onSetNow: () => void;
}

export function TimeScrubber({
  selectedIsoDate,
  selectedDayInfo,
  currentDay,
  currentSlotStart,
  currentDuration,
  weekLoading,
  isOpen,
  isDrawerOpen,
  onToggleOpen,
  onClose,
  onSelectDate,
  onChangeSlotStart,
  onChangeDuration,
  onSetNow,
}: TimeScrubberProps) {
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [viewYearMonth, setViewYearMonth] = useState<YearMonth>(() =>
    parseYearMonth(selectedIsoDate),
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isScrubbing) return;
    const stopScrubbing = () => setIsScrubbing(false);
    window.addEventListener("pointerup", stopScrubbing);
    window.addEventListener("pointercancel", stopScrubbing);
    window.addEventListener("blur", stopScrubbing);
    return () => {
      window.removeEventListener("pointerup", stopScrubbing);
      window.removeEventListener("pointercancel", stopScrubbing);
      window.removeEventListener("blur", stopScrubbing);
    };
  }, [isScrubbing]);

  const activeScrubbing = isOpen && isScrubbing;

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsCalendarOpen(false);
        onCloseRef.current();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCalendarOpen(false);
        onCloseRef.current();
      }
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [isOpen]);

  const calendarCells = useMemo(
    () => buildCalendarCells(viewYearMonth.year, viewYearMonth.month),
    [viewYearMonth.year, viewYearMonth.month],
  );

  const ymValue = viewYearMonth.year * 12 + viewYearMonth.month;
  const canGoPrevMonth = ymValue > MIN_YM;
  const canGoNextMonth = ymValue < MAX_YM;

  const prevDayIso = addDaysIso(selectedIsoDate, -1);
  const nextDayIso = addDaysIso(selectedIsoDate, 1);
  const canGoPrevDay = prevDayIso >= CAMPUS_MAP_MIN_DATE;
  const canGoNextDay = nextDayIso <= CAMPUS_MAP_MAX_DATE;

  const stepMonth = (delta: -1 | 1) => {
    setViewYearMonth((prev) => {
      const nextM = prev.month + delta;
      if (nextM < 1) return { year: prev.year - 1, month: 12 };
      if (nextM > 12) return { year: prev.year + 1, month: 1 };
      return { year: prev.year, month: nextM };
    });
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className={`absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-[1060] -translate-x-1/2 lg:bottom-4 ${
        isDrawerOpen
          ? "phone-landscape:left-[calc(50%+min(25%,190px))] lg:left-[calc(50%+180px)]"
          : ""
      }`}
    >
      {isOpen && (
        <div
          role="dialog"
          aria-label="Select date, time, and duration"
          className={`absolute left-1/2 w-[320px] max-w-[calc(100vw-1.5rem)] -translate-x-1/2 overflow-y-auto rounded-2xl border p-3 text-xs transition-[background-color,border-color,box-shadow] duration-150 ${
            activeScrubbing
              ? "border-transparent bg-transparent shadow-none backdrop-blur-none"
              : "border-line bg-surface/98 shadow-[var(--shadow-lg)] backdrop-blur-md"
          } ${
            isDrawerOpen
              ? "bottom-[calc(100%+5.75rem)] max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-14.5rem)] phone-landscape:bottom-full! phone-landscape:mb-2! phone-landscape:max-w-[calc(50vw-1rem)] phone-landscape:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-6.5rem)] lg:bottom-full lg:mb-2 lg:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-7.5rem)]"
              : "bottom-full mb-2 max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-9.5rem)] phone-landscape:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-6.5rem)] lg:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2rem)-7.5rem)]"
          }`}
        >
          {/* Upward-expanding custom calendar (sits at top of bottom-anchored popover) */}
          {isCalendarOpen && (
            <div
              className={`mb-2.5 rounded-xl border border-line-subtle bg-surface-subtle p-2 transition-opacity duration-150 ${
                activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-1">
                <button
                  type="button"
                  disabled={!canGoPrevMonth}
                  onClick={() => stepMonth(-1)}
                  aria-label="Previous month"
                  className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &larr;
                </button>
                <span className="text-xs font-semibold text-ink">
                  {MONTH_NAMES[viewYearMonth.month - 1]} {viewYearMonth.year}
                </span>
                <button
                  type="button"
                  disabled={!canGoNextMonth}
                  onClick={() => stepMonth(1)}
                  aria-label="Next month"
                  className="rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &rarr;
                </button>
              </div>

              <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-ink-muted">
                {WEEKDAY_HEADERS.map((wd) => (
                  <div key={wd} className="py-0.5">
                    {wd}
                  </div>
                ))}
              </div>

              <div className="mt-0.5 grid grid-cols-7 gap-0.5 text-center">
                {calendarCells.map((cell, idx) => {
                  if (!cell) {
                    return <div key={`blank-${idx}`} className="h-7" />;
                  }
                  const isSelected = cell.iso === selectedIsoDate;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      disabled={!cell.inBounds}
                      title={cell.note ? `${cell.iso} — ${cell.note}` : cell.iso}
                      onClick={() => {
                        onSelectDate(cell.iso);
                        setIsCalendarOpen(false);
                      }}
                      className={`relative flex h-7 items-center justify-center rounded-md text-[11px] font-medium tabular-nums transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                        isSelected
                          ? "bg-brand font-semibold text-brand-fg"
                          : "text-ink hover:bg-surface"
                      }`}
                    >
                      <span>{cell.day}</span>
                      {cell.note && (
                        <span
                          aria-hidden="true"
                          className={`absolute bottom-0.5 h-1 w-1 rounded-full ${
                            isSelected ? "bg-accent" : "bg-warning"
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Window Summary + Now */}
          <div
            className={`flex items-center justify-between gap-2 border-b border-line-subtle pb-2 transition-opacity duration-150 ${
              activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
            }`}
          >
            <span className="font-mono font-medium tabular-nums text-accent-ink">
              {formatMinutesToTime(currentSlotStart)} &ndash;{" "}
              {formatMinutesToTime(currentSlotStart + currentDuration)}
            </span>
            <button
              type="button"
              onClick={() => {
                const nowDate = getLiveTorontoMapState().date;
                setViewYearMonth(parseYearMonth(nowDate));
                onSetNow();
              }}
              className="rounded-md border border-positive-line bg-positive-soft px-2.5 py-0.5 text-[11px] font-medium text-positive transition-opacity hover:opacity-90"
            >
              Now
            </button>
          </div>

          {selectedDayInfo?.note && (
            <div
              className={`mt-2 rounded-lg border border-warning-line bg-warning-soft px-2 py-1 text-[11px] font-medium text-warning transition-opacity duration-150 ${
                activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
              }`}
            >
              {formatShortIsoDate(selectedDayInfo.date)}: {selectedDayInfo.note}
            </div>
          )}

          <div className="mt-2.5 space-y-2.5">
            {/* Date Row (opens calendar upward) */}
            <div
              className={`transition-opacity duration-150 ${
                activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
              }`}
            >
              <div className="mb-1 text-[11px] font-medium text-ink-muted">
                Date
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!canGoPrevDay}
                  onClick={() => {
                    onSelectDate(prevDayIso);
                    setViewYearMonth(parseYearMonth(prevDayIso));
                  }}
                  aria-label="Previous day"
                  className="rounded-lg border border-line bg-surface-subtle px-2 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &lsaquo;
                </button>
                <button
                  type="button"
                  aria-expanded={isCalendarOpen}
                  aria-label="Open calendar"
                  onClick={() => {
                    if (!isCalendarOpen) {
                      setViewYearMonth(parseYearMonth(selectedIsoDate));
                    }
                    setIsCalendarOpen((prev) => !prev);
                  }}
                  className="flex flex-1 items-center justify-between rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface"
                >
                  <span>
                    {DAY_SHORT[currentDay]}, {formatShortIsoDate(selectedIsoDate)},{" "}
                    {selectedIsoDate.slice(0, 4)}
                  </span>
                  <span className="text-[10px] text-ink-muted">
                    {isCalendarOpen ? "\u25BE" : "\u25B4"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!canGoNextDay}
                  onClick={() => {
                    onSelectDate(nextDayIso);
                    setViewYearMonth(parseYearMonth(nextDayIso));
                  }}
                  aria-label="Next day"
                  className="rounded-lg border border-line bg-surface-subtle px-2 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &rsaquo;
                </button>
              </div>
            </div>

            {/* Time Section: Exact input + smooth slider */}
            <div>
              <div
                className={`mb-1 flex items-center justify-between gap-2 transition-opacity duration-150 ${
                  activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
                }`}
              >
                <span className="text-[11px] font-medium text-ink-muted">
                  Time
                </span>
                <input
                  type="time"
                  aria-label="Select exact time"
                  min="08:00"
                  max="23:00"
                  step={60}
                  value={minutesToTimeInputValue(currentSlotStart)}
                  onChange={(e) => {
                    const mins = parseTimeInputToMinutes(e.target.value);
                    if (mins !== null) onChangeSlotStart(mins);
                  }}
                  className="rounded-md border border-line bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink outline-none focus:border-accent"
                />
              </div>
              <div
                className={`relative -mx-2 rounded-xl px-2 py-1.5 transition-[background-color,box-shadow] duration-150 ${
                  activeScrubbing
                    ? "bg-[#0b1018]/65 shadow-[var(--shadow-md)] backdrop-blur-xs"
                    : "bg-transparent"
                }`}
              >
                <div
                  aria-hidden={!activeScrubbing}
                  className={`pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0b1018]/75 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-white shadow-[var(--shadow-sm)] backdrop-blur-xs transition-opacity duration-150 ${
                    activeScrubbing ? "opacity-100" : "opacity-0"
                  }`}
                >
                  {formatMinutesToTime(currentSlotStart)} &ndash;{" "}
                  {formatMinutesToTime(currentSlotStart + currentDuration)}
                </div>
                <input
                  type="range"
                  aria-label="Time of day slider"
                  min={SLIDER_MIN_MINUTES}
                  max={SLIDER_MAX_MINUTES}
                  step={15}
                  value={currentSlotStart}
                  onPointerDown={() => setIsScrubbing(true)}
                  onChange={(e) => onChangeSlotStart(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer accent-accent"
                />
                {/* 30-min ruler ticks (whole hours taller) */}
                <div
                  aria-hidden="true"
                  className="relative mt-0.5 h-2.5 select-none"
                >
                  {SLIDER_RULER_MARKS.map((mark) => {
                    const ratio =
                      (mark.minutes - SLIDER_MIN_MINUTES) / SLIDER_SPAN_MINUTES;
                    const leftStyle = `calc(8px + (100% - 16px) * ${ratio})`;
                    return (
                      <span
                        key={mark.minutes}
                        style={{ left: leftStyle }}
                        className={`absolute top-0 -translate-x-1/2 rounded-full transition-colors duration-150 ${
                          mark.isHour ? "h-2.5 w-[1.5px]" : "h-1.5 w-px"
                        } ${
                          activeScrubbing
                            ? mark.isHour
                              ? "bg-white/80"
                              : "bg-white/40"
                            : mark.isHour
                              ? "bg-ink-muted/75"
                              : "bg-line-strong"
                        }`}
                      />
                    );
                  })}
                </div>
                <div className="relative mt-0.5 h-4 select-none">
                  {SLIDER_LABELS.map((tick) => {
                    const ratio =
                      (tick.minutes - SLIDER_MIN_MINUTES) / SLIDER_SPAN_MINUTES;
                    const leftStyle = `calc(8px + (100% - 16px) * ${ratio})`;
                    const alignClass =
                      tick.align === "start"
                        ? "left-0 translate-x-0"
                        : tick.align === "end"
                          ? "right-0 translate-x-0"
                          : "-translate-x-1/2";
                    return (
                      <span
                        key={tick.minutes}
                        style={
                          tick.align === "center" ? { left: leftStyle } : undefined
                        }
                        className={`absolute top-0 whitespace-nowrap text-[10px] font-medium tabular-nums transition-colors duration-150 ${alignClass} ${
                          activeScrubbing ? "text-white/90" : "text-ink-muted"
                        }`}
                      >
                        {tick.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Duration Choices */}
            <div
              className={`transition-opacity duration-150 ${
                activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
              }`}
            >
              <div className="mb-1 text-[11px] font-medium text-ink-muted">
                Duration
              </div>
              <div className="grid grid-cols-4 gap-1">
                {DURATION_OPTIONS.map((dur) => (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => onChangeDuration(dur)}
                    className={`rounded-lg py-1 text-xs font-medium transition-colors ${
                      currentDuration === dur
                        ? "bg-brand text-brand-fg"
                        : "bg-surface-subtle text-ink-secondary hover:bg-surface-hover hover:text-ink"
                    }`}
                  >
                    {formatDuration(dur)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          if (isOpen) {
            setIsCalendarOpen(false);
          }
          onToggleOpen();
        }}
        aria-expanded={isOpen}
        aria-label="Change date, time, and duration"
        className={`flex max-w-[calc(100vw-1.5rem)] items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface/95 px-3.5 py-1.5 text-xs font-medium text-ink shadow-[var(--shadow-md)] backdrop-blur-md transition-[opacity,color,background-color,border-color] duration-150 hover:border-line-strong hover:bg-surface ${
          activeScrubbing ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
        <span>
          {DAY_SHORT[currentDay]}, {formatShortIsoDate(selectedIsoDate)}
        </span>
        <span className="text-ink-muted">&middot;</span>
        <span className="font-mono font-medium tabular-nums text-accent-ink">
          {formatMinutesToTime(currentSlotStart)}
        </span>
        <span className="text-ink-muted">&middot;</span>
        <span>{formatDuration(currentDuration)}</span>
        <span className="text-[10px] text-ink-muted">
          {isOpen ? "\u25B4" : "\u25BE"}
        </span>
        {weekLoading && (
          <span className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
        )}
      </button>
    </div>
  );
}
