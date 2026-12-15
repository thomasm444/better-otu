"use client";

import type { User } from "@supabase/supabase-js";
import dynamic from "next/dynamic";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  matchesProgramSearch,
  mergeProgramsPreferringCatalogYear,
  sortDegreePrograms,
} from "@/components/program-combobox";
import { SelectDropdown } from "@/components/select-dropdown";
import {
  PlanScheduleMismatchPopup,
  courseSetsEqual,
  isPlanScheduleMismatchSnoozed,
  snoozePlanScheduleMismatchOneDay,
} from "@/components/plan-schedule-mismatch-popup";
import { SCHEDULE_TERMS } from "@/app/course-schedules/types";
import { loadLocalTermSchedule } from "@/lib/schedule-storage";
import {
  MAX_DEGREE_PLANS,
  MAX_DEGREE_PLANS_MESSAGE,
  deleteDegreePlan,
  fetchAllDegreePlans,
  fetchDegreePlanByProgram,
  updateDegreePlanProgram,
  upsertDegreePlan,
  type DegreePlanRecord,
} from "@/lib/degree-plan-storage";
import { yearOfStudyToStartYear } from "@/lib/onboarding";
import {
  fetchStudentCourses,
  fetchStudentProfile,
} from "@/lib/student-courses";
import { useAuth } from "@/components/auth-provider";
import { useBackdropClose, useEscapeClose } from "@/hooks/use-backdrop-close";
import { createClient } from "@/lib/supabase/client";
import {
  computeSpecializationDelta,
  filterBaseDegreePrograms,
  findBaseProgramForSpecialization,
  getBaseDegreeDisplayName,
  getSpecializationsForBaseProgram,
  getSpecializationsForBaseProgramFromYear,
  getSpecializationShortName,
  normalizeProgramBaseName,
} from "@/lib/program-specializations";

import {
  allocateBuckets,
  assignBreadthBuckets,
  buildDefaultPlan,
  buildEquivalenceMap,
  buildModel,
  buildOfferingContext,
  isOffered,
  offeredIn,
  buildOfferingsMap,
  catalogYearToStartYear,
  courseOf,
  creditCapForProgram,
  creditsOf,
  DEFAULT_START_YEAR,
  earnedCodes,
  evaluatePlanRequirements,
  expandWithEquivalents,
  findEquivalentInSet,
  findProgramInCatalogYear,
  firstFreeSlot,
  futureOfferingCaveat,
  matchesBucket,
  MAX_SLOTS_PER_TERM,
  MAX_START_YEAR,
  MIN_PLAN_CATALOG_YEAR,
  MIN_START_YEAR,
  normalizeEquivalentCodesForTerms,
  normalizeTermSlots,
  placedCodes,
  placedTermIndex,
  prereqFlag,
  resolveCatalogYearForStartYear,
  resolveCourseCodeForTerm,
  seasonsOf,
  SLOTS_PER_TERM,
  startYearToCatalogYear,
  STORE_PREFIX,
  termCalendarYear,
  termCredits,
  transferCodes,
} from "@/lib/degree-planner";
import type {
  CatalogCourse,
  CustomCourse,
  DegreeBootstrapData,
  DegreeProgramDetail,
  ElectiveBucket,
  ElectiveMatch,
  OfferingContext,
  OfferingEntry,
  PickerState,
  PlannerTerm,
  ProgramSummary,
  RequirementModel,
  UnscheduledItem,
} from "@/lib/degree-types";

const CoursePickerModal = dynamic(
  () =>
    import("./course-picker-modal").then((m) => m.CoursePickerModal),
  { ssr: false },
);
import { RequirementsSidebar } from "./requirements-sidebar";

type DegreePlannerClientProps = {
  bootstrap: DegreeBootstrapData;
  initialProgram: DegreeProgramDetail | null;
};

type SavedPlan = {
  terms?: PlannerTerm[];
  customs?: CustomCourse[];
  startYear?: number;
  gapYears?: number[];
  planName?: string;
  specializationProgramId?: string | null;
  minorProgramId?: string | null;
};

function loadSavedPlan(programId: string): SavedPlan {
  if (typeof window === "undefined") return {};
  const raw = window.localStorage.getItem(STORE_PREFIX + programId);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as SavedPlan | PlannerTerm[];
    return Array.isArray(parsed) ? { terms: parsed } : parsed;
  } catch {
    return {};
  }
}

function persistPlan(
  programId: string,
  terms: PlannerTerm[],
  customs: Map<string, CustomCourse>,
  startYear: number = DEFAULT_START_YEAR,
  gapYears: number[] = [],
  planName?: string,
  minorProgramId?: string | null,
  specializationProgramId?: string | null,
) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    STORE_PREFIX + programId,
    JSON.stringify({
      terms,
      customs: [...customs.values()],
      startYear,
      gapYears,
      ...(planName ? { planName } : {}),
      ...(minorProgramId ? { minorProgramId } : {}),
      ...(specializationProgramId ? { specializationProgramId } : {}),
    }),
  );
}

const BASE_STUDY_YEARS = 4;
const MAX_GAP_YEARS = 15;
const MAX_ADDED_YEARS = 15;

/** Count non-gap study years represented across terms and gap years. */
function countStudyYears(terms: PlannerTerm[], gapYears: number[]): number {
  const maxY = Math.max(
    0,
    ...terms.map((t) => t.year),
    ...gapYears,
  );
  const gapSet = new Set(gapYears);
  let count = 0;
  for (let y = 1; y <= maxY; y++) {
    if (!gapSet.has(y)) count++;
  }
  return count;
}

/** Filter, deduplicate across catalog years (preferring the active one), and sort degree programs. */
function filterAndSortPrograms(
  programs: ProgramSummary[],
  preferredCatalogYear: string,
  query: string,
): ProgramSummary[] {
  const baseOnly = filterBaseDegreePrograms(programs);
  const eligible = baseOnly.filter(
    (p) =>
      p.catalog_year >= MIN_PLAN_CATALOG_YEAR ||
      p.catalog_year === preferredCatalogYear,
  );
  const merged = mergeProgramsPreferringCatalogYear(
    eligible,
    preferredCatalogYear,
  );
  const matched = merged.filter((p) => matchesProgramSearch(p, query));
  return sortDegreePrograms(matched, query);
}

/** Reconstruct gap years from skipped academic-year numbers when loading remote plans. */
function inferGapYearsFromTerms(terms: PlannerTerm[]): number[] {
  if (terms.length === 0) return [];
  const presentYears = new Set(terms.map((t) => t.year));
  const maxYear = Math.max(0, ...presentYears);
  const gaps: number[] = [];
  for (let y = 1; y < maxYear; y++) {
    if (!presentYears.has(y)) gaps.push(y);
  }
  return gaps;
}

export function DegreePlannerClient({
  bootstrap,
  initialProgram,
}: DegreePlannerClientProps) {
  const catalogCourses = bootstrap.courses;

  const catalogMap = useMemo(() => {
    const map = new Map<string, CatalogCourse>();
    for (const c of catalogCourses) map.set(c.code, c);
    return map;
  }, [catalogCourses]);

  const equivMap = useMemo(
    () => buildEquivalenceMap(catalogCourses),
    [catalogCourses],
  );

  const offeringsMap = useMemo(
    () => buildOfferingsMap(bootstrap.offerings, catalogCourses),
    [bootstrap.offerings, catalogCourses],
  );

  const offeringContext = useMemo(
    () => buildOfferingContext(bootstrap.offerings, catalogCourses),
    [bootstrap.offerings, catalogCourses],
  );

  const startYearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = MAX_START_YEAR; y >= MIN_START_YEAR; y--) {
      years.push(y);
    }
    return years;
  }, []);

  const { subjects, subjectFaculty } = useMemo(() => {
    const seen = new Map<string, string | null>();
    for (const s of bootstrap.subjects) {
      seen.set(s.code, s.faculty ?? null);
    }
    for (const c of catalogCourses) {
      if (!c.subject) continue;
      if (!seen.has(c.subject) || (!seen.get(c.subject) && c.faculty)) {
        seen.set(c.subject, c.faculty ?? null);
      }
    }
    return {
      subjects: [...seen.keys()].sort(),
      subjectFaculty: seen,
    };
  }, [bootstrap.subjects, catalogCourses]);

  const programCacheRef = useRef<Map<string, DegreeProgramDetail>>(
    new Map(initialProgram ? [[initialProgram.program_id, initialProgram]] : []),
  );
  const programInFlightRef = useRef<Map<string, Promise<DegreeProgramDetail>>>(
    new Map(),
  );

  const availableCatalogYears = useMemo(() => {
    const source =
      bootstrap.catalogYears && bootstrap.catalogYears.length > 0
        ? bootstrap.catalogYears
        : [
            ...new Set(
              bootstrap.programs.map((p) => p.catalog_year).filter(Boolean),
            ),
          ].sort((a, b) => b.localeCompare(a));
    const filtered = source.filter((cy) => cy >= MIN_PLAN_CATALOG_YEAR);
    if (filtered.length > 0) return filtered;
    return source.length > 0
      ? source
      : [startYearToCatalogYear(DEFAULT_START_YEAR)];
  }, [bootstrap.catalogYears, bootstrap.programs]);

  const initialStartYear = useMemo(
    () =>
      initialProgram
        ? (catalogYearToStartYear(initialProgram.catalog_year) ??
          DEFAULT_START_YEAR)
        : DEFAULT_START_YEAR,
    [initialProgram],
  );

  const initialDefaultPlan = useMemo(() => {
    if (!initialProgram) return { terms: [], unscheduled: [] as UnscheduledItem[] };
    return buildDefaultPlan(initialProgram, catalogMap, offeringsMap, new Map(), {
      startYear: initialStartYear,
      context: offeringContext,
    });
  }, [initialProgram, catalogMap, offeringsMap, initialStartYear, offeringContext]);

  const [program, setProgram] = useState<DegreeProgramDetail | null>(
    initialProgram,
  );
  const [loadingProgram, setLoadingProgram] = useState(false);
  const [programQuery, setProgramQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [planName, setPlanName] = useState(initialProgram?.name ?? "");
  const [editingPlanName, setEditingPlanName] = useState(false);
  const [planNameDraft, setPlanNameDraft] = useState("");
  const [editingPlanDegree, setEditingPlanDegree] = useState(false);
  const [planDegreeQuery, setPlanDegreeQuery] = useState("");
  const [changingPlanDegree, setChangingPlanDegree] = useState(false);
  const [addPlanModalOpen, setAddPlanModalOpen] = useState(false);
  const [newPlanQuery, setNewPlanQuery] = useState("");
  const [newPlanProgram, setNewPlanProgram] = useState<ProgramSummary | null>(
    null,
  );
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanSpecializationId, setNewPlanSpecializationId] = useState("");
  const [newPlanMinorId, setNewPlanMinorId] = useState("");
  const [newPlanStartYear, setNewPlanStartYear] = useState<number>(
    DEFAULT_START_YEAR,
  );
  const [newPlanCatalogYear, setNewPlanCatalogYear] = useState<string>(() =>
    resolveCatalogYearForStartYear(DEFAULT_START_YEAR, availableCatalogYears),
  );
  const [newPlanCatalogManuallySet, setNewPlanCatalogManuallySet] =
    useState(false);
  const [creatingPlan, setCreatingPlan] = useState(false);

  const [startYear, setStartYear] = useState<number>(initialStartYear);
  const [catalogYear, setCatalogYear] = useState<string>(() =>
    initialProgram
      ? initialProgram.catalog_year
      : resolveCatalogYearForStartYear(initialStartYear, availableCatalogYears),
  );
  const [catalogManuallySet, setCatalogManuallySet] = useState(() =>
    Boolean(
      initialProgram &&
        initialProgram.catalog_year !==
          resolveCatalogYearForStartYear(initialStartYear, availableCatalogYears),
    ),
  );
  const [gapYears, setGapYears] = useState<number[]>([]);

  const [customs, setCustoms] = useState<Map<string, CustomCourse>>(
    () => new Map(),
  );
  const [terms, setTerms] = useState<PlannerTerm[]>(
    () => initialDefaultPlan.terms,
  );
  const [unscheduled, setUnscheduled] = useState<UnscheduledItem[]>(
    () => initialDefaultPlan.unscheduled,
  );
  const [planMismatches, setPlanMismatches] = useState<Map<string, string>>(
    () => new Map(),
  );
  const [previousPlan, setPreviousPlan] = useState<{
    programId: string;
    terms: PlannerTerm[];
    customs: CustomCourse[];
  } | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [gapYearToInsert, setGapYearToInsert] = useState<{
    academicYear: number;
    calStart: number;
    calEnd: number;
  } | null>(null);
  const [pendingRemoveCourse, setPendingRemoveCourse] = useState<{
    termIndex: number;
    slotIndex: number;
    code: string;
    requiredFor: string[];
    closeDetailsModal?: boolean;
  } | null>(null);
  const addPlanBackdropProps = useBackdropClose(() => {
    if (!creatingPlan) setAddPlanModalOpen(false);
  });
  useEscapeClose(
    () => setAddPlanModalOpen(false),
    addPlanModalOpen && !creatingPlan,
  );
  const removeCourseBackdropProps = useBackdropClose(() =>
    setPendingRemoveCourse(null),
  );
  const [legacySpecConfirmOpen, setLegacySpecConfirmOpen] = useState(false);
  const [upgradingLegacySpec, setUpgradingLegacySpec] = useState(false);
  const [dismissedLegacySpecId, setDismissedLegacySpecId] = useState<
    string | null
  >(null);
  const legacySpecBackdropProps = useBackdropClose(() => {
    if (!upgradingLegacySpec) setLegacySpecConfirmOpen(false);
  });

  useEffect(() => {
    if (!pendingRemoveCourse) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingRemoveCourse(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingRemoveCourse]);

  useEffect(() => {
    if (!legacySpecConfirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !upgradingLegacySpec) {
        setLegacySpecConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [legacySpecConfirmOpen, upgradingLegacySpec]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"major" | "spec" | "minor">(
    "major",
  );
  const [mobileTab, setMobileTab] = useState<"plan" | "requirements">("plan");
  const [specializationProgram, setSpecializationProgram] =
    useState<DegreeProgramDetail | null>(null);
  const [loadingSpecialization, setLoadingSpecialization] = useState(false);
  const [minorProgram, setMinorProgram] =
    useState<DegreeProgramDetail | null>(null);
  const [loadingMinor, setLoadingMinor] = useState(false);

  const [picker, setPicker] = useState<PickerState | null>(null);
  const [pickerTransferMode, setPickerTransferMode] = useState(false);
  const [pickerOpenSeq, setPickerOpenSeq] = useState(0);
  const [selectedCourse, setSelectedCourse] = useState<{
    code: string;
    termIndex: number;
    slotIndex: number;
  } | null>(null);
  const [dragTargetKey, setDragTargetKey] = useState<string | null>(null);
  const [draggingCourse, setDraggingCourse] = useState<{
    code: string;
    fromTermIndex: number;
  } | null>(null);
  const [overloadTooltip, setOverloadTooltip] = useState<{
    termIndex: number;
    creds: number;
    top: number;
    right: number;
  } | null>(null);

  const openOverloadTooltip = (
    el: HTMLElement,
    termIndex: number,
    creds: number,
  ) => {
    const r = el.getBoundingClientRect();
    setOverloadTooltip({
      termIndex,
      creds,
      top: r.bottom + 6,
      right: Math.max(12, window.innerWidth - r.right),
    });
  };

  const closeOverloadTooltip = (termIndex: number) => {
    setOverloadTooltip((cur) => (cur?.termIndex === termIndex ? null : cur));
  };
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const supabase = useMemo(() => createClient(), []);
  const { user: authUser, authReady } = useAuth();
  const [user, setUser] = useState<User | null>(null);
  const hydratedUserKeyRef = useRef<string | undefined>(undefined);
  const [profileDefaultStartYear, setProfileDefaultStartYear] =
    useState<number>(DEFAULT_START_YEAR);
  const [savedPlans, setSavedPlans] = useState<DegreePlanRecord[]>([]);
  const [plansMenuOpen, setPlansMenuOpen] = useState(false);
  const [planToDelete, setPlanToDelete] = useState<DegreePlanRecord | null>(null);
  const [deleteCountdown, setDeleteCountdown] = useState(0);
  const [deletingPlan, setDeletingPlan] = useState(false);
  const [carryPreviewOnAdd, setCarryPreviewOnAdd] = useState(false);
  const [exitingPreview, setExitingPreview] = useState(false);

  const userRef = useRef<User | null>(null);
  const programRef = useRef<DegreeProgramDetail | null>(initialProgram);
  const specializationRef = useRef<DegreeProgramDetail | null>(null);
  const minorRef = useRef<DegreeProgramDetail | null>(null);
  const savedPlansRef = useRef<DegreePlanRecord[]>([]);
  const lastSavedProgramIdRef = useRef<string | null>(null);

  const menuContainerRef = useRef<HTMLDivElement>(null);
  const plansMenuContainerRef = useRef<HTMLDivElement>(null);
  const [planSettingsOpen, setPlanSettingsOpen] = useState(false);
  const planSettingsRef = useRef<HTMLDivElement>(null);
  const degreeEditContainerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const activePickerTermRef = useRef<number | null>(null);
  const [activePickerTermIndex, setActivePickerTermIndex] = useState<
    number | null
  >(null);
  const [headerHeight, setHeaderHeight] = useState(152);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      if (next > 0) setHeaderHeight(next);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<Parameters<typeof upsertDegreePlan>[1] | null>(
    null,
  );

  const mobileTabScrollRef = useRef<{
    plan: number | null;
    requirements: number | null;
  }>({ plan: null, requirements: null });
  const pendingMobileScrollRef = useRef<number | null>(null);

  const handleSwitchMobileTab = useCallback(
    (nextTab: "plan" | "requirements") => {
      if (nextTab === mobileTab) return;
      if (typeof window !== "undefined") {
        mobileTabScrollRef.current[mobileTab] = window.scrollY;
        const headerBottomY = headerRef.current?.offsetHeight ?? 0;
        const savedTarget = mobileTabScrollRef.current[nextTab];
        if (savedTarget !== null) {
          pendingMobileScrollRef.current = savedTarget;
        } else if (window.scrollY > headerBottomY) {
          pendingMobileScrollRef.current = headerBottomY;
        } else {
          pendingMobileScrollRef.current = window.scrollY;
        }
      }
      setMobileTab(nextTab);
    },
    [mobileTab],
  );

  useLayoutEffect(() => {
    if (pendingMobileScrollRef.current === null) return;
    const targetY = pendingMobileScrollRef.current;
    pendingMobileScrollRef.current = null;
    window.scrollTo({ top: targetY, behavior: "instant" });
  }, [mobileTab]);

  useEffect(() => {
    mobileTabScrollRef.current = { plan: null, requirements: null };
  }, [program?.program_id]);

  useEffect(() => {
    programRef.current = program;
  }, [program]);

  useEffect(() => {
    specializationRef.current = specializationProgram;
  }, [specializationProgram]);

  useEffect(() => {
    minorRef.current = minorProgram;
  }, [minorProgram]);

  useEffect(() => {
    savedPlansRef.current = savedPlans;
  }, [savedPlans]);

  const effectiveProgram = specializationProgram ?? program;

  const activeCreditCap = useMemo(
    () => creditCapForProgram(effectiveProgram),
    [effectiveProgram],
  );

  const isCurrentProgramSaved = useMemo(
    () =>
      Boolean(
        program && savedPlans.some((p) => p.program_id === program.program_id),
      ),
    [program, savedPlans],
  );

  const legacySpecializationBase = useMemo(() => {
    if (!program || program.credential !== "Specialization") return null;
    return findBaseProgramForSpecialization(program, bootstrap.programs);
  }, [program, bootstrap.programs]);

  const conflictingLegacyBasePlan = useMemo(() => {
    if (!legacySpecializationBase) return null;
    return (
      savedPlans.find(
        (p) =>
          p.program_id === legacySpecializationBase.program_id &&
          p.program_id !== program?.program_id,
      ) ?? null
    );
  }, [legacySpecializationBase, savedPlans, program?.program_id]);

  const legacySavedPlanIds = useMemo(() => {
    const progMap = new Map(
      bootstrap.programs.map((p) => [p.program_id, p]),
    );
    const ids = new Set<string>();
    for (const saved of savedPlans) {
      const summary = progMap.get(saved.program_id);
      if (!summary || summary.credential !== "Specialization") continue;
      if (findBaseProgramForSpecialization(summary, bootstrap.programs)) {
        ids.add(saved.program_id);
      }
    }
    return ids;
  }, [savedPlans, bootstrap.programs]);

  const atMaxPlansForLegacyUpgrade = Boolean(
    user?.email &&
      !conflictingLegacyBasePlan &&
      savedPlans.length >= MAX_DEGREE_PLANS,
  );

  useEffect(() => {
    if (program && isCurrentProgramSaved) {
      lastSavedProgramIdRef.current = program.program_id;
    }
  }, [program, isCurrentProgramSaved]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 1800);
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const payload = pendingSaveRef.current;
    if (!payload) return;
    pendingSaveRef.current = null;
    try {
      const savedRecord = await upsertDegreePlan(supabase, payload);
      setSavedPlans((prev) => {
        const next = [
          savedRecord,
          ...prev.filter((p) => p.program_id !== savedRecord.program_id),
        ];
        savedPlansRef.current = next;
        return next;
      });
    } catch {
      showToast("Could not save plan to your account");
    }
  }, [supabase, showToast]);

  useEffect(() => {
    const handleFlush = () => {
      void flushPendingSave();
    };
    window.addEventListener("pagehide", handleFlush);
    window.addEventListener("beforeunload", handleFlush);
    return () => {
      window.removeEventListener("pagehide", handleFlush);
      window.removeEventListener("beforeunload", handleFlush);
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const applyProgramWithSaved = useCallback(
    (prog: DegreeProgramDetail, saved: SavedPlan, startYearOverride?: number) => {
      const nextCustoms = new Map(
        (saved.customs ?? []).map((c) => [c.code, c]),
      );
      const nextStartYear = startYearOverride ?? saved.startYear ?? startYear;
      const nextGapYears =
        saved.gapYears ?? inferGapYearsFromTerms(saved.terms ?? []);
      setStartYear(nextStartYear);
      setCatalogYear(prog.catalog_year);
      setCatalogManuallySet(
        prog.catalog_year !==
          resolveCatalogYearForStartYear(nextStartYear, availableCatalogYears),
      );
      setGapYears(nextGapYears);
      setGapYearToInsert(null);

      if (saved.terms && saved.terms.length > 0) {
        const cleanedTerms = saved.terms.map((t) => ({
          ...t,
          slots: normalizeTermSlots(t.slots),
        }));
        setTerms(
          normalizeEquivalentCodesForTerms(
            cleanedTerms,
            nextStartYear,
            offeringsMap,
            nextCustoms,
            equivMap,
            offeringContext,
            catalogMap,
          ),
        );
        setUnscheduled([]);
      } else {
        const built = buildDefaultPlan(
          prog,
          catalogMap,
          offeringsMap,
          nextCustoms,
          { startYear: nextStartYear, gapYears: nextGapYears, context: offeringContext },
        );
        setTerms(built.terms);
        setUnscheduled(built.unscheduled);
      }
      setCustoms(nextCustoms);
      setPlanMismatches(new Map());
      setProgram(prog);
      setProgramQuery("");
      setPlanName(saved.planName?.trim() || prog.name);
      setEditingPlanName(false);
      setEditingPlanDegree(false);
    },
    [
      catalogMap,
      equivMap,
      offeringsMap,
      offeringContext,
      startYear,
      availableCatalogYears,
    ],
  );

  const loadProgramDetail = useCallback(async (programId: string) => {
    const cached = programCacheRef.current.get(programId);
    if (cached) return cached;

    const inFlight = programInFlightRef.current.get(programId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const res = await fetch(
        `/api/degree-planner/programs/${encodeURIComponent(programId)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const detail = (await res.json()) as DegreeProgramDetail;
      programCacheRef.current.set(detail.program_id, detail);
      return detail;
    })().finally(() => {
      programInFlightRef.current.delete(programId);
    });

    programInFlightRef.current.set(programId, promise);
    return promise;
  }, []);

  const loadMinorDetail = useCallback(
    async (minorId: string | null | undefined) => {
      if (!minorId) {
        setMinorProgram(null);
        return;
      }
      setLoadingMinor(true);
      try {
        const detail = await loadProgramDetail(minorId);
        setMinorProgram(detail);
      } catch {
        setMinorProgram(null);
      } finally {
        setLoadingMinor(false);
      }
    },
    [loadProgramDetail],
  );

  const loadSpecializationDetail = useCallback(
    async (specId: string | null | undefined) => {
      if (!specId) {
        specializationRef.current = null;
        setSpecializationProgram(null);
        return null;
      }
      setLoadingSpecialization(true);
      try {
        const detail = await loadProgramDetail(specId);
        specializationRef.current = detail;
        setSpecializationProgram(detail);
        return detail;
      } catch {
        specializationRef.current = null;
        setSpecializationProgram(null);
        return null;
      } finally {
        setLoadingSpecialization(false);
      }
    },
    [loadProgramDetail],
  );

  const activateProgram = useCallback(
    async (
      prog: DegreeProgramDetail,
      activeUser?: User | null,
      startYearOverride?: number,
    ) => {
      const knownSaved = savedPlansRef.current.some(
        (p) => p.program_id === prog.program_id,
      );
      const localSaved = knownSaved ? loadSavedPlan(prog.program_id) : {};
      applyProgramWithSaved(prog, localSaved, startYearOverride);
      if (knownSaved && localSaved.specializationProgramId) {
        void loadSpecializationDetail(localSaved.specializationProgramId);
      } else {
        specializationRef.current = null;
        setSpecializationProgram(null);
      }
      if (knownSaved && localSaved.minorProgramId) {
        void loadMinorDetail(localSaved.minorProgramId);
      } else {
        setMinorProgram(null);
        setSidebarTab("major");
      }

      const resolvedUser = activeUser !== undefined ? activeUser : userRef.current;
      if (!resolvedUser?.email) return;

      try {
        const remote = await fetchDegreePlanByProgram(
          supabase,
          resolvedUser.email,
          prog.program_id,
        );
        if (
          remote &&
          (remote.terms.length > 0 ||
            remote.customs.length > 0 ||
            remote.start_year != null ||
            remote.minor_program_id != null ||
            remote.specialization_program_id != null)
        ) {
          const nextCustoms = new Map(
            remote.customs.map((c) => [c.code, c]),
          );
          const nextStartYear =
            startYearOverride ?? remote.start_year ?? undefined;
          const nextPlanName = remote.degree_name?.trim() || prog.name;
          const inferredGapYears = inferGapYearsFromTerms(remote.terms);
          const loadedSpec = remote.specialization_program_id
            ? await loadSpecializationDetail(remote.specialization_program_id)
            : null;
          if (!remote.specialization_program_id) {
            specializationRef.current = null;
            setSpecializationProgram(null);
          }
          if (remote.terms.length === 0 && loadedSpec) {
            const built = buildDefaultPlan(
              loadedSpec,
              catalogMap,
              offeringsMap,
              nextCustoms,
              {
                startYear: nextStartYear ?? startYear,
                gapYears: inferredGapYears,
                context: offeringContext,
              },
            );
            applyProgramWithSaved(prog, {
              terms: built.terms,
              customs: remote.customs,
              startYear: nextStartYear,
              gapYears: inferredGapYears,
              planName: nextPlanName,
              specializationProgramId: remote.specialization_program_id,
              minorProgramId: remote.minor_program_id,
            });
            setUnscheduled(built.unscheduled);
          } else {
            applyProgramWithSaved(prog, {
              terms: remote.terms,
              customs: remote.customs,
              startYear: nextStartYear,
              gapYears: inferredGapYears,
              planName: nextPlanName,
              specializationProgramId: remote.specialization_program_id,
              minorProgramId: remote.minor_program_id,
            });
          }
          persistPlan(
            prog.program_id,
            remote.terms,
            nextCustoms,
            nextStartYear,
            inferredGapYears,
            nextPlanName,
            remote.minor_program_id,
            remote.specialization_program_id,
          );
          void loadMinorDetail(remote.minor_program_id);
        } else if (knownSaved) {
          // Ensure preview stays clean if remote record was removed elsewhere.
          applyProgramWithSaved(prog, {}, startYearOverride);
          specializationRef.current = null;
          setSpecializationProgram(null);
          setMinorProgram(null);
        }
      } catch {
        // Keep local state if remote fetch fails.
      }
    },
    [
      applyProgramWithSaved,
      catalogMap,
      loadMinorDetail,
      loadSpecializationDetail,
      offeringContext,
      offeringsMap,
      startYear,
      supabase,
    ],
  );

  // Cache SSR-preloaded program on mount (saved state is hydrated from Supabase below)
  useEffect(() => {
    if (!initialProgram) return;
    programCacheRef.current.set(initialProgram.program_id, initialProgram);
  }, [initialProgram]);

  // Sync auth state and load the student's saved Supabase plan once per user
  useEffect(() => {
    if (!authReady) return;
    const userKey = authUser?.id ?? "";
    if (hydratedUserKeyRef.current === userKey) return;
    hydratedUserKeyRef.current = userKey;

    let active = true;
    let completed = false;

    async function hydrateForUser(nextUser: User | null) {
      userRef.current = nextUser;
      setUser(nextUser);
      if (!nextUser?.email) {
        setProfileDefaultStartYear(DEFAULT_START_YEAR);
        savedPlansRef.current = [];
        setSavedPlans([]);
        return;
      }

      const currentProg = programRef.current;
      try {
        const [allPlans, profile] = await Promise.all([
          fetchAllDegreePlans(supabase, nextUser.email),
          fetchStudentProfile(supabase, nextUser.id).catch(() => null),
        ]);
        if (!active) return;
        savedPlansRef.current = allPlans;
        setSavedPlans(allPlans);

        const derivedStartYear = profile?.year_of_study
          ? yearOfStudyToStartYear(profile.year_of_study)
          : DEFAULT_START_YEAR;
        setProfileDefaultStartYear(derivedStartYear);

        if (currentProg) {
          const remote = allPlans.find(
            (p) => p.program_id === currentProg.program_id,
          );
          if (
            remote &&
            (remote.terms.length > 0 ||
              remote.customs.length > 0 ||
              remote.start_year != null ||
              remote.minor_program_id != null ||
              remote.specialization_program_id != null)
          ) {
            const nextCustoms = new Map(
              remote.customs.map((c) => [c.code, c]),
            );
            const effectiveStartYear = remote.start_year ?? derivedStartYear;
            const nextPlanName = remote.degree_name?.trim() || currentProg.name;
            const specDetail = remote.specialization_program_id
              ? await loadSpecializationDetail(remote.specialization_program_id)
              : null;
            if (!active) return;
            if (!remote.specialization_program_id) {
              specializationRef.current = null;
              setSpecializationProgram(null);
            }

            if (remote.terms.length === 0) {
              const built = buildDefaultPlan(
                specDetail ?? currentProg,
                catalogMap,
                offeringsMap,
                nextCustoms,
                {
                  startYear: effectiveStartYear,
                  gapYears: [],
                  context: offeringContext,
                },
              );
              applyProgramWithSaved(currentProg, {
                terms: built.terms,
                customs: remote.customs,
                startYear: effectiveStartYear,
                gapYears: [],
                planName: nextPlanName,
                specializationProgramId: remote.specialization_program_id,
                minorProgramId: remote.minor_program_id,
              });
              setUnscheduled(built.unscheduled);
              persistPlan(
                currentProg.program_id,
                built.terms,
                nextCustoms,
                effectiveStartYear,
                [],
                nextPlanName,
                remote.minor_program_id,
                remote.specialization_program_id,
              );
              void loadMinorDetail(remote.minor_program_id);
              void upsertDegreePlan(supabase, {
                userId: nextUser.id,
                userEmail: nextUser.email,
                degreeName: nextPlanName,
                startYear: effectiveStartYear,
                catalogYear: currentProg.catalog_year,
                programId: currentProg.program_id,
                specializationProgramId: remote.specialization_program_id,
                minorProgramId: remote.minor_program_id,
                terms: built.terms,
                customs: remote.customs,
              })
                .then((savedRecord) => {
                  if (!active) return;
                  setSavedPlans((prev) => {
                    const next = [
                      savedRecord,
                      ...prev.filter(
                        (p) => p.program_id !== savedRecord.program_id,
                      ),
                    ];
                    savedPlansRef.current = next;
                    return next;
                  });
                })
                .catch(() => {
                  // Ignore background hydration sync failure
                });
            } else {
              const inferredGapYears = inferGapYearsFromTerms(remote.terms);
              applyProgramWithSaved(currentProg, {
                terms: remote.terms,
                customs: remote.customs,
                startYear: effectiveStartYear,
                gapYears: inferredGapYears,
                planName: nextPlanName,
                specializationProgramId: remote.specialization_program_id,
                minorProgramId: remote.minor_program_id,
              });
              persistPlan(
                currentProg.program_id,
                remote.terms,
                nextCustoms,
                effectiveStartYear,
                inferredGapYears,
                nextPlanName,
                remote.minor_program_id,
                remote.specialization_program_id,
              );
              void loadMinorDetail(remote.minor_program_id);
            }
          }
          return;
        }

        const profilePlan = profile?.degree_program_id
          ? allPlans.find((p) => p.program_id === profile.degree_program_id)
          : undefined;
        const latest = profilePlan ?? allPlans[0];
        if (!latest) {
          setStartYear(derivedStartYear);
          setCatalogYear(
            resolveCatalogYearForStartYear(
              derivedStartYear,
              availableCatalogYears,
            ),
          );

          if (!profile?.degree_program_id) return;

          setLoadingProgram(true);
          const detail = await loadProgramDetail(profile.degree_program_id);
          if (!active) return;

          const specId =
            profile.has_specialization !== false
              ? (profile.specialization_program_id ?? null)
              : null;
          const specDetail = specId
            ? await loadSpecializationDetail(specId)
            : null;
          if (!active) return;
          if (!specId) {
            specializationRef.current = null;
            setSpecializationProgram(null);
          }

          if (typeof window !== "undefined") {
            const url = new URL(window.location.href);
            url.searchParams.set("program", detail.program_id);
            window.history.replaceState(null, "", url.toString());
          }

          const emptyCustoms = new Map<string, CustomCourse>();
          const built = buildDefaultPlan(
            specDetail ?? detail,
            catalogMap,
            offeringsMap,
            emptyCustoms,
            {
              startYear: derivedStartYear,
              gapYears: [],
              context: offeringContext,
            },
          );
          const minorId =
            profile.has_minor !== false
              ? (profile.minor_program_id ?? null)
              : null;

          applyProgramWithSaved(detail, {
            terms: built.terms,
            customs: [],
            startYear: derivedStartYear,
            gapYears: [],
            planName: detail.name,
            specializationProgramId: specId,
            minorProgramId: minorId,
          });
          setUnscheduled(built.unscheduled);
          persistPlan(
            detail.program_id,
            built.terms,
            emptyCustoms,
            derivedStartYear,
            [],
            detail.name,
            minorId,
            specId,
          );
          void loadMinorDetail(minorId);

          try {
            const savedRecord = await upsertDegreePlan(supabase, {
              userId: nextUser.id,
              userEmail: nextUser.email,
              degreeName: detail.name,
              startYear: derivedStartYear,
              catalogYear: detail.catalog_year,
              programId: detail.program_id,
              specializationProgramId: specId,
              minorProgramId: minorId,
              terms: built.terms,
              customs: [],
            });
            if (active) {
              savedPlansRef.current = [savedRecord];
              setSavedPlans([savedRecord]);
            }
          } catch {
            // Keep generated plan in view even if initial save fails
          }
          return;
        }

        setLoadingProgram(true);
        const detail = await loadProgramDetail(latest.program_id);
        if (!active) return;

        const latestSpecId = latest.specialization_program_id ?? null;
        const specDetail = latestSpecId
          ? await loadSpecializationDetail(latestSpecId)
          : null;
        if (!active) return;
        if (!latestSpecId) {
          specializationRef.current = null;
          setSpecializationProgram(null);
        }

        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.set("program", detail.program_id);
          window.history.replaceState(null, "", url.toString());
        }

        const nextCustoms = new Map(latest.customs.map((c) => [c.code, c]));
        const effectiveStartYear = latest.start_year ?? derivedStartYear;
        const nextPlanName = latest.degree_name?.trim() || detail.name;

        if (latest.terms.length === 0) {
          const built = buildDefaultPlan(
            specDetail ?? detail,
            catalogMap,
            offeringsMap,
            nextCustoms,
            {
              startYear: effectiveStartYear,
              gapYears: [],
              context: offeringContext,
            },
          );
          applyProgramWithSaved(detail, {
            terms: built.terms,
            customs: latest.customs,
            startYear: effectiveStartYear,
            gapYears: [],
            planName: nextPlanName,
            specializationProgramId: latestSpecId,
            minorProgramId: latest.minor_program_id,
          });
          setUnscheduled(built.unscheduled);
          persistPlan(
            detail.program_id,
            built.terms,
            nextCustoms,
            effectiveStartYear,
            [],
            nextPlanName,
            latest.minor_program_id,
            latestSpecId,
          );
          void loadMinorDetail(latest.minor_program_id);
          void upsertDegreePlan(supabase, {
            userId: nextUser.id,
            userEmail: nextUser.email,
            degreeName: nextPlanName,
            startYear: effectiveStartYear,
            catalogYear: detail.catalog_year,
            programId: detail.program_id,
            specializationProgramId: latestSpecId,
            minorProgramId: latest.minor_program_id,
            terms: built.terms,
            customs: latest.customs,
          })
            .then((savedRecord) => {
              if (!active) return;
              setSavedPlans((prev) => {
                const next = [
                  savedRecord,
                  ...prev.filter(
                    (p) => p.program_id !== savedRecord.program_id,
                  ),
                ];
                savedPlansRef.current = next;
                return next;
              });
            })
            .catch(() => {
              // Ignore background hydration sync failure
            });
        } else {
          const latestGapYears = inferGapYearsFromTerms(latest.terms);
          applyProgramWithSaved(detail, {
            terms: latest.terms,
            customs: latest.customs,
            startYear: effectiveStartYear,
            gapYears: latestGapYears,
            planName: nextPlanName,
            specializationProgramId: latestSpecId,
            minorProgramId: latest.minor_program_id,
          });
          persistPlan(
            detail.program_id,
            latest.terms,
            nextCustoms,
            effectiveStartYear,
            latestGapYears,
            nextPlanName,
            latest.minor_program_id,
            latestSpecId,
          );
          void loadMinorDetail(latest.minor_program_id);
        }
      } catch {
        if (active) showToast("Could not load saved degree plan");
      } finally {
        if (active) setLoadingProgram(false);
      }
    }

    void hydrateForUser(authUser ?? null).finally(() => {
      if (active) completed = true;
    });

    return () => {
      active = false;
      if (!completed && hydratedUserKeyRef.current === userKey) {
        hydratedUserKeyRef.current = undefined;
      }
    };
  }, [
    authReady,
    authUser,
    applyProgramWithSaved,
    availableCatalogYears,
    catalogMap,
    loadMinorDetail,
    loadProgramDetail,
    loadSpecializationDetail,
    offeringContext,
    offeringsMap,
    showToast,
    supabase,
  ]);

  // Close program and plans dropdowns on outside click
  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(target)
      ) {
        setMenuOpen(false);
      }
      if (
        plansMenuContainerRef.current &&
        !plansMenuContainerRef.current.contains(target)
      ) {
        setPlansMenuOpen(false);
      }
      if (
        planSettingsRef.current &&
        !planSettingsRef.current.contains(target)
      ) {
        setPlanSettingsOpen(false);
      }
      if (
        degreeEditContainerRef.current &&
        !degreeEditContainerRef.current.contains(target)
      ) {
        setEditingPlanDegree(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  // 5-second safety countdown for deleting a saved plan
  useEffect(() => {
    if (!planToDelete || deleteCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setDeleteCountdown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [planToDelete, deleteCountdown]);

  const latestCatalogYear =
    availableCatalogYears[0] ?? startYearToCatalogYear(DEFAULT_START_YEAR);
  const latestStartYear =
    catalogYearToStartYear(latestCatalogYear) ?? DEFAULT_START_YEAR;

  const filteredPrograms = useMemo(
    () =>
      filterAndSortPrograms(bootstrap.programs, latestCatalogYear, programQuery),
    [bootstrap.programs, latestCatalogYear, programQuery],
  );

  const filteredDegreeEditPrograms = useMemo(
    () =>
      filterAndSortPrograms(bootstrap.programs, catalogYear, planDegreeQuery),
    [bootstrap.programs, catalogYear, planDegreeQuery],
  );

  const minorOptions = useMemo(() => {
    const activeCatYear = program?.catalog_year ?? catalogYear;
    return bootstrap.programs
      .filter(
        (p) => p.catalog_year === activeCatYear && p.credential === "Minor",
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [bootstrap.programs, program, catalogYear]);

  const selectProgram = useCallback(
    async (summary: ProgramSummary) => {
      setMenuOpen(false);
      setProgramQuery("");
      await flushPendingSave();

      const isSavedTarget = savedPlansRef.current.some(
        (p) => p.program_id === summary.program_id,
      );
      const targetSummary = isSavedTarget
        ? summary
        : (findProgramInCatalogYear(
            bootstrap.programs,
            summary,
            latestCatalogYear,
          ) ?? summary);
      const previewStartYear = isSavedTarget
        ? undefined
        : (catalogYearToStartYear(targetSummary.catalog_year) ??
          latestStartYear);

      if (targetSummary.program_id !== programRef.current?.program_id) {
        setPreviousPlan(null);
        setResetConfirmOpen(false);
      }

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", targetSummary.program_id);
        window.history.replaceState(null, "", url.toString());
      }

      const cached = programCacheRef.current.get(targetSummary.program_id);
      if (cached) {
        activateProgram(cached, undefined, previewStartYear);
        return;
      }

      setLoadingProgram(true);
      try {
        const res = await fetch(
          `/api/degree-planner/programs/${encodeURIComponent(targetSummary.program_id)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const detail = (await res.json()) as DegreeProgramDetail;
        programCacheRef.current.set(detail.program_id, detail);
        activateProgram(detail, undefined, previewStartYear);
      } catch {
        showToast("Could not load program requirements");
      } finally {
        setLoadingProgram(false);
      }
    },
    [
      activateProgram,
      bootstrap.programs,
      flushPendingSave,
      latestCatalogYear,
      latestStartYear,
      showToast,
    ],
  );

  const selectSavedPlan = useCallback(
    async (plan: DegreePlanRecord) => {
      setPlansMenuOpen(false);
      setMenuOpen(false);
      await flushPendingSave();

      if (plan.program_id !== programRef.current?.program_id) {
        setPreviousPlan(null);
        setResetConfirmOpen(false);
      }

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", plan.program_id);
        window.history.replaceState(null, "", url.toString());
      }

      setLoadingProgram(true);
      try {
        const detail = await loadProgramDetail(plan.program_id);
        const nextCustoms = new Map(plan.customs.map((c) => [c.code, c]));
        const nextStartYear = plan.start_year ?? undefined;
        const nextPlanName = plan.degree_name?.trim() || detail.name;
        const inferredGapYears = inferGapYearsFromTerms(plan.terms);
        applyProgramWithSaved(detail, {
          terms: plan.terms,
          customs: plan.customs,
          startYear: nextStartYear,
          gapYears: inferredGapYears,
          planName: nextPlanName,
          specializationProgramId: plan.specialization_program_id,
          minorProgramId: plan.minor_program_id,
        });
        persistPlan(
          detail.program_id,
          plan.terms,
          nextCustoms,
          nextStartYear,
          inferredGapYears,
          nextPlanName,
          plan.minor_program_id,
          plan.specialization_program_id,
        );
        void loadSpecializationDetail(plan.specialization_program_id);
        void loadMinorDetail(plan.minor_program_id);
      } catch {
        showToast("Could not load saved plan");
      } finally {
        setLoadingProgram(false);
      }
    },
    [
      applyProgramWithSaved,
      flushPendingSave,
      loadMinorDetail,
      loadProgramDetail,
      loadSpecializationDetail,
      showToast,
    ],
  );

  const handleConfirmDeletePlan = useCallback(async () => {
    if (!planToDelete || !user?.email || deleteCountdown > 0 || deletingPlan) {
      return;
    }

    setDeletingPlan(true);
    try {
      if (pendingSaveRef.current?.programId === planToDelete.program_id) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        pendingSaveRef.current = null;
      } else {
        await flushPendingSave();
      }
      await deleteDegreePlan(supabase, user.email, planToDelete.program_id);

      if (typeof window !== "undefined") {
        window.localStorage.removeItem(STORE_PREFIX + planToDelete.program_id);
      }

      setSavedPlans((prev) => {
        const next = prev.filter(
          (p) => p.program_id !== planToDelete.program_id,
        );
        savedPlansRef.current = next;
        return next;
      });

      if (previousPlan?.programId === planToDelete.program_id) {
        setPreviousPlan(null);
      }

      if (programRef.current?.program_id === planToDelete.program_id) {
        setProgram(null);
        specializationRef.current = null;
        setSpecializationProgram(null);
        setMinorProgram(null);
        setSidebarTab("major");
        setProgramQuery("");
        setTerms([]);
        setCustoms(new Map());
        setUnscheduled([]);
        setResetConfirmOpen(false);
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.delete("program");
          window.history.replaceState(null, "", url.toString());
        }
      }

      showToast(
        `Deleted plan: ${planToDelete.degree_name || planToDelete.program_id}`,
      );
      setPlanToDelete(null);
      setDeleteCountdown(0);
    } catch {
      showToast("Could not delete saved plan");
    } finally {
      setDeletingPlan(false);
    }
  }, [
    planToDelete,
    user,
    deleteCountdown,
    deletingPlan,
    flushPendingSave,
    supabase,
    previousPlan,
    showToast,
  ]);

  const baseModel = useMemo(
    () => (program ? buildModel(program) : null),
    [program],
  );

  const model = useMemo(
    () => (effectiveProgram ? buildModel(effectiveProgram) : null),
    [effectiveProgram],
  );

  const specDelta = useMemo(
    () =>
      baseModel && specializationProgram && model
        ? computeSpecializationDelta(baseModel, model, equivMap)
        : null,
    [baseModel, specializationProgram, model, equivMap],
  );

  const specCourseSet = useMemo(
    () => specDelta?.specCourseSet ?? new Set<string>(),
    [specDelta],
  );

  const specializationOptions = useMemo(() => {
    const activeCatYear = program?.catalog_year ?? catalogYear;
    return getSpecializationsForBaseProgramFromYear(
      program,
      bootstrap.programs,
      activeCatYear,
    );
  }, [program, bootstrap.programs, catalogYear]);

  const minorModel = useMemo(
    () => (minorProgram ? buildModel(minorProgram) : null),
    [minorProgram],
  );

  const majorFixedSet = useMemo(() => {
    if (!model) return new Set<string>();
    const raw = new Set<string>(model.required.map((r) => r.code));
    for (const g of model.chooseGroups) {
      for (const c of g.options) raw.add(c);
    }
    return expandWithEquivalents(raw, equivMap);
  }, [model, equivMap]);

  const minorCourseSet = useMemo(() => {
    if (!minorModel) return new Set<string>();
    const raw = new Set<string>(minorModel.required.map((r) => r.code));
    for (const g of minorModel.chooseGroups) {
      for (const c of g.options) raw.add(c);
    }
    return expandWithEquivalents(raw, equivMap);
  }, [minorModel, equivMap]);

  const totalTarget = useMemo(() => {
    if (!effectiveProgram || !model) return 0;
    return (
      effectiveProgram.total_credit_hours ||
      model.required.reduce(
        (sum, r) => sum + creditsOf(r.code, catalogMap, customs),
        0,
      ) + model.buckets.reduce((sum, b) => sum + b.credits, 0)
    );
  }, [effectiveProgram, model, catalogMap, customs]);

  const creditBreakdown = useMemo(() => {
    const earned = earnedCodes(terms, customs);
    const transferSet = transferCodes(customs);
    let planned = 0;
    let transfer = 0;
    for (const code of earned) {
      const cr = creditsOf(code, catalogMap, customs);
      if (transferSet.has(code)) transfer += cr;
      else planned += cr;
    }
    return {
      planned,
      transfer,
      total: planned + transfer,
    };
  }, [terms, catalogMap, customs]);

  const totalPlacedCredits = creditBreakdown.total;

  const commitPlan = useCallback(
    (
      nextTerms: PlannerTerm[],
      nextCustoms: Map<string, CustomCourse>,
      nextStartYear = startYear,
      nextGapYears = gapYears,
      nextPlanName = planName,
      nextMinorProgramId: string | null | undefined = minorRef.current
        ?.program_id ?? null,
      nextSpecializationProgramId: string | null | undefined = specializationRef
        .current?.program_id ?? null,
    ) => {
      const cleanedTerms = nextTerms.map((t) => ({
        ...t,
        slots: normalizeTermSlots(t.slots),
      }));
      const normalizedTerms = normalizeEquivalentCodesForTerms(
        cleanedTerms,
        nextStartYear,
        offeringsMap,
        nextCustoms,
        equivMap,
        offeringContext,
        catalogMap,
      );
      setTerms(normalizedTerms);
      setCustoms(nextCustoms);
      setStartYear(nextStartYear);
      setGapYears(nextGapYears);
      if (!program) return;

      // Only persist changes for programs explicitly added as a saved plan via +
      const isSaved = savedPlansRef.current.some(
        (p) => p.program_id === program.program_id,
      );
      if (!isSaved) return;

      const effectiveName = nextPlanName.trim() || program.name;
      persistPlan(
        program.program_id,
        normalizedTerms,
        nextCustoms,
        nextStartYear,
        nextGapYears,
        effectiveName,
        nextMinorProgramId,
        nextSpecializationProgramId,
      );

      if (user?.email) {
        pendingSaveRef.current = {
          userId: user.id,
          userEmail: user.email,
          degreeName: effectiveName,
          startYear: nextStartYear,
          catalogYear: program.catalog_year,
          programId: program.program_id,
          specializationProgramId: nextSpecializationProgramId,
          minorProgramId: nextMinorProgramId,
          terms: normalizedTerms,
          customs: [...nextCustoms.values()],
        };
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = setTimeout(() => {
          void flushPendingSave();
        }, 800);
      }
    },
    [
      program,
      flushPendingSave,
      user,
      startYear,
      gapYears,
      planName,
      offeringsMap,
      equivMap,
      offeringContext,
      catalogMap,
    ],
  );

  const handleSelectSpecialization = useCallback(
    async (summary: ProgramSummary) => {
      const currentProg = programRef.current;
      setLoadingSpecialization(true);
      try {
        if (currentProg && summary.catalog_year !== currentProg.catalog_year) {
          const match = findProgramInCatalogYear(
            bootstrap.programs,
            currentProg,
            summary.catalog_year,
          );
          const [specDetail, nextBaseDetail] = await Promise.all([
            loadProgramDetail(summary.program_id),
            match ? loadProgramDetail(match.program_id) : Promise.resolve(null),
          ]);

          if (nextBaseDetail) {
            await flushPendingSave();

            const cleanedTerms = terms.map((t) => ({
              ...t,
              slots: normalizeTermSlots(t.slots),
            }));
            const carriedCustoms = new Map(customs);
            const normalizedTerms = normalizeEquivalentCodesForTerms(
              cleanedTerms,
              startYear,
              offeringsMap,
              carriedCustoms,
              equivMap,
              offeringContext,
              catalogMap,
            );
            const carriedGapYears = [...gapYears];

            const prevModel = buildModel(specializationRef.current ?? currentProg);
            const nextModel = buildModel(specDetail);
            const prevFixed = new Set(prevModel.required.map((r) => r.code));
            for (const g of prevModel.chooseGroups) {
              for (const c of g.options) prevFixed.add(c);
            }
            const nextFixed = new Set(nextModel.required.map((r) => r.code));
            for (const g of nextModel.chooseGroups) {
              for (const c of g.options) nextFixed.add(c);
            }

            const nextMismatches = new Map<string, string>();
            for (const code of placedCodes(normalizedTerms)) {
              if (carriedCustoms.has(code)) continue;
              if (findEquivalentInSet(code, nextFixed, equivMap)) continue;
              if (prevFixed.has(code) || planMismatches.has(code)) {
                nextMismatches.set(
                  code,
                  `Not required in ${specDetail.catalog_year} plan (from ${currentProg.catalog_year})`,
                );
              }
            }

            const currentMinor = minorRef.current;
            let nextMinorId: string | null = null;
            if (currentMinor) {
              const matchedMinor = findProgramInCatalogYear(
                bootstrap.programs,
                currentMinor,
                nextBaseDetail.catalog_year,
              );
              if (matchedMinor) {
                nextMinorId = matchedMinor.program_id;
                void loadMinorDetail(matchedMinor.program_id);
              } else {
                minorRef.current = null;
                setMinorProgram(null);
              }
            }

            if (typeof window !== "undefined") {
              const url = new URL(window.location.href);
              url.searchParams.set("program", nextBaseDetail.program_id);
              window.history.replaceState(null, "", url.toString());
            }

            const nextPlanName =
              planName && planName !== currentProg.name
                ? planName
                : nextBaseDetail.name;

            programRef.current = nextBaseDetail;
            specializationRef.current = specDetail;
            setProgram(nextBaseDetail);
            setCatalogYear(nextBaseDetail.catalog_year);
            setCatalogManuallySet(
              nextBaseDetail.catalog_year !==
                resolveCatalogYearForStartYear(
                  startYear,
                  availableCatalogYears,
                ),
            );
            setSpecializationProgram(specDetail);
            setSidebarTab("spec");
            setPlanMismatches(nextMismatches);
            setTerms(normalizedTerms);
            setCustoms(carriedCustoms);
            setGapYears(carriedGapYears);
            setPreviousPlan(null);
            setResetConfirmOpen(false);
            setPlanName(nextPlanName);
            setEditingPlanName(false);

            const isTargetSaved = savedPlansRef.current.some(
              (p) => p.program_id === nextBaseDetail.program_id,
            );
            const specLabel = getSpecializationShortName(specDetail);
            if (isTargetSaved) {
              const effectiveName = nextPlanName.trim() || nextBaseDetail.name;
              persistPlan(
                nextBaseDetail.program_id,
                normalizedTerms,
                carriedCustoms,
                startYear,
                carriedGapYears,
                effectiveName,
                nextMinorId,
                specDetail.program_id,
              );
              if (user?.email) {
                pendingSaveRef.current = {
                  userId: user.id,
                  userEmail: user.email,
                  degreeName: effectiveName,
                  startYear,
                  catalogYear: nextBaseDetail.catalog_year,
                  programId: nextBaseDetail.program_id,
                  specializationProgramId: specDetail.program_id,
                  minorProgramId: nextMinorId,
                  terms: normalizedTerms,
                  customs: [...carriedCustoms.values()],
                };
                if (saveTimerRef.current) {
                  clearTimeout(saveTimerRef.current);
                }
                saveTimerRef.current = setTimeout(() => {
                  void flushPendingSave();
                }, 800);
              }
              showToast(
                `Switched to ${nextBaseDetail.catalog_year} plan with ${specLabel}`,
              );
            } else {
              showToast(
                `Previewing ${nextBaseDetail.catalog_year} plan with ${specLabel} — click + Add to Plans to save`,
              );
            }
            return;
          }

          specializationRef.current = specDetail;
          setSpecializationProgram(specDetail);
          setSidebarTab("spec");
          commitPlan(
            terms,
            customs,
            startYear,
            gapYears,
            planName,
            minorRef.current?.program_id ?? null,
            specDetail.program_id,
          );
          showToast(
            `Attached specialization: ${getSpecializationShortName(specDetail)}`,
          );
          return;
        }

        const detail = await loadProgramDetail(summary.program_id);
        specializationRef.current = detail;
        setSpecializationProgram(detail);
        setSidebarTab("spec");
        commitPlan(
          terms,
          customs,
          startYear,
          gapYears,
          planName,
          minorRef.current?.program_id ?? null,
          detail.program_id,
        );
        showToast(
          `Attached specialization: ${getSpecializationShortName(detail)}`,
        );
      } catch {
        showToast("Could not load specialization requirements");
      } finally {
        setLoadingSpecialization(false);
      }
    },
    [
      availableCatalogYears,
      bootstrap.programs,
      catalogMap,
      commitPlan,
      customs,
      equivMap,
      flushPendingSave,
      gapYears,
      loadMinorDetail,
      loadProgramDetail,
      offeringContext,
      offeringsMap,
      planMismatches,
      planName,
      showToast,
      startYear,
      terms,
      user,
    ],
  );

  const handleRemoveSpecialization = useCallback(() => {
    specializationRef.current = null;
    setSpecializationProgram(null);
    commitPlan(
      terms,
      customs,
      startYear,
      gapYears,
      planName,
      minorRef.current?.program_id ?? null,
      null,
    );
    showToast("Removed specialization from plan");
  }, [commitPlan, terms, customs, startYear, gapYears, planName, showToast]);

  const handleSelectMinor = useCallback(
    async (summary: ProgramSummary) => {
      setLoadingMinor(true);
      try {
        const detail = await loadProgramDetail(summary.program_id);
        minorRef.current = detail;
        setMinorProgram(detail);
        setSidebarTab("minor");
        commitPlan(terms, customs, startYear, gapYears, planName, detail.program_id);
        showToast(`Attached minor: ${detail.name}`);
      } catch {
        showToast("Could not load minor requirements");
      } finally {
        setLoadingMinor(false);
      }
    },
    [
      loadProgramDetail,
      commitPlan,
      terms,
      customs,
      startYear,
      gapYears,
      planName,
      showToast,
    ],
  );

  const handleRemoveMinor = useCallback(() => {
    minorRef.current = null;
    setMinorProgram(null);
    commitPlan(terms, customs, startYear, gapYears, planName, null);
    showToast("Removed minor from plan");
  }, [commitPlan, terms, customs, startYear, gapYears, planName, showToast]);

  const handleRenamePlan = useCallback(
    (rawName: string) => {
      if (!program || !isCurrentProgramSaved) {
        setEditingPlanName(false);
        return;
      }
      const nextName = rawName.trim() || program.name;
      setPlanName(nextName);
      setEditingPlanName(false);
      commitPlan(terms, customs, startYear, gapYears, nextName);
      showToast(`Renamed plan to "${nextName}"`);
    },
    [
      program,
      isCurrentProgramSaved,
      commitPlan,
      terms,
      customs,
      startYear,
      gapYears,
      showToast,
    ],
  );

  const handleChangePlanDegree = useCallback(
    async (target: ProgramSummary) => {
      const currentProg = programRef.current;
      if (!currentProg || !isCurrentProgramSaved || changingPlanDegree) return;
      if (target.program_id === currentProg.program_id) {
        setEditingPlanDegree(false);
        setPlanDegreeQuery("");
        return;
      }
      if (
        savedPlansRef.current.some((p) => p.program_id === target.program_id)
      ) {
        showToast("That degree is already saved as another plan");
        return;
      }

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;

      setChangingPlanDegree(true);
      setLoadingProgram(true);
      try {
        const detail = await loadProgramDetail(target.program_id);
        const carriedTerms = terms.map((t) => ({
          ...t,
          slots: normalizeTermSlots(t.slots),
        }));
        const carriedCustoms = new Map(customs);
        const carriedGapYears = [...gapYears];

        let carriedSpecDetail: DegreeProgramDetail | null = null;
        const isMatchingBaseDegree =
          currentProg.credential === "Specialization" &&
          detail.credential !== "Minor" &&
          detail.credential !== "Specialization" &&
          normalizeProgramBaseName(getBaseDegreeDisplayName(currentProg)) ===
            normalizeProgramBaseName(detail.name);
        if (isMatchingBaseDegree) {
          programCacheRef.current.set(currentProg.program_id, currentProg);
          if (detail.catalog_year === currentProg.catalog_year) {
            carriedSpecDetail = currentProg;
          } else {
            const currentShort = normalizeProgramBaseName(
              getSpecializationShortName(currentProg),
            );
            const matchingSpec = getSpecializationsForBaseProgram(
              detail,
              bootstrap.programs,
              detail.catalog_year,
            ).find(
              (s) =>
                normalizeProgramBaseName(getSpecializationShortName(s)) ===
                currentShort,
            );
            if (matchingSpec) {
              try {
                carriedSpecDetail = await loadProgramDetail(
                  matchingSpec.program_id,
                );
              } catch {
                carriedSpecDetail = currentProg;
              }
            } else {
              carriedSpecDetail = currentProg;
            }
          }
        }
        const carriedSpecId = carriedSpecDetail?.program_id ?? null;

        const prevModel = buildModel(specializationRef.current ?? currentProg);
        const nextModel = buildModel(carriedSpecDetail ?? detail);
        const prevFixed = new Set(prevModel.required.map((r) => r.code));
        for (const g of prevModel.chooseGroups) {
          for (const c of g.options) prevFixed.add(c);
        }
        const nextFixed = new Set(nextModel.required.map((r) => r.code));
        for (const g of nextModel.chooseGroups) {
          for (const c of g.options) nextFixed.add(c);
        }

        const nextMismatches = new Map<string, string>();
        for (const code of placedCodes(carriedTerms)) {
          if (carriedCustoms.has(code)) continue;
          if (findEquivalentInSet(code, nextFixed, equivMap)) continue;
          if (prevFixed.has(code) || planMismatches.has(code)) {
            nextMismatches.set(
              code,
              `Not required in ${detail.name}`,
            );
          }
        }

        const hasCustomName = Boolean(
          planName &&
            planName.trim().toLowerCase() !==
              currentProg.name.trim().toLowerCase(),
        );
        const nextPlanName = hasCustomName ? planName : detail.name;
        const activeMinorId = minorRef.current?.program_id ?? null;

        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.set("program", detail.program_id);
          window.history.replaceState(null, "", url.toString());
          window.localStorage.removeItem(STORE_PREFIX + currentProg.program_id);
        }

        persistPlan(
          detail.program_id,
          carriedTerms,
          carriedCustoms,
          startYear,
          carriedGapYears,
          nextPlanName,
          activeMinorId,
          carriedSpecId,
        );

        if (user?.email) {
          const savedRecord = await updateDegreePlanProgram(supabase, {
            userId: user.id,
            userEmail: user.email,
            previousProgramId: currentProg.program_id,
            newProgramId: detail.program_id,
            degreeName: nextPlanName,
            startYear,
            catalogYear: detail.catalog_year,
            specializationProgramId: carriedSpecId,
            minorProgramId: activeMinorId,
            terms: carriedTerms,
            customs: [...carriedCustoms.values()],
          });
          setSavedPlans((prev) => {
            const exists = prev.some(
              (p) => p.program_id === currentProg.program_id,
            );
            const next = exists
              ? prev.map((p) =>
                  p.program_id === currentProg.program_id ? savedRecord : p,
                )
              : [savedRecord, ...prev];
            savedPlansRef.current = next;
            return next;
          });
        }

        setPreviousPlan(null);
        setResetConfirmOpen(false);
        setProgram(detail);
        specializationRef.current = carriedSpecDetail;
        setSpecializationProgram(carriedSpecDetail);
        setSidebarTab((prev) =>
          !carriedSpecDetail && prev === "spec" ? "major" : prev,
        );
        setCatalogYear(detail.catalog_year);
        setPlanName(nextPlanName);
        setPlanMismatches(nextMismatches);
        setEditingPlanName(false);
        setEditingPlanDegree(false);
        setPlanDegreeQuery("");

        const mismatchCount = nextMismatches.size;
        showToast(
          carriedSpecDetail
            ? `Updated to ${detail.name} (${getSpecializationShortName(carriedSpecDetail)} specialization)`
            : mismatchCount > 0
              ? `Updated plan degree to ${detail.name} (${mismatchCount} ${mismatchCount === 1 ? "course" : "courses"} flagged)`
              : `Updated plan degree to ${detail.name}`,
        );
      } catch {
        showToast("Could not change degree for this plan");
      } finally {
        setChangingPlanDegree(false);
        setLoadingProgram(false);
      }
    },
    [
      bootstrap.programs,
      changingPlanDegree,
      customs,
      equivMap,
      gapYears,
      isCurrentProgramSaved,
      loadProgramDetail,
      planMismatches,
      planName,
      showToast,
      startYear,
      supabase,
      terms,
      user,
    ],
  );

  const handleConfirmLegacySpecUpgrade = useCallback(async () => {
    const currentProg = programRef.current;
    if (!currentProg || !legacySpecializationBase || upgradingLegacySpec) {
      return;
    }

    if (
      savedPlansRef.current.some(
        (p) => p.program_id === legacySpecializationBase.program_id,
      )
    ) {
      showToast(
        `You already have a saved "${conflictingLegacyBasePlan?.degree_name || legacySpecializationBase.name}" plan. Delete it first to create the updated plan.`,
      );
      return;
    }

    if (user?.email && savedPlansRef.current.length >= MAX_DEGREE_PLANS) {
      showToast(MAX_DEGREE_PLANS_MESSAGE);
      return;
    }

    setUpgradingLegacySpec(true);
    setLoadingProgram(true);
    try {
      await flushPendingSave();

      const baseDetail = await loadProgramDetail(
        legacySpecializationBase.program_id,
      );
      const carriedTerms = terms.map((t) => ({
        ...t,
        slots: normalizeTermSlots(t.slots),
      }));
      const carriedCustoms = new Map(customs);
      const carriedGapYears = [...gapYears];
      const activeMinorId = minorRef.current?.program_id ?? null;
      const specProgramId = currentProg.program_id;
      programCacheRef.current.set(specProgramId, currentProg);

      const nextPlanName = planName.trim() || currentProg.name;

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", baseDetail.program_id);
        window.history.replaceState(null, "", url.toString());
      }

      persistPlan(
        baseDetail.program_id,
        carriedTerms,
        carriedCustoms,
        startYear,
        carriedGapYears,
        nextPlanName,
        activeMinorId,
        specProgramId,
      );

      if (user?.email) {
        const savedRecord = await upsertDegreePlan(supabase, {
          userId: user.id,
          userEmail: user.email,
          degreeName: nextPlanName,
          startYear,
          catalogYear: baseDetail.catalog_year,
          programId: baseDetail.program_id,
          specializationProgramId: specProgramId,
          minorProgramId: activeMinorId,
          terms: carriedTerms,
          customs: [...carriedCustoms.values()],
        });
        setSavedPlans((prev) => {
          const next = [
            savedRecord,
            ...prev.filter((p) => p.program_id !== savedRecord.program_id),
          ];
          savedPlansRef.current = next;
          return next;
        });

        void (async () => {
          try {
            await supabase
              .from("profiles")
              .update({
                degree_program_id: baseDetail.program_id,
                specialization_program_id: specProgramId,
                has_specialization: true,
              })
              .eq("id", user.id)
              .eq("degree_program_id", currentProg.program_id);
          } catch {
            // Non-fatal background profile sync
          }
        })();
      }

      setPreviousPlan(null);
      setResetConfirmOpen(false);
      setProgram(baseDetail);
      specializationRef.current = currentProg;
      setSpecializationProgram(currentProg);
      setCatalogYear(baseDetail.catalog_year);
      setPlanName(nextPlanName);
      setPlanMismatches(new Map());
      setLegacySpecConfirmOpen(false);
      showToast(
        `Created "${nextPlanName}" with ${baseDetail.name} (${getSpecializationShortName(currentProg)} specialization)`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not create updated plan",
      );
    } finally {
      setUpgradingLegacySpec(false);
      setLoadingProgram(false);
    }
  }, [
    conflictingLegacyBasePlan,
    customs,
    flushPendingSave,
    gapYears,
    legacySpecializationBase,
    loadProgramDetail,
    planName,
    showToast,
    startYear,
    supabase,
    terms,
    upgradingLegacySpec,
    user,
  ]);

  const openAddPlanModal = useCallback(() => {
    setPlansMenuOpen(false);
    setMenuOpen(false);
    setCarryPreviewOnAdd(false);
    const defaultStart = program ? startYear : profileDefaultStartYear;
    const defaultCatalog = resolveCatalogYearForStartYear(
      defaultStart,
      availableCatalogYears,
    );
    setNewPlanQuery("");
    setNewPlanProgram(null);
    setNewPlanName("");
    setNewPlanSpecializationId("");
    setNewPlanMinorId("");
    setNewPlanStartYear(defaultStart);
    setNewPlanCatalogYear(defaultCatalog);
    setNewPlanCatalogManuallySet(false);
    setAddPlanModalOpen(true);
  }, [program, startYear, profileDefaultStartYear, availableCatalogYears]);

  const openSavePreviewAsPlanModal = useCallback(() => {
    if (!program) return;
    setPlansMenuOpen(false);
    setMenuOpen(false);
    setCarryPreviewOnAdd(true);
    const baseDisplay = getBaseDegreeDisplayName(program);
    const matchingSummary =
      filterBaseDegreePrograms(bootstrap.programs).find(
        (p) => p.program_id === program.program_id,
      ) ?? {
        program_id: program.program_id,
        catalog_year: program.catalog_year,
        name: baseDisplay,
        credential:
          program.credential === "Specialization" ? "Major" : program.credential,
        degree: program.degree,
        degree_abbrev: program.degree_abbrev,
        faculty: program.faculty,
        total_credit_hours: program.total_credit_hours,
        honours: program.honours,
      };
    const nextCatalog = program.catalog_year || catalogYear;
    const matchedDefault = resolveCatalogYearForStartYear(
      startYear,
      availableCatalogYears,
    );
    setNewPlanQuery(baseDisplay);
    setNewPlanProgram(matchingSummary);
    setNewPlanName(baseDisplay);
    setNewPlanSpecializationId(specializationProgram?.program_id ?? "");
    setNewPlanMinorId(minorProgram?.program_id ?? "");
    setNewPlanStartYear(startYear);
    setNewPlanCatalogYear(nextCatalog);
    setNewPlanCatalogManuallySet(nextCatalog !== matchedDefault);
    setAddPlanModalOpen(true);
  }, [
    program,
    specializationProgram,
    minorProgram,
    bootstrap.programs,
    startYear,
    catalogYear,
    availableCatalogYears,
  ]);

  const handleExitPreview = useCallback(async () => {
    if (exitingPreview || savedPlans.length === 0) return;
    const targetId =
      lastSavedProgramIdRef.current &&
      savedPlans.some((p) => p.program_id === lastSavedProgramIdRef.current)
        ? lastSavedProgramIdRef.current
        : savedPlans[0]?.program_id;
    if (!targetId) return;

    setExitingPreview(true);
    try {
      const detail = await loadProgramDetail(targetId);
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", detail.program_id);
        window.history.replaceState(null, "", url.toString());
      }
      await activateProgram(detail);
      const savedRecord = savedPlans.find(
        (p) => p.program_id === detail.program_id,
      );
      showToast(`Returned to "${savedRecord?.degree_name || detail.name}"`);
    } catch {
      showToast("Could not return to your saved plan");
    } finally {
      setExitingPreview(false);
    }
  }, [exitingPreview, savedPlans, loadProgramDetail, activateProgram, showToast]);

  const modalMinorOptions = useMemo(() => {
    return bootstrap.programs
      .filter(
        (p) => p.catalog_year === newPlanCatalogYear && p.credential === "Minor",
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [bootstrap.programs, newPlanCatalogYear]);

  const modalSpecializationOptions = useMemo(
    () =>
      getSpecializationsForBaseProgram(
        newPlanProgram,
        bootstrap.programs,
        newPlanCatalogYear,
      ),
    [newPlanProgram, bootstrap.programs, newPlanCatalogYear],
  );

  const filteredNewPlanPrograms = useMemo(
    () =>
      filterAndSortPrograms(
        bootstrap.programs,
        newPlanCatalogYear,
        newPlanQuery,
      ),
    [bootstrap.programs, newPlanQuery, newPlanCatalogYear],
  );

  const handleCreateNewPlan = useCallback(async () => {
    if (!newPlanProgram || creatingPlan) return;
    setCreatingPlan(true);
    try {
      const targetCatalogYear = newPlanCatalogYear;
      const keepExactPreviewCatalog =
        carryPreviewOnAdd &&
        programRef.current?.program_id === newPlanProgram.program_id &&
        newPlanCatalogYear === catalogYear;
      const resolvedProgram = keepExactPreviewCatalog
        ? newPlanProgram
        : (findProgramInCatalogYear(
            bootstrap.programs,
            newPlanProgram,
            targetCatalogYear,
          ) ?? newPlanProgram);
      const detail = await loadProgramDetail(resolvedProgram.program_id);
      const effectiveName = newPlanName.trim() || detail.name;
      const existingSaved = savedPlans.find(
        (p) => p.program_id === detail.program_id,
      );
      if (!existingSaved && savedPlans.length >= MAX_DEGREE_PLANS) {
        showToast(MAX_DEGREE_PLANS_MESSAGE);
        return;
      }
      const shouldUsePreview =
        carryPreviewOnAdd &&
        !existingSaved &&
        programRef.current?.program_id === detail.program_id &&
        terms.length > 0;
      const nextCustoms = existingSaved
        ? new Map(existingSaved.customs.map((c) => [c.code, c]))
        : shouldUsePreview
          ? new Map(customs)
          : new Map<string, CustomCourse>();
      const nextGapYears = shouldUsePreview ? [...gapYears] : [];
      const nextSpecializationId = existingSaved
        ? existingSaved.specialization_program_id
        : newPlanSpecializationId || null;
      const nextMinorId = existingSaved
        ? existingSaved.minor_program_id
        : newPlanMinorId || null;

      let loadedSpecForPlan: DegreeProgramDetail | null = null;
      if (nextSpecializationId) {
        loadedSpecForPlan = await loadSpecializationDetail(nextSpecializationId);
      } else {
        specializationRef.current = null;
        setSpecializationProgram(null);
      }

      let nextTerms: PlannerTerm[];
      if (existingSaved && existingSaved.terms.length > 0) {
        nextTerms = existingSaved.terms.map((t) => ({
          ...t,
          slots: normalizeTermSlots(t.slots),
        }));
      } else if (shouldUsePreview) {
        nextTerms = terms.map((t) => ({
          ...t,
          slots: normalizeTermSlots(t.slots),
        }));
      } else {
        const built = buildDefaultPlan(
          loadedSpecForPlan ?? detail,
          catalogMap,
          offeringsMap,
          nextCustoms,
          { startYear: newPlanStartYear, gapYears: [], context: offeringContext },
        );
        nextTerms = built.terms;
        setUnscheduled(built.unscheduled);
      }

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", detail.program_id);
        window.history.replaceState(null, "", url.toString());
      }

      setPreviousPlan(null);
      setResetConfirmOpen(false);
      setPlanMismatches(new Map());
      setProgram(detail);
      setProgramQuery("");
      setPlanName(effectiveName);
      setEditingPlanName(false);
      setStartYear(newPlanStartYear);
      setCatalogYear(detail.catalog_year);
      setCatalogManuallySet(newPlanCatalogManuallySet);
      setGapYears(nextGapYears);
      setCustoms(nextCustoms);
      setTerms(nextTerms);
      setCarryPreviewOnAdd(false);
      if (nextMinorId !== (minorRef.current?.program_id ?? null)) {
        void loadMinorDetail(nextMinorId);
        if (!nextMinorId) setSidebarTab("major");
      }

      persistPlan(
        detail.program_id,
        nextTerms,
        nextCustoms,
        newPlanStartYear,
        nextGapYears,
        effectiveName,
        nextMinorId,
        nextSpecializationId,
      );

      if (user?.email) {
        try {
          const savedRecord = await upsertDegreePlan(supabase, {
            userId: user.id,
            userEmail: user.email,
            degreeName: effectiveName,
            startYear: newPlanStartYear,
            catalogYear: detail.catalog_year,
            programId: detail.program_id,
            specializationProgramId: nextSpecializationId,
            minorProgramId: nextMinorId,
            terms: nextTerms,
            customs: [...nextCustoms.values()],
          });
          setSavedPlans((prev) => {
            const next = [
              savedRecord,
              ...prev.filter((p) => p.program_id !== savedRecord.program_id),
            ];
            savedPlansRef.current = next;
            return next;
          });
        } catch (err) {
          showToast(
            err instanceof Error
              ? err.message
              : "Could not save plan to your account",
          );
        }
      }

      setAddPlanModalOpen(false);
      showToast(`Saved plan "${effectiveName}"`);
    } catch {
      showToast("Could not create plan");
    } finally {
      setCreatingPlan(false);
    }
  }, [
    bootstrap.programs,
    newPlanProgram,
    creatingPlan,
    loadProgramDetail,
    loadMinorDetail,
    loadSpecializationDetail,
    newPlanName,
    newPlanSpecializationId,
    newPlanMinorId,
    savedPlans,
    carryPreviewOnAdd,
    terms,
    customs,
    gapYears,
    catalogMap,
    offeringsMap,
    newPlanStartYear,
    newPlanCatalogYear,
    newPlanCatalogManuallySet,
    catalogYear,
    offeringContext,
    user,
    supabase,
    showToast,
  ]);

  const placeCourse = useCallback(
    (
      termIndex: number,
      slotIndex: number,
      code: string,
      customMapOverride?: Map<string, CustomCourse>,
      options?: { keepOpen?: boolean },
    ) => {
      const nextCustoms = customMapOverride ?? customs;
      const nextTerms = terms.map((t) => ({ ...t, slots: t.slots.slice() }));
      const targetTerm = nextTerms[termIndex];
      if (!targetTerm) return;

      const targetCalYear = termCalendarYear(
        startYear,
        targetTerm.year,
        targetTerm.season,
      );
      const resolvedCode = resolveCourseCodeForTerm(
        code,
        targetTerm.season,
        targetCalYear,
        offeringsMap,
        nextCustoms,
        equivMap,
        offeringContext,
        catalogMap,
      );

      if (slotIndex >= MAX_SLOTS_PER_TERM) {
        showToast(`Maximum of ${MAX_SLOTS_PER_TERM} courses per term`);
        if (!options?.keepOpen) setPicker(null);
        return;
      }

      while (targetTerm.slots.length <= slotIndex) {
        targetTerm.slots.push(null);
      }

      let existingTermIdx = placedTermIndex(nextTerms, code);
      let existingCode = code;
      if (existingTermIdx < 0 && resolvedCode !== code) {
        existingTermIdx = placedTermIndex(nextTerms, resolvedCode);
        existingCode = resolvedCode;
      }
      if (existingTermIdx >= 0) {
        const oldTerm = nextTerms[existingTermIdx];
        const oldSlotIdx = oldTerm.slots.indexOf(existingCode);
        if (
          existingTermIdx === termIndex &&
          oldSlotIdx === slotIndex &&
          existingCode === resolvedCode
        ) {
          if (!options?.keepOpen) setPicker(null);
          return;
        }
        const displaced = targetTerm.slots[slotIndex] ?? null;
        oldTerm.slots[oldSlotIdx] = displaced;
      }

      targetTerm.slots[slotIndex] = resolvedCode;
      commitPlan(nextTerms, nextCustoms);
      if (resolvedCode !== code) {
        showToast(
          `Updated ${code} → ${resolvedCode} for ${targetTerm.season} ${targetCalYear}`,
        );
      }
      if (!options?.keepOpen) setPicker(null);
    },
    [
      terms,
      customs,
      commitPlan,
      showToast,
      startYear,
      offeringsMap,
      offeringContext,
      equivMap,
      catalogMap,
    ],
  );

  const clearSlot = useCallback(
    (termIndex: number, slotIndex: number) => {
      const removedCode = terms[termIndex]?.slots[slotIndex] ?? null;
      const nextTerms = terms.map((t, i) =>
        i === termIndex
          ? {
              ...t,
              slots: t.slots.map((c, j) => (j === slotIndex ? null : c)),
            }
          : t,
      );
      if (removedCode) {
        setPlanMismatches((prev) => {
          if (!prev.has(removedCode)) return prev;
          const next = new Map(prev);
          next.delete(removedCode);
          return next;
        });
      }
      commitPlan(nextTerms, customs);
    },
    [terms, customs, commitPlan],
  );

  const requestClearSlot = useCallback(
    (
      termIndex: number,
      slotIndex: number,
      options?: { closeDetailsModal?: boolean },
    ) => {
      const code = terms[termIndex]?.slots[slotIndex] ?? null;
      if (!code) return;

      const beforeSet = earnedCodes(terms, customs);
      const afterSet = new Set<string>(transferCodes(customs));
      terms.forEach((t, i) => {
        t.slots.forEach((c, j) => {
          if (c && !(i === termIndex && j === slotIndex)) {
            afterSet.add(c);
          }
        });
      });

      const requiredFor: string[] = [];
      const specReqSet = new Set(
        specDelta?.addedRequired.map((r) => r.code) ?? [],
      );
      if (
        model?.required.some(
          (r) =>
            !specReqSet.has(r.code) &&
            Boolean(findEquivalentInSet(r.code, beforeSet, equivMap)) &&
            !findEquivalentInSet(r.code, afterSet, equivMap),
        )
      ) {
        requiredFor.push(
          program?.name ? `${program.name} (major)` : "your major",
        );
      }
      if (
        specDelta?.addedRequired.some(
          (r) =>
            Boolean(findEquivalentInSet(r.code, beforeSet, equivMap)) &&
            !findEquivalentInSet(r.code, afterSet, equivMap),
        )
      ) {
        requiredFor.push(
          specializationProgram
            ? `${getSpecializationShortName(specializationProgram)} (specialization)`
            : "your specialization",
        );
      }
      if (
        minorModel?.required.some(
          (r) =>
            Boolean(findEquivalentInSet(r.code, beforeSet, equivMap)) &&
            !findEquivalentInSet(r.code, afterSet, equivMap),
        )
      ) {
        requiredFor.push(
          minorProgram?.name ? `${minorProgram.name} (minor)` : "your minor",
        );
      }

      if (requiredFor.length > 0) {
        setPendingRemoveCourse({
          termIndex,
          slotIndex,
          code,
          requiredFor,
          closeDetailsModal: options?.closeDetailsModal,
        });
        return;
      }

      clearSlot(termIndex, slotIndex);
      if (options?.closeDetailsModal) setSelectedCourse(null);
    },
    [
      terms,
      customs,
      model,
      minorModel,
      specDelta,
      program,
      specializationProgram,
      minorProgram,
      equivMap,
      clearSlot,
    ],
  );

  const handleConfirmRemoveCourse = useCallback(() => {
    if (!pendingRemoveCourse) return;
    if (
      terms[pendingRemoveCourse.termIndex]?.slots[
        pendingRemoveCourse.slotIndex
      ] === pendingRemoveCourse.code
    ) {
      clearSlot(
        pendingRemoveCourse.termIndex,
        pendingRemoveCourse.slotIndex,
      );
    }
    if (pendingRemoveCourse.closeDetailsModal) {
      setSelectedCourse(null);
    }
    setPendingRemoveCourse(null);
  }, [pendingRemoveCourse, terms, clearSlot]);

  const addSummer = useCallback(
    (year: number) => {
      const nextTerms = terms.slice();
      let lastIdx = -1;
      nextTerms.forEach((t, i) => {
        if (t.year === year) lastIdx = i;
      });
      const slots: (string | null)[] = Array.from(
        { length: SLOTS_PER_TERM },
        () => null,
      );
      const summer: PlannerTerm = {
        label: "Summer",
        season: "Summer",
        year,
        summer: true,
        slots,
      };
      nextTerms.splice(lastIdx + 1, 0, summer);
      commitPlan(nextTerms, customs);
      showToast(`Added a summer term to Year ${year}`);
    },
    [terms, customs, commitPlan, showToast],
  );

  const removeTerm = useCallback(
    (termIndex: number) => {
      const nextTerms = terms.filter((_, i) => i !== termIndex);
      commitPlan(nextTerms, customs);
    },
    [terms, customs, commitPlan],
  );

  const handleReset = useCallback(() => {
    if (!program) return;
    setResetConfirmOpen(false);
    setPreviousPlan({
      programId: program.program_id,
      terms: terms.map((t) => ({ ...t, slots: [...t.slots] })),
      customs: [...customs.values()],
    });
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORE_PREFIX + program.program_id);
    }
    const emptyCustoms = new Map<string, CustomCourse>();
    const built = buildDefaultPlan(
      effectiveProgram ?? program,
      catalogMap,
      offeringsMap,
      emptyCustoms,
      { startYear, gapYears, context: offeringContext },
    );
    setCustoms(emptyCustoms);
    setTerms(built.terms);
    setUnscheduled(built.unscheduled);
    setPlanMismatches(new Map());
    showToast(`Plan reset for ${startYear}–${startYear + 1}+`);
  }, [
    effectiveProgram,
    program,
    terms,
    customs,
    catalogMap,
    offeringsMap,
    startYear,
    gapYears,
    offeringContext,
    showToast,
  ]);

  const switchToCatalogYear = useCallback(
    async (
      nextCatalogYear: string,
      options?: { startYearOverride?: number; reason?: "start" | "manual" },
    ) => {
      const currentProg = programRef.current;
      const effectiveStartYear = options?.startYearOverride ?? startYear;

      if (!currentProg) {
        setCatalogYear(nextCatalogYear);
        if (options?.startYearOverride !== undefined) {
          setStartYear(options.startYearOverride);
          showToast(
            `Degree start year set to ${options.startYearOverride} (${nextCatalogYear} course map)`,
          );
        } else {
          showToast(`Course map set to ${nextCatalogYear}`);
        }
        return;
      }

      if (currentProg.catalog_year === nextCatalogYear) {
        setCatalogYear(nextCatalogYear);
        if (options?.startYearOverride !== undefined) {
          commitPlan(terms, customs, options.startYearOverride, gapYears);
          showToast(`Degree start year set to ${options.startYearOverride}`);
        }
        return;
      }

      const match = findProgramInCatalogYear(
        bootstrap.programs,
        currentProg,
        nextCatalogYear,
      );

      if (!match) {
        if (options?.reason === "start" && options.startYearOverride !== undefined) {
          commitPlan(terms, customs, options.startYearOverride, gapYears);
          showToast(
            `Start year set to ${options.startYearOverride} (${currentProg.name} not in ${nextCatalogYear} course map)`,
          );
        } else {
          setCatalogYear(nextCatalogYear);
          showToast(
            `${currentProg.name} is not in the ${nextCatalogYear} course map — pick a program`,
          );
        }
        return;
      }

      setCatalogYear(nextCatalogYear);
      setPreviousPlan(null);
      setResetConfirmOpen(false);

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("program", match.program_id);
        window.history.replaceState(null, "", url.toString());
      }

      setLoadingProgram(true);
      try {
        const detail = await loadProgramDetail(match.program_id);
        const isTargetAlreadySaved = savedPlansRef.current.some(
          (p) => p.program_id === detail.program_id,
        );
        const carriedTerms = terms.map((t) => ({
          ...t,
          slots: normalizeTermSlots(t.slots),
        }));
        const carriedCustoms = new Map(customs);
        const carriedGapYears = [...gapYears];

        if (carriedTerms.length === 0 || isTargetAlreadySaved) {
          await flushPendingSave();
          await activateProgram(detail, undefined, effectiveStartYear);
          showToast(
            isTargetAlreadySaved
              ? `Opened saved ${nextCatalogYear} ${detail.name} plan`
              : `Previewing ${nextCatalogYear} ${detail.name} — click + Add to Plans to save`,
          );
          return;
        }

        // Flag courses carried over that were required in the previous year's
        // program (or already mismatched) and are not part of the new plan's
        // required/choose courses.
        const prevModel = buildModel(specializationRef.current ?? currentProg);
        const nextModel = buildModel(detail);
        const prevFixed = new Set(prevModel.required.map((r) => r.code));
        for (const g of prevModel.chooseGroups) {
          for (const c of g.options) prevFixed.add(c);
        }
        const nextFixed = new Set(nextModel.required.map((r) => r.code));
        for (const g of nextModel.chooseGroups) {
          for (const c of g.options) nextFixed.add(c);
        }

        const nextMismatches = new Map<string, string>();
        for (const code of placedCodes(carriedTerms)) {
          if (carriedCustoms.has(code)) continue;
          if (findEquivalentInSet(code, nextFixed, equivMap)) continue;
          if (prevFixed.has(code) || planMismatches.has(code)) {
            nextMismatches.set(
              code,
              `Not required in ${detail.catalog_year} plan (from ${currentProg.catalog_year})`,
            );
          }
        }

        const nextPlanName =
          planName && planName !== currentProg.name ? planName : detail.name;

        const currentMinor = minorRef.current;
        if (currentMinor) {
          const matchedMinor = findProgramInCatalogYear(
            bootstrap.programs,
            currentMinor,
            detail.catalog_year,
          );
          if (matchedMinor) {
            void loadMinorDetail(matchedMinor.program_id);
          } else {
            minorRef.current = null;
            setMinorProgram(null);
          }
        }

        const currentSpec = specializationRef.current;
        if (currentSpec) {
          const candidateSpecs = getSpecializationsForBaseProgram(
            detail,
            bootstrap.programs,
            detail.catalog_year,
          );
          const matchedSpec = findProgramInCatalogYear(
            candidateSpecs,
            currentSpec,
            detail.catalog_year,
          );
          if (matchedSpec) {
            void loadSpecializationDetail(matchedSpec.program_id);
          } else {
            specializationRef.current = null;
            setSpecializationProgram(null);
            setSidebarTab((prev) => (prev === "spec" ? "major" : prev));
          }
        }

        setStartYear(effectiveStartYear);
        setCatalogYear(detail.catalog_year);
        setGapYears(carriedGapYears);
        setTerms(carriedTerms);
        setCustoms(carriedCustoms);
        setUnscheduled([]);
        setPlanMismatches(nextMismatches);
        setProgram(detail);
        setProgramQuery("");
        setPlanName(nextPlanName);
        setEditingPlanName(false);

        // Never auto-create a new saved plan when switching catalog year;
        // the user stays in Preview mode until they explicitly click + Add to Plans.
        const mismatchCount = nextMismatches.size;
        showToast(
          mismatchCount > 0
            ? `Previewing ${nextCatalogYear} ${detail.name} (${mismatchCount} ${mismatchCount === 1 ? "course" : "courses"} flagged) — click + Add to Plans to save`
            : `Previewing ${nextCatalogYear} ${detail.name} — click + Add to Plans to save`,
        );
      } catch {
        showToast("Could not load program requirements for that year");
      } finally {
        setLoadingProgram(false);
      }
    },
    [
      activateProgram,
      bootstrap.programs,
      commitPlan,
      customs,
      equivMap,
      flushPendingSave,
      gapYears,
      loadMinorDetail,
      loadProgramDetail,
      loadSpecializationDetail,
      planMismatches,
      planName,
      showToast,
      startYear,
      terms,
    ],
  );

  const handleChangeStartYear = useCallback(
    async (nextYear: number) => {
      const prevDefaultCatalog = resolveCatalogYearForStartYear(
        startYear,
        availableCatalogYears,
      );
      const nextDefaultCatalog = resolveCatalogYearForStartYear(
        nextYear,
        availableCatalogYears,
      );
      const wasFollowingStartYear =
        !catalogManuallySet && catalogYear === prevDefaultCatalog;

      if (wasFollowingStartYear && nextDefaultCatalog !== catalogYear) {
        await switchToCatalogYear(nextDefaultCatalog, {
          startYearOverride: nextYear,
          reason: "start",
        });
        return;
      }

      if (program) {
        commitPlan(terms, customs, nextYear, gapYears);
      } else {
        setStartYear(nextYear);
      }
      showToast(`Degree start year set to ${nextYear}`);
    },
    [
      availableCatalogYears,
      catalogManuallySet,
      catalogYear,
      commitPlan,
      customs,
      gapYears,
      program,
      showToast,
      startYear,
      switchToCatalogYear,
      terms,
    ],
  );

  const handleChangeCatalogYear = useCallback(
    async (nextCatalogYear: string) => {
      if (nextCatalogYear === catalogYear) return;
      setCatalogManuallySet(true);
      await switchToCatalogYear(nextCatalogYear, { reason: "manual" });
    },
    [catalogYear, switchToCatalogYear],
  );

  const handleInsertGapYear = useCallback(
    (academicYear: number) => {
      if (gapYears.length >= MAX_GAP_YEARS) {
        showToast(`Maximum of ${MAX_GAP_YEARS} gap years reached`);
        return;
      }
      const nextTerms = terms.map((t) =>
        t.year >= academicYear ? { ...t, year: t.year + 1 } : t,
      );
      const nextGapYears = [
        ...gapYears.map((g) => (g >= academicYear ? g + 1 : g)),
        academicYear,
      ].sort((a, b) => a - b);
      commitPlan(nextTerms, customs, startYear, nextGapYears);
      showToast(
        `Added gap year for ${startYear + academicYear - 1}–${startYear + academicYear}`,
      );
    },
    [terms, gapYears, customs, startYear, commitPlan, showToast],
  );

  const handleRemoveGapYear = useCallback(
    (academicYear: number) => {
      const nextTerms = terms.map((t) =>
        t.year > academicYear ? { ...t, year: t.year - 1 } : t,
      );
      const nextGapYears = gapYears
        .filter((g) => g !== academicYear)
        .map((g) => (g > academicYear ? g - 1 : g));
      commitPlan(nextTerms, customs, startYear, nextGapYears);
      showToast("Removed gap year");
    },
    [terms, gapYears, customs, startYear, commitPlan, showToast],
  );

  const handleAddYear = useCallback(() => {
    const addedYears = Math.max(
      0,
      countStudyYears(terms, gapYears) - BASE_STUDY_YEARS,
    );
    if (addedYears >= MAX_ADDED_YEARS) {
      showToast(`Maximum of ${MAX_ADDED_YEARS} added years reached`);
      return;
    }
    const maxY = Math.max(
      0,
      ...terms.map((t) => t.year),
      ...gapYears,
    );
    const nextY = maxY + 1;
    const emptySlots = () => Array.from({ length: SLOTS_PER_TERM }, () => null);
    const nextTerms: PlannerTerm[] = [
      ...terms,
      { label: "Fall", season: "Fall", year: nextY, slots: emptySlots() },
      { label: "Winter", season: "Winter", year: nextY, slots: emptySlots() },
    ];
    commitPlan(nextTerms, customs, startYear, gapYears);
    showToast(`Added ${startYear + nextY - 1}–${startYear + nextY}`);
  }, [terms, gapYears, customs, startYear, commitPlan, showToast]);

  const handleRemoveYear = useCallback(
    (academicYear: number) => {
      const nextTerms = terms
        .filter((t) => t.year !== academicYear)
        .map((t) => (t.year > academicYear ? { ...t, year: t.year - 1 } : t));
      const nextGapYears = gapYears
        .filter((g) => g !== academicYear)
        .map((g) => (g > academicYear ? g - 1 : g));
      commitPlan(nextTerms, customs, startYear, nextGapYears);
      showToast("Removed year");
    },
    [terms, gapYears, customs, startYear, commitPlan, showToast],
  );

  const handleRestorePrevious = useCallback(() => {
    if (!program || !previousPlan || previousPlan.programId !== program.program_id) {
      setPreviousPlan(null);
      return;
    }
    const restoredCustoms = new Map<string, CustomCourse>();
    for (const c of previousPlan.customs) {
      restoredCustoms.set(c.code, c);
    }
    commitPlan(previousPlan.terms, restoredCustoms);
    setPreviousPlan(null);
    showToast("Restored your previous plan");
  }, [program, previousPlan, commitPlan, showToast]);

  const handleSaveCustom = useCallback(
    (
      draft: CustomCourse,
      target: { termIndex: number; slotIndex: number } | null,
      options?: { keepOpen?: boolean },
    ) => {
      const nextCustoms = new Map(customs);
      nextCustoms.set(draft.code, draft);
      let removedFromMap = false;
      if (target) {
        placeCourse(target.termIndex, target.slotIndex, draft.code, nextCustoms);
      } else {
        let nextTerms = terms;
        if (
          draft.transfer &&
          draft.transfer_kind === "equivalent" &&
          placedTermIndex(terms, draft.code) >= 0
        ) {
          removedFromMap = true;
          nextTerms = terms.map((t) => ({
            ...t,
            slots: t.slots.map((c) => (c === draft.code ? null : c)),
          }));
        }
        commitPlan(nextTerms, nextCustoms);
      }
      if (!options?.keepOpen) {
        setPickerTransferMode(false);
        setPicker(null);
      }
      showToast(
        draft.transfer
          ? removedFromMap
            ? `${draft.code} added as a transfer credit (removed from term map)`
            : draft.transfer_kind === "general"
              ? `General transfer credit (${draft.credit_hours} cr) added`
              : `${draft.code} added as a transfer credit`
          : `${draft.code} added as a custom course`,
      );
    },
    [customs, placeCourse, commitPlan, terms, showToast],
  );

  const handlePlaceCourseInTerm = useCallback(
    (termIndex: number, code: string) => {
      const targetTerm = terms[termIndex];
      if (!targetTerm) return;
      const usedCount = targetTerm.slots.filter(Boolean).length;
      if (usedCount >= MAX_SLOTS_PER_TERM) {
        showToast(
          `Year ${targetTerm.year} ${targetTerm.season} is full (max ${MAX_SLOTS_PER_TERM} courses)`,
        );
        return;
      }
      const targetCalYear = termCalendarYear(
        startYear,
        targetTerm.year,
        targetTerm.season,
      );
      const resolvedCode = resolveCourseCodeForTerm(
        code,
        targetTerm.season,
        targetCalYear,
        offeringsMap,
        customs,
        equivMap,
        offeringContext,
        catalogMap,
      );
      const notOfferedInSeason =
        isOffered(resolvedCode, offeringsMap, customs) &&
        !offeredIn(resolvedCode, targetTerm.season, offeringsMap, customs, {
          calendarYear: targetCalYear,
          context: offeringContext,
        });
      const emptyIdx = targetTerm.slots.indexOf(null);
      const slotIndex = emptyIdx >= 0 ? emptyIdx : targetTerm.slots.length;
      placeCourse(termIndex, slotIndex, resolvedCode, undefined, {
        keepOpen: true,
      });
      const baseToast =
        resolvedCode !== code
          ? `Added ${resolvedCode} (equivalent to ${code}) to Year ${targetTerm.year} ${targetTerm.season}`
          : `Added ${resolvedCode} to Year ${targetTerm.year} ${targetTerm.season}`;
      showToast(
        notOfferedInSeason
          ? `${baseToast} (not offered in ${targetTerm.season})`
          : baseToast,
      );
    },
    [
      terms,
      startYear,
      offeringsMap,
      customs,
      equivMap,
      offeringContext,
      catalogMap,
      placeCourse,
      showToast,
    ],
  );

  const handleRemoveTransfer = useCallback(
    (code: string) => {
      const nextCustoms = new Map(customs);
      nextCustoms.delete(code);
      const nextTerms = terms.map((t) => ({
        ...t,
        slots: t.slots.map((c) => (c === code ? null : c)),
      }));
      commitPlan(nextTerms, nextCustoms);
      showToast(`${code} removed`);
    },
    [customs, terms, commitPlan, showToast],
  );

  const handleDropSlot = useCallback(
    (fromTerm: number, fromSlot: number, toTerm: number, toSlot: number) => {
      if (fromTerm === toTerm && fromSlot === toSlot) return;
      if (toSlot >= MAX_SLOTS_PER_TERM) {
        showToast(`Maximum of ${MAX_SLOTS_PER_TERM} courses per term`);
        return;
      }
      const nextTerms = terms.map((t) => ({ ...t, slots: t.slots.slice() }));
      const moving = nextTerms[fromTerm]?.slots[fromSlot] ?? null;
      const target = nextTerms[toTerm]?.slots[toSlot] ?? null;
      const toTermObj = nextTerms[toTerm];
      const fromTermObj = nextTerms[fromTerm];
      if (!toTermObj || !fromTermObj) return;

      const occupiedOther = placedCodes(nextTerms);
      if (moving) occupiedOther.delete(moving);
      if (target) occupiedOther.delete(target);

      const toCalYear = termCalendarYear(
        startYear,
        toTermObj.year,
        toTermObj.season,
      );
      const fromCalYear = termCalendarYear(
        startYear,
        fromTermObj.year,
        fromTermObj.season,
      );

      let nextMoving = moving;
      if (moving) {
        const candidateMoving = resolveCourseCodeForTerm(
          moving,
          toTermObj.season,
          toCalYear,
          offeringsMap,
          customs,
          equivMap,
          offeringContext,
          catalogMap,
        );
        const resolvedMoving =
          candidateMoving !== moving && !occupiedOther.has(candidateMoving)
            ? candidateMoving
            : moving;
        nextMoving = resolvedMoving;
        occupiedOther.add(resolvedMoving);
      }

      let nextTarget = target;
      if (target) {
        const candidateTarget = resolveCourseCodeForTerm(
          target,
          fromTermObj.season,
          fromCalYear,
          offeringsMap,
          customs,
          equivMap,
          offeringContext,
          catalogMap,
        );
        if (candidateTarget !== target && !occupiedOther.has(candidateTarget)) {
          nextTarget = candidateTarget;
        }
      }

      while (toTermObj.slots.length <= toSlot) {
        toTermObj.slots.push(null);
      }
      toTermObj.slots[toSlot] = nextMoving;
      fromTermObj.slots[fromSlot] = nextTarget;
      commitPlan(nextTerms, customs);

      if (moving && nextMoving && nextMoving !== moving) {
        showToast(
          `Updated ${moving} → ${nextMoving} for ${toTermObj.season} ${toCalYear}`,
        );
      } else if (target && nextTarget && nextTarget !== target) {
        showToast(
          `Updated ${target} → ${nextTarget} for ${fromTermObj.season} ${fromCalYear}`,
        );
      }
    },
    [
      terms,
      startYear,
      offeringsMap,
      customs,
      equivMap,
      offeringContext,
      catalogMap,
      commitPlan,
      showToast,
    ],
  );

  const academicYears = useMemo(() => {
    const grouped = new Map<number, { term: PlannerTerm; index: number }[]>();
    terms.forEach((term, index) => {
      const list = grouped.get(term.year) ?? [];
      list.push({ term, index });
      grouped.set(term.year, list);
    });
    const maxY = Math.max(
      0,
      ...grouped.keys(),
      ...gapYears,
    );
    const gapSet = new Set(gapYears);
    const rows: {
      academicYear: number;
      studyYear: number;
      isGap: boolean;
      calStart: number;
      calEnd: number;
      yearTerms: { term: PlannerTerm; index: number }[];
    }[] = [];
    let studyCounter = 0;
    for (let y = 1; y <= maxY; y++) {
      const isGap = gapSet.has(y);
      if (!isGap) studyCounter++;
      rows.push({
        academicYear: y,
        studyYear: studyCounter,
        isGap,
        calStart: startYear + (y - 1),
        calEnd: startYear + y,
        yearTerms: grouped.get(y) ?? [],
      });
    }
    return rows;
  }, [terms, gapYears, startYear]);

  const atMaxGapYears = gapYears.length >= MAX_GAP_YEARS;
  const addedYearsCount = useMemo(
    () =>
      Math.max(
        0,
        academicYears.filter((row) => !row.isGap).length - BASE_STUDY_YEARS,
      ),
    [academicYears],
  );
  const atMaxAddedYears = addedYearsCount >= MAX_ADDED_YEARS;

  const heroPct = totalTarget
    ? Math.min(100, (totalPlacedCredits / totalTarget) * 100)
    : 0;

  const renderRequirementsSidebar = (inModal: boolean) => {
    if (!program || !model) return null;

    const resolveTargetSlot = (fallbackEmptyFirst: boolean) => {
      if (inModal && picker) {
        const preferredIdx = activePickerTermRef.current ?? picker.termIndex;
        const preferredTerm = terms[preferredIdx];
        if (
          preferredTerm &&
          preferredTerm.slots.filter(Boolean).length < MAX_SLOTS_PER_TERM
        ) {
          const emptySlot = preferredTerm.slots.indexOf(null);
          return {
            termIndex: preferredIdx,
            slotIndex:
              emptySlot >= 0 ? emptySlot : preferredTerm.slots.length,
          };
        }
      }
      if (fallbackEmptyFirst) {
        const emptyTerm = terms.findIndex((t) => t.slots.includes(null));
        const termIndex = emptyTerm >= 0 ? emptyTerm : 0;
        const slotIndex =
          emptyTerm >= 0
            ? terms[termIndex].slots.indexOf(null)
            : (terms[0]?.slots.length ?? 0);
        return { termIndex, slotIndex };
      }
      return firstFreeSlot(terms);
    };

    return (
      <RequirementsSidebar
        baseProgram={program}
        program={effectiveProgram ?? program}
        model={model}
        terms={terms}
        catalogMap={catalogMap}
        offeringsMap={offeringsMap}
        offeringContext={offeringContext}
        startYear={startYear}
        customs={customs}
        unscheduled={unscheduled}
        planMismatches={planMismatches}
        equivMap={equivMap}
        plannedCredits={creditBreakdown.planned}
        transferCredits={creditBreakdown.transfer}
        totalTargetCredits={totalTarget}
        onPickBucket={(bucketKey) => {
          const target = resolveTargetSlot(true);
          setPickerTransferMode(false);
          setPickerOpenSeq((n) => n + 1);
          setPicker({
            termIndex: target.termIndex,
            slotIndex: target.slotIndex,
            bucketKey,
            modelSource: "major",
          });
        }}
        onOpenTransferPicker={() => {
          const free = firstFreeSlot(terms);
          setPickerTransferMode(true);
          setPickerOpenSeq((n) => n + 1);
          setPicker({
            termIndex: free.termIndex,
            slotIndex: free.slotIndex,
            bucketKey: null,
            modelSource: "major",
          });
        }}
        onRemoveTransfer={handleRemoveTransfer}
        activeTab={sidebarTab}
        onTabChange={setSidebarTab}
        specializationProgram={specializationProgram}
        specDelta={specDelta}
        specializationOptions={specializationOptions}
        loadingSpecialization={loadingSpecialization}
        onSelectSpecialization={(summary) =>
          void handleSelectSpecialization(summary)
        }
        onRemoveSpecialization={handleRemoveSpecialization}
        minorProgram={minorProgram}
        minorModel={minorModel}
        minorOptions={minorOptions}
        loadingMinor={loadingMinor}
        onSelectMinor={(summary) => void handleSelectMinor(summary)}
        onRemoveMinor={handleRemoveMinor}
        onPickMinorBucket={(bucketKey) => {
          const target = resolveTargetSlot(false);
          setPickerTransferMode(false);
          setPickerOpenSeq((n) => n + 1);
          setPicker({
            termIndex: target.termIndex,
            slotIndex: target.slotIndex,
            bucketKey,
            modelSource: "minor",
          });
        }}
        onPlaceCourseInTerm={handlePlaceCourseInTerm}
        onOpenMinorSearch={(initialQuery) => {
          const target = resolveTargetSlot(false);
          setPickerTransferMode(false);
          setPickerOpenSeq((n) => n + 1);
          setPicker({
            termIndex: target.termIndex,
            slotIndex: target.slotIndex,
            bucketKey: null,
            modelSource: "minor",
            initialQuery,
          });
        }}
        activeTermIndex={
          inModal && picker
            ? (activePickerTermIndex ?? picker.termIndex)
            : undefined
        }
        inModal={inModal}
      />
    );
  };

  const [mismatchDismissed, setMismatchDismissed] = useState(false);
  const [scheduleTermSnapshot, setScheduleTermSnapshot] = useState<
    Record<string, { hasSaved: boolean; codes: Set<string> }> | null
  >(null);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    async function loadScheduleSnapshot() {
      const dbByTerm = new Map<string, Set<string>>();
      if (user?.id) {
        try {
          const rows = await fetchStudentCourses(supabase, undefined, user.id);
          for (const row of rows) {
            if (row.status === "dropped") continue;
            const code = row.course_code.trim().toUpperCase();
            if (!code || code.startsWith("__")) continue;
            if (!dbByTerm.has(row.semester)) {
              dbByTerm.set(row.semester, new Set());
            }
            dbByTerm.get(row.semester)!.add(code);
          }
        } catch {
          // Ignore DB read failures for mismatch warning
        }
      }
      if (cancelled) return;

      const snapshot: Record<
        string,
        { hasSaved: boolean; codes: Set<string> }
      > = {};
      for (const termInfo of SCHEDULE_TERMS) {
        const local = loadLocalTermSchedule(termInfo.code);
        const dbSet = dbByTerm.get(termInfo.code);
        if (local) {
          snapshot[termInfo.code] = {
            hasSaved: true,
            codes: new Set(
              local.plannedCourses
                .filter((c) => c.mode === "planned")
                .map((c) => c.courseCode.trim().toUpperCase())
                .filter(Boolean),
            ),
          };
        } else if (dbSet && dbSet.size > 0) {
          snapshot[termInfo.code] = {
            hasSaved: true,
            codes: dbSet,
          };
        } else {
          snapshot[termInfo.code] = {
            hasSaved: false,
            codes: new Set(),
          };
        }
      }
      setScheduleTermSnapshot(snapshot);
    }
    void loadScheduleSnapshot();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.id, supabase]);

  const planMismatchDetails = useMemo(() => {
    if (
      mismatchDismissed ||
      !scheduleTermSnapshot ||
      isPlanScheduleMismatchSnoozed()
    ) {
      return null;
    }
    const mismatchedLabels: string[] = [];
    for (const termInfo of SCHEDULE_TERMS) {
      const sched = scheduleTermSnapshot[termInfo.code];
      if (!sched?.hasSaved) continue;
      const planSet = new Set<string>();
      for (const t of terms) {
        const calYear = termCalendarYear(startYear, t.year, t.season);
        if (t.season === termInfo.season && calYear === termInfo.year) {
          for (const slot of t.slots) {
            if (slot) planSet.add(slot.trim().toUpperCase());
          }
        }
      }
      if (!courseSetsEqual(sched.codes, planSet)) {
        mismatchedLabels.push(termInfo.label);
      }
    }
    if (mismatchedLabels.length === 0) return null;
    return `Differences found in ${mismatchedLabels.join(", ")} between your degree plan and course schedule.`;
  }, [mismatchDismissed, scheduleTermSnapshot, terms, startYear]);

  return (
    <div
      style={
        { "--planner-header-h": `${headerHeight}px` } as React.CSSProperties
      }
      className="flex-1 bg-canvas text-ink"
    >
      <PlanScheduleMismatchPopup
        open={Boolean(planMismatchDetails)}
        details={planMismatchDetails ?? ""}
        onClose={() => setMismatchDismissed(true)}
        onSnoozeOneDay={() => {
          snoozePlanScheduleMismatchOneDay();
          setMismatchDismissed(true);
        }}
      />
      <h1 className="sr-only">
        Degree Planner{program?.name ? ` — ${program.name}` : ""}
      </h1>
      {/* Sticky Top Header */}
      <header
        ref={headerRef}
        className="relative z-40 border-b border-line-subtle bg-surface phone-landscape:relative! phone-landscape:top-auto! md:sticky md:top-[var(--site-nav-height,2.75rem)] md:bg-surface/95 md:backdrop-blur-sm"
      >
        <div className="mx-auto flex max-w-[1440px] flex-col gap-2.5 px-4 py-2 md:flex-row md:flex-wrap md:items-center md:justify-between lg:flex-nowrap">
          {/* Left Side: Quiet Plan Title & Popover */}
          <div ref={planSettingsRef} className="relative md:order-1">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setPlanSettingsOpen((open) => !open);
              }}
              aria-expanded={planSettingsOpen}
              title="Plan settings &amp; saved plans"
              className={`inline-flex h-8 max-w-[260px] items-center gap-2 rounded-xl border px-2.5 text-xs font-medium text-ink transition-colors ${
                planSettingsOpen
                  ? "border-line-strong bg-surface-subtle"
                  : "border-transparent hover:border-line hover:bg-surface-subtle"
              }`}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  isCurrentProgramSaved ? "bg-accent" : "bg-warning"
                }`}
              />
              <span className="truncate font-semibold">
                {program
                  ? isCurrentProgramSaved
                    ? planName || getBaseDegreeDisplayName(program)
                    : getBaseDegreeDisplayName(program)
                  : "Select plan"}
              </span>
              {catalogYear && (
                <span className="shrink-0 text-[11px] font-normal text-ink-muted tabular-nums">
                  {String(catalogYear).replace(/^20/, "")}
                </span>
              )}
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
                className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform ${
                  planSettingsOpen ? "rotate-180" : ""
                }`}
              >
                <path
                  d="m6 8 4 4 4-4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {planSettingsOpen && (
              <div className="absolute top-full left-0 z-50 mt-2 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-xl">
                {/* 1. Start Year & Course Map Year */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1 text-[11px] font-medium text-ink-muted">
                    <span>Start</span>
                    <SelectDropdown
                      value={String(startYear)}
                      onChange={(val) =>
                        void handleChangeStartYear(Number(val))
                      }
                      ariaLabel="Degree start year"
                      buttonClassName="bg-surface-subtle font-medium"
                      options={startYearOptions.map((y) => ({
                        value: String(y),
                        label: `${y}–${String(y + 1).slice(-2)}`,
                      }))}
                    />
                  </div>

                  <div className="flex flex-col gap-1 text-[11px] font-medium text-ink-muted">
                    <span
                      title="Which year's Ontario Tech course map is used to check your degree requirements."
                      className="cursor-help underline decoration-dotted decoration-line-strong underline-offset-2"
                    >
                      Course map
                    </span>
                    <SelectDropdown
                      value={catalogYear}
                      onChange={(val) => void handleChangeCatalogYear(val)}
                      ariaLabel="University course map year"
                      align="right"
                      buttonClassName="bg-surface-subtle font-medium"
                      options={availableCatalogYears.map((cy) => ({
                        value: cy,
                        label: cy,
                      }))}
                    />
                  </div>
                </div>

                {/* 2. Plan Name / Degree Actions */}
                {program &&
                  (isCurrentProgramSaved ? (
                    editingPlanName ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenamePlan(planNameDraft);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={planNameDraft}
                          onChange={(e) => setPlanNameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingPlanName(false);
                            }
                          }}
                          placeholder={program.name}
                          className="min-w-0 flex-1 rounded-lg border border-accent bg-surface px-2.5 py-1 text-xs font-medium text-ink focus:ring-2 focus:ring-focus focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-brand px-2.5 py-1 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPlanName(false)}
                          className="rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : editingPlanDegree ? (
                      <div
                        ref={degreeEditContainerRef}
                        className="relative flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          disabled={changingPlanDegree}
                          value={planDegreeQuery}
                          onChange={(e) => setPlanDegreeQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingPlanDegree(false);
                              setPlanDegreeQuery("");
                            }
                          }}
                          placeholder={`Change degree (${program.name})…`}
                          aria-label="Search new degree for this plan"
                          autoComplete="off"
                          className="min-w-0 flex-1 rounded-lg border border-accent bg-surface px-2.5 py-1 text-xs font-medium text-ink placeholder:text-ink-muted focus:ring-2 focus:ring-focus focus:outline-none disabled:opacity-60"
                        />
                        <button
                          type="button"
                          disabled={changingPlanDegree}
                          onClick={() => {
                            setEditingPlanDegree(false);
                            setPlanDegreeQuery("");
                          }}
                          className="rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                        >
                          Cancel
                        </button>

                        <div className="absolute top-9 left-0 z-50 max-h-60 w-[min(340px,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface shadow-[var(--shadow-lg)]">
                          {filteredDegreeEditPrograms.length === 0 ? (
                            <div className="p-4 text-center text-xs text-ink-muted">
                              No matching degrees found
                            </div>
                          ) : (
                            filteredDegreeEditPrograms.map((p) => {
                              const isCurrent = p.program_id === program.program_id;
                              const usedByOtherPlan =
                                !isCurrent &&
                                savedPlans.some(
                                  (s) => s.program_id === p.program_id,
                                );
                              return (
                                <button
                                  key={p.program_id}
                                  type="button"
                                  disabled={usedByOtherPlan || changingPlanDegree}
                                  title={p.name}
                                  onClick={() => void handleChangePlanDegree(p)}
                                  className={`flex w-full items-center justify-between gap-2 border-b border-line-subtle px-3 py-2 text-left transition-colors last:border-b-0 ${
                                    isCurrent
                                      ? "bg-accent-soft text-accent-ink"
                                      : usedByOtherPlan
                                        ? "cursor-not-allowed opacity-50"
                                        : "hover:bg-surface-subtle"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <span className="block truncate text-xs font-medium text-ink">
                                      {p.name}
                                    </span>
                                    <span className="text-[11px] text-ink-muted">
                                      {[
                                        p.credential,
                                        p.degree_abbrev,
                                        p.catalog_year !== catalogYear
                                          ? p.catalog_year
                                          : null,
                                        p.total_credit_hours
                                          ? `${p.total_credit_hours} cr`
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </span>
                                  </div>
                                  {isCurrent ? (
                                    <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent-ink ring-1 ring-inset ring-accent-line">
                                      Current
                                    </span>
                                  ) : usedByOtherPlan ? (
                                    <span className="shrink-0 rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                                      In Plans
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlanDegree(false);
                            setPlanNameDraft(planName || program.name);
                            setEditingPlanName(true);
                          }}
                          className="rounded-lg border border-line bg-surface-subtle/70 px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                        >
                          Rename
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlanName(false);
                            setPlanDegreeQuery("");
                            setEditingPlanDegree(true);
                          }}
                          className="rounded-lg border border-line bg-surface-subtle/70 px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink"
                        >
                          Change degree
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-warning-line/70 bg-warning-soft/50 px-2.5 py-1.5 text-xs">
                      <span className="truncate font-medium text-warning">
                        Previewing {program.name}
                      </span>
                      <button
                        type="button"
                        onClick={openSavePreviewAsPlanModal}
                        className="shrink-0 rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-fg hover:opacity-90"
                      >
                        Save plan
                      </button>
                    </div>
                  ))}

                {/* 3. Quiet Saved Plans Footer + New Plan */}
                <div
                  ref={plansMenuContainerRef}
                  className="relative border-t border-line-subtle pt-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setPlansMenuOpen((open) => !open);
                      }}
                      className="inline-flex items-center gap-1 text-ink-muted transition-colors hover:text-ink"
                    >
                      <span>
                        {savedPlans.length}{" "}
                        {savedPlans.length === 1 ? "saved plan" : "saved plans"}
                      </span>
                      <svg
                        viewBox="0 0 20 20"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        aria-hidden="true"
                        className={`h-3 w-3 transition-transform ${
                          plansMenuOpen ? "rotate-180" : ""
                        }`}
                      >
                        <path
                          d="m6 8 4 4 4-4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>

                    <button
                      type="button"
                      disabled={savedPlans.length >= MAX_DEGREE_PLANS}
                      title={
                        savedPlans.length >= MAX_DEGREE_PLANS
                          ? MAX_DEGREE_PLANS_MESSAGE
                          : "Create a new degree plan"
                      }
                      onClick={openAddPlanModal}
                      className="font-medium text-accent-ink transition-colors hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      + New plan
                    </button>
                  </div>

                  {plansMenuOpen && (
                    <div className="mt-2 max-h-[45vh] overflow-auto rounded-xl border border-line bg-surface-subtle/50">
                      {savedPlans.length === 0 ? (
                        <div className="p-4 text-center text-xs text-ink-muted">
                          No saved plans yet.
                        </div>
                      ) : (
                        savedPlans.map((saved) => {
                          const isActive =
                            saved.program_id === program?.program_id;
                          const isLegacy = legacySavedPlanIds.has(
                            saved.program_id,
                          );
                          const courseCount = saved.terms.reduce(
                            (sum, t) => sum + t.slots.filter(Boolean).length,
                            0,
                          );
                          return (
                            <div
                              key={saved.program_id}
                              className={`flex items-center gap-2 border-b border-line-subtle px-3 py-2 transition-colors last:border-b-0 ${
                                isActive
                                  ? "bg-accent-soft"
                                  : "hover:bg-surface-subtle"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => void selectSavedPlan(saved)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-medium text-ink">
                                    {saved.degree_name || saved.program_id}
                                  </span>
                                  {isActive && (
                                    <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent-ink ring-1 ring-inset ring-accent-line">
                                      Active
                                    </span>
                                  )}
                                  {isLegacy && (
                                    <span className="shrink-0 rounded-full border border-warning-line bg-warning-soft px-1.5 py-0.5 text-[10px] leading-none font-medium text-warning">
                                      Legacy
                                    </span>
                                  )}
                                </div>
                                <span className="mt-0.5 block text-[11px] text-ink-muted">
                                  {saved.catalog_year
                                    ? `${saved.catalog_year} · `
                                    : ""}
                                  {saved.start_year
                                    ? `Start ${saved.start_year}`
                                    : "Default start"}{" "}
                                  · {courseCount}{" "}
                                  {courseCount === 1 ? "course" : "courses"}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPlansMenuOpen(false);
                                  setPlanToDelete(saved);
                                  setDeleteCountdown(2);
                                }}
                                title="Delete saved plan"
                                aria-label={`Delete ${saved.degree_name || saved.program_id}`}
                                className="shrink-0 rounded-md px-1.5 py-1 text-sm leading-none text-ink-muted transition-colors hover:bg-danger-soft hover:text-danger"
                              >
                                ×
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Middle: Centered Program Search */}
          <div className="flex w-full flex-col items-start md:order-3 lg:order-2 lg:w-auto lg:flex-1 lg:items-center lg:px-4">
            <div ref={menuContainerRef} className="relative w-full max-w-[300px] md:max-w-sm lg:max-w-[300px]">
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              >
                <circle cx="9" cy="9" r="5.75" />
                <path d="M13.5 13.5L17 17" strokeLinecap="round" />
              </svg>
              <input
                type="text"
                value={programQuery}
                onFocus={() => setMenuOpen(true)}
                onChange={(e) => {
                  setProgramQuery(e.target.value);
                  setMenuOpen(true);
                }}
                placeholder="Preview programs…"
                aria-label="Preview programs"
                autoComplete="off"
                className="h-8 w-full rounded-xl border border-line bg-surface-subtle pr-3 pl-8 text-xs text-ink transition-colors placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:ring-2 focus:ring-focus focus:outline-none"
              />
              {menuOpen && (
                <div className="absolute top-10 left-0 z-50 max-h-[60vh] w-[min(430px,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface shadow-[var(--shadow-lg)] lg:left-1/2 lg:-translate-x-1/2">
                  {filteredPrograms.length === 0 ? (
                    <div className="p-6 text-center text-sm text-ink-muted">
                      No programs match
                    </div>
                  ) : (
                    filteredPrograms.map((p) => (
                      <button
                        key={p.program_id}
                        type="button"
                        onClick={() => selectProgram(p)}
                        className="block w-full border-b border-line-subtle px-3.5 py-2.5 text-left transition-colors last:border-b-0 hover:bg-surface-subtle"
                      >
                        <span className="block text-sm font-medium text-ink">
                          {p.name}
                        </span>
                        <span className="text-xs text-ink-muted">
                          {[
                            p.credential,
                            p.degree_abbrev,
                            p.catalog_year !== catalogYear
                              ? p.catalog_year
                              : null,
                            p.total_credit_hours
                              ? `${p.total_credit_hours} cr`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Side: Slim Credits Bar + Compact Reset Icon */}
          <div className="flex items-center gap-2 md:order-2 lg:order-3">
            <div
              title={
                program
                  ? creditBreakdown.transfer > 0
                    ? `${creditBreakdown.planned} cr planned + ${creditBreakdown.transfer} cr transfer = ${creditBreakdown.total} cr`
                    : `${creditBreakdown.planned} cr planned`
                  : undefined
              }
              className="flex h-8 items-center gap-2 rounded-xl border border-slate-200/80 bg-white/85 px-2.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-800/60"
            >
              <span className="text-xs leading-none tabular-nums">
                <strong className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {totalPlacedCredits}
                </strong>
                <span className="text-slate-500 dark:text-slate-400">
                  /{totalTarget}
                </span>
              </span>
              <div
                className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200/85 ring-1 ring-inset ring-slate-300/40 sm:w-16 dark:bg-slate-900 dark:ring-slate-700/60"
                title={`${totalPlacedCredits} completed · ${Math.max(0, totalTarget - totalPlacedCredits)} remaining`}
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 via-teal-400 to-emerald-400 transition-[width] duration-300"
                  style={{ width: `${heroPct}%` }}
                />
              </div>
              <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] leading-none font-semibold tabular-nums text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                {Math.round(heroPct)}%
              </span>
            </div>

            {previousPlan && (
              <button
                type="button"
                onClick={handleRestorePrevious}
                className="h-8 rounded-xl border border-positive-line bg-positive-soft px-2.5 text-xs font-medium text-positive transition-colors hover:opacity-90"
              >
                Undo reset
              </button>
            )}

            <button
              type="button"
              disabled={!program}
              onClick={() => setResetConfirmOpen(true)}
              title="Reset to defaults"
              aria-label="Reset to defaults"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-surface text-ink-muted transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
            >
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                aria-hidden="true"
                className="h-3.5 w-3.5"
              >
                <path
                  d="M4 9a6 6 0 1 1 1.5 4M4 5v4h4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {program && !isCurrentProgramSaved && (
          <div className="border-t border-line-subtle bg-surface-subtle/60">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1.5">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <span className="shrink-0 rounded-md border border-warning-line bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">
                  Preview
                </span>
                <span className="truncate font-medium text-ink">
                  {getBaseDegreeDisplayName(program)}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={openSavePreviewAsPlanModal}
                  className="rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg shadow-2xs transition-colors hover:opacity-90"
                >
                  Save plan
                </button>
                {savedPlans.length > 0 && (
                  <button
                    type="button"
                    disabled={exitingPreview}
                    onClick={() => void handleExitPreview()}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-line-strong hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                  >
                    {exitingPreview ? "Exiting…" : "Exit"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {program &&
          legacySpecializationBase &&
          dismissedLegacySpecId !== program.program_id && (
            <div className="border-t border-warning-line/70 bg-warning-soft/50">
              <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1.5">
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <span className="shrink-0 rounded-md border border-warning-line bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">
                    Legacy degree
                  </span>
                  <span className="min-w-0 text-ink-secondary">
                    Specializations are now separate from your major. Switch to{" "}
                    <strong className="font-semibold text-ink">
                      {legacySpecializationBase.name}
                    </strong>{" "}
                    with the{" "}
                    <strong className="font-semibold text-ink">
                      {getSpecializationShortName(program)}
                    </strong>{" "}
                    specialization to unlock the Spec tab.
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLegacySpecConfirmOpen(true)}
                    className="cursor-pointer rounded-lg bg-brand px-2.5 py-1 text-xs font-medium text-brand-fg shadow-2xs transition-colors hover:bg-brand-hover"
                  >
                    Change degree
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss legacy degree notice"
                    onClick={() => setDismissedLegacySpecId(program.program_id)}
                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-xs text-ink-muted transition-colors hover:bg-surface hover:text-ink"
                  >
                    &times;
                  </button>
                </div>
              </div>
            </div>
          )}
      </header>

      {/* Legacy Specialization Upgrade Confirmation Modal */}
      {legacySpecConfirmOpen && program && legacySpecializationBase && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="legacy-spec-upgrade-title"
          className="fixed inset-0 z-[1300] flex items-center justify-center bg-[#0b1018]/55 p-4 backdrop-blur-sm"
          {...legacySpecBackdropProps}
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-[var(--shadow-lg)]">
            <h2
              id="legacy-spec-upgrade-title"
              className="text-lg font-semibold text-ink"
            >
              Create updated {legacySpecializationBase.name} plan?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              This will create a new plan named{" "}
              <strong className="font-semibold text-ink">
                {planName.trim() || program.name}
              </strong>{" "}
              with all of your planned courses, custom courses, and any minor,
              set the major to{" "}
              <strong className="font-semibold text-ink">
                {legacySpecializationBase.name}
              </strong>{" "}
              with the{" "}
              <strong className="font-semibold text-ink">
                {getSpecializationShortName(program)}
              </strong>{" "}
              specialization in the{" "}
              <strong className="font-semibold text-ink">Spec</strong> tab, and
              keep your old legacy plan intact.
            </p>

            {(conflictingLegacyBasePlan || atMaxPlansForLegacyUpgrade) && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-warning-line bg-warning-soft px-3.5 py-2.5 text-xs leading-relaxed text-warning"
              >
                {conflictingLegacyBasePlan ? (
                  <>
                    You already have a saved plan for{" "}
                    <strong>
                      {conflictingLegacyBasePlan.degree_name ||
                        legacySpecializationBase.name}
                    </strong>
                    . Delete that plan from your saved plans list first before
                    creating this one.
                  </>
                ) : (
                  MAX_DEGREE_PLANS_MESSAGE
                )}
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={upgradingLegacySpec}
                onClick={() => setLegacySpecConfirmOpen(false)}
                className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  upgradingLegacySpec ||
                  Boolean(conflictingLegacyBasePlan) ||
                  atMaxPlansForLegacyUpgrade
                }
                onClick={() => void handleConfirmLegacySpecUpgrade()}
                className="cursor-pointer rounded-xl bg-brand px-4 py-2 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {upgradingLegacySpec ? "Creating..." : "Yes, create new plan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Confirmation Modal */}
      {resetConfirmOpen && (
        <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl ring-4 ring-rose-100/60 dark:border-rose-900/70 dark:bg-slate-900 dark:ring-rose-950/40">
            <div className="mb-3 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
                <span className="text-lg font-bold">!</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Reset plan to defaults?
              </h2>
            </div>

            <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">
              Are you sure you want to reset your plan back to the default
              template? (You can still click <strong>Undo reset</strong>{" "}
              afterward if you change your mind.)
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-rose-700"
              >
                Yes, reset plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gap Year Confirmation Modal */}
      {gapYearToInsert && (
        <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-6 shadow-2xl ring-4 ring-amber-100/60 dark:border-amber-900/70 dark:bg-slate-900 dark:ring-amber-950/40">
            <div className="mb-3 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                <span className="text-lg font-bold">+</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Insert a gap year?
              </h2>
            </div>

            <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">
              This will add a gap year for{" "}
              <strong className="text-slate-900 dark:text-slate-100">
                {gapYearToInsert.calStart}–{gapYearToInsert.calEnd}
              </strong>{" "}
              and shift courses from that year onward forward by 1 year. You can
              reverse it anytime with <strong>Remove gap year</strong>.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setGapYearToInsert(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={atMaxGapYears}
                onClick={() => {
                  const targetYear = gapYearToInsert.academicYear;
                  setGapYearToInsert(null);
                  handleInsertGapYear(targetYear);
                }}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Insert gap year
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Saved Plan Confirmation Modal (with 5-second safety delay) */}
      {planToDelete && (
        <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl ring-4 ring-rose-100/60 dark:border-rose-900/70 dark:bg-slate-900 dark:ring-rose-950/40">
            <div className="mb-3 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
                <span className="text-lg font-bold">!</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Delete saved plan?
              </h2>
            </div>

            <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">
              Are you sure you want to permanently delete your saved plan for{" "}
              <strong className="text-slate-900 dark:text-slate-100">
                {planToDelete.degree_name || planToDelete.program_id}
              </strong>
              ? This cannot be undone.
            </p>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingPlan}
                onClick={() => {
                  setPlanToDelete(null);
                  setDeleteCountdown(0);
                }}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteCountdown > 0 || deletingPlan}
                onClick={() => void handleConfirmDeletePlan()}
                className={`rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
                  deleteCountdown > 0
                    ? "cursor-not-allowed border border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-rose-600 text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
                }`}
              >
                {deleteCountdown > 0
                  ? `Confirm delete (${deleteCountdown}s)`
                  : deletingPlan
                    ? "Deleting..."
                    : "Yes, delete plan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Plan / Set Up Preview Plan Modal */}
      {addPlanModalOpen && (
        <div
          className="fixed inset-0 z-[1300] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
          {...addPlanBackdropProps}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {carryPreviewOnAdd ? "Set up your plan" : "Add degree plan"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {carryPreviewOnAdd
                    ? "Save this previewed degree to your personal plans."
                    : "Choose a program and configure your plan settings."}
                </p>
              </div>
              <button
                type="button"
                disabled={creatingPlan}
                onClick={() => setAddPlanModalOpen(false)}
                className="rounded-xl px-2 py-1 text-sm text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                ×
              </button>
            </div>

            <div className="space-y-4">
              {carryPreviewOnAdd && newPlanProgram ? (
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                    <span>Degree</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      Locked from preview
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/70">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {newPlanProgram.name}
                    </div>
                    {(newPlanProgram.credential ||
                      newPlanProgram.degree_abbrev ||
                      newPlanProgram.faculty) && (
                      <div className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                        {[
                          newPlanProgram.credential,
                          newPlanProgram.degree_abbrev,
                          newPlanProgram.faculty,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    1. Choose program
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={newPlanQuery}
                    onChange={(e) => {
                      setNewPlanQuery(e.target.value);
                      if (
                        newPlanProgram &&
                        e.target.value !== newPlanProgram.name
                      ) {
                        setNewPlanProgram(null);
                      }
                    }}
                    placeholder="Search programs (e.g. Computer Science)…"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <div className="mt-1.5 max-h-44 overflow-auto rounded-xl border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/50">
                    {filteredNewPlanPrograms.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No programs match.
                      </div>
                    ) : (
                      filteredNewPlanPrograms.map((p) => {
                        const isSelected =
                          newPlanProgram?.program_id === p.program_id;
                        const alreadySaved = savedPlans.some(
                          (s) => s.program_id === p.program_id,
                        );
                        return (
                          <button
                            key={p.program_id}
                            type="button"
                            onClick={() => {
                              setNewPlanProgram(p);
                              setNewPlanQuery(p.name);
                              const nextCatYear = p.catalog_year;
                              if (nextCatYear !== newPlanCatalogYear) {
                                setNewPlanCatalogYear(nextCatYear);
                              }
                              const validSpecs = getSpecializationsForBaseProgram(
                                p,
                                bootstrap.programs,
                                nextCatYear,
                              );
                              if (
                                newPlanSpecializationId &&
                                !validSpecs.some(
                                  (s) => s.program_id === newPlanSpecializationId,
                                )
                              ) {
                                setNewPlanSpecializationId("");
                              }
                              setNewPlanName((prev) =>
                                !prev.trim() ||
                                (newPlanProgram && prev === newPlanProgram.name)
                                  ? p.name
                                  : prev,
                              );
                            }}
                            className={`flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-xs transition-colors last:border-b-0 dark:border-slate-800 ${
                              isSelected
                                ? "bg-sky-50 text-sky-900 dark:bg-sky-950/50 dark:text-sky-100"
                                : "hover:bg-white dark:hover:bg-slate-800/60"
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="block truncate font-medium">
                                {p.name}
                              </span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {[
                                  p.credential,
                                  p.degree_abbrev,
                                  p.catalog_year !== newPlanCatalogYear
                                    ? p.catalog_year
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </div>
                            {alreadySaved && (
                              <span className="shrink-0 rounded-full bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Saved
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  {carryPreviewOnAdd ? "Plan name" : "2. Plan name"}
                </label>
                <input
                  type="text"
                  autoFocus={carryPreviewOnAdd}
                  value={newPlanName}
                  onChange={(e) => setNewPlanName(e.target.value)}
                  placeholder={
                    newPlanProgram?.name || "e.g. My Computer Science Plan"
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {modalSpecializationOptions.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    {carryPreviewOnAdd
                      ? "Specialization (optional)"
                      : "3. Specialization (optional)"}
                  </label>
                  <SelectDropdown
                    value={newPlanSpecializationId}
                    onChange={setNewPlanSpecializationId}
                    ariaLabel="Specialization"
                    className="w-full"
                    buttonClassName="rounded-xl px-3 py-2 text-sm"
                    options={[
                      { value: "", label: "No specialization" },
                      ...modalSpecializationOptions.map((s) => ({
                        value: s.program_id,
                        label: getSpecializationShortName(s),
                      })),
                    ]}
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  {carryPreviewOnAdd
                    ? "Minor (optional)"
                    : `${modalSpecializationOptions.length > 0 ? 4 : 3}. Minor (optional)`}
                </label>
                <SelectDropdown
                  value={newPlanMinorId}
                  onChange={setNewPlanMinorId}
                  ariaLabel="Minor"
                  className="w-full"
                  buttonClassName="rounded-xl px-3 py-2 text-sm"
                  options={[
                    { value: "", label: "No minor" },
                    ...modalMinorOptions.map((m) => ({
                      value: m.program_id,
                      label: m.name,
                    })),
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    {carryPreviewOnAdd
                      ? "Start year"
                      : `${modalSpecializationOptions.length > 0 ? 5 : 4}. Start year`}
                  </label>
                  <SelectDropdown
                    value={String(newPlanStartYear)}
                    onChange={(val) => {
                      const nextStart = Number(val);
                      setNewPlanStartYear(nextStart);
                      if (!newPlanCatalogManuallySet) {
                        const nextMapYear = resolveCatalogYearForStartYear(
                          nextStart,
                          availableCatalogYears,
                        );
                        setNewPlanCatalogYear(nextMapYear);
                        let resolvedDeg = newPlanProgram;
                        if (
                          newPlanProgram &&
                          newPlanProgram.catalog_year !== nextMapYear
                        ) {
                          const matched = findProgramInCatalogYear(
                            bootstrap.programs,
                            newPlanProgram,
                            nextMapYear,
                          );
                          if (matched) {
                            setNewPlanProgram(matched);
                            resolvedDeg = matched;
                          }
                        }
                        if (newPlanSpecializationId && resolvedDeg) {
                          const prevSpec = bootstrap.programs.find(
                            (p) => p.program_id === newPlanSpecializationId,
                          );
                          const candidateSpecs = getSpecializationsForBaseProgram(
                            resolvedDeg,
                            bootstrap.programs,
                            nextMapYear,
                          );
                          const matchedSpec = prevSpec
                            ? findProgramInCatalogYear(
                                candidateSpecs,
                                prevSpec,
                                nextMapYear,
                              )
                            : null;
                          setNewPlanSpecializationId(
                            matchedSpec ? matchedSpec.program_id : "",
                          );
                        }
                      }
                    }}
                    ariaLabel="New plan start year"
                    className="w-full"
                    buttonClassName="rounded-xl px-3 py-2 text-sm"
                    options={startYearOptions.map((y) => ({
                      value: String(y),
                      label: `${y} (${y}–${String(y + 1).slice(-2)})`,
                    }))}
                  />
                </div>

                <div>
                  <label className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400">
                    <span>
                      {carryPreviewOnAdd
                        ? "Course map year"
                        : `${modalSpecializationOptions.length > 0 ? 6 : 5}. Course map year`}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                        newPlanCatalogManuallySet
                          ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                          : "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                      }`}
                    >
                      {newPlanCatalogManuallySet ? "Custom" : "Auto"}
                    </span>
                  </label>
                  <SelectDropdown
                    value={newPlanCatalogYear}
                    onChange={(nextMapYear) => {
                      setNewPlanCatalogYear(nextMapYear);
                      setNewPlanCatalogManuallySet(true);
                      let resolvedDeg = newPlanProgram;
                      if (
                        newPlanProgram &&
                        newPlanProgram.catalog_year !== nextMapYear
                      ) {
                        const matched = findProgramInCatalogYear(
                          bootstrap.programs,
                          newPlanProgram,
                          nextMapYear,
                        );
                        if (matched) {
                          setNewPlanProgram(matched);
                          resolvedDeg = matched;
                        }
                      }
                      if (newPlanSpecializationId && resolvedDeg) {
                        const prevSpec = bootstrap.programs.find(
                          (p) => p.program_id === newPlanSpecializationId,
                        );
                        const candidateSpecs = getSpecializationsForBaseProgram(
                          resolvedDeg,
                          bootstrap.programs,
                          nextMapYear,
                        );
                        const matchedSpec = prevSpec
                          ? findProgramInCatalogYear(
                              candidateSpecs,
                              prevSpec,
                              nextMapYear,
                            )
                          : null;
                        setNewPlanSpecializationId(
                          matchedSpec ? matchedSpec.program_id : "",
                        );
                      }
                    }}
                    ariaLabel="New plan course map year"
                    className="w-full"
                    buttonClassName="rounded-xl px-3 py-2 text-sm"
                    options={availableCatalogYears.map((cy) => ({
                      value: cy,
                      label: cy,
                    }))}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                <span>
                  {newPlanCatalogManuallySet ? (
                    <>
                      Using the <strong>{newPlanCatalogYear}</strong> Ontario Tech
                      course map. Changing your start year won&apos;t overwrite this
                      choice.
                    </>
                  ) : (
                    "Course map year sets which year's Ontario Tech degree requirements your plan follows (auto-matched to your start year)."
                  )}
                </span>
                {newPlanCatalogManuallySet &&
                  newPlanCatalogYear !==
                    resolveCatalogYearForStartYear(
                      newPlanStartYear,
                      availableCatalogYears,
                    ) && (
                    <button
                      type="button"
                      onClick={() => {
                        const matchedMapYear = resolveCatalogYearForStartYear(
                          newPlanStartYear,
                          availableCatalogYears,
                        );
                        setNewPlanCatalogManuallySet(false);
                        setNewPlanCatalogYear(matchedMapYear);
                        let resolvedDeg = newPlanProgram;
                        if (
                          newPlanProgram &&
                          newPlanProgram.catalog_year !== matchedMapYear
                        ) {
                          const matched = findProgramInCatalogYear(
                            bootstrap.programs,
                            newPlanProgram,
                            matchedMapYear,
                          );
                          if (matched) {
                            setNewPlanProgram(matched);
                            resolvedDeg = matched;
                          }
                        }
                        if (newPlanSpecializationId && resolvedDeg) {
                          const prevSpec = bootstrap.programs.find(
                            (p) => p.program_id === newPlanSpecializationId,
                          );
                          const candidateSpecs = getSpecializationsForBaseProgram(
                            resolvedDeg,
                            bootstrap.programs,
                            matchedMapYear,
                          );
                          const matchedSpec = prevSpec
                            ? findProgramInCatalogYear(
                                candidateSpecs,
                                prevSpec,
                                matchedMapYear,
                              )
                            : null;
                          setNewPlanSpecializationId(
                            matchedSpec ? matchedSpec.program_id : "",
                          );
                        }
                      }}
                      className="font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      Match start year
                    </button>
                  )}
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={creatingPlan}
                onClick={() => setAddPlanModalOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newPlanProgram || creatingPlan}
                onClick={() => void handleCreateNewPlan()}
                className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creatingPlan
                  ? carryPreviewOnAdd
                    ? "Saving…"
                    : "Creating…"
                  : carryPreviewOnAdd
                    ? "Add to my plans"
                    : "Create plan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Layout */}
      <main className="mx-auto max-w-[1440px] px-4 pt-2 pb-4">
        {program && model && (
          <div className="sticky top-[var(--site-nav-height,2.75rem)] z-20 -mx-4 -mt-2 mb-3 border-b border-line-subtle bg-canvas px-4 py-2 md:hidden">
            <div className="grid grid-cols-2 rounded-xl border border-line bg-surface p-1 text-xs font-medium shadow-[var(--shadow-sm)]">
              <button
                type="button"
                onClick={() => handleSwitchMobileTab("plan")}
                className={`rounded-lg py-2 transition-colors ${
                  mobileTab === "plan"
                    ? "bg-brand text-brand-fg"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Plan
              </button>
              <button
                type="button"
                onClick={() => handleSwitchMobileTab("requirements")}
                className={`rounded-lg py-2 transition-colors ${
                  mobileTab === "requirements"
                    ? "bg-brand text-brand-fg"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Requirements
              </button>
            </div>
          </div>
        )}

        {program && model && sidebarOpen && (
          <div
            className={`mb-3 grid-cols-1 items-center gap-3 md:grid md:grid-cols-[minmax(0,1fr)_300px] md:gap-4 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_395px] ${
              mobileTab === "plan" ? "grid" : "hidden"
            }`}
          >
            {!loadingProgram && academicYears.length > 0 ? (
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl border border-slate-200/75 bg-white/75 px-3.5 py-2 text-[11.5px] text-slate-500 shadow-[0_1px_6px_rgba(15,23,42,0.03)] backdrop-blur-xs dark:border-slate-800/80 dark:bg-slate-900/55 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1 rounded-full bg-sky-400" />
                  <span>Major core</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1 rounded-full bg-emerald-400" />
                  <span>Elective</span>
                </span>
                {minorProgram && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-1 rounded-full bg-violet-400" />
                    <span>Minor</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1 rounded-full bg-indigo-400" />
                  <span>Custom course</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1 rounded-full bg-amber-400" />
                  <span>Needs check</span>
                </span>
                <span className="ml-auto hidden text-[11px] text-slate-400 sm:inline dark:text-slate-500">
                  Drag to move · Click any course for details
                </span>
              </div>
            ) : (
              <div className="flex-1" />
            )}

            <div className="hidden justify-end md:flex">
              <button
                type="button"
                aria-expanded={sidebarOpen}
                aria-label="Hide requirements panel"
                title="Hide requirements panel"
                onClick={() => setSidebarOpen((open) => !open)}
                className="inline-flex min-w-[156px] shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-colors hover:border-sky-300 hover:bg-sky-50/60 hover:text-sky-800 dark:border-slate-700/80 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:border-sky-700 dark:hover:text-sky-200"
              >
                Hide requirements ▶
              </button>
            </div>
          </div>
        )}

        <div
          className={
            program && model && sidebarOpen
              ? "grid grid-cols-1 items-start gap-5 md:grid-cols-[minmax(0,1fr)_300px] md:gap-4 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_395px]"
              : program && model && !sidebarOpen
                ? "grid grid-cols-1 items-start gap-3 md:grid-cols-[minmax(0,1fr)_auto]"
                : ""
          }
        >
        {/* Planner Grid */}
        <section
          className={`min-w-0 ${
            program && model && mobileTab === "requirements"
              ? "hidden md:block"
              : "block"
          }`}
        >
          {program && model && !sidebarOpen && !loadingProgram && academicYears.length > 0 && (
            <div
              className={`mb-3 min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-2xl border border-slate-200/75 bg-white/75 px-3.5 py-2 text-[11.5px] text-slate-500 shadow-[0_1px_6px_rgba(15,23,42,0.03)] backdrop-blur-xs md:flex dark:border-slate-800/80 dark:bg-slate-900/55 dark:text-slate-400 ${
                mobileTab === "plan" ? "flex" : "hidden"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-1 rounded-full bg-sky-400" />
                <span>Major core</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-1 rounded-full bg-emerald-400" />
                <span>Elective</span>
              </span>
              {minorProgram && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-1 rounded-full bg-violet-400" />
                  <span>Minor</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-1 rounded-full bg-indigo-400" />
                <span>Custom course</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-1 rounded-full bg-amber-400" />
                <span>Needs check</span>
              </span>
              <span className="ml-auto hidden text-[11px] text-slate-400 sm:inline dark:text-slate-500">
                Drag to move · Click any course for details
              </span>
            </div>
          )}
          {loadingProgram ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-10 text-center text-sm text-slate-500 shadow-xs backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
              Loading program requirements…
            </div>
          ) : !program ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-10 text-center text-sm text-slate-500 shadow-xs backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
              Pick a program above to start building a term-by-term plan.
            </div>
          ) : academicYears.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-10 text-center text-sm text-slate-500 shadow-xs backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
              No terms.
            </div>
          ) : (
            <div className="space-y-5">

              {academicYears.map(
                ({
                  academicYear,
                  studyYear,
                  isGap,
                  calStart,
                  calEnd,
                  yearTerms,
                }) => {
                  if (isGap) {
                    return (
                      <div
                        key={`gap-${academicYear}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-amber-300/90 bg-amber-50/70 px-4 py-3.5 shadow-[0_1px_6px_rgba(245,158,11,0.06)] dark:border-amber-800/70 dark:bg-amber-950/25"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                            Gap Year
                          </span>
                          <span className="text-sm font-semibold text-slate-800 tabular-nums dark:text-slate-200">
                            {calStart}–{calEnd}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            No courses scheduled · subsequent years shifted +1
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveGapYear(academicYear)}
                          className="rounded-xl border border-amber-200 bg-white/90 px-2.5 py-1 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/60"
                        >
                          Remove gap year
                        </button>
                      </div>
                    );
                  }

                  const yearCreds = yearTerms.reduce(
                    (sum, { term }) => sum + termCredits(term, catalogMap, customs),
                    0,
                  );
                  const isEmptyYear = yearTerms.every((t) =>
                    t.term.slots.every((s) => !s),
                  );
                  return (
                    <div
                      key={`year-${academicYear}`}
                      className="rounded-2xl border border-slate-200/75 bg-white/65 p-3.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] backdrop-blur-xs dark:border-slate-800/80 dark:bg-slate-900/45"
                    >
                      <div className="mb-3 flex flex-wrap items-center gap-2 px-0.5">
                        <h3 className="rounded-full bg-sky-100/85 px-2.5 py-0.5 text-[13px] font-semibold tracking-tight text-sky-900 dark:bg-sky-950/75 dark:text-sky-200">
                          Year {studyYear}
                        </h3>
                        <span className="rounded-full bg-slate-100/90 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                          {calStart}–{calEnd}
                        </span>
                        <span className="text-xs font-medium text-slate-500 tabular-nums dark:text-slate-400">
                          {yearCreds} credits
                        </span>
                        <div className="ml-auto flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={atMaxGapYears}
                            onClick={() => {
                              if (atMaxGapYears) {
                                showToast(
                                  `Maximum of ${MAX_GAP_YEARS} gap years reached`,
                                );
                                return;
                              }
                              setGapYearToInsert({
                                academicYear,
                                calStart,
                                calEnd,
                              });
                            }}
                            className={`rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors ${
                              atMaxGapYears
                                ? "cursor-not-allowed border-slate-200 bg-slate-100/80 text-slate-400 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-600"
                                : "border-amber-200/80 bg-amber-50/55 text-amber-800 hover:border-amber-300 hover:bg-amber-100/70 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300 dark:hover:bg-amber-950/60"
                            }`}
                            title={
                              atMaxGapYears
                                ? `Maximum of ${MAX_GAP_YEARS} gap years reached`
                                : `Insert a gap year at ${calStart}–${calEnd}`
                            }
                          >
                            + Gap year
                          </button>
                          <button
                            type="button"
                            onClick={() => addSummer(academicYear)}
                            className="rounded-xl border border-violet-200/80 bg-violet-50/55 px-2.5 py-1 text-xs font-medium text-violet-700 transition-colors hover:border-violet-300 hover:bg-violet-100/70 dark:border-violet-900/50 dark:bg-violet-950/30 dark:text-violet-300 dark:hover:bg-violet-950/60"
                          >
                            + Summer term
                          </button>
                          {academicYears.length > 1 && isEmptyYear && (
                            <button
                              type="button"
                              onClick={() => handleRemoveYear(academicYear)}
                              className="rounded-xl border border-slate-200 bg-white/90 px-2 py-1 text-xs text-slate-400 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900"
                              title="Remove empty year"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-3">
                        {yearTerms.map(({ term, index: termIndex }) => {
                          const creds = termCredits(term, catalogMap, customs);
                          const over = creds > activeCreditCap;
                          const calYear = termCalendarYear(
                            startYear,
                            term.year,
                            term.season,
                          );
                          const canAddCourse = term.slots.length < MAX_SLOTS_PER_TERM;
                          const usedCount = term.slots.filter(Boolean).length;
                          const firstEmpty = term.slots.indexOf(null);
                          const targetSlot =
                            firstEmpty >= 0 ? firstEmpty : term.slots.length;
                          const appendKey = `${termIndex}:append`;
                          const isAppendDragOver =
                            firstEmpty === -1 && dragTargetKey === appendKey;
                          const isOfferedForDrag = Boolean(
                            draggingCourse &&
                              termIndex !== draggingCourse.fromTermIndex &&
                              usedCount < MAX_SLOTS_PER_TERM &&
                              offeredIn(
                                draggingCourse.code,
                                term.season,
                                offeringsMap,
                                customs,
                                {
                                  calendarYear: calYear,
                                  context: offeringContext,
                                },
                              ),
                          );
                          const dragOfferedCaveat =
                            isOfferedForDrag && draggingCourse
                              ? futureOfferingCaveat(
                                  draggingCourse.code,
                                  term.season,
                                  calYear,
                                  offeringsMap,
                                  customs,
                                  offeringContext,
                                )
                              : null;
                          const isAppendOfferedHint =
                            isOfferedForDrag && firstEmpty === -1;

                          const isFall = term.season === "Fall";
                          const isSummerTerm =
                            Boolean(term.summer) || term.season === "Summer";
                          const seasonCardClass = isSummerTerm
                            ? "border-violet-200/80 dark:border-violet-900/50"
                            : isFall
                              ? "border-orange-200/75 dark:border-orange-900/45"
                              : "border-sky-200/80 dark:border-sky-900/50";
                          const seasonHeaderClass = isSummerTerm
                            ? "border-b border-violet-100/90 bg-gradient-to-r from-violet-50/95 via-purple-50/75 to-fuchsia-50/50 dark:border-violet-900/40 dark:from-violet-950/50 dark:via-purple-950/30 dark:to-slate-900/40"
                            : isFall
                              ? "border-b border-orange-100/90 bg-gradient-to-r from-orange-50/95 via-amber-50/75 to-rose-50/45 dark:border-orange-900/40 dark:from-orange-950/50 dark:via-amber-950/30 dark:to-slate-900/40"
                              : "border-b border-sky-100/90 bg-gradient-to-r from-sky-50/95 via-blue-50/70 to-indigo-50/45 dark:border-sky-900/40 dark:from-sky-950/50 dark:via-blue-950/30 dark:to-slate-900/40";
                          const seasonDotClass = isSummerTerm
                            ? "bg-violet-400"
                            : isFall
                              ? "bg-orange-400"
                              : "bg-sky-400";
                          const seasonTitleClass = isSummerTerm
                            ? "text-violet-950 dark:text-violet-100"
                            : isFall
                              ? "text-orange-950 dark:text-orange-100"
                              : "text-sky-950 dark:text-sky-100";
                          const seasonCreditClass = over
                            ? "bg-amber-100/90 font-semibold text-amber-800 ring-1 ring-amber-300/80 dark:bg-amber-950/70 dark:text-amber-300 dark:ring-amber-800"
                            : isSummerTerm
                              ? "bg-white/80 text-violet-800/90 ring-1 ring-violet-200/75 dark:bg-slate-900/75 dark:text-violet-300 dark:ring-violet-900/60"
                              : isFall
                                ? "bg-white/80 text-orange-800/90 ring-1 ring-orange-200/75 dark:bg-slate-900/75 dark:text-orange-300 dark:ring-orange-900/60"
                                : "bg-white/80 text-sky-800/90 ring-1 ring-sky-200/75 dark:bg-slate-900/75 dark:text-sky-300 dark:ring-sky-900/60";

                          return (
                            <div
                              key={`${academicYear}-${term.season}-${termIndex}`}
                              className={`min-w-[235px] flex-1 basis-[235px] rounded-2xl border bg-white/95 shadow-[0_1px_6px_rgba(15,23,42,0.04)] dark:bg-slate-900/85 ${seasonCardClass}`}
                            >
                              <div
                                className={`flex items-center gap-2 rounded-t-[15px] px-3 py-2 ${seasonHeaderClass}`}
                              >
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${seasonDotClass}`}
                                />
                                <span
                                  className={`text-[13px] font-semibold tracking-tight ${seasonTitleClass}`}
                                >
                                  {term.season} {calYear}
                                </span>
                                {term.summer && (
                                  <span className="rounded-full bg-violet-100/90 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wider text-violet-700 uppercase dark:bg-violet-950/70 dark:text-violet-300">
                                    summer
                                  </span>
                                )}
                                {over ? (
                                  <button
                                    type="button"
                                    onMouseEnter={(e) =>
                                      openOverloadTooltip(
                                        e.currentTarget,
                                        termIndex,
                                        creds,
                                      )
                                    }
                                    onPointerEnter={(e) =>
                                      openOverloadTooltip(
                                        e.currentTarget,
                                        termIndex,
                                        creds,
                                      )
                                    }
                                    onMouseLeave={() =>
                                      closeOverloadTooltip(termIndex)
                                    }
                                    onFocus={(e) =>
                                      openOverloadTooltip(
                                        e.currentTarget,
                                        termIndex,
                                        creds,
                                      )
                                    }
                                    onBlur={() =>
                                      closeOverloadTooltip(termIndex)
                                    }
                                    onClick={(e) => {
                                      if (
                                        overloadTooltip?.termIndex === termIndex
                                      ) {
                                        closeOverloadTooltip(termIndex);
                                      } else {
                                        openOverloadTooltip(
                                          e.currentTarget,
                                          termIndex,
                                          creds,
                                        );
                                      }
                                    }}
                                    title={`Above standard ${activeCreditCap}-credit load (allowed if required by your program or approved for overload).`}
                                    className={`ml-auto cursor-help rounded-full px-2 py-0.5 text-[11px] tabular-nums focus:outline-none ${seasonCreditClass}`}
                                  >
                                    {creds} cr ⚠
                                  </button>
                                ) : (
                                  <span
                                    className={`ml-auto rounded-full px-2 py-0.5 text-[11px] tabular-nums ${seasonCreditClass}`}
                                  >
                                    {creds} cr
                                  </span>
                                )}
                                {term.summer && (
                                  <button
                                    type="button"
                                    onClick={() => removeTerm(termIndex)}
                                    title="Remove term"
                                    className="rounded-md px-1 text-sm leading-none text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                                  >
                                    ×
                                  </button>
                                )}
                              </div>

                              <div className="space-y-1.5 p-2.5">
                                {term.slots.map((code, slotIndex) => {
                                  const slotKey = `${termIndex}:${slotIndex}`;
                                  const isDragOver = dragTargetKey === slotKey;
                                  const isSlotOfferedHint =
                                    isOfferedForDrag &&
                                    firstEmpty >= 0 &&
                                    slotIndex === firstEmpty;

                                  if (!code) {
                                    const effectiveDragKey =
                                      draggingCourse &&
                                      termIndex !== draggingCourse.fromTermIndex &&
                                      firstEmpty >= 0
                                        ? `${termIndex}:${firstEmpty}`
                                        : slotKey;
                                    const effectiveDropSlot =
                                      draggingCourse &&
                                      termIndex !== draggingCourse.fromTermIndex &&
                                      firstEmpty >= 0
                                        ? firstEmpty
                                        : slotIndex;
                                    return (
                                      <button
                                        key={slotKey}
                                        type="button"
                                        onClick={() => {
                                          setPickerTransferMode(false);
                                          setPicker({
                                            termIndex,
                                            slotIndex,
                                            bucketKey: null,
                                          });
                                        }}
                                        onDragOver={(e) => {
                                          e.preventDefault();
                                          setDragTargetKey(effectiveDragKey);
                                        }}
                                        onDragLeave={() => setDragTargetKey(null)}
                                        onDrop={(e) => {
                                          e.preventDefault();
                                          setDragTargetKey(null);
                                          setDraggingCourse(null);
                                          const raw =
                                            e.dataTransfer.getData("text/plain");
                                          if (!raw) return;
                                          const [ft, fs] = raw
                                            .split(":")
                                            .map(Number);
                                          handleDropSlot(
                                            ft,
                                            fs,
                                            termIndex,
                                            effectiveDropSlot,
                                          );
                                        }}
                                        title={
                                          isSlotOfferedHint && dragOfferedCaveat
                                            ? dragOfferedCaveat
                                            : undefined
                                        }
                                        className={`flex min-h-[38px] w-full items-center justify-center rounded-xl border border-dashed px-2 text-[12px] font-medium whitespace-nowrap transition-colors ${
                                          isDragOver
                                            ? "border-sky-400 bg-sky-50 text-sky-600 ring-2 ring-sky-400/35 dark:bg-sky-950/40"
                                            : isSlotOfferedHint
                                              ? dragOfferedCaveat
                                                ? "border-amber-400 bg-amber-50/55 text-amber-800 ring-1 ring-amber-400/45 dark:border-amber-500/80 dark:bg-amber-950/35 dark:text-amber-300"
                                                : "border-emerald-400 bg-emerald-50/45 text-emerald-700 ring-1 ring-emerald-400/40 dark:border-emerald-500/80 dark:bg-emerald-950/30 dark:text-emerald-300"
                                              : "border-slate-200/90 bg-slate-50/40 text-slate-400 hover:border-sky-400 hover:bg-sky-50/50 hover:text-sky-600 dark:border-slate-700/80 dark:bg-slate-900/40 dark:text-slate-500 dark:hover:border-sky-500 dark:hover:bg-sky-950/25 dark:hover:text-sky-300"
                                        }`}
                                      >
                                        {isSlotOfferedHint
                                          ? dragOfferedCaveat
                                            ? `May not run ${term.season} · Drop here`
                                            : `Offered ${term.season} · Drop here`
                                          : "+ Add course"}
                                      </button>
                                    );
                                  }

                                  const course = courseOf(
                                    code,
                                    catalogMap,
                                    customs,
                                  );
                                  const title = displayCourseTitle(course);
                                  const isCustom = customs.has(code);
                                  const isTransfer = Boolean(
                                    isCustom && customs.get(code)?.transfer,
                                  );
                                  const isSpecCourse = specCourseSet.has(code);
                                  const isMinorCourse = minorCourseSet.has(code);
                                  const isMajorCore = majorFixedSet.has(code);
                                  const baseFlag = prereqFlag(
                                    code,
                                    termIndex,
                                    terms,
                                    catalogMap,
                                    offeringsMap,
                                    customs,
                                    {
                                      startYear,
                                      context: offeringContext,
                                      equivMap,
                                      program: effectiveProgram,
                                      minorProgram,
                                    },
                                  );
                                  const mismatchReason = planMismatches.get(code);
                                  const flag = mismatchReason
                                    ? {
                                        cls: "bad" as const,
                                        icon: "⚠",
                                        title: baseFlag
                                          ? `${mismatchReason} · ${baseFlag.title}`
                                          : mismatchReason,
                                      }
                                    : baseFlag;
                                  const hasBadFlag = Boolean(
                                    !mismatchReason && flag && flag.cls === "bad",
                                  );

                                  const chipClass = isDragOver
                                    ? "border-sky-400 border-l-sky-500 bg-sky-50 ring-2 ring-sky-400/35 dark:bg-sky-950/50"
                                    : mismatchReason
                                      ? "border-rose-200/90 border-l-rose-400 bg-rose-50/75 hover:border-rose-300 dark:border-rose-800/75 dark:border-l-rose-500 dark:bg-rose-950/30"
                                      : hasBadFlag
                                        ? "border-amber-200/90 border-l-amber-400 bg-amber-50/55 hover:border-amber-300 dark:border-amber-800/65 dark:border-l-amber-400 dark:bg-amber-950/25"
                                        : isCustom
                                          ? "border-dashed border-indigo-300/90 border-l-indigo-400 bg-indigo-50/45 hover:border-indigo-400 dark:border-indigo-800/80 dark:border-l-indigo-400 dark:bg-indigo-950/25"
                                          : isMinorCourse
                                            ? "border-violet-200/85 border-l-violet-400 bg-violet-50/45 hover:border-violet-300 hover:bg-violet-50/80 dark:border-violet-900/55 dark:border-l-violet-400 dark:bg-violet-950/20 dark:hover:bg-violet-950/35"
                                            : isSpecCourse
                                              ? "border-teal-200/85 border-l-teal-400 bg-teal-50/45 hover:border-teal-300 hover:bg-teal-50/80 dark:border-teal-900/55 dark:border-l-teal-400 dark:bg-teal-950/20 dark:hover:bg-teal-950/35"
                                              : isMajorCore
                                                ? "border-slate-200/85 border-l-sky-400 bg-white hover:border-sky-300/90 hover:bg-sky-50/30 dark:border-slate-800 dark:border-l-sky-400 dark:bg-slate-900/85 dark:hover:border-sky-700/75"
                                                : "border-emerald-200/75 border-l-emerald-400 bg-emerald-50/35 hover:border-emerald-300 hover:bg-emerald-50/65 dark:border-emerald-900/50 dark:border-l-emerald-400 dark:bg-emerald-950/15 dark:hover:border-emerald-800/80";

                                  const codeTextClass = mismatchReason
                                    ? "text-rose-700 dark:text-rose-300"
                                    : isCustom
                                      ? "text-indigo-700 dark:text-indigo-300"
                                      : isMinorCourse
                                        ? "text-violet-700 dark:text-violet-300"
                                        : isSpecCourse
                                          ? "text-teal-700 dark:text-teal-300"
                                          : isMajorCore
                                            ? "text-sky-800 dark:text-sky-300"
                                            : "text-emerald-800 dark:text-emerald-300";

                                  return (
                                    <div
                                      key={slotKey}
                                      draggable
                                      onClick={() =>
                                        setSelectedCourse({
                                          code,
                                          termIndex,
                                          slotIndex,
                                        })
                                      }
                                      onDragStart={(e) => {
                                        e.dataTransfer.setData(
                                          "text/plain",
                                          slotKey,
                                        );
                                        e.dataTransfer.effectAllowed = "move";
                                        setDraggingCourse({
                                          code,
                                          fromTermIndex: termIndex,
                                        });
                                      }}
                                      onDragEnd={() => {
                                        setDraggingCourse(null);
                                        setDragTargetKey(null);
                                      }}
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        setDragTargetKey(slotKey);
                                      }}
                                      onDragLeave={() => setDragTargetKey(null)}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        setDragTargetKey(null);
                                        setDraggingCourse(null);
                                        const raw =
                                          e.dataTransfer.getData("text/plain");
                                        if (!raw) return;
                                        const [ft, fs] = raw
                                          .split(":")
                                          .map(Number);
                                        handleDropSlot(
                                          ft,
                                          fs,
                                          termIndex,
                                          slotIndex,
                                        );
                                      }}
                                      title={`${code} — ${title}${
                                        isTransfer
                                          ? " (transfer credit)"
                                          : isCustom
                                            ? " (custom course)"
                                            : ""
                                      }${flag ? ` · ${flag.title}` : ""}`}
                                      className={`group relative flex min-h-[38px] cursor-grab items-center gap-2 rounded-xl border border-l-[3px] px-2.5 py-1.5 text-[12.5px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all active:cursor-grabbing ${chipClass}`}
                                    >
                                      {flag && (
                                        <div
                                          role="tooltip"
                                          className={`pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 hidden w-max max-w-[260px] -translate-x-1/2 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium shadow-lg group-hover:block ${
                                            mismatchReason
                                              ? "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-700/80 dark:bg-slate-900 dark:text-rose-300"
                                              : flag.cls === "bad"
                                                ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-700/80 dark:bg-slate-900 dark:text-amber-300"
                                                : "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-700/80 dark:bg-slate-900 dark:text-sky-300"
                                          }`}
                                        >
                                          {flag.icon === "i"
                                            ? "Notice:"
                                            : flag.icon}{" "}
                                          {flag.title}
                                        </div>
                                      )}
                                      <span
                                        className={`shrink-0 font-mono text-[11.5px] font-semibold ${codeTextClass}`}
                                      >
                                        {code}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate text-slate-600 dark:text-slate-300">
                                        {title}
                                      </span>
                                      {isSpecCourse && (
                                        <span
                                          className="shrink-0 rounded-full bg-teal-100/90 px-1.5 py-0.5 text-[9.5px] font-semibold text-teal-700 dark:bg-teal-950/70 dark:text-teal-300"
                                          title={`Required for ${specializationProgram ? getSpecializationShortName(specializationProgram) : "specialization"}`}
                                        >
                                          Spec
                                        </span>
                                      )}
                                      {isMinorCourse && (
                                        <span
                                          className="shrink-0 rounded-full bg-violet-100/90 px-1.5 py-0.5 text-[9.5px] font-semibold text-violet-700 dark:bg-violet-950/70 dark:text-violet-300"
                                          title={`Counts toward ${minorProgram?.name ?? "minor"}`}
                                        >
                                          Minor
                                        </span>
                                      )}
                                      {isTransfer ? (
                                        <span
                                          className="text-[11px] text-indigo-600 dark:text-indigo-400"
                                          title="Transfer credit"
                                        >
                                          ⤳
                                        </span>
                                      ) : isCustom ? (
                                        <span
                                          className="text-[11px] text-indigo-600 dark:text-indigo-400"
                                          title="Custom course — not taken from the course timetable"
                                        >
                                          ✎
                                        </span>
                                      ) : null}
                                      {flag && (
                                        <span
                                          className={`text-[11px] ${
                                            mismatchReason
                                              ? "text-rose-600 dark:text-rose-400"
                                              : flag.cls === "bad"
                                                ? "text-amber-600 dark:text-amber-400"
                                                : "inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-100 text-[10px] font-bold text-sky-700 dark:bg-sky-950/90 dark:text-sky-300"
                                          }`}
                                          title={
                                            flag.icon === "i"
                                              ? `Notice: ${flag.title}`
                                              : flag.title
                                          }
                                        >
                                          {flag.icon}
                                        </span>
                                      )}
                                      <span className="text-[11px] text-slate-400 tabular-nums">
                                        {creditsOf(code, catalogMap, customs)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          requestClearSlot(termIndex, slotIndex);
                                        }}
                                        title="Remove"
                                        className="rounded px-0.5 text-sm leading-none text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })}

                                {/* Extra slot button (hidden once 8 slots exist; fills empty slots first) */}
                                {canAddCourse && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPickerTransferMode(false);
                                      setPicker({
                                        termIndex,
                                        slotIndex: targetSlot,
                                        bucketKey: null,
                                      });
                                    }}
                                    onDragOver={(e) => {
                                      e.preventDefault();
                                      setDragTargetKey(
                                        firstEmpty >= 0
                                          ? `${termIndex}:${firstEmpty}`
                                          : appendKey,
                                      );
                                    }}
                                    onDragLeave={() => setDragTargetKey(null)}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      setDragTargetKey(null);
                                      setDraggingCourse(null);
                                      const raw =
                                        e.dataTransfer.getData("text/plain");
                                      if (!raw) return;
                                      const [ft, fs] = raw
                                        .split(":")
                                        .map(Number);
                                      handleDropSlot(
                                        ft,
                                        fs,
                                        termIndex,
                                        targetSlot,
                                      );
                                    }}
                                    title={
                                      isAppendOfferedHint && dragOfferedCaveat
                                        ? dragOfferedCaveat
                                        : undefined
                                    }
                                    className={`flex min-h-[36px] w-full items-center justify-center rounded-xl border border-dashed px-2 text-[12px] font-medium whitespace-nowrap transition-colors ${
                                      isAppendDragOver
                                        ? "border-sky-400 bg-sky-50 text-sky-600 ring-2 ring-sky-400/35 dark:bg-sky-950/40"
                                        : isAppendOfferedHint
                                          ? dragOfferedCaveat
                                            ? "border-amber-400 bg-amber-50/55 text-amber-800 ring-1 ring-amber-400/45 dark:border-amber-500/80 dark:bg-amber-950/35 dark:text-amber-300"
                                            : "border-emerald-400 bg-emerald-50/45 text-emerald-700 ring-1 ring-emerald-400/40 dark:border-emerald-500/80 dark:bg-emerald-950/30 dark:text-emerald-300"
                                          : "border-slate-200/90 bg-slate-50/40 text-slate-400 hover:border-sky-400 hover:bg-sky-50/50 hover:text-sky-600 dark:border-slate-700/80 dark:bg-slate-900/40 dark:text-slate-500 dark:hover:border-sky-500 dark:hover:bg-sky-950/25 dark:hover:text-sky-300"
                                    }`}
                                  >
                                    {isAppendOfferedHint
                                      ? dragOfferedCaveat
                                        ? `May not run ${term.season} · Drop here`
                                        : `Offered ${term.season} · Drop here`
                                      : "+ Add course"}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                },
              )}

              <button
                type="button"
                disabled={atMaxAddedYears}
                onClick={handleAddYear}
                title={
                  atMaxAddedYears
                    ? `Maximum of ${MAX_ADDED_YEARS} added years reached`
                    : undefined
                }
                className={`flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed py-3 text-xs font-semibold shadow-[0_1px_4px_rgba(15,23,42,0.02)] transition-colors ${
                  atMaxAddedYears
                    ? "cursor-not-allowed border-slate-200 bg-slate-100/60 text-slate-400 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-600"
                    : "border-slate-300/90 bg-white/70 text-slate-600 hover:border-sky-400 hover:bg-sky-50/55 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400 dark:hover:border-sky-600 dark:hover:bg-sky-950/30 dark:hover:text-sky-300"
                }`}
              >
                {atMaxAddedYears
                  ? `Maximum of ${MAX_ADDED_YEARS} added years reached`
                  : `+ Add Year (${startYear + academicYears.length}–${startYear + academicYears.length + 1})`}
              </button>
            </div>
          )}
        </section>

        {/* Right Column ("What you need") — tab on phone, toggled panel on desktop */}
        {program && model ? (
          <>
            <div
              className={
                sidebarOpen
                  ? `relative phone-landscape:top-[calc(var(--site-nav-height,2.75rem)+0.5rem)]! md:sticky md:top-[calc(var(--site-nav-height,2.75rem)+var(--planner-header-h,152px)+12px)] ${
                      mobileTab === "requirements" ? "block" : "hidden md:block"
                    }`
                  : mobileTab === "requirements"
                    ? "block md:hidden"
                    : "hidden"
              }
            >
              {renderRequirementsSidebar(false)}
            </div>
            {!sidebarOpen && (
              <div className="hidden justify-end phone-landscape:top-[calc(var(--site-nav-height,2.75rem)+0.5rem)]! md:sticky md:top-[calc(var(--site-nav-height,2.75rem)+var(--planner-header-h,152px)+12px)] md:flex">
                <button
                  type="button"
                  aria-expanded={false}
                  aria-label="Show requirements panel"
                  title="Show requirements panel"
                  onClick={() => setSidebarOpen(true)}
                  className="inline-flex min-h-[156px] shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white/95 px-1.5 py-3 text-xs font-medium text-slate-700 shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-colors [writing-mode:vertical-rl] hover:border-sky-300 hover:bg-sky-50/60 hover:text-sky-800 dark:border-slate-700/80 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:border-sky-700 dark:hover:text-sky-200"
                >
                  ◀ Show requirements
                </button>
              </div>
            )}
          </>
        ) : (
          <aside className="rounded-2xl border border-slate-200/80 bg-white/85 shadow-xs backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/80">
            <div className="border-b border-slate-200/75 px-4 py-3 dark:border-slate-800">
              <h2 className="text-xs font-semibold tracking-wider text-slate-500 uppercase dark:text-slate-400">
                What you need
              </h2>
              <div className="mt-0.5 text-xs text-slate-500">—</div>
            </div>
          </aside>
        )}
        </div>
      </main>

      {/* Course Picker Modal */}
      {picker && (
        <CoursePickerModal
          key={`${picker.termIndex}:${picker.slotIndex}:${picker.bucketKey ?? ""}:${picker.modelSource ?? "major"}:${picker.initialQuery ?? ""}:${pickerTransferMode}:${pickerOpenSeq}`}
          picker={picker}
          initialTransferMode={pickerTransferMode}
          program={
            picker.modelSource === "minor" ? minorProgram : effectiveProgram
          }
          minorProgram={minorProgram}
          terms={terms}
          model={picker.modelSource === "minor" ? minorModel : model}
          catalogCourses={catalogCourses}
          catalogMap={catalogMap}
          offeringsMap={offeringsMap}
          offeringContext={offeringContext}
          equivMap={equivMap}
          startYear={startYear}
          customs={customs}
          subjects={subjects}
          degreeSubjects={bootstrap.subjects}
          subjectFaculty={subjectFaculty}
          onClose={() => {
            activePickerTermRef.current = null;
            setActivePickerTermIndex(null);
            setPicker(null);
            setPickerTransferMode(false);
          }}
          onPlaceCourse={(ti, si, code) =>
            placeCourse(ti, si, code, undefined, { keepOpen: true })
          }
          onClearSlot={(ti, si) => requestClearSlot(ti, si)}
          onSaveCustom={handleSaveCustom}
          onRemoveTransfer={handleRemoveTransfer}
          onToast={showToast}
          suppressEscape={Boolean(pendingRemoveCourse)}
          onSelectedTermChange={(ti) => {
            activePickerTermRef.current = ti;
            setActivePickerTermIndex(ti);
          }}
          sidebarSlot={
            program && model ? renderRequirementsSidebar(true) : undefined
          }
        />
      )}

      {/* Course Details Modal */}
      {selectedCourse && (
        <CourseDetailsModal
          selectedCourse={selectedCourse}
          terms={terms}
          startYear={startYear}
          catalogMap={catalogMap}
          offeringsMap={offeringsMap}
          offeringContext={offeringContext}
          equivMap={equivMap}
          customs={customs}
          model={model}
          program={effectiveProgram}
          specializationProgram={specializationProgram}
          specDelta={specDelta}
          minorProgram={minorProgram}
          minorModel={minorModel}
          onClose={() => setSelectedCourse(null)}
          onRemove={() => {
            requestClearSlot(
              selectedCourse.termIndex,
              selectedCourse.slotIndex,
              { closeDetailsModal: true },
            );
          }}
        />
      )}

      {/* Required Course Removal Confirmation Modal */}
      {pendingRemoveCourse &&
        (() => {
          const course = courseOf(
            pendingRemoveCourse.code,
            catalogMap,
            customs,
          );
          const term = terms[pendingRemoveCourse.termIndex];
          const termLabel = term
            ? `Year ${term.year} ${term.season} ${termCalendarYear(startYear, term.year, term.season)}`
            : null;
          return (
            <div
              className="fixed inset-0 z-[1400] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
              {...removeCourseBackdropProps}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl ring-4 ring-rose-100/60 dark:border-rose-900/70 dark:bg-slate-900 dark:ring-rose-950/40"
              >
                <div className="mb-3 flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400">
                    <span className="text-lg font-bold">!</span>
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Remove required course?
                  </h2>
                </div>

                <div className="mb-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/50">
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {pendingRemoveCourse.code}
                    {course?.title ? ` — ${course.title}` : ""}
                  </div>
                  {termLabel && (
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Currently scheduled in {termLabel}
                    </div>
                  )}
                </div>

                <p className="mb-6 text-sm text-slate-600 dark:text-slate-400">
                  <strong>{pendingRemoveCourse.code}</strong> is a required
                  course for{" "}
                  <strong>{pendingRemoveCourse.requiredFor.join(" and ")}</strong>
                  . Are you sure you want to remove it from your plan? You can
                  always add it back later from the{" "}
                  <strong>What you need</strong> sidebar.
                </p>

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPendingRemoveCourse(null)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmRemoveCourse}
                    className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-rose-700"
                  >
                    Yes, remove course
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Fixed Overload Tooltip (rendered at root so nothing can clip it) */}
      {overloadTooltip && (
        <div
          role="tooltip"
          style={{
            position: "fixed",
            top: overloadTooltip.top,
            right: overloadTooltip.right,
            zIndex: 9999,
          }}
          className="pointer-events-none w-64 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-left text-[11.5px] leading-snug font-medium text-amber-950 shadow-xl dark:border-amber-700/80 dark:bg-slate-900 dark:text-amber-200"
        >
          ⚠ {overloadTooltip.creds} credits — above standard {activeCreditCap}-credit
          load (allowed if required by your program or approved for overload).
        </div>
      )}

      {/* Toast */}
      {toastMsg && (
        <div className="fixed bottom-[calc(var(--site-footer-height,2.5rem)+0.75rem)] left-1/2 z-[1400] -translate-x-1/2 rounded-lg border border-line-strong bg-brand px-4 py-2 text-xs font-medium text-brand-fg shadow-[var(--shadow-lg)]">
          {toastMsg}
        </div>
      )}
    </div>
  );
}

function displayCourseTitle(
  course: Pick<CatalogCourse | CustomCourse, "code" | "title"> | null | undefined,
  fallback = "Unknown course",
): string {
  if (!course) return fallback;
  const trimmed = course.title.trim();
  if (!trimmed || trimmed.toLowerCase() === course.code.trim().toLowerCase()) {
    return "Catalog title unavailable (offering only)";
  }
  return trimmed;
}

type CountsTowardTier =
  | "major-core"
  | "spec-core"
  | "minor-core"
  | "major-elective"
  | "breadth"
  | "minor-elective";

type CountsTowardEntry = {
  label: string;
  tier: CountsTowardTier;
  active: boolean;
};

function isGenericAnyMatch(match: ElectiveMatch | null | undefined): boolean {
  if (!match) return true;
  return (
    !(match.subjects?.length) &&
    !(match.exclude_subjects?.length) &&
    !(match.faculties?.length) &&
    !(match.exclude_faculties?.length) &&
    !match.min_level &&
    !match.max_level
  );
}

function computeCountsTowardEntries({
  code,
  course,
  model,
  specializationProgram,
  specDelta,
  minorModel,
  minorProgram,
  equivMap,
  terms,
  catalogMap,
  customs,
}: {
  code: string;
  course: CatalogCourse | CustomCourse;
  model: RequirementModel | null;
  specializationProgram: DegreeProgramDetail | null;
  specDelta: ReturnType<typeof computeSpecializationDelta> | null;
  minorModel: RequirementModel | null;
  minorProgram: DegreeProgramDetail | null;
  equivMap: Map<string, Set<string>>;
  terms: PlannerTerm[];
  catalogMap: Map<string, CatalogCourse>;
  customs: Map<string, CustomCourse>;
}): CountsTowardEntry[] {
  const entries: CountsTowardEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: CountsTowardEntry) => {
    const key = entry.label.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  const codeWithEquivs = expandWithEquivalents(new Set([code]), equivMap);
  const placed = earnedCodes(terms, customs);

  const majorEval = model
    ? evaluatePlanRequirements(placed, model, catalogMap, customs, equivMap)
    : null;
  const isConsumedByMajorCore = Boolean(
    majorEval && placed.has(code) && !majorEval.freeCodes.includes(code),
  );
  const majorBucketAllocs =
    model && majorEval
      ? allocateBuckets(model.buckets, majorEval.freeCodes, catalogMap, customs)
      : null;
  const breadthAllocs =
    model && majorEval
      ? assignBreadthBuckets(
          majorEval.freeCodes,
          model.breadth,
          catalogMap,
          customs,
        )
      : null;

  const minorEval = minorModel
    ? evaluatePlanRequirements(placed, minorModel, catalogMap, customs, equivMap)
    : null;
  const isConsumedByMinorCore = Boolean(
    minorEval && placed.has(code) && !minorEval.freeCodes.includes(code),
  );
  const minorBucketAllocs =
    minorModel && minorEval
      ? allocateBuckets(
          minorModel.buckets,
          minorEval.freeCodes,
          catalogMap,
          customs,
        )
      : null;

  // 1. Major & Specialization Required / Core
  const specReqSet = new Set(specDelta?.addedRequired.map((r) => r.code) ?? []);
  const matchedReq = model?.required.find((r) => codeWithEquivs.has(r.code));
  if (matchedReq) {
    const isSpecAdded = specReqSet.has(matchedReq.code) && specializationProgram;
    if (isSpecAdded) {
      const specName = getSpecializationShortName(specializationProgram);
      push({
        label:
          matchedReq.code === code
            ? `Specialization required (${specName})`
            : `Specialization required (${specName}: satisfies ${matchedReq.code})`,
        tier: "spec-core",
        active: isConsumedByMajorCore,
      });
    } else {
      push({
        label:
          matchedReq.code === code
            ? "Major required"
            : `Major required (satisfies ${matchedReq.code})`,
        tier: "major-core",
        active: isConsumedByMajorCore,
      });
    }
  }

  // 2. Major & Specialization Choice Groups (explicit core options)
  const specGroupIds = new Set(specDelta?.addedChooseGroups.map((g) => g.id) ?? []);
  for (const group of model?.chooseGroups ?? []) {
    if (!group.options.some((opt) => codeWithEquivs.has(opt))) continue;
    const optionSummary =
      group.options.length <= 3
        ? group.options.join(" / ")
        : `${group.label.replace(/:$/, "").toLowerCase()} ${group.options.length} options`;
    const suffix = group.elective ? ` or ${group.elective.label}` : "";
    const isSpecGroup = specGroupIds.has(group.id) && specializationProgram;
    push({
      label: isSpecGroup
        ? `Specialization choice (${getSpecializationShortName(specializationProgram)}: ${optionSummary}${suffix})`
        : `Major choice (${optionSummary}${suffix})`,
      tier: isSpecGroup ? "spec-core" : "major-core",
      active: isConsumedByMajorCore && !matchedReq,
    });
  }

  // 3. Minor Required & Choice Groups
  if (minorModel && minorProgram) {
    const matchedMinorReq = minorModel.required.find((r) =>
      codeWithEquivs.has(r.code),
    );
    if (matchedMinorReq) {
      push({
        label:
          matchedMinorReq.code === code
            ? `Minor required (${minorProgram.name})`
            : `Minor required (${minorProgram.name}: satisfies ${matchedMinorReq.code})`,
        tier: "minor-core",
        active: isConsumedByMinorCore,
      });
    }
    for (const group of minorModel.chooseGroups) {
      if (!group.options.some((opt) => codeWithEquivs.has(opt))) continue;
      const optionSummary =
        group.options.length <= 3
          ? group.options.join(" / ")
          : `${group.label.replace(/:$/, "").toLowerCase()} ${group.options.length} options`;
      push({
        label: `Minor choice (${minorProgram.name}: ${optionSummary})`,
        tier: "minor-core",
        active: isConsumedByMinorCore && !matchedMinorReq,
      });
    }
  }

  const collectMatchingBuckets = (
    pool: ElectiveBucket[],
    tier: CountsTowardTier,
    genericOnly: boolean,
    labelPrefix = "",
    isBucketActive?: (bucket: ElectiveBucket) => boolean,
  ) => {
    for (const bucket of pool) {
      const generic = isGenericAnyMatch(bucket.match);
      if (generic !== genericOnly) continue;
      if (matchesBucket(course, bucket.match)) {
        push({
          label: `${labelPrefix}${bucket.label}`,
          tier,
          active: isBucketActive ? isBucketActive(bucket) : false,
        });
      }
      for (const sub of bucket.subs) {
        const subGeneric = isGenericAnyMatch(sub.match);
        if (subGeneric !== genericOnly) continue;
        if (matchesBucket(course, sub.match)) {
          push({
            label: `${labelPrefix}${sub.label}`,
            tier,
            active: isBucketActive ? isBucketActive(bucket) : false,
          });
        }
      }
    }
  };

  // 4. Specific Major Elective Buckets & Choice-Group Elective Fallbacks
  if (model) {
    collectMatchingBuckets(
      model.buckets,
      "major-elective",
      false,
      "",
      (b) => Boolean(majorBucketAllocs?.get(b.key)?.assignedCodes.includes(code)),
    );

    for (const group of model.chooseGroups) {
      if (
        group.elective &&
        !group.options.some((opt) => codeWithEquivs.has(opt)) &&
        matchesBucket(course, group.elective.match)
      ) {
        push({
          label: group.elective.label,
          tier: "major-elective",
          active: isConsumedByMajorCore && !matchedReq,
        });
      }
    }

    // 5. Constrained Breadth Buckets
    collectMatchingBuckets(
      model.breadth,
      "breadth",
      false,
      "",
      (b) => breadthAllocs?.assignedBucketOf.get(code) === b.key,
    );
  }

  // 6. Minor Elective Buckets (constrained)
  if (minorModel) {
    collectMatchingBuckets(
      [...minorModel.buckets, ...minorModel.breadth],
      "minor-elective",
      false,
      "Minor: ",
      (b) => Boolean(minorBucketAllocs?.get(b.key)?.assignedCodes.includes(code)),
    );
  }

  // 7. Generic / Open Electives (e.g. "Any elective") last
  if (model) {
    collectMatchingBuckets(
      model.buckets,
      "breadth",
      true,
      "",
      (b) => Boolean(majorBucketAllocs?.get(b.key)?.assignedCodes.includes(code)),
    );
    collectMatchingBuckets(
      model.breadth,
      "breadth",
      true,
      "",
      (b) => breadthAllocs?.assignedBucketOf.get(code) === b.key,
    );
  }

  return entries;
}

function CourseDetailsModal({
  selectedCourse,
  terms,
  startYear,
  catalogMap,
  offeringsMap,
  offeringContext,
  equivMap,
  customs,
  model,
  program,
  specializationProgram,
  specDelta,
  minorProgram,
  minorModel,
  onClose,
  onRemove,
}: {
  selectedCourse: { code: string; termIndex: number; slotIndex: number };
  terms: PlannerTerm[];
  startYear: number;
  catalogMap: Map<string, CatalogCourse>;
  offeringsMap: Map<string, OfferingEntry>;
  offeringContext: OfferingContext;
  equivMap: Map<string, Set<string>>;
  customs: Map<string, CustomCourse>;
  model: RequirementModel | null;
  program: DegreeProgramDetail | null;
  specializationProgram: DegreeProgramDetail | null;
  specDelta: ReturnType<typeof computeSpecializationDelta> | null;
  minorProgram: DegreeProgramDetail | null;
  minorModel: RequirementModel | null;
  onClose: () => void;
  onRemove: () => void;
}) {
  const backdropCloseProps = useBackdropClose(onClose);
  useEscapeClose(onClose, true);
  const course = courseOf(selectedCourse.code, catalogMap, customs);
  const term = terms[selectedCourse.termIndex];
  const calYear = term
    ? termCalendarYear(startYear, term.year, term.season)
    : startYear;
  const academicBaseYear = term ? startYear + (term.year - 1) : startYear;
  const flag = prereqFlag(
    selectedCourse.code,
    selectedCourse.termIndex,
    terms,
    catalogMap,
    offeringsMap,
    customs,
    { startYear, context: offeringContext, equivMap, program, minorProgram },
  );
  const equivalentCodes = [...(equivMap.get(selectedCourse.code) ?? [])].sort();
  const isCustom = customs.has(selectedCourse.code);
  const isTransfer = Boolean(
    isCustom && customs.get(selectedCourse.code)?.transfer,
  );
  const yearOfferings = seasonsOf(selectedCourse.code, offeringsMap, customs, {
    academicBaseYear,
    context: offeringContext,
  });
  const futureCaveat = term
    ? futureOfferingCaveat(
        selectedCourse.code,
        term.season,
        calYear,
        offeringsMap,
        customs,
        offeringContext,
      )
    : null;
  const countsToward = course
    ? computeCountsTowardEntries({
        code: selectedCourse.code,
        course,
        model,
        specializationProgram,
        specDelta,
        minorModel,
        minorProgram,
        equivMap,
        terms,
        catalogMap,
        customs,
      })
    : [];

  return (
    <div
      {...backdropCloseProps}
      className="fixed inset-0 z-[1300] flex items-center justify-center bg-[#0b1018]/55 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-accent-ink">
                {selectedCourse.code}
              </span>
              <span className="rounded-md bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary tabular-nums">
                {creditsOf(selectedCourse.code, catalogMap, customs)} cr
              </span>
              {term && (
                <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
                  {term.season} {calYear}
                </span>
              )}
              {isTransfer && (
                <span className="rounded-md bg-secondary-soft px-2 py-0.5 text-[11px] font-medium text-ink-secondary">
                  Transfer credit
                </span>
              )}
              {isCustom && !isTransfer && (
                <span className="rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  Custom course
                </span>
              )}
            </div>
            <h3 className="mt-1.5 text-lg font-semibold text-ink">
              {displayCourseTitle(course)}
            </h3>
            {course &&
              !("custom" in course) &&
              (course.subject_name || course.faculty) && (
                <p className="mt-0.5 text-xs text-ink-muted">
                  {[course.subject_name, course.faculty]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            {equivalentCodes.length > 0 && (
              <p className="mt-1 text-xs text-ink-secondary">
                Equivalent / Formerly:{" "}
                <span className="font-mono font-medium text-ink">
                  {equivalentCodes.join(", ")}
                </span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-lg leading-none text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink"
            aria-label="Close course details"
          >
            &times;
          </button>
        </div>

        {flag && (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 text-xs font-medium ${
              flag.cls === "bad"
                ? "border-warning-line bg-warning-soft text-warning"
                : "border-accent-line bg-accent-soft text-accent-ink"
            }`}
          >
            {flag.icon === "i" ? "Notice:" : flag.icon} {flag.title}
          </div>
        )}

        <div className="mt-4 space-y-2.5 border-t border-line-subtle pt-3 text-xs">
          <div className="flex justify-between gap-4">
            <span className="shrink-0 text-ink-muted">
              Offerings ({academicBaseYear}–{academicBaseYear + 1})
            </span>
            <span className="text-right font-medium text-ink">
              {yearOfferings.length > 0
                ? yearOfferings.join(" · ")
                : `Not offered in ${academicBaseYear}–${academicBaseYear + 1}`}
            </span>
          </div>
          {futureCaveat && flag?.title !== futureCaveat && (
            <div className="rounded-lg border border-amber-200/80 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-300">
              ℹ {futureCaveat}
            </div>
          )}

          {course && !("custom" in course) && (
            <div className="flex justify-between gap-4">
              <span className="shrink-0 text-ink-muted">
                Prerequisites
              </span>
              <span className="text-right text-ink-secondary">
                {course.prerequisite_text ||
                  (course.prerequisite_codes.length > 0
                    ? course.prerequisite_codes.join(", ")
                    : "None")}
              </span>
            </div>
          )}

          {course &&
            !("custom" in course) &&
            (course.corequisite_text ||
              (course.corequisite_codes ?? []).length > 0) && (
              <div className="flex justify-between gap-4">
                <span className="shrink-0 text-ink-muted">Corequisites</span>
                <span className="text-right text-ink-secondary">
                  {course.corequisite_text ||
                    (course.corequisite_codes ?? []).join(", ")}
                </span>
              </div>
            )}

          {course &&
            !("custom" in course) &&
            (course.credit_restriction_text ||
              (course.credit_restriction_codes ?? []).length > 0) && (
              <div className="flex justify-between gap-4">
                <span className="shrink-0 text-ink-muted">
                  Credit restrictions
                </span>
                <span className="text-right text-ink-secondary">
                  {course.credit_restriction_text ||
                    (course.credit_restriction_codes ?? []).join(", ")}
                </span>
              </div>
            )}

          {course &&
            !("custom" in course) &&
            (course.mutual_exclusion_text ||
              (course.mutual_exclusion_codes ?? []).length > 0) && (
              <div className="flex justify-between gap-4">
                <span className="shrink-0 text-ink-muted">
                  Mutual exclusions
                </span>
                <span className="text-right text-ink-secondary">
                  {course.mutual_exclusion_text ||
                    (course.mutual_exclusion_codes ?? []).join(", ")}
                </span>
              </div>
            )}

          {course &&
            !("custom" in course) &&
            course.banner_restrictions_text && (
              <div className="flex justify-between gap-4">
                <span className="shrink-0 text-ink-muted">
                  Enrollment restrictions
                </span>
                <span className="text-right text-ink-secondary">
                  {course.banner_restrictions_text}
                </span>
              </div>
            )}

          {course &&
            !("custom" in course) &&
            course.recommended_text && (() => {
              const prior = new Set<string>();
              for (let i = 0; i < selectedCourse.termIndex; i++) {
                for (const s of terms[i]?.slots ?? []) {
                  if (s) prior.add(s);
                }
              }
              for (const c of customs.values()) {
                if (c.transfer) prior.add(c.code);
              }
              const recCodes = course.recommended_codes ?? [];
              const missingRec = recCodes.filter(
                (rc) => !findEquivalentInSet(rc, prior, equivMap),
              );
              const allRecMet =
                recCodes.length > 0 && missingRec.length === 0;
              return (
                <div className="flex items-start justify-between gap-4">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                      allRecMet
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    }`}
                  >
                    {allRecMet ? "✓ Recommended" : "⚠ Recommended"}
                  </span>
                  <span className="text-right text-ink-secondary">
                    {course.recommended_text}
                  </span>
                </div>
              );
            })()}

          {countsToward.length > 0 && (
            <div className="flex items-start justify-between gap-4">
              <span className="shrink-0 pt-0.5 text-ink-muted">
                Counts toward
              </span>
              <div className="flex flex-wrap justify-end gap-1.5">
                {countsToward.map((entry) => {
                  const badgeClass =
                    entry.tier === "major-core"
                      ? "border-accent-line bg-accent-soft font-medium text-accent-ink"
                      : entry.tier === "spec-core"
                        ? "border-teal-300/90 bg-teal-50/80 font-medium text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300"
                        : entry.tier === "minor-core"
                          ? "border-line-strong bg-secondary-soft font-medium text-ink"
                          : entry.tier === "major-elective"
                            ? "border-positive-line bg-positive-soft font-medium text-positive"
                            : entry.tier === "minor-elective"
                              ? "border-line bg-secondary-soft text-ink-secondary"
                              : "border-line bg-surface-subtle text-ink-secondary";

                  return (
                    <span
                      key={entry.label}
                      title={
                        entry.active
                          ? "Actively satisfies this requirement in your current plan"
                          : "Eligible requirement bucket for this course"
                      }
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] ${badgeClass}`}
                    >
                      {entry.label}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-line-subtle pt-3">
          <div>
            {course && !("custom" in course) && course.calendar_url && (
              <a
                href={course.calendar_url}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-accent-ink hover:underline"
              >
                View in Academic Calendar &rarr;
              </a>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRemove}
              className="rounded-lg border border-danger-line px-3 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
            >
              Remove from term
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
