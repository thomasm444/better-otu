"use client";

import type { User } from "@supabase/supabase-js";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { fetchAllDegreePlans } from "@/lib/degree-plan-storage";
import {
  PlanScheduleMismatchPopup,
  courseSetsEqual,
  isPlanScheduleMismatchSnoozed,
  snoozePlanScheduleMismatchOneDay,
} from "@/components/plan-schedule-mismatch-popup";
import {
  buildModel,
  type PrereqEvalContext,
  type ProgramIdentity,
} from "@/lib/degree-planner";
import type { DegreeProgramDetail, ElectiveMatch } from "@/lib/degree-types";
import {
  extractAllDegreePlansForTerm,
  loadLocalTermSchedule,
  loadUserScheduleHydrationFromDb,
  saveLocalTermSchedule,
  syncUserTermScheduleToDb,
  type DegreePlanImportOption,
} from "@/lib/schedule-storage";
import { fetchStudentProfileWithPrograms } from "@/lib/student-courses";
import {
  formatShortcutDisplay,
  matchesShortcutEvent,
  mergeWithDefaultShortcuts,
  setStoredShortcuts,
  useShortcuts,
} from "@/lib/shortcuts";
import { useAuth } from "@/components/auth-provider";
import { createClient } from "@/lib/supabase/client";

import {
  COURSE_COLOR_PALETTE,
  DAYS_OF_WEEK,
  annotateScheduleConflicts,
  autoFitPlannedCourses,
  convertScheduleSectionToBlocks,
  formatTimeDisplay,
  getSingleSectionCrnsForCourse,
  mergeBlockedSlots,
  type BlockedTimeSlot,
  type ColorTheme,
  type CourseComponentType,
  type DayOfWeek,
  type PlannedCourseEntry,
  type ScheduleBlock,
  type ScheduleCourseGroup,
  type ScheduleSection,
  type ScheduleTermInfo,
  type ScheduleViewMode,
  type SectionGridPickerTarget,
  type TermScheduleCatalog,
} from "../types";
import { CourseLookupPanel } from "./course-lookup-panel";
import { WeekScheduleGrid } from "./timetable-grid";

/**
 * Compact semester switcher dropdown: displays the active term with a switch
 * icon and opens a menu listing only the other available semesters.
 */
function TermSwitchDropdown({
  terms,
  activeTerm,
  loadingTerm,
  onSelectTerm,
}: {
  terms: ScheduleTermInfo[];
  activeTerm: string;
  loadingTerm: boolean;
  onSelectTerm: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const currentTerm = terms.find((t) => t.code === activeTerm) ?? terms[0];
  const otherTerms = terms.filter((t) => t.code !== activeTerm);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={loadingTerm}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Switch semester"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-subtle focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 text-ink-muted"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M11.5 2.5 14 5l-2.5 2.5" />
          <path d="M2 5h12" />
          <path d="M4.5 13.5 2 11l2.5-2.5" />
          <path d="M14 11H2" />
        </svg>
        <span>{currentTerm?.label ?? activeTerm}</span>
      </button>

      {open && !loadingTerm && (
        <div
          role="menu"
          aria-label="Switch semester"
          className="absolute top-full left-0 z-40 mt-1 min-w-[175px] rounded-xl border border-line bg-surface p-1.5 shadow-xl ring-1 ring-black/5 dark:ring-white/10"
        >
          <div className="px-2 py-1 text-[10px] font-medium tracking-wide text-ink-muted uppercase">
            Switch to
          </div>
          <div className="space-y-0.5">
            {otherTerms.map((t) => (
              <button
                key={t.code}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onSelectTerm(t.code);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                <span>{t.label}</span>
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 text-ink-muted"
                  stroke="currentColor"
                  strokeWidth={1.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 8h10" />
                  <path d="m9.5 4.5 3.5 3.5-3.5 3.5" />
                </svg>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const BannerExportModal = dynamic(
  () =>
    import("./banner-export-modal").then((m) => m.BannerExportModal),
  { ssr: false },
);

const CalendarExportModal = dynamic(
  () =>
    import("./calendar-export-modal").then((m) => m.CalendarExportModal),
  { ssr: false },
);

interface ScheduleContainerProps {
  initialCatalog: TermScheduleCatalog;
  terms: ScheduleTermInfo[];
}

const WEEKDAY_KEYS = DAYS_OF_WEEK.slice(0, 5);
const ACTIVE_DEGREE_PLAN_STORAGE_KEY = "otu-schedule-active-plan-id";

const TIME_BLOCK_PRESETS: Array<{
  id: string;
  label: string;
  slots: Array<{
    day: DayOfWeek;
    startTime: string;
    endTime: string;
    label: string;
  }>;
}> = [
  {
    id: "no-early-mornings",
    label: "No 8:00–9:30 AM classes",
    slots: WEEKDAY_KEYS.map((d) => ({
      day: d.key,
      startTime: "08:00",
      endTime: "09:30",
      label: "No early morning",
    })),
  },
  {
    id: "no-evenings",
    label: "No Evenings (5:00–10:00 PM)",
    slots: WEEKDAY_KEYS.map((d) => ({
      day: d.key,
      startTime: "17:00",
      endTime: "22:00",
      label: "Evening blocked",
    })),
  },
  {
    id: "lunch-break",
    label: "Lunch Break (12:00–1:00 PM)",
    slots: WEEKDAY_KEYS.map((d) => ({
      day: d.key,
      startTime: "12:00",
      endTime: "13:00",
      label: "Lunch",
    })),
  },
  {
    id: "free-fridays",
    label: "Free Fridays (All Day)",
    slots: [
      {
        day: "friday",
        startTime: "08:00",
        endTime: "22:00",
        label: "Free Friday",
      },
    ],
  },
];

export function ScheduleContainer({
  initialCatalog,
  terms,
}: ScheduleContainerProps) {
  const supabase = useMemo(() => createClient(), []);
  const catalogCacheRef = useRef<Map<string, TermScheduleCatalog>>(
    new Map([[`${initialCatalog.term}:`, initialCatalog]]),
  );

  const [activeTerm, setActiveTerm] = useState<string>(initialCatalog.term);
  const [catalog, setCatalog] = useState<TermScheduleCatalog>(initialCatalog);
  const [loadingTerm, setLoadingTerm] = useState(false);

  const router = useRouter();
  const { user, authReady } = useAuth();
  const shortcuts = useShortcuts();

  const [viewMode, setViewMode] = useState<ScheduleViewMode>("combined");
  const [showRmp, setShowRmp] = useState(false);
  const [mobileTab, setMobileTab] = useState<"schedule" | "lookup">("schedule");
  const mobileTabScrollRef = useRef<{
    schedule: number | null;
    lookup: number | null;
  }>({ schedule: null, lookup: null });
  const pendingMobileScrollRef = useRef<number | null>(null);
  const [lookupTabTrigger, setLookupTabTrigger] = useState(0);
  const [plannedTabTrigger, setPlannedTabTrigger] = useState(0);

  const handleSwitchMobileTab = (nextTab: "schedule" | "lookup") => {
    if (nextTab === "lookup") {
      setLookupTabTrigger((n) => n + 1);
    }
    if (nextTab === mobileTab) return;
    if (typeof window !== "undefined") {
      mobileTabScrollRef.current[mobileTab] = window.scrollY;
      pendingMobileScrollRef.current = mobileTabScrollRef.current[nextTab] ?? 0;
    }
    setMobileTab(nextTab);
  };

  useLayoutEffect(() => {
    if (pendingMobileScrollRef.current === null) return;
    const targetY = pendingMobileScrollRef.current;
    pendingMobileScrollRef.current = null;
    window.scrollTo({ top: targetY, behavior: "instant" });
  }, [mobileTab]);
  const [isEditMode, setIsEditMode] = useState(false);

  const [plannedCourses, setPlannedCourses] = useState<PlannedCourseEntry[]>(
    [],
  );
  const [blockedSlots, setBlockedSlots] = useState<BlockedTimeSlot[]>([]);
  const [customBlocks, setCustomBlocks] = useState<ScheduleBlock[]>([]);
  const [completedCourses, setCompletedCourses] = useState<string[]>([]);
  const [programElectives, setProgramElectives] = useState<
    Array<{ id: string; label: string; match: ElectiveMatch }>
  >([]);
  const remotePlansCacheRef = useRef<
    Map<string, Awaited<ReturnType<typeof fetchAllDegreePlans>>>
  >(new Map());
  const programElectivesCacheRef = useRef<
    Map<
      string,
      {
        buckets: Array<{ id: string; label: string; match: ElectiveMatch }>;
        identity: ProgramIdentity;
      }
    >
  >(new Map());

  const [degreePlanOptions, setDegreePlanOptions] = useState<
    DegreePlanImportOption[]
  >([]);
  const [primaryPlanMeta, setPrimaryPlanMeta] = useState<{
    startYear: number;
    programLabel: string | null;
    termCourseCodes: string[];
  } | null>(null);
  const [programIdentity, setProgramIdentity] =
    useState<ProgramIdentity | null>(null);
  const [mismatchDismissed, setMismatchDismissed] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);

  const [hoverPreviewSection, setHoverPreviewSection] =
    useState<ScheduleSection | null>(null);
  const [gridSectionPickers, setGridSectionPickers] = useState<
    SectionGridPickerTarget[]
  >([]);

  type HistorySnapshot = {
    plannedCourses: PlannedCourseEntry[];
    gridSectionPickers: SectionGridPickerTarget[];
    customBlocks: ScheduleBlock[];
    blockedSlots: BlockedTimeSlot[];
  };
  const plannedCoursesRef = useRef<PlannedCourseEntry[]>(plannedCourses);
  const gridSectionPickersRef = useRef<SectionGridPickerTarget[]>(gridSectionPickers);
  const customBlocksRef = useRef<ScheduleBlock[]>(customBlocks);
  const blockedSlotsRef = useRef<BlockedTimeSlot[]>(blockedSlots);
  const completedCoursesRef = useRef<string[]>(completedCourses);
  const undoStackRef = useRef<HistorySnapshot[]>([]);
  const redoStackRef = useRef<HistorySnapshot[]>([]);

  useEffect(() => {
    plannedCoursesRef.current = plannedCourses;
  }, [plannedCourses]);

  useEffect(() => {
    gridSectionPickersRef.current = gridSectionPickers;
  }, [gridSectionPickers]);

  useEffect(() => {
    customBlocksRef.current = customBlocks;
  }, [customBlocks]);

  useEffect(() => {
    blockedSlotsRef.current = blockedSlots;
  }, [blockedSlots]);

  useEffect(() => {
    completedCoursesRef.current = completedCourses;
  }, [completedCourses]);

  useEffect(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
  }, [activeTerm]);
  const [hiddenUnplannedCodes, setHiddenUnplannedCodes] = useState<Set<string>>(
    () => new Set(),
  );
  const [focusedCourseCode, setFocusedCourseCode] = useState<string | null>(
    null,
  );
  const [termPlannedCodesMap, setTermPlannedCodesMap] = useState<
    Record<string, string[]>
  >({});
  const [dismissedTempCompleted, setDismissedTempCompleted] = useState<
    Set<string>
  >(() => new Set());

  const [isBlockingMode, setIsBlockingMode] = useState(false);
  const [isCustomBlockDragMode, setIsCustomBlockDragMode] = useState(false);
  const [customBlockDraft, setCustomBlockDraft] = useState<{
    courseCode: string;
    title: string;
    room?: string;
    weekPattern: "both" | "week1" | "week2";
    color: ColorTheme;
  }>({
    courseCode: "CUSTOM",
    title: "Custom Block",
    room: undefined,
    weekPattern: "both",
    color: "teal",
  });
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const [blkDay, setBlkDay] = useState<DayOfWeek>("monday");
  const [blkStart, setBlkStart] = useState("12:00");
  const [blkEnd, setBlkEnd] = useState("13:30");
  const [blkLabel, setBlkLabel] = useState("Blocked");

  // Reset transient edit/blocking modes when navigating away or hiding the scheduler.
  useEffect(() => {
    const exitEdit = () => {
      setIsEditMode(false);
      setIsBlockingMode(false);
      setIsCustomBlockDragMode(false);
      setBlockMenuOpen(false);
      setImportMenuOpen(false);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        exitEdit();
      }
    };
    window.addEventListener("pagehide", exitEdit);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", exitEdit);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      exitEdit();
    };
  }, []);

  const [isCalendarModalOpen, setIsCalendarModalOpen] = useState(false);
  const [isBannerModalOpen, setIsBannerModalOpen] = useState(false);
  const [hasOpenedBannerModal, setHasOpenedBannerModal] = useState(false);
  const [hasOpenedCalendarModal, setHasOpenedCalendarModal] = useState(false);
  const bannerExportTriggerRef = useRef<HTMLButtonElement>(null);
  const [syncStatus, setSyncStatus] = useState<
    "idle" | "unsaved" | "saving" | "saved" | "local" | "error"
  >("idle");
  const [syncPillVisible, setSyncPillVisible] = useState(false);

  useEffect(() => {
    if (syncStatus === "idle" && !loadingTerm) {
      setSyncPillVisible(false);
      return;
    }
    setSyncPillVisible(true);
    if (
      !loadingTerm &&
      (syncStatus === "saved" || syncStatus === "local")
    ) {
      const timer = setTimeout(() => setSyncPillVisible(false), 2200);
      return () => clearTimeout(timer);
    }
  }, [syncStatus, loadingTerm]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const autoFitUnselectedTargetsRef = useRef<Set<string>>(new Set());
  const [pendingLeaveAction, setPendingLeaveAction] = useState<
    | { type: "navigate"; href: string }
    | { type: "term"; nextTerm: string }
    | null
  >(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);

  const hydratedKeyRef = useRef<string | null>(null);
  const userDirtyRef = useRef(false);
  const savedSnapshotRef = useRef<{
    plannedCourses: PlannedCourseEntry[];
    blockedSlots: BlockedTimeSlot[];
    customBlocks: ScheduleBlock[];
    completedCourses: string[];
  }>({
    plannedCourses: [],
    blockedSlots: [],
    customBlocks: [],
    completedCourses: [],
  });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockMenuRef = useRef<HTMLDivElement>(null);
  const importMenuRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  // Close block-time popover on outside click
  useEffect(() => {
    if (!blockMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        blockMenuRef.current &&
        !blockMenuRef.current.contains(e.target as Node)
      ) {
        setBlockMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
  return () => document.removeEventListener("mousedown", onDown);
  }, [blockMenuOpen]);

  // Close degree-plan import popover on outside click
  useEffect(() => {
    if (!importMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        importMenuRef.current &&
        !importMenuRef.current.contains(e.target as Node)
      ) {
        setImportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
  return () => document.removeEventListener("mousedown", onDown);
  }, [importMenuOpen]);

  const [userYearOfStudy, setUserYearOfStudy] = useState<number | null>(null);

  // Load user's year_of_study from student profile for default course level
  useEffect(() => {
    let active = true;
    if (!user?.id) {
      setUserYearOfStudy(null);
      return;
    }
    fetchStudentProfileWithPrograms(supabase, user.id)
      .then((profile) => {
        if (!active) return;
        setUserYearOfStudy(profile?.year_of_study ?? null);
        if (profile?.shortcuts) {
          setStoredShortcuts(mergeWithDefaultShortcuts(profile.shortcuts));
        }
      })
      .catch(() => {
        if (!active) return;
        setUserYearOfStudy(null);
      });
    return () => {
      active = false;
    };
  }, [supabase, user?.id]);

  const courseMap = useMemo(() => {
    const map = new Map<string, ScheduleCourseGroup>();
    for (const c of catalog.courses) {
      map.set(c.courseCode, c);
    }
    return map;
  }, [catalog.courses]);

  const buildEntriesFromCourseCodes = useCallback(
    (codes: string[], existingColorStart = 0): PlannedCourseEntry[] => {
      const seen = new Set<string>();
      const entries: PlannedCourseEntry[] = [];
      let colorIdx = existingColorStart;

      for (const raw of codes) {
        const code = raw.trim().toUpperCase();
        const course = courseMap.get(code);
        if (!code || seen.has(code) || !course) continue;
        seen.add(code);
        entries.push({
          courseCode: code,
          mode: "planned",
          selectedCrns: getSingleSectionCrnsForCourse(course),
          color: COURSE_COLOR_PALETTE[colorIdx % COURSE_COLOR_PALETTE.length],
        });
        colorIdx++;
      }

      return entries;
    },
    [courseMap],
  );

  // Hydrate schedule from Supabase + localStorage + Degree Plan when term/user/catalog are ready
  useEffect(() => {
    if (!authReady) return;
    const hydrationKey = `${activeTerm}:${user?.id ?? "guest"}`;
    if (hydratedKeyRef.current === hydrationKey) return;

    let cancelled = false;
    const termInfo = terms.find((t) => t.code === activeTerm) ?? terms[0];

    async function hydrate() {
      userDirtyRef.current = false;
      const local = loadLocalTermSchedule(activeTerm);
      const fallLocal = loadLocalTermSchedule("202609");
      const winterLocal = loadLocalTermSchedule("202701");
      const summerLocal = loadLocalTermSchedule("202705");

      let remotePlans: Awaited<ReturnType<typeof fetchAllDegreePlans>> = [];
      let dbState: Awaited<
        ReturnType<typeof loadUserScheduleHydrationFromDb>
      > | null = null;
      let dbCompleted: string[] = [];
      let dbFallCodes: string[] = [];
      let dbWinterCodes: string[] = [];

      if (user?.email) {
        try {
          const emailKey = user.email.trim().toLowerCase();
          const cachedPlans = remotePlansCacheRef.current.get(emailKey);
          const [plansRes, hydrationRes] = await Promise.all([
            cachedPlans
              ? Promise.resolve(cachedPlans)
              : fetchAllDegreePlans(supabase, user.email).then((plans) => {
                  remotePlansCacheRef.current.set(emailKey, plans);
                  return plans;
                }),
            loadUserScheduleHydrationFromDb(
              supabase,
              user.id,
              activeTerm,
              courseMap,
            ),
          ]);
          remotePlans = plansRes;
          dbState = hydrationRes;
          dbCompleted = hydrationRes.completedCourses;
          dbFallCodes = hydrationRes.fallCodes;
          dbWinterCodes = hydrationRes.winterCodes;
        } catch (err) {
          console.error("Failed to hydrate remote student schedule:", err);
        }
      }

      if (cancelled) return;

      const planOptions = extractAllDegreePlansForTerm(remotePlans, termInfo);
      setDegreePlanOptions(planOptions);
      const savedPlanId =
        typeof window !== "undefined"
          ? window.localStorage.getItem(ACTIVE_DEGREE_PLAN_STORAGE_KEY)
          : null;
      const primaryPlanForPrereqs =
        (savedPlanId
          ? planOptions.find(
              (p) => p.id === savedPlanId || p.programId === savedPlanId,
            )
          : undefined) ??
        planOptions.find((p) => p.termCourseCodes.length > 0) ??
        planOptions.find(
          (p) =>
            p.fallTermCourseCodes.length > 0 ||
            p.winterTermCourseCodes.length > 0,
        ) ??
        planOptions.find((p) => p.completedPriorCourseCodes.length > 0);
      const planForMeta = primaryPlanForPrereqs ?? planOptions[0] ?? null;
      setPrimaryPlanMeta(
        planForMeta
          ? {
              startYear: planForMeta.startYear,
              programLabel: planForMeta.label,
              termCourseCodes: planForMeta.termCourseCodes,
            }
          : null,
      );

      // Optionally load program elective buckets + identity from the active Degree Plan
      const latestProgId = remotePlans[0]?.program_id;
      if (latestProgId) {
        const cached = programElectivesCacheRef.current.get(latestProgId);
        if (cached) {
          setProgramElectives(cached.buckets);
          setProgramIdentity(cached.identity);
        } else {
          fetch(`/api/degree-planner/programs/${encodeURIComponent(latestProgId)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((detail: DegreeProgramDetail | null) => {
              if (cancelled || !detail) return;
              const identity: ProgramIdentity = {
                name: detail.name,
                faculty: detail.faculty,
                degree: detail.degree,
                degree_abbrev: detail.degree_abbrev,
              };
              const model = buildModel(detail);
              const seenKeys = new Set<string>();
              const buckets: Array<{
                id: string;
                label: string;
                match: ElectiveMatch;
              }> = [];
              for (const b of [...model.buckets, ...model.breadth]) {
                if (!b.label || b.label === "Elective") continue;
                const m = b.match;
                const hasConstraint =
                  Boolean(m.subjects?.length) ||
                  Boolean(m.exclude_subjects?.length) ||
                  Boolean(m.faculties?.length) ||
                  Boolean(m.exclude_faculties?.length) ||
                  m.min_level != null ||
                  m.max_level != null;
                if (!hasConstraint || seenKeys.has(b.key)) continue;
                seenKeys.add(b.key);
                buckets.push({ id: b.key, label: b.label, match: m });
              }
              programElectivesCacheRef.current.set(latestProgId, {
                buckets,
                identity,
              });
              setProgramElectives(buckets);
              setProgramIdentity(identity);
            })
            .catch(() => {});
        }
      }

      const fallLocalCodes = (fallLocal?.plannedCourses ?? [])
        .map((c) => c.courseCode.trim().toUpperCase())
        .filter(Boolean);
      const winterLocalCodes = (winterLocal?.plannedCourses ?? [])
        .map((c) => c.courseCode.trim().toUpperCase())
        .filter(Boolean);

      const fallCodes = [
        ...new Set([
          ...dbFallCodes,
          ...fallLocalCodes,
          ...(primaryPlanForPrereqs?.fallTermCourseCodes ?? []),
        ]),
      ];
      const winterCodes = [
        ...new Set([
          ...dbWinterCodes,
          ...winterLocalCodes,
          ...(primaryPlanForPrereqs?.winterTermCourseCodes ?? []),
        ]),
      ];

      setTermPlannedCodesMap((prev) => ({
        ...prev,
        "202609": [...new Set([...(prev["202609"] ?? []), ...fallCodes])],
        "202701": [...new Set([...(prev["202701"] ?? []), ...winterCodes])],
      }));

      const fallWinterSet = new Set([...fallCodes, ...winterCodes]);
      const mergedCompleted = [
        ...new Set([
          ...[
            ...(local?.completedCourses ?? []),
            ...(fallLocal?.completedCourses ?? []),
            ...(winterLocal?.completedCourses ?? []),
            ...(summerLocal?.completedCourses ?? []),
          ]
            .map((c) => c.trim().toUpperCase())
            .filter((c) => c && !fallWinterSet.has(c)),
          ...(primaryPlanForPrereqs?.completedPriorCourseCodes ?? []),
          ...dbCompleted,
        ]),
      ].sort();
      setCompletedCourses(mergedCompleted);

      const localExploring = (local?.plannedCourses ?? []).filter(
        (c) => c.mode === "exploring",
      );

      let nextPlanned: PlannedCourseEntry[] = [];
      let nextBlocked: BlockedTimeSlot[] = [];
      let nextCustom: ScheduleBlock[] = [];

      if (dbState?.hasAnyRows) {
        const hydratedDbCourses = dbState.plannedCourses.map((entry) => {
          const course = courseMap.get(entry.courseCode);
          if (!course) return entry;
          return {
            ...entry,
            selectedCrns: {
              ...getSingleSectionCrnsForCourse(course),
              ...entry.selectedCrns,
            },
          };
        });

        // Keep local exploring courses alongside DB planned courses
        const officialCodes = new Set(
          hydratedDbCourses.map((c) => c.courseCode),
        );
        nextPlanned = [
          ...hydratedDbCourses,
          ...localExploring.filter((e) => !officialCodes.has(e.courseCode)),
        ];
        nextBlocked = dbState.blockedSlots;
        nextCustom = dbState.customBlocks;
        setSyncStatus("saved");
      } else if (
        local &&
        (local.plannedCourses.length > 0 ||
          local.blockedSlots.length > 0 ||
          local.customBlocks.length > 0)
      ) {
        nextPlanned = local.plannedCourses;
        nextBlocked = local.blockedSlots;
        nextCustom = local.customBlocks;
        setSyncStatus("local");
      }

      const mergedBlocked = mergeBlockedSlots(nextBlocked);

      if (
        !dbState?.hasAnyRows &&
        local &&
        user &&
        (local.plannedCourses.length > 0 ||
          local.blockedSlots.length > 0 ||
          local.customBlocks.length > 0)
      ) {
        // Promote guest local schedule up to DB on sign-in
        setSyncStatus("saving");
        void syncUserTermScheduleToDb(
          supabase,
          user.id,
          activeTerm,
          nextPlanned,
          mergedBlocked,
          nextCustom,
        )
          .then(() => {
            if (!cancelled) setSyncStatus("saved");
          })
          .catch((err) => {
            console.error("Failed to promote guest schedule to Supabase:", err);
            if (!cancelled) setSyncStatus("error");
          });
      }

      savedSnapshotRef.current = {
        plannedCourses: nextPlanned,
        blockedSlots: mergedBlocked,
        customBlocks: nextCustom,
        completedCourses: mergedCompleted,
      };
      setHasUnsavedChanges(false);
      userDirtyRef.current = false;
      setPlannedCourses(nextPlanned);
      setBlockedSlots(mergedBlocked);
      setCustomBlocks(nextCustom);
      hydratedKeyRef.current = hydrationKey;
      setHydratedKey(hydrationKey);
    }

    void hydrate();

  return () => {
      cancelled = true;
    };
  }, [activeTerm, authReady, user, terms, supabase, courseMap]);

  // Warn before browser tab close / refresh / external navigation when unsaved
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Intercept in-app link clicks when there are unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleClickCapture = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const hrefAttr = anchor.getAttribute("href");
      if (!hrefAttr || hrefAttr.startsWith("#")) return;

      try {
        const destUrl = new URL(anchor.href, window.location.href);
        if (destUrl.origin !== window.location.origin) return;
        const current = `${window.location.pathname}${window.location.search}`;
        const next = `${destUrl.pathname}${destUrl.search}`;
        if (current === next) return;

        e.preventDefault();
        e.stopPropagation();
        setPendingLeaveAction({
          type: "navigate",
          href: `${destUrl.pathname}${destUrl.search}${destUrl.hash}`,
        });
      } catch {
        // Ignore malformed URLs
      }
    };
    document.addEventListener("click", handleClickCapture, true);
    return () => document.removeEventListener("click", handleClickCapture, true);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!pendingLeaveAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPendingLeaveAction(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingLeaveAction]);

  const performTermChange = async (nextTerm: string) => {
    if (nextTerm === activeTerm) return;
    setHoverPreviewSection(null);
    setGridSectionPickers([]);
    setHiddenUnplannedCodes(new Set());
    setDismissedTempCompleted(new Set());
    setImportMenuOpen(false);

    const activePlannedCodes = plannedCourses
      .map((c) => c.courseCode.trim().toUpperCase())
      .filter(Boolean);
    setTermPlannedCodesMap((prev) => ({
      ...prev,
      [activeTerm]: [
        ...new Set([...(prev[activeTerm] ?? []), ...activePlannedCodes]),
      ],
    }));

    const cached = catalogCacheRef.current.get(`${nextTerm}:`);
    if (cached) {
      setCatalog(cached);
      setActiveTerm(nextTerm);
      return;
    }

    setLoadingTerm(true);
    try {
      const res = await fetch(
        `/api/course-schedules/catalog?term=${encodeURIComponent(nextTerm)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const nextCatalog = (await res.json()) as TermScheduleCatalog;
      catalogCacheRef.current.set(`${nextTerm}:`, nextCatalog);
      setCatalog(nextCatalog);
      setActiveTerm(nextTerm);
    } catch {
      showToast("Failed to load semester courses.");
    } finally {
      setLoadingTerm(false);
    }
  };

  const handleTermChange = (nextTerm: string) => {
    if (nextTerm === activeTerm) return;
    if (hasUnsavedChanges) {
      setPendingLeaveAction({ type: "term", nextTerm });
      return;
    }
    void performTermChange(nextTerm);
  };

  const handlePreviewTermChange = async (nextPreviewTerm: string | null) => {
    setHoverPreviewSection(null);
    setGridSectionPickers([]);
    const cacheKey = `${activeTerm}:${nextPreviewTerm ?? ""}`;
    const cached = catalogCacheRef.current.get(cacheKey);
    if (cached) {
      setCatalog(cached);
      return;
    }

    setLoadingTerm(true);
    try {
      const params = new URLSearchParams({ term: activeTerm });
      if (nextPreviewTerm) {
        params.set("previewTerm", nextPreviewTerm);
      }
      const res = await fetch(
        `/api/course-schedules/catalog?${params.toString()}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const nextCatalog = (await res.json()) as TermScheduleCatalog;
      catalogCacheRef.current.set(cacheKey, nextCatalog);
      setCatalog(nextCatalog);
    } catch {
      showToast("Failed to load preview courses.");
    } finally {
      setLoadingTerm(false);
    }
  };

  const temporaryPriorCourseCodes = useMemo(() => {
    const activePlannedCodes = plannedCourses
      .map((c) => c.courseCode.trim().toUpperCase())
      .filter(Boolean);
    const fallCodes =
      activeTerm === "202609"
        ? [
            ...new Set([
              ...(termPlannedCodesMap["202609"] ?? []),
              ...activePlannedCodes,
            ]),
          ]
        : (termPlannedCodesMap["202609"] ?? []);
    const winterCodes =
      activeTerm === "202701"
        ? [
            ...new Set([
              ...(termPlannedCodesMap["202701"] ?? []),
              ...activePlannedCodes,
            ]),
          ]
        : (termPlannedCodesMap["202701"] ?? []);

    let raw: string[] = [];
    if (activeTerm === "202701") {
      raw = fallCodes;
    } else if (activeTerm === "202705") {
      raw = [...new Set([...fallCodes, ...winterCodes])];
    }
    return raw.filter((c) => !dismissedTempCompleted.has(c));
  }, [activeTerm, plannedCourses, termPlannedCodesMap, dismissedTempCompleted]);

  const effectiveCompletedCourses = useMemo(
    () =>
      [
        ...new Set([...completedCourses, ...temporaryPriorCourseCodes]),
      ].sort(),
    [completedCourses, temporaryPriorCourseCodes],
  );

  // Expanded completed courses set (including formerly_codes equivalence)
  const expandedCompletedSet = useMemo(() => {
    const base = new Set(
      effectiveCompletedCourses.map((c) => c.trim().toUpperCase()),
    );
    const equivAdj = new Map<string, Set<string>>();
    for (const c of catalog.courses) {
      for (const f of c.formerlyCodes) {
        const former = f.trim().toUpperCase();
        if (!former || former === c.courseCode) continue;
        if (!equivAdj.has(c.courseCode)) equivAdj.set(c.courseCode, new Set());
        if (!equivAdj.has(former)) equivAdj.set(former, new Set());
        equivAdj.get(c.courseCode)!.add(former);
        equivAdj.get(former)!.add(c.courseCode);
      }
    }
    const expanded = new Set(base);
    for (const code of base) {
      for (const peer of equivAdj.get(code) ?? []) {
        expanded.add(peer);
      }
    }
    return expanded;
  }, [effectiveCompletedCourses, catalog.courses]);

  const prereqEvalContext = useMemo<PrereqEvalContext>(() => {
    const termInfo = terms.find((t) => t.code === activeTerm) ?? terms[0];
    let termYear: number | undefined;
    if (primaryPlanMeta) {
      const computed =
        termInfo.season === "Fall"
          ? termInfo.year - primaryPlanMeta.startYear + 1
          : termInfo.year - primaryPlanMeta.startYear;
      termYear = Math.max(1, computed);
    } else if (
      userYearOfStudy != null &&
      Number.isFinite(userYearOfStudy) &&
      userYearOfStudy >= 1
    ) {
      termYear = Math.trunc(userYearOfStudy);
    }

    const priorSet = new Set<string>();
    for (const c of effectiveCompletedCourses) {
      const code = c.trim().toUpperCase();
      if (code) priorSet.add(code);
    }

    let priorCredits: number | undefined;
    if (priorSet.size > 0) {
      let sum = 0;
      for (const code of priorSet) {
        sum += courseMap.get(code)?.creditHours ?? 3;
      }
      priorCredits = sum;
    } else if (termYear != null) {
      priorCredits = (termYear - 1) * 30;
    }

    return {
      termYear,
      priorCredits,
      program:
        programIdentity ??
        (primaryPlanMeta?.programLabel
          ? { name: primaryPlanMeta.programLabel }
          : undefined),
    };
  }, [
    terms,
    activeTerm,
    primaryPlanMeta,
    programIdentity,
    userYearOfStudy,
    effectiveCompletedCourses,
    courseMap,
  ]);

  const scheduleMismatchDetails = useMemo(() => {
    if (
      mismatchDismissed ||
      !primaryPlanMeta ||
      hydratedKey !== `${activeTerm}:${user?.id ?? "guest"}` ||
      isPlanScheduleMismatchSnoozed()
    ) {
      return null;
    }
    const scheduleSet = new Set(
      plannedCourses
        .filter((c) => c.mode === "planned")
        .map((c) => c.courseCode.trim().toUpperCase())
        .filter(Boolean),
    );
    const planSet = new Set(
      primaryPlanMeta.termCourseCodes
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean),
    );
    if (courseSetsEqual(scheduleSet, planSet)) return null;
    return `Your ${catalog.termLabel} schedule (${scheduleSet.size} course${scheduleSet.size === 1 ? "" : "s"}) differs from your ${primaryPlanMeta.programLabel ?? "main"} degree plan (${planSet.size} course${planSet.size === 1 ? "" : "s"}).`;
  }, [
    mismatchDismissed,
    primaryPlanMeta,
    hydratedKey,
    activeTerm,
    user?.id,
    plannedCourses,
    catalog.termLabel,
  ]);

  // Build active schedule blocks + async sections summary
  const {
    rawScheduleBlocks,
    annotatedBlocks,
    asyncCoursesSummary,
    activeCrns,
    totalPlannedCredits,
    conflictCount,
  } = useMemo(() => {
    const blocks: ScheduleBlock[] = [...customBlocks];
    const asyncList: Array<{
      courseCode: string;
      component: string;
      crn: string;
      mode: "planned" | "exploring";
    }> = [];
    const crns: string[] = [];
    let plannedCredits = 0;

    for (const entry of plannedCourses) {
      if (entry.hidden) continue;
      const course = courseMap.get(entry.courseCode);
      if (entry.mode === "planned") {
        plannedCredits += course?.creditHours ?? 3;
      }
      if (!course) continue;

      for (const crn of Object.values(entry.selectedCrns)) {
        if (!crn) continue;
        crns.push(crn);
        const sec = course.sections.find((s) => s.crn === crn);
        if (!sec) continue;
        if (sec.meetings.length === 0) {
          asyncList.push({
            courseCode: entry.courseCode,
            component: sec.component,
            crn: sec.crn,
            mode: entry.mode,
          });
          continue;
        }
        blocks.push(
          ...convertScheduleSectionToBlocks(sec, entry.color, entry.mode),
        );
      }
    }

    const baseAnnotated = annotateScheduleConflicts(blocks, blockedSlots);
    const conflicts = baseAnnotated.filter((b) => b.isConflict).length;

    let gridAnnotated = baseAnnotated;
    if (hoverPreviewSection) {
      const gridBlocks = blocks.filter(
        (b) =>
          !(
            b.courseCode === hoverPreviewSection.courseCode &&
            b.component === hoverPreviewSection.component
          ),
      );
      const previewColor =
        plannedCourses.find(
          (p) => p.courseCode === hoverPreviewSection.courseCode,
        )?.color ?? "blue";
      gridAnnotated = [
        ...annotateScheduleConflicts(gridBlocks, blockedSlots),
        ...convertScheduleSectionToBlocks(
          hoverPreviewSection,
          previewColor,
          "preview",
        ),
      ];
    }

    return {
      rawScheduleBlocks: blocks,
      annotatedBlocks: gridAnnotated,
      asyncCoursesSummary: asyncList,
      activeCrns: [...new Set(crns)].sort(),
      totalPlannedCredits: plannedCredits,
      conflictCount: conflicts,
    };
  }, [
    plannedCourses,
    customBlocks,
    blockedSlots,
    courseMap,
    hoverPreviewSection,
  ]);

  const exportBannerCrns = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of activeCrns) {
      const trimmed = raw.trim();
      if (/^\d{5}$/.test(trimmed) && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
    return result;
  }, [activeCrns]);

  const activeTermLabel = useMemo(
    () => terms.find((t) => t.code === activeTerm)?.label ?? catalog.termLabel,
    [terms, activeTerm, catalog.termLabel],
  );

  const hiddenCourseCodes = useMemo(() => {
    const set = new Set<string>(hiddenUnplannedCodes);
    for (const entry of plannedCourses) {
      if (entry.hidden) set.add(entry.courseCode);
    }
    return set;
  }, [plannedCourses, hiddenUnplannedCodes]);

  const pickerBaselineRef = useRef<
    Map<string, Partial<Record<CourseComponentType, string>>>
  >(new Map());
  const wasDirtyBeforePickerRef = useRef(false);

  const handleChangeGridSectionPickers = useCallback(
    (
      updater:
        | SectionGridPickerTarget[]
        | ((prev: SectionGridPickerTarget[]) => SectionGridPickerTarget[]),
      switchMobileOnAdd = false,
    ) => {
      setHoverPreviewSection(null);
      const next =
        typeof updater === "function" ? updater(gridSectionPickers) : updater;
      const prevCodes = new Set(gridSectionPickers.map((t) => t.courseCode));
      const nextCodes = new Set(next.map((t) => t.courseCode));

      if (gridSectionPickers.length === 0 && next.length > 0) {
        wasDirtyBeforePickerRef.current = userDirtyRef.current;
      }

      for (const target of next) {
        if (!prevCodes.has(target.courseCode)) {
          const entry = plannedCoursesRef.current.find(
            (e) => e.courseCode === target.courseCode,
          );
          pickerBaselineRef.current.set(
            target.courseCode,
            entry ? { ...entry.selectedCrns } : {},
          );
        }
      }

      if (next.length === 0) {
        pickerBaselineRef.current.clear();
      } else {
        for (const code of [...pickerBaselineRef.current.keys()]) {
          if (!nextCodes.has(code)) {
            pickerBaselineRef.current.delete(code);
          }
        }
      }

      setHiddenUnplannedCodes((prev) => {
        if (prev.size === 0) return prev;
        let changed = false;
        const filtered = new Set<string>();
        for (const code of prev) {
          if (nextCodes.has(code)) filtered.add(code);
          else changed = true;
        }
        return changed ? filtered : prev;
      });
      if (switchMobileOnAdd && next.length > gridSectionPickers.length) {
        setMobileTab("schedule");
      }
      setGridSectionPickers(next);
    },
    [gridSectionPickers],
  );

  const handleCommitGridPicker = useCallback(
    (courseCode?: string, component?: CourseComponentType) => {
      if (!courseCode) {
        pickerBaselineRef.current.clear();
        wasDirtyBeforePickerRef.current = userDirtyRef.current;
        return;
      }
      if (component) {
        const baseline = pickerBaselineRef.current.get(courseCode);
        const current = plannedCoursesRef.current.find(
          (e) => e.courseCode === courseCode,
        );
        if (baseline && current) {
          if (current.selectedCrns[component]) {
            baseline[component] = current.selectedCrns[component];
          } else {
            delete baseline[component];
          }
        }
      } else {
        pickerBaselineRef.current.delete(courseCode);
      }
      wasDirtyBeforePickerRef.current = userDirtyRef.current;
    },
    [],
  );

  const handleRevertGridPicker = useCallback(
    (courseCode?: string) => {
      const codesToRevert = courseCode
        ? pickerBaselineRef.current.has(courseCode)
          ? [courseCode]
          : []
        : [...pickerBaselineRef.current.keys()];

      if (codesToRevert.length === 0) return;

      const revertMap = new Map<
        string,
        Partial<Record<CourseComponentType, string>>
      >();
      for (const code of codesToRevert) {
        const baseline = pickerBaselineRef.current.get(code);
        if (baseline) {
          revertMap.set(code, { ...baseline });
        }
        pickerBaselineRef.current.delete(code);
      }

      setPlannedCourses((prev) =>
        prev.map((entry) => {
          const baseline = revertMap.get(entry.courseCode);
          return baseline ? { ...entry, selectedCrns: baseline } : entry;
        }),
      );

      if (
        !courseCode &&
        !wasDirtyBeforePickerRef.current &&
        pickerBaselineRef.current.size === 0
      ) {
        userDirtyRef.current = false;
        setHasUnsavedChanges(false);
        undoStackRef.current = [];
        redoStackRef.current = [];
        setCanUndo(false);
        setSyncStatus(
          user
            ? "saved"
            : savedSnapshotRef.current.plannedCourses.length > 0 ||
                savedSnapshotRef.current.blockedSlots.length > 0 ||
                savedSnapshotRef.current.customBlocks.length > 0
              ? "local"
              : "idle",
        );
      }
    },
    [user],
  );

  const clearUnplannedHidden = useCallback((courseCode: string) => {
    setHiddenUnplannedCodes((prev) => {
      if (!prev.has(courseCode)) return prev;
      const next = new Set(prev);
      next.delete(courseCode);
      return next;
    });
  }, []);

  const markDirty = useCallback(() => {
    userDirtyRef.current = true;
    setHasUnsavedChanges(true);
    setSyncStatus("unsaved");
  }, []);

  const handleSaveSchedule = useCallback(async (): Promise<boolean> => {
    const nextPlanned = plannedCoursesRef.current;
    const nextBlocked = blockedSlotsRef.current;
    const nextCustom = customBlocksRef.current;
    const nextCompleted = completedCoursesRef.current;

    saveLocalTermSchedule(activeTerm, {
      plannedCourses: nextPlanned,
      blockedSlots: nextBlocked,
      customBlocks: nextCustom,
      completedCourses: nextCompleted,
    });

    if (!user) {
      savedSnapshotRef.current = {
        plannedCourses: nextPlanned,
        blockedSlots: nextBlocked,
        customBlocks: nextCustom,
        completedCourses: nextCompleted,
      };
      userDirtyRef.current = false;
      setHasUnsavedChanges(false);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setCanUndo(false);
      autoFitUnselectedTargetsRef.current.clear();
      setSyncStatus("local");
      showToast("Schedule saved locally");
      return true;
    }

    setSyncStatus("saving");
    try {
      await syncUserTermScheduleToDb(
        supabase,
        user.id,
        activeTerm,
        nextPlanned,
        nextBlocked,
        nextCustom,
      );
      savedSnapshotRef.current = {
        plannedCourses: nextPlanned,
        blockedSlots: nextBlocked,
        customBlocks: nextCustom,
        completedCourses: nextCompleted,
      };
      userDirtyRef.current = false;
      setHasUnsavedChanges(false);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setCanUndo(false);
      autoFitUnselectedTargetsRef.current.clear();
      setSyncStatus("saved");
      showToast("Schedule saved");
      return true;
    } catch (err) {
      console.error("Failed to sync schedule to Supabase:", err);
      setSyncStatus("error");
      showToast("Failed to save schedule to account (saved locally)");
      return false;
    }
  }, [activeTerm, user, supabase, showToast]);

  const handleDiscardChanges = useCallback(() => {
    const snapshot = savedSnapshotRef.current;
    setPlannedCourses(snapshot.plannedCourses);
    setBlockedSlots(snapshot.blockedSlots);
    setCustomBlocks(snapshot.customBlocks);
    setCompletedCourses(snapshot.completedCourses);
    undoStackRef.current = [];
    redoStackRef.current = [];
    setCanUndo(false);
    autoFitUnselectedTargetsRef.current.clear();
    setGridSectionPickers([]);
    setHoverPreviewSection(null);
    userDirtyRef.current = false;
    setHasUnsavedChanges(false);
    setSyncStatus(
      user
        ? "saved"
        : snapshot.plannedCourses.length > 0 ||
            snapshot.blockedSlots.length > 0 ||
            snapshot.customBlocks.length > 0
          ? "local"
          : "idle",
    );
    showToast("Changes discarded");
  }, [user, showToast]);

  const pushUndoSnapshot = useCallback(() => {
    undoStackRef.current.push({
      plannedCourses: plannedCoursesRef.current,
      gridSectionPickers: gridSectionPickersRef.current,
      customBlocks: customBlocksRef.current,
      blockedSlots: blockedSlotsRef.current,
    });
    if (undoStackRef.current.length > 50) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    setCanUndo(true);
  }, []);

  const handleAddCourse = useCallback(
    (
      courseCode: string,
      mode: "planned" | "exploring",
      preferredCrns?: Record<string, string>,
    ) => {
      const course = courseMap.get(courseCode);
      if (!course) return;

      const pickedCombo = {
        ...getSingleSectionCrnsForCourse(course),
        ...(preferredCrns ?? {}),
      };

      pushUndoSnapshot();
      markDirty();
      clearUnplannedHidden(courseCode);
      autoFitUnselectedTargetsRef.current.delete(courseCode);
      setPlannedCourses((prev) => {
        const existingIdx = prev.findIndex((p) => p.courseCode === courseCode);
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx] = {
            ...next[existingIdx],
            mode,
            hidden: false,
            selectedCrns: {
              ...next[existingIdx].selectedCrns,
              ...pickedCombo,
            },
          };
          return next;
        }
        const nextColor =
          COURSE_COLOR_PALETTE[prev.length % COURSE_COLOR_PALETTE.length];
        return [
          ...prev,
          {
            courseCode,
            mode,
            selectedCrns: pickedCombo,
            color: nextColor,
          },
        ];
      });

      showToast(
        mode === "exploring"
          ? `Exploring ${courseCode} (not officially added)`
          : `Added ${courseCode} to your schedule`,
      );
    },
    [courseMap, markDirty, pushUndoSnapshot, clearUnplannedHidden, showToast],
  );

  const applySectionSelection = useCallback(
    (
      courseCode: string,
      component: CourseComponentType,
      crn: string,
      forceSelect = false,
    ) => {
      pushUndoSnapshot();
      markDirty();
      clearUnplannedHidden(courseCode);
      setHoverPreviewSection(null);
      setPlannedCourses((prev) => {
        const existing = prev.find((entry) => entry.courseCode === courseCode);
        if (existing) {
          const isAlreadySelected = existing.selectedCrns[component] === crn;
          const nextCrns = { ...existing.selectedCrns };
          if (isAlreadySelected && !forceSelect) {
            delete nextCrns[component];
          } else {
            nextCrns[component] = crn;
          }
          return prev.map((entry) =>
            entry.courseCode === courseCode
              ? {
                  ...entry,
                  hidden: false,
                  selectedCrns: nextCrns,
                }
              : entry,
          );
        }
        const course = courseMap.get(courseCode);
        const baseCrns = course ? getSingleSectionCrnsForCourse(course) : {};
        const nextColor =
          COURSE_COLOR_PALETTE[prev.length % COURSE_COLOR_PALETTE.length];
        return [
          ...prev,
          {
            courseCode,
            mode: "planned",
            selectedCrns: { ...baseCrns, [component]: crn },
            color: nextColor,
          },
        ];
      });
    },
    [courseMap, markDirty, pushUndoSnapshot, clearUnplannedHidden],
  );

  const handleSelectSection = useCallback(
    (
      courseCode: string,
      component: CourseComponentType,
      crn: string,
      forceSelect = false,
    ) => {
      if (!isEditMode) return;
      applySectionSelection(courseCode, component, crn, forceSelect);
    },
    [isEditMode, applySectionSelection],
  );

  const handleEnableEditModeAndSelectSection = useCallback(
    (courseCode: string, component: CourseComponentType, crn: string) => {
      setIsEditMode(true);
      applySectionSelection(courseCode, component, crn, true);
      showToast(`Switched to Edit Mode and added ${courseCode} (${crn})`);
    },
    [applySectionSelection, showToast],
  );

  const handleRemoveCourse = useCallback(
    (courseCode: string) => {
      pushUndoSnapshot();
      markDirty();
      setGridSectionPickers((prev) =>
        prev.filter((t) => t.courseCode !== courseCode),
      );
      clearUnplannedHidden(courseCode);
      autoFitUnselectedTargetsRef.current.delete(courseCode);
      setPlannedCourses((prev) =>
        prev.filter((entry) => entry.courseCode !== courseCode),
      );
    },
    [markDirty, pushUndoSnapshot, clearUnplannedHidden],
  );

  const toggleEditMode = useCallback(() => {
    if (isEditMode) {
      setIsEditMode(false);
      setIsBlockingMode(false);
      setIsCustomBlockDragMode(false);
      setBlockMenuOpen(false);
      setImportMenuOpen(false);
      if (userDirtyRef.current) {
        void handleSaveSchedule();
      }
    } else {
      setIsEditMode(true);
    }
  }, [isEditMode, handleSaveSchedule]);

  const prevEditModeRef = useRef(false);
  useEffect(() => {
    const enteredEditMode = !prevEditModeRef.current && isEditMode;
    prevEditModeRef.current = isEditMode;
    if (!enteredEditMode) return;

    const hasUnselectedComponent = plannedCoursesRef.current.some((entry) => {
      const course = courseMap.get(entry.courseCode);
      if (!course) return false;
      return course.requiredComponents.some((comp) => !entry.selectedCrns[comp]);
    });
    if (hasUnselectedComponent) {
      setPlannedTabTrigger((t) => t + 1);
    }
  }, [isEditMode, courseMap]);

  useEffect(() => {
    const binding = shortcuts["schedule.toggleEdit"];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (!matchesShortcutEvent(e, binding)) return;
      if (isCalendarModalOpen || isBannerModalOpen) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (document.querySelector('[aria-modal="true"]')) return;

      e.preventDefault();
      toggleEditMode();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCalendarModalOpen, isBannerModalOpen, toggleEditMode, shortcuts]);

  const handleUndo = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push({
      plannedCourses: plannedCoursesRef.current,
      gridSectionPickers: gridSectionPickersRef.current,
      customBlocks: customBlocksRef.current,
      blockedSlots: blockedSlotsRef.current,
    });
    setCanUndo(undoStackRef.current.length > 0);
    markDirty();
    setPlannedCourses(prev.plannedCourses);
    setGridSectionPickers(prev.gridSectionPickers);
    setCustomBlocks(prev.customBlocks);
    setBlockedSlots(prev.blockedSlots);
    showToast("Undid last change");
  }, [markDirty, showToast]);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push({
      plannedCourses: plannedCoursesRef.current,
      gridSectionPickers: gridSectionPickersRef.current,
      customBlocks: customBlocksRef.current,
      blockedSlots: blockedSlotsRef.current,
    });
    setCanUndo(true);
    markDirty();
    setPlannedCourses(next.plannedCourses);
    setGridSectionPickers(next.gridSectionPickers);
    setCustomBlocks(next.customBlocks);
    setBlockedSlots(next.blockedSlots);
    showToast("Redid schedule change");
  }, [markDirty, showToast]);

  useEffect(() => {
    if (!isEditMode && !hasUnsavedChanges) return;
    const undoBinding = shortcuts["schedule.undo"];
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcutEvent(e, undoBinding)) {
        if (undoStackRef.current.length === 0) return;
        e.preventDefault();
        handleUndo();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === "z") {
        if (redoStackRef.current.length === 0) return;
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEditMode, hasUnsavedChanges, handleUndo, handleRedo, shortcuts]);

  const handleSetCourseMode = useCallback(
    (courseCode: string, mode: "planned" | "exploring") => {
      markDirty();
      setPlannedCourses((prev) =>
        prev.map((entry) =>
          entry.courseCode === courseCode ? { ...entry, mode } : entry,
        ),
      );
      showToast(
        mode === "planned"
          ? `${courseCode} moved to official Planned schedule`
          : `${courseCode} moved to Exploring (removed from DB save)`,
      );
    },
    [markDirty, showToast],
  );

  const handleToggleCourseVisibility = useCallback(
    (courseCode: string) => {
      setHoverPreviewSection(null);
      const isPlanned = plannedCourses.some(
        (entry) => entry.courseCode === courseCode,
      );
      if (isPlanned) {
        if (isEditMode) markDirty();
        setPlannedCourses((prev) =>
          prev.map((entry) =>
            entry.courseCode === courseCode
              ? { ...entry, hidden: !entry.hidden }
              : entry,
          ),
        );
        return;
      }
      setHiddenUnplannedCodes((prev) => {
        const next = new Set(prev);
        if (next.has(courseCode)) next.delete(courseCode);
        else next.add(courseCode);
        return next;
      });
    },
    [plannedCourses, isEditMode, markDirty],
  );

  const handleToggleAllCoursesVisibility = useCallback(() => {
    if (plannedCourses.length === 0) return;
    setHoverPreviewSection(null);
    if (isEditMode) markDirty();
    const allHidden = plannedCourses.every((c) => c.hidden);
    setPlannedCourses((prev) =>
      prev.map((entry) => ({ ...entry, hidden: !allHidden })),
    );
  }, [plannedCourses, isEditMode, markDirty]);

  const handleChangeCourseColor = useCallback(
    (courseCode: string, color: ColorTheme) => {
      markDirty();
      setPlannedCourses((prev) =>
        prev.map((entry) =>
          entry.courseCode === courseCode ? { ...entry, color } : entry,
        ),
      );
    },
    [markDirty],
  );

  const handleAutoFitAll = useCallback(() => {
    autoFitUnselectedTargetsRef.current.clear();
    const fitted = autoFitPlannedCourses(
      plannedCourses,
      courseMap,
      blockedSlots,
      customBlocks,
      { randomize: true },
    );
    if (!fitted) {
      showToast(
        "No conflict-free combination exists across all courses with current blocked times.",
      );
      return;
    }
    pushUndoSnapshot();
    markDirty();
    setPlannedCourses((prev) =>
      prev.map((entry) =>
        fitted[entry.courseCode]
          ? { ...entry, selectedCrns: fitted[entry.courseCode] }
          : entry,
      ),
    );
    showToast("Randomized Lecture/Lab/Tutorial sections with zero conflicts.");
  }, [
    plannedCourses,
    courseMap,
    blockedSlots,
    customBlocks,
    pushUndoSnapshot,
    markDirty,
    showToast,
  ]);

  const handleAutoFitUnselected = useCallback(() => {
    const activeByCode = new Map(
      plannedCourses.filter((e) => !e.hidden).map((e) => [e.courseCode, e]),
    );

    // Keep previously tracked unselected targets that are still active, and add any currently incomplete courses
    const nextTargets = new Set<string>();
    for (const code of autoFitUnselectedTargetsRef.current) {
      if (activeByCode.has(code)) nextTargets.add(code);
    }
    for (const [code, entry] of activeByCode) {
      const course = courseMap.get(code);
      if (!course) continue;
      const isIncomplete = course.requiredComponents.some(
        (comp) => !entry.selectedCrns[comp],
      );
      if (isIncomplete) nextTargets.add(code);
    }

    if (nextTargets.size === 0) {
      showToast("All courses already have sections selected.");
      return;
    }

    autoFitUnselectedTargetsRef.current = nextTargets;
    const lockedCourseCodes = new Set<string>();
    for (const code of activeByCode.keys()) {
      if (!nextTargets.has(code)) lockedCourseCodes.add(code);
    }

    const fitted = autoFitPlannedCourses(
      plannedCourses,
      courseMap,
      blockedSlots,
      customBlocks,
      { randomize: true, lockedCourseCodes },
    );
    if (!fitted) {
      showToast(
        "No conflict-free combination fits with your already-scheduled courses.",
      );
      return;
    }

    pushUndoSnapshot();
    markDirty();
    setPlannedCourses((prev) =>
      prev.map((entry) =>
        nextTargets.has(entry.courseCode) && fitted[entry.courseCode]
          ? { ...entry, selectedCrns: fitted[entry.courseCode] }
          : entry,
      ),
    );
    showToast(
      `Randomized ${nextTargets.size} unselected course${nextTargets.size === 1 ? "" : "s"}.`,
    );
  }, [
    plannedCourses,
    courseMap,
    blockedSlots,
    customBlocks,
    pushUndoSnapshot,
    markDirty,
    showToast,
  ]);

  const handleRemoveBlockFromGrid = useCallback(
    (block: ScheduleBlock) => {
      pushUndoSnapshot();
      markDirty();
      if (block.isCustom) {
        setCustomBlocks((prev) => prev.filter((b) => b.id !== block.id));
        return;
      }
      const comp =
        block.component ?? (block.type as CourseComponentType | undefined);
      setPlannedCourses((prev) =>
        prev.map((entry) => {
          if (entry.courseCode !== block.courseCode || !comp) return entry;
          const nextCrns = { ...entry.selectedCrns };
          delete nextCrns[comp];
          return { ...entry, selectedCrns: nextCrns };
        }),
      );
      showToast(
        `Removed ${block.courseCode}${comp ? ` (${comp})` : ""} from timetable`,
      );
    },
    [pushUndoSnapshot, markDirty, showToast],
  );

  const handleAddCustomBlock = useCallback(
    (block: ScheduleBlock) => {
      markDirty();
      setCustomBlocks((prev) => [...prev, block]);
    },
    [markDirty],
  );

  const handleRemoveCustomBlock = useCallback(
    (id: string) => {
      markDirty();
      setCustomBlocks((prev) => prev.filter((b) => b.id !== id));
    },
    [markDirty],
  );

  const handleClearCustomBlocks = useCallback(() => {
    markDirty();
    setCustomBlocks([]);
  }, [markDirty]);

  const handleUpdateCustomBlocks = useCallback(
    (updater: (prev: ScheduleBlock[]) => ScheduleBlock[]) => {
      markDirty();
      setCustomBlocks((prev) => updater(prev));
    },
    [markDirty],
  );

  const handleCreateCustomBlocksFromDrag = useCallback(
    (days: DayOfWeek[], startTime: string, endTime: string) => {
      markDirty();
      const code = customBlockDraft.courseCode.trim().toUpperCase() || "CUSTOM";
      const title = customBlockDraft.title.trim() || code;
      const room = customBlockDraft.room?.trim() || undefined;
      const now = Date.now();
      const created: ScheduleBlock[] = days.map((day, idx) => ({
        id: `custom-${day}-${startTime}-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        courseCode: code,
        title,
        type: "CUSTOM",
        day,
        startTime,
        endTime,
        room,
        weekPattern: customBlockDraft.weekPattern,
        mode: "planned",
        color: customBlockDraft.color,
        isCustom: true,
      }));
      setCustomBlocks((prev) => [...prev, ...created]);
    },
    [customBlockDraft, markDirty],
  );

  const handleUpdateBlockedSlots = useCallback(
    (updater: (prev: BlockedTimeSlot[]) => BlockedTimeSlot[]) => {
      pushUndoSnapshot();
      markDirty();
      setBlockedSlots((prev) => mergeBlockedSlots(updater(prev)));
    },
    [pushUndoSnapshot, markDirty],
  );

  const handleCreateBlockedSlot = useCallback(
    (day: DayOfWeek, startTime: string, endTime: string, label = "Blocked") => {
      markDirty();
      setBlockedSlots((prev) =>
        mergeBlockedSlots([
          ...prev,
          {
            id: `blk-${day}-${startTime}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            day,
            startTime,
            endTime,
            label,
          },
        ]),
      );
    },
    [markDirty],
  );

  const handleApplyBlockPreset = (
    preset: (typeof TIME_BLOCK_PRESETS)[number],
  ) => {
    markDirty();
    setBlockedSlots((prev) =>
      mergeBlockedSlots([
        ...prev,
        ...preset.slots.map((s, idx) => ({
          id: `blk-${preset.id}-${s.day}-${Date.now()}-${idx}`,
          ...s,
        })),
      ]),
    );
    setBlockMenuOpen(false);
    showToast(`Added "${preset.label}" time block`);
  };

  const handleRemoveBlockedSlot = useCallback(
    (id: string) => {
      pushUndoSnapshot();
      markDirty();
      setBlockedSlots((prev) => prev.filter((s) => s.id !== id));
    },
    [pushUndoSnapshot, markDirty],
  );

  const handleClearSchedule = useCallback(() => {
    pushUndoSnapshot();
    markDirty();
    setPlannedCourses((prev) =>
      prev.map((entry) => ({ ...entry, selectedCrns: {} })),
    );
    setCustomBlocks([]);
    setBlockedSlots([]);
    setHoverPreviewSection(null);
    setGridSectionPickers([]);
    autoFitUnselectedTargetsRef.current.clear();
    showToast("Cleared classes and blocked times from timetable.");
  }, [pushUndoSnapshot, markDirty, showToast]);

  const handleClearPlanner = useCallback(() => {
    pushUndoSnapshot();
    markDirty();
    setPlannedCourses([]);
    setCustomBlocks([]);
    setHoverPreviewSection(null);
    setGridSectionPickers([]);
    setHiddenUnplannedCodes(new Set());
    setDismissedTempCompleted(new Set());
    setTermPlannedCodesMap((prev) => ({ ...prev, [activeTerm]: [] }));
    showToast("Cleared all courses from planner.");
  }, [activeTerm, pushUndoSnapshot, markDirty, showToast]);

  const handleImportFromDegreePlan = (plan: DegreePlanImportOption) => {
    setImportMenuOpen(false);
    markDirty();
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(ACTIVE_DEGREE_PLAN_STORAGE_KEY, plan.id);
      } catch {
        // Ignore storage quota errors
      }
    }

    if (plan.completedPriorCourseCodes.length > 0) {
      setCompletedCourses((prev) =>
        [...new Set([...prev, ...plan.completedPriorCourseCodes])].sort(),
      );
    }
    setTermPlannedCodesMap((prev) => ({
      ...prev,
      "202609": [
        ...new Set([...(prev["202609"] ?? []), ...plan.fallTermCourseCodes]),
      ],
      "202701": [
        ...new Set([...(prev["202701"] ?? []), ...plan.winterTermCourseCodes]),
      ],
    }));

    if (plan.termCourseCodes.length === 0) {
      showToast(
        `Imported completed prerequisite courses from ${plan.label} (no courses scheduled for ${catalog.termLabel}).`,
      );
      return;
    }

    const existingSet = new Set(plannedCourses.map((c) => c.courseCode));
    const newCodes = plan.termCourseCodes.filter(
      (c) => !existingSet.has(c.trim().toUpperCase()),
    );
    const imported = buildEntriesFromCourseCodes(
      newCodes,
      plannedCourses.length,
    );

    if (imported.length === 0) {
      showToast(
        newCodes.length === 0
          ? `Synced prerequisite courses from "${plan.label}" (all ${catalog.termLabel} courses already added).`
          : `Synced prerequisite courses from "${plan.label}" (no matching offerings in ${catalog.termLabel}).`,
      );
      return;
    }

    setPlannedCourses((prev) => [...prev, ...imported]);
    setPlannedTabTrigger((t) => t + 1);

    showToast(
      `Imported ${imported.length} course${imported.length === 1 ? "" : "s"} and prerequisites from ${plan.label}`,
    );
  };

  const handleAddCompletedCourse = useCallback(
    (code: string) => {
      markDirty();
      setDismissedTempCompleted((prev) => {
        if (!prev.has(code)) return prev;
        const next = new Set(prev);
        next.delete(code);
        return next;
      });
      setCompletedCourses((prev) =>
        prev.includes(code) ? prev : [...prev, code].sort(),
      );
    },
    [markDirty],
  );

  const handleRemoveCompletedCourse = useCallback(
    (code: string) => {
      markDirty();
      if (temporaryPriorCourseCodes.includes(code)) {
        setDismissedTempCompleted((prev) => new Set(prev).add(code));
      }
      setCompletedCourses((prev) => prev.filter((c) => c !== code));
    },
    [markDirty, temporaryPriorCourseCodes],
  );

  const hasBiweeklyClass = useMemo(() => {
    if (annotatedBlocks.some((b) => b.weekPattern !== "both")) return true;
    for (const target of gridSectionPickers) {
      const course = courseMap.get(target.courseCode);
      if (!course) continue;
      if (
        course.sections.some((sec) =>
          sec.meetings.some((m) => m.weekPattern !== "both"),
        )
      ) {
        return true;
      }
    }
    return false;
  }, [annotatedBlocks, gridSectionPickers, courseMap]);

  const effectiveViewMode: ScheduleViewMode = hasBiweeklyClass
    ? viewMode
    : "combined";

  return (
    <div className="space-y-4">
      {/* Sticky Mobile 2-Tab Header (< lg) */}
      <div className="sticky top-[var(--site-nav-height,2.75rem)] z-20 -mx-4 -mt-5 border-b border-line-subtle bg-canvas px-4 py-2 sm:-mx-6 sm:px-6 lg:hidden">
        <div className="grid grid-cols-2 rounded-xl border border-line bg-surface p-1 text-xs font-medium shadow-[var(--shadow-sm)]">
          <button
            type="button"
            onClick={() => handleSwitchMobileTab("schedule")}
            className={`rounded-lg py-2 transition-colors ${
              mobileTab === "schedule"
                ? "bg-brand text-brand-fg"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            Schedule ({plannedCourses.length})
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMobileTab("lookup")}
            className={`rounded-lg py-2 transition-colors ${
              mobileTab === "lookup"
                ? "bg-brand text-brand-fg"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            Courses
          </button>
        </div>
      </div>

      {/* Main 2/3 Left Schedule + 1/3 Right Course Lookup Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
        {/* Left 2/3: Schedule & Controls */}
        <section
          className={`space-y-3.5 lg:col-span-8 lg:flex lg:flex-col ${
            mobileTab === "schedule" ? "block" : "hidden lg:block"
          }`}
        >
          {/* Control Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-3 py-2.5 shadow-[var(--shadow-sm)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Semester Switcher Dropdown */}
              <TermSwitchDropdown
                terms={terms}
                activeTerm={activeTerm}
                loadingTerm={loadingTerm}
                onSelectTerm={(code) => void handleTermChange(code)}
              />

              {/* View Mode Switcher (Combined, Week 1, Week 2 only when biweekly classes exist) */}
              {hasBiweeklyClass && (
                <div className="inline-flex rounded-lg border border-line bg-surface-subtle p-0.5 text-xs font-medium">
                  {(
                    [
                      { id: "combined", label: "Combined" },
                      { id: "week1", label: "Week 1" },
                      { id: "week2", label: "Week 2" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setViewMode(mode.id)}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        viewMode === mode.id
                          ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              )}

              {/* RateMyProfessors Star Toggle (off by default) */}
              <button
                type="button"
                onClick={() => setShowRmp((v) => !v)}
                aria-pressed={showRmp}
                title={
                  showRmp
                    ? "Hide RateMyProfessors ratings"
                    : "Show RateMyProfessors ratings"
                }
                aria-label="Toggle RateMyProfessors ratings"
                className={`inline-flex cursor-pointer items-center justify-center rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  showRmp
                    ? "border-warning-line bg-warning-soft text-warning"
                    : "border-line bg-surface text-ink-muted hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                }`}
              >
                <svg
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                    showRmp
                      ? "text-warning"
                      : "text-ink-muted"
                  }`}
                >
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Edit Schedule Toggle */}
              {(() => {
                const editKeyLabel = formatShortcutDisplay(
                  shortcuts["schedule.toggleEdit"],
                ).toLowerCase();
                return (
                  <button
                    type="button"
                    aria-pressed={isEditMode}
                    aria-label={isEditMode ? "Done editing" : "Edit schedule"}
                    title={
                      isEditMode
                        ? `Done editing schedule (${editKeyLabel})`
                        : `Edit schedule (${editKeyLabel})`
                    }
                    onClick={toggleEditMode}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      isEditMode
                        ? "border-accent bg-accent text-accent-fg hover:bg-accent-hover"
                        : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                    }`}
                  >
                    <span>
                      {isEditMode
                        ? `Done editing (${editKeyLabel})`
                        : `Edit schedule (${editKeyLabel})`}
                    </span>
                  </button>
                );
              })()}

              {hasUnsavedChanges && (
                <>
                  {canUndo && (
                    <button
                      type="button"
                      disabled={syncStatus === "saving"}
                      onClick={handleUndo}
                      title={`Undo last change (${formatShortcutDisplay(shortcuts["schedule.undo"])})`}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span>Undo</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={syncStatus === "saving"}
                    onClick={() => void handleSaveSchedule()}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-positive px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>{syncStatus === "saving" ? "Saving..." : "Save changes"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={syncStatus === "saving"}
                    onClick={handleDiscardChanges}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-danger-line bg-danger-soft px-2.5 py-1.5 text-xs font-medium text-danger transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>Discard</span>
                  </button>
                </>
              )}

              {/* Export to Add/Drop (Banner) */}
              <button
                ref={bannerExportTriggerRef}
                type="button"
                disabled={exportBannerCrns.length === 0}
                title={
                  exportBannerCrns.length === 0
                    ? "Select at least one course section with a 5-digit CRN to export"
                    : `Export ${exportBannerCrns.length} CRN${exportBannerCrns.length === 1 ? "" : "s"} to Banner Add/Drop`
                }
                onClick={() => {
                  setHasOpenedBannerModal(true);
                  setIsBannerModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>Export to Add/Drop</span>
                <span className="inline-flex min-w-4 items-center justify-center rounded-md bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary tabular-nums">
                  {exportBannerCrns.length}
                </span>
              </button>

              {/* Calendar Export */}
              <button
                type="button"
                onClick={() => {
                  setHasOpenedCalendarModal(true);
                  setIsCalendarModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-brand px-2.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
              >
                <span>Export / Sync Calendar</span>
              </button>
            </div>
          </div>

          {!catalog.hasOfficialCourses &&
            (catalog.isPreview ||
              (catalog.availablePreviewTerms?.length ?? 0) > 0) && (
              <div
                className={
                  catalog.isPreview
                    ? "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-xs text-warning"
                    : "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-xs text-ink-secondary"
                }
              >
                <div className="space-y-0.5">
                  <div className="font-medium text-ink">
                    {catalog.isPreview
                      ? `Unofficial Preview — Using ${catalog.previewTermLabel} courses`
                      : `${catalog.termLabel} courses are not in the database yet`}
                  </div>
                  <div className="text-xs text-ink-muted">
                    {catalog.isPreview
                      ? `${catalog.termLabel} courses are not in the database yet. Sections and times shown are from ${catalog.previewTermLabel} for reference only and are not official.`
                      : `No official ${catalog.termLabel} classes are available yet. You can preview a previous summer term for reference only (not official).`}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {catalog.availablePreviewTerms?.map((p) => {
                    const activePreview =
                      catalog.isPreview && catalog.previewTerm === p.code;
                    return (
                      <button
                        key={p.code}
                        type="button"
                        disabled={loadingTerm || activePreview}
                        onClick={() => void handlePreviewTermChange(p.code)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          activePreview
                            ? "border-warning bg-warning text-white"
                            : "border-warning-line bg-surface text-warning hover:bg-warning-soft disabled:opacity-50"
                        }`}
                      >
                        {activePreview
                          ? `Previewing ${p.label}`
                          : `Preview ${p.label} (Unofficial)`}
                      </button>
                    );
                  })}
                  {catalog.isPreview && (
                    <button
                      type="button"
                      disabled={loadingTerm}
                      onClick={() => void handlePreviewTermChange(null)}
                      className="rounded-lg border border-warning-line bg-surface px-2.5 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning-soft disabled:opacity-50"
                    >
                      Exit preview
                    </button>
                  )}
                </div>
              </div>
            )}

          {/* Status & Summary Strip */}
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-1.5 text-xs shadow-[var(--shadow-sm)]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium leading-5 text-ink tabular-nums">
                {plannedCourses.filter((c) => c.mode === "planned").length}{" "}
                planned ({totalPlannedCredits} cr)
              </span>
              {plannedCourses.some((c) => c.mode === "exploring") && (
                <span className="rounded-md border border-dashed border-warning-line bg-warning-soft px-2 py-0.5 text-[11px] font-medium leading-4 text-warning">
                  {plannedCourses.filter((c) => c.mode === "exploring").length}{" "}
                  exploring (tentative)
                </span>
              )}
              {conflictCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-danger-soft px-2 py-0.5 text-[11px] font-medium leading-4 text-danger">
                  <span className="h-1.5 w-1.5 rounded-full bg-danger" />
                  {conflictCount} conflicting{" "}
                  {conflictCount === 1 ? "block" : "blocks"}
                </span>
              )}
              {(() => {
                const fullCourses = [
                  ...new Set(
                    annotatedBlocks
                      .filter((b) => b.isFull)
                      .map((b) => `${b.courseCode}${b.type ? ` (${b.type})` : ""}`),
                  ),
                ];
                if (fullCourses.length === 0) return null;
  return (
                  <span
                    title={`0 seats available: ${fullCourses.join(", ")}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-warning-line bg-warning-soft px-2 py-0.5 text-[11px] font-medium leading-4 text-warning tabular-nums"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                    {fullCourses.length}{" "}
                    {fullCourses.length === 1 ? "class" : "classes"} may be full
                  </span>
                );
              })()}
            </div>

            {isEditMode && (
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Block Times (direct drag-to-block toggle) */}
                <div className="relative" ref={blockMenuRef}>
                  <button
                    type="button"
                    aria-pressed={isBlockingMode}
                    onClick={() => {
                      setImportMenuOpen(false);
                      setBlockMenuOpen(false);
                      setIsBlockingMode((v) => {
                        const next = !v;
                        if (next) setIsCustomBlockDragMode(false);
                        return next;
                      });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      isBlockingMode
                        ? "border-danger bg-danger text-white hover:opacity-90"
                        : blockedSlots.length > 0
                          ? "border-danger-line bg-danger-soft text-danger"
                          : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                    }`}
                  >
                    <span>
                      {isBlockingMode ? "Done Blocking" : "Block Times"}
                    </span>
                    {!isBlockingMode && blockedSlots.length > 0 && (
                      <span className="rounded-md bg-danger px-1.5 font-mono text-[10px] font-medium text-white tabular-nums">
                        {blockedSlots.length}
                      </span>
                    )}
                  </button>
                </div>

                {isCustomBlockDragMode && (
                  <button
                    type="button"
                    onClick={() => setIsCustomBlockDragMode(false)}
                    className="rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                  >
                    Done Custom Block
                  </button>
                )}

                {/* Import from Degree Plan Picker */}
                {degreePlanOptions.length > 0 && (
                  <div className="relative" ref={importMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        setBlockMenuOpen(false);
                        setImportMenuOpen((v) => !v);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                      title={`Choose a saved Degree Plan to import courses for ${catalog.termLabel}`}
                    >
                      <span>Import Degree Plan</span>
                      <span className="rounded-md bg-accent-soft px-1.5 font-mono text-[10px] font-medium text-accent-ink tabular-nums">
                        {degreePlanOptions.length}
                      </span>
                    </button>

                    {importMenuOpen && (
                      <div className="absolute right-0 z-40 mt-2 max-h-80 w-80 max-w-[calc(100vw-2rem)] overflow-auto rounded-xl border border-line bg-surface shadow-[var(--shadow-lg)]">
                        <div className="border-b border-line-subtle px-3 py-2">
                          <p className="text-xs font-medium text-ink">
                            Import Degree Plan ({degreePlanOptions.length})
                          </p>
                          <p className="text-[11px] text-ink-muted">
                            Pick a plan to import {catalog.termLabel} courses
                          </p>
                        </div>

                        <div className="divide-y divide-line-subtle">
                          {degreePlanOptions.map((plan) => (
                            <button
                              key={plan.id}
                              type="button"
                              onClick={() => handleImportFromDegreePlan(plan)}
                              className="flex w-full flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:bg-surface-subtle"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-medium text-ink">
                                  {plan.label}
                                </span>
                                <span
                                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                    plan.termCourseCodes.length > 0
                                      ? "bg-positive-soft text-positive"
                                      : "bg-surface-subtle text-ink-muted"
                                  }`}
                                >
                                  {plan.termCourseCodes.length} in{" "}
                                  {catalog.termLabel}
                                </span>
                              </div>

                              <span className="text-[11px] text-ink-muted">
                                {plan.catalogYear
                                  ? `${plan.catalogYear} plan · `
                                  : ""}
                                Start {plan.startYear} · {plan.totalCourseCount}{" "}
                                total{" "}
                                {plan.totalCourseCount === 1
                                  ? "course"
                                  : "courses"}
                              </span>

                              <span className="line-clamp-2 text-[11px] text-ink-secondary">
                                {plan.termCourseCodes.length > 0
                                  ? plan.termCourseCodes.join(", ")
                                  : `No courses scheduled for ${catalog.termLabel}`}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Clear Schedule */}
                <button
                  type="button"
                  onClick={handleClearSchedule}
                  disabled={
                    !plannedCourses.some(
                      (c) => Object.keys(c.selectedCrns).length > 0,
                    ) &&
                    customBlocks.length === 0 &&
                    blockedSlots.length === 0
                  }
                  className="rounded-lg border border-danger-line bg-surface px-2.5 py-1 text-xs font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-40"
                  title="Clear all scheduled class times, custom blocks, and blocked times from the timetable (keeps your courses in My Courses)"
                >
                  Clear Schedule
                </button>
              </div>
            )}
          </div>

          {/* Async / Unscheduled Sections Bar */}
          {asyncCoursesSummary.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent-line bg-accent-soft px-3.5 py-2 text-xs">
              <span className="font-medium text-accent-ink">
                Async / No fixed time:
              </span>
              {asyncCoursesSummary.map((item) => (
                <span
                  key={`${item.courseCode}-${item.crn}`}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    item.mode === "exploring"
                      ? "border-dashed border-warning-line bg-surface text-warning"
                      : "border-accent-line bg-surface text-ink"
                  }`}
                >
                  <span>
                    {item.courseCode} ({item.component} · CRN {item.crn})
                  </span>
                  {isEditMode && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCourse(item.courseCode)}
                      className="text-ink-muted hover:text-danger"
                      title={`Remove ${item.courseCode}`}
                    >
                      &times;
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}

          {/* Timetable Grid */}
          <WeekScheduleGrid
            viewMode={effectiveViewMode}
            title={
              effectiveViewMode === "combined"
                ? `${catalog.termLabel} Schedule`
                : effectiveViewMode === "week1"
                  ? `${catalog.termLabel} — Week 1`
                  : `${catalog.termLabel} — Week 2`
            }
            subtitle={
              effectiveViewMode === "combined"
                ? isEditMode
                  ? "Biweekly W1 (left) & W2 (right) side-by-side · Drag blocks to snap to other sections"
                  : "Biweekly W1 (left) and W2 (right) classes sit side-by-side"
                : effectiveViewMode === "week1"
                  ? "Odd Teaching Weeks"
                  : "Even Teaching Weeks"
            }
            accentColor={effectiveViewMode === "combined" ? "purple": effectiveViewMode === "week2" ? "red" : "blue"
            }
            courses={annotatedBlocks}
            blockedSlots={blockedSlots}
            courseMap={courseMap}
            gridSectionPickers={gridSectionPickers}
            onChangeGridSectionPickers={(updater) =>
              handleChangeGridSectionPickers(updater, false)
            }
            onCommitGridPicker={handleCommitGridPicker}
            onRevertGridPicker={handleRevertGridPicker}
            hiddenCourseCodes={hiddenCourseCodes}
            onToggleCourseVisibility={handleToggleCourseVisibility}
            isEditMode={isEditMode}
            showRmp={showRmp}
            salariesByRmpId={catalog.salariesByRmpId}
            fitToHeight={true}
            isBlockingMode={isBlockingMode}
            onCreateBlockedSlot={(d, s, e, l) =>
              handleCreateBlockedSlot(d, s, e, l)
            }
            onUpdateBlockedSlots={handleUpdateBlockedSlots}
            onRemoveBlockedSlot={handleRemoveBlockedSlot}
            onUpdateCustomBlocks={handleUpdateCustomBlocks}
            isCustomBlockDragMode={isCustomBlockDragMode}
            customBlockDraft={customBlockDraft}
            onCreateCustomBlocksFromDrag={handleCreateCustomBlocksFromDrag}
            onRemoveBlock={handleRemoveBlockFromGrid}
            onSelectSection={handleSelectSection}
            onEnableEditModeAndSelectSection={handleEnableEditModeAndSelectSection}
            onEnableEditMode={() => setIsEditMode(true)}
            onPromoteCourse={(code) => handleSetCourseMode(code, "planned")}
            onInspectCourse={(code) => {
              setFocusedCourseCode(code);
              setMobileTab("lookup");
            }}
          />

          {/* Active Blocked Times Pills */}
          {blockedSlots.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-white/85 px-3 py-2 text-[11px] shadow-[0_1px_4px_rgba(15,23,42,0.03)] dark:border-slate-800/80 dark:bg-slate-900/80">
              <span className="font-medium text-slate-500 dark:text-slate-400">
                Blocked Times:
              </span>
              {blockedSlots.map((slot) => (
                <span
                  key={slot.id}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  {slot.day.slice(0, 3).toUpperCase()}{" "}
                  {formatTimeDisplay(slot.startTime)}–
                  {formatTimeDisplay(slot.endTime)}
                  {slot.label && slot.label !== "Blocked"
                    ? ` (${slot.label})`
                    : ""}
                  {isEditMode && (
                    <button
                      type="button"
                      onClick={() => handleRemoveBlockedSlot(slot.id)}
                      className="ml-0.5 font-bold hover:text-rose-600"
                    >
                      &times;
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Right 1/3: Combined Course Lookup, Exploration & Section Planner */}
        <div
          className={`lg:col-span-4 lg:h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2.5rem)-2.75rem)] lg:min-h-[580px] lg:max-h-[860px] ${
            mobileTab === "lookup" ? "block" : "hidden lg:block"
          }`}
        >
          <CourseLookupPanel
            catalog={catalog}
            courseMap={courseMap}
            plannedCourses={plannedCourses}
            activeBlocks={rawScheduleBlocks}
            customBlocks={customBlocks}
            blockedSlots={blockedSlots}
            completedCourses={effectiveCompletedCourses}
            expandedCompletedSet={expandedCompletedSet}
            programElectives={programElectives}
            focusedCourseCode={focusedCourseCode}
            hydratedKey={hydratedKey}
            gridSectionPickers={gridSectionPickers}
            onChangeGridSectionPickers={(updater) =>
              handleChangeGridSectionPickers(updater, true)
            }
            isEditMode={isEditMode}
            onEnableEditMode={() => setIsEditMode(true)}
            onClearPlanner={handleClearPlanner}
            onClearFocus={() => setFocusedCourseCode(null)}
            onAddCourse={handleAddCourse}
            onSelectSection={handleSelectSection}
            onRemoveCourse={handleRemoveCourse}
            onSetCourseMode={handleSetCourseMode}
            onToggleCourseVisibility={handleToggleCourseVisibility}
            onToggleAllCoursesVisibility={handleToggleAllCoursesVisibility}
            onChangeCourseColor={handleChangeCourseColor}
            onAutoFitAll={handleAutoFitAll}
            onAutoFitUnselected={handleAutoFitUnselected}
            onAddCustomBlock={handleAddCustomBlock}
            onRemoveCustomBlock={handleRemoveCustomBlock}
            onClearCustomBlocks={handleClearCustomBlocks}
            isCustomBlockDragMode={isCustomBlockDragMode}
            onToggleCustomBlockDragMode={() => {
              setIsCustomBlockDragMode((v) => {
                const next = !v;
                if (next) setIsBlockingMode(false);
                return next;
              });
            }}
            onCustomBlockDraftChange={setCustomBlockDraft}
            onAddCompletedCourse={handleAddCompletedCourse}
            onRemoveCompletedCourse={handleRemoveCompletedCourse}
            onHoverSection={setHoverPreviewSection}
            showRmp={showRmp}
            defaultYearOfStudy={userYearOfStudy}
            prereqEvalContext={prereqEvalContext}
            searchTabTrigger={lookupTabTrigger}
            plannedTabTrigger={plannedTabTrigger}
            onSelectPreviewTerm={(pt) => void handlePreviewTermChange(pt)}
            loadingPreviewTerm={loadingTerm}
          />
        </div>
      </div>

      <PlanScheduleMismatchPopup
        open={Boolean(scheduleMismatchDetails)}
        details={scheduleMismatchDetails ?? ""}
        onClose={() => setMismatchDismissed(true)}
        onSnoozeOneDay={() => {
          snoozePlanScheduleMismatchOneDay();
          setMismatchDismissed(true);
        }}
      />

      {/* Banner Add/Drop Export Modal */}
      {(isBannerModalOpen || hasOpenedBannerModal) && (
        <BannerExportModal
          isOpen={isBannerModalOpen}
          onClose={() => {
            setHasOpenedBannerModal(true);
            setIsBannerModalOpen(false);
          }}
          term={activeTerm}
          termLabel={activeTermLabel}
          crns={exportBannerCrns}
          triggerRef={bannerExportTriggerRef}
        />
      )}

      {/* Calendar Export Modal */}
      {(isCalendarModalOpen || hasOpenedCalendarModal) && (
        <CalendarExportModal
          isOpen={isCalendarModalOpen}
          onClose={() => {
            setHasOpenedCalendarModal(true);
            setIsCalendarModalOpen(false);
          }}
          term={activeTerm}
          termLabel={catalog.termLabel}
          userId={user?.id ?? null}
          activeCrns={activeCrns}
        />
      )}

      {/* Unsaved Changes Leave Confirmation Modal */}
      {pendingLeaveAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-leave-title"
          onClick={() => setPendingLeaveAction(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="unsaved-leave-title"
              className="text-base font-semibold text-ink"
            >
              Unsaved schedule changes
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
              You have unsaved changes to your schedule. Do you want to save
              them before leaving, or discard them?
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingLeaveAction(null)}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingLeaveAction;
                  handleDiscardChanges();
                  setPendingLeaveAction(null);
                  if (action.type === "navigate") {
                    router.push(action.href);
                  } else {
                    void performTermChange(action.nextTerm);
                  }
                }}
                className="rounded-lg border border-danger-line bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:opacity-90"
              >
                Discard &amp; leave
              </button>
              <button
                type="button"
                disabled={syncStatus === "saving"}
                onClick={async () => {
                  const action = pendingLeaveAction;
                  const saved = await handleSaveSchedule();
                  if (!saved) return;
                  setPendingLeaveAction(null);
                  if (action.type === "navigate") {
                    router.push(action.href);
                  } else {
                    void performTermChange(action.nextTerm);
                  }
                }}
                className="rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncStatus === "saving" ? "Saving..." : "Save & leave"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Transaction-Style Sync Status Popup */}
      <div
        aria-live="polite"
        className={`pointer-events-none fixed top-3.5 left-1/2 z-50 -translate-x-1/2 transition-all duration-300 ease-out ${
          syncPillVisible
            ? "translate-y-0 scale-100 opacity-100"
            : "-translate-y-2.5 scale-95 opacity-0"
        }`}
      >
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/95 px-3.5 py-1.5 text-xs font-medium shadow-lg backdrop-blur-md">
          <span
            className={`h-2 w-2 rounded-full ${
              loadingTerm || syncStatus === "saving"
                ? "animate-pulse bg-sky-500"
                : syncStatus === "unsaved"
                  ? "bg-warning"
                  : syncStatus === "error"
                    ? "bg-danger"
                    : syncStatus === "saved"
                      ? "bg-positive"
                      : "bg-ink-muted"
            }`}
          />
          <span className="text-ink">
            {loadingTerm
              ? `Loading ${activeTerm}...`
              : syncStatus === "unsaved"
                ? "Unsaved changes"
                : syncStatus === "saving"
                  ? "Saving to DB..."
                  : syncStatus === "saved"
                    ? "Saved to DB"
                    : syncStatus === "local"
                      ? "Saved locally"
                      : syncStatus === "error"
                        ? "Sync error (saved locally)"
                        : ""}
          </span>
        </div>
      </div>

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed right-5 bottom-[calc(var(--site-footer-height,2.5rem)+0.75rem)] z-50 rounded-xl border border-sky-700/80 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl ring-1 ring-sky-400/20 dark:border-sky-800 dark:bg-slate-800">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
