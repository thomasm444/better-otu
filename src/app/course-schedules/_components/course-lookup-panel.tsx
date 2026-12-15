"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  evalBannerRestrictions,
  evalPrereq,
  type PrereqEvalContext,
} from "@/lib/degree-planner";
import type { ElectiveMatch } from "@/lib/degree-types";
import {
  DAYS_OF_WEEK,
  ELECTIVE_PRESETS,
  THEME_STYLES,
  checkSectionFit,
  findValidSectionComboForCourse,
  formatTimeDisplay,
  type BlockedTimeSlot,
  type ColorTheme,
  type CourseComponentType,
  type DayOfWeek,
  type PlannedCourseEntry,
  type ProfessorSalaryRecord,
  type ScheduleBlock,
  type ScheduleCourseGroup,
  type ScheduleSection,
  type SectionGridPickerComponent,
  type SectionGridPickerTarget,
  type SectionRmpInfo,
  type TermScheduleCatalog,
} from "../types";
import { RmpStarBadge } from "./rmp-badge";
import {
  InstructorProfilePopover,
  buildProfProfileAnchor,
  type InstructorProfileState,
} from "./instructor-profile-popover";
import { useBackdropClose } from "@/hooks/use-backdrop-close";
import {
  FilterDropdown,
  SelectDropdown,
  type DropdownOption,
} from "@/components/select-dropdown";

const LEVEL_OPTIONS = [
  { value: "1000", label: "1000-level" },
  { value: "2000", label: "2000-level" },
  { value: "3000", label: "3000-level" },
  { value: "4000", label: "4000-level" },
  { value: "5000+", label: "5000+ Grad" },
] as const;

interface CourseLookupPanelProps {
  catalog: TermScheduleCatalog;
  courseMap: Map<string, ScheduleCourseGroup>;
  plannedCourses: PlannedCourseEntry[];
  activeBlocks: ScheduleBlock[];
  customBlocks: ScheduleBlock[];
  blockedSlots: BlockedTimeSlot[];
  completedCourses: string[];
  expandedCompletedSet: Set<string>;
  programElectives?: Array<{ id: string; label: string; match: ElectiveMatch }>;
  focusedCourseCode: string | null;
  hydratedKey?: string | null;
  gridSectionPickers?: SectionGridPickerTarget[];
  onChangeGridSectionPickers?: (
    updater:
      | SectionGridPickerTarget[]
      | ((prev: SectionGridPickerTarget[]) => SectionGridPickerTarget[]),
  ) => void;
  isEditMode: boolean;
  onEnableEditMode: () => void;
  onClearPlanner: () => void;
  onClearFocus: () => void;
  onAddCourse: (
    courseCode: string,
    mode: "planned" | "exploring",
    preferredCrns?: Record<string, string>,
  ) => void;
  onSelectSection: (
    courseCode: string,
    component: CourseComponentType,
    crn: string,
  ) => void;
  onRemoveCourse: (courseCode: string) => void;
  onSetCourseMode: (courseCode: string, mode: "planned" | "exploring") => void;
  onToggleCourseVisibility: (courseCode: string) => void;
  onToggleAllCoursesVisibility?: () => void;
  onChangeCourseColor: (courseCode: string, color: ColorTheme) => void;
  onAutoFitAll: () => void;
  onAutoFitUnselected?: () => void;
  onAddCustomBlock: (block: ScheduleBlock) => void;
  onRemoveCustomBlock: (id: string) => void;
  onClearCustomBlocks?: () => void;
  isCustomBlockDragMode?: boolean;
  onToggleCustomBlockDragMode?: () => void;
  onCustomBlockDraftChange?: (draft: {
    courseCode: string;
    title: string;
    room?: string;
    weekPattern: "both" | "week1" | "week2";
    color: ColorTheme;
  }) => void;
  onAddCompletedCourse: (code: string) => void;
  onRemoveCompletedCourse: (code: string) => void;
  onHoverSection: (section: ScheduleSection | null) => void;
  showRmp?: boolean;
  defaultYearOfStudy?: number | null;
  prereqEvalContext?: PrereqEvalContext;
  searchTabTrigger?: number;
  plannedTabTrigger?: number;
  onSelectPreviewTerm?: (previewTerm: string | null) => void;
  loadingPreviewTerm?: boolean;
}

function FixedWidthSwapLabel({
  label,
  first,
  second,
}: {
  label: string;
  first: string;
  second: string;
}) {
  return (
    <span className="inline-grid place-items-center">
      <span className="col-start-1 row-start-1 whitespace-nowrap">{label}</span>
      <span
        className="invisible col-start-1 row-start-1 whitespace-nowrap"
        aria-hidden="true"
      >
        {first}
      </span>
      <span
        className="invisible col-start-1 row-start-1 whitespace-nowrap"
        aria-hidden="true"
      >
        {second}
      </span>
    </span>
  );
}

const COMPONENT_LABELS: Record<CourseComponentType, string> = {
  LEC: "Lecture",
  LAB: "Lab",
  TUT: "Tutorial",
  SEM: "Seminar",
  OTHER: "Other",
};

function describeSectionSlots(sec: ScheduleSection): string {
  if (sec.isAsync || sec.meetings.length === 0) {
    return sec.isOnline ? "Asynchronous Online (No fixed time)" : "TBA / Unscheduled";
  }
  const dayShort: Record<DayOfWeek, string> = {
    monday: "Mon",
    tuesday: "Tue",
    wednesday: "Wed",
    thursday: "Thu",
    friday: "Fri",
    saturday: "Sat",
    sunday: "Sun",
  };

  // Group identical time + room across multiple days
  const grouped = new Map<string, string[]>();
  for (const m of sec.meetings) {
    const key = `${m.startTime}|${m.endTime}|${m.location}`;
    const list = grouped.get(key) ?? [];
    list.push(dayShort[m.day]);
    grouped.set(key, list);
  }

  return [...grouped.entries()]
    .map(([key, days]) => {
      const [s, e, loc] = key.split("|");
      const timeRange = `${formatTimeDisplay(s)}–${formatTimeDisplay(e)}`;
      return [days.join("/"), timeRange, loc].filter(Boolean).join(" · ");
    })
    .join(" • ");
}

function getCourseCardRmp(
  course: ScheduleCourseGroup | undefined,
  entry?: PlannedCourseEntry,
  fallbackToCatalog = false,
): SectionRmpInfo | null {
  if (!course) return null;

  if (entry) {
    for (const comp of course.requiredComponents) {
      const crn = entry.selectedCrns[comp];
      if (!crn) continue;
      const sec = course.sections.find((s) => s.crn === crn);
      if (sec?.rmp?.avgRating != null) return sec.rmp;
    }
    for (const crn of Object.values(entry.selectedCrns)) {
      if (!crn) continue;
      const sec = course.sections.find((s) => s.crn === crn);
      if (sec?.rmp?.avgRating != null) return sec.rmp;
    }
  }

  if (!fallbackToCatalog) return null;

  const ratedLec = course.sections.find(
    (s) => s.component === "LEC" && s.rmp?.avgRating != null,
  );
  if (ratedLec?.rmp) return ratedLec.rmp;

  const anyRated = course.sections.find((s) => s.rmp?.avgRating != null);
  return anyRated?.rmp ?? null;
}

/**
 * Strips unmatched closing parentheses from stored catalog prerequisite strings
 * (e.g. `BUSI 1130U or (BUSI 2150U) and BUSI 2160U )`) while keeping balanced groups intact.
 */
function sanitizePrerequisiteText(text: string): string {
  let depth = 0;
  let cleaned = "";
  for (const ch of text) {
    if (ch === "(") {
      depth += 1;
      cleaned += ch;
    } else if (ch === ")") {
      if (depth > 0) {
        depth -= 1;
        cleaned += ch;
      }
    } else {
      cleaned += ch;
    }
  }
  return cleaned
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function CourseLookupPanel({
  catalog,
  courseMap,
  plannedCourses,
  activeBlocks,
  customBlocks,
  blockedSlots,
  completedCourses,
  expandedCompletedSet,
  programElectives = [],
  focusedCourseCode,
  hydratedKey = null,
  gridSectionPickers = [],
  onChangeGridSectionPickers,
  isEditMode,
  onClearPlanner,
  onClearFocus,
  onAddCourse,
  onSelectSection,
  onRemoveCourse,
  onSetCourseMode,
  onToggleCourseVisibility,
  onToggleAllCoursesVisibility,
  onChangeCourseColor,
  onAutoFitAll,
  onAutoFitUnselected,
  onAddCustomBlock,
  onRemoveCustomBlock,
  onClearCustomBlocks,
  isCustomBlockDragMode = false,
  onToggleCustomBlockDragMode,
  onCustomBlockDraftChange,
  onAddCompletedCourse,
  onRemoveCompletedCourse,
  onHoverSection,
  showRmp = false,
  defaultYearOfStudy = null,
  prereqEvalContext,
  searchTabTrigger = 0,
  plannedTabTrigger = 0,
  onSelectPreviewTerm,
  loadingPreviewTerm = false,
}: CourseLookupPanelProps) {
  const preferredLevel = useMemo(() => {
    if (
      defaultYearOfStudy == null ||
      !Number.isFinite(defaultYearOfStudy) ||
      defaultYearOfStudy < 1 ||
      defaultYearOfStudy > 4
    ) {
      return null;
    }
    return Math.trunc(defaultYearOfStudy) * 1000;
  }, [defaultYearOfStudy]);

  const [panelTab, setPanelTab] = useState<"search" | "planned">("planned");
  const lastAutoTabKeyRef = useRef<string | null>(null);
  const lastSearchTriggerRef = useRef(0);
  const [query, setQuery] = useState("");
  const [electiveId, setElectiveId] = useState<string>("all");
  const [selectedSubjects, setSelectedSubjects] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedLevels, setSelectedLevels] = useState<Set<string> | null>(
    null,
  );

  const subjectOptions = useMemo<DropdownOption[]>(() => {
    const nameBySubject = new Map<string, string>();
    const hasUndergrad = new Set<string>();
    const hasGrad = new Set<string>();
    for (const c of catalog.courses) {
      if (c.subjectName && !nameBySubject.has(c.subject)) {
        nameBySubject.set(c.subject, c.subjectName);
      }
      if (c.level >= 5000) {
        hasGrad.add(c.subject);
      } else {
        hasUndergrad.add(c.subject);
      }
    }

    const regularSubjects: string[] = [];
    const gradOnlySubjects: string[] = [];
    for (const s of catalog.subjects) {
      if (hasGrad.has(s) && !hasUndergrad.has(s)) {
        gradOnlySubjects.push(s);
      } else {
        regularSubjects.push(s);
      }
    }

    return [...regularSubjects, ...gradOnlySubjects].map((s) => {
      const name = nameBySubject.get(s);
      return {
        value: s,
        label: s,
        title: name ?? s,
        searchText: name ?? undefined,
      };
    });
  }, [catalog.courses, catalog.subjects]);

  // Smart filters
  const [filterFits, setFilterFits] = useState(false);
  const [filterPrereq, setFilterPrereq] = useState(false);
  const [filterOnline, setFilterOnline] = useState(false);
  const [filterAsync, setFilterAsync] = useState(false);
  const [filterLectureOnly, setFilterLectureOnly] = useState(false);
  const [filterOpenSeats, setFilterOpenSeats] = useState(false);
  const [filterBiweekly, setFilterBiweekly] = useState(false);

  const [expandedCourses, setExpandedCourses] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedDescriptions, setExpandedDescriptions] = useState<Set<string>>(
    () => new Set(),
  );
  const [activeCompTab, setActiveCompTab] = useState<
    Record<string, CourseComponentType>
  >({});
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [profProfile, setProfProfile] =
    useState<InstructorProfileState | null>(null);

  const openProfProfile = (
    e: React.MouseEvent<HTMLButtonElement>,
    name: string,
    courseCode: string,
    rmp: SectionRmpInfo | null,
    salaries: ProfessorSalaryRecord[],
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setProfProfile({
      name,
      courseCode,
      rmp,
      salaries,
      anchor: buildProfProfileAnchor(rect),
    });
  };

  const renderCourseProfTrigger = (
    course: ScheduleCourseGroup | undefined,
    entry: PlannedCourseEntry | undefined,
    selectedRmp: SectionRmpInfo | null,
    inline = false,
  ) => {
    if (!course) return null;

    let profSections: typeof course.sections = [];
    if (entry) {
      const lecCrn = entry.selectedCrns["LEC"];
      const preferredCrn = lecCrn ?? Object.values(entry.selectedCrns)[0];
      const sec = preferredCrn
        ? course.sections.find((s) => s.crn === preferredCrn)
        : undefined;
      if (sec?.instructor?.trim()) {
        profSections = [sec];
      }
    }

    if (profSections.length === 0) {
      const lecWithProf = course.sections.filter(
        (s) => s.component === "LEC" && Boolean(s.instructor?.trim()),
      );
      const pool =
        lecWithProf.length > 0
          ? lecWithProf
          : course.sections.filter((s) => Boolean(s.instructor?.trim()));

      const byProf = new Map<string, (typeof course.sections)[number]>();
      for (const s of pool) {
        const key = s.instructor!.trim().toLowerCase();
        const existing = byProf.get(key);
        if (!existing || (!existing.rmp && s.rmp)) {
          byProf.set(key, s);
        }
      }
      profSections = [...byProf.values()].sort((a, b) => {
        const aMatchesCard =
          selectedRmp && a.rmp && a.rmp.fullName === selectedRmp.fullName
            ? 0
            : 1;
        const bMatchesCard =
          selectedRmp && b.rmp && b.rmp.fullName === selectedRmp.fullName
            ? 0
            : 1;
        if (aMatchesCard !== bMatchesCard) return aMatchesCard - bMatchesCard;
        const aRated = a.rmp?.avgRating != null ? 0 : 1;
        const bRated = b.rmp?.avgRating != null ? 0 : 1;
        return aRated - bRated;
      });
    }

    if (profSections.length === 0) return null;

    const resolveSalaries = (sec: (typeof course.sections)[number]) => {
      if (sec.salaries) return sec.salaries;
      const rmp = sec.rmp ?? (entry ? selectedRmp : null);
      if (!rmp) return [];
      return (
        catalog.salariesByRmpId?.[String(rmp.legacyId ?? rmp.fullName)] ?? []
      );
    };

    const marginClass = inline ? "" : "mt-0.5 ";

    if (!showRmp) {
      const names = profSections.map((s) => s.instructor!.trim()).join(" · ");
      return (
        <p
          className={`${marginClass}truncate text-[11px] text-slate-500 dark:text-slate-400`}
        >
          Prof: {names}
        </p>
      );
    }

    if (profSections.length === 1) {
      const sec = profSections[0];
      const profName = sec.instructor!.trim();
      const secRmp = sec.rmp ?? (entry ? selectedRmp : null) ?? null;
      return (
        <button
          type="button"
          onClick={(e) =>
            openProfProfile(
              e,
              profName,
              course.courseCode,
              secRmp,
              resolveSalaries(sec),
            )
          }
          className={`${marginClass}inline-flex max-w-full cursor-pointer items-center gap-1 truncate text-[11px] font-medium text-sky-700 hover:underline dark:text-sky-400`}
          title={`View ${profName}'s profile`}
        >
          <span className="truncate">Prof: {profName}</span>
        </button>
      );
    }

    return (
      <div
        className={`${marginClass}flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]`}
      >
        <span className="font-medium text-slate-500 dark:text-slate-400">
          Prof:
        </span>
        {profSections.map((sec, idx) => {
          const profName = sec.instructor!.trim();
          const secRmp = sec.rmp ?? null;
          return (
            <React.Fragment key={sec.crn}>
              {idx > 0 && (
                <span className="text-slate-400 dark:text-slate-500">·</span>
              )}
              <button
                type="button"
                onClick={(e) =>
                  openProfProfile(
                    e,
                    profName,
                    course.courseCode,
                    secRmp,
                    resolveSalaries(sec),
                  )
                }
                className="inline-flex max-w-full cursor-pointer items-center truncate font-medium text-sky-700 hover:underline dark:text-sky-400"
                title={`View ${profName}'s profile`}
              >
                <span className="truncate">{profName}</span>
              </button>
            </React.Fragment>
          );
        })}
      </div>
    );
  };

  // Completed courses editor popover
  const [completedOpen, setCompletedOpen] = useState(false);
  const [completedInput, setCompletedInput] = useState("");
  const [completedActiveIdx, setCompletedActiveIdx] = useState(0);

  // Custom block form
  const [customOpen, setCustomOpen] = useState(false);
  const [cxCode, setCxCode] = useState("");
  const [cxTitle, setCxTitle] = useState("");
  const [cxDay, setCxDay] = useState<DayOfWeek>("monday");
  const [cxStart, setCxStart] = useState("12:00");
  const [cxEnd, setCxEnd] = useState("13:00");
  const [cxRoom, setCxRoom] = useState("");
  const [cxWeek, setCxWeek] = useState<"both" | "week1" | "week2">("both");
  const [cxColor, setCxColor] = useState<ColorTheme>("teal");

  useEffect(() => {
    onCustomBlockDraftChange?.({
      courseCode: cxCode,
      title: cxTitle,
      room: cxRoom || undefined,
      weekPattern: cxWeek,
      color: cxColor,
    });
  }, [cxCode, cxTitle, cxRoom, cxWeek, cxColor, onCustomBlockDraftChange]);

  // Auto-select Course Lookup when hydrated with no courses; otherwise keep My Courses first
  useEffect(() => {
    if (!hydratedKey || lastAutoTabKeyRef.current === hydratedKey) return;
    const isInitialHydration = lastAutoTabKeyRef.current === null;
    lastAutoTabKeyRef.current = hydratedKey;
    if (isInitialHydration && lastSearchTriggerRef.current > 0) return;
    if (plannedCourses.length === 0 && customBlocks.length === 0) {
      setPanelTab("search");
    } else {
      setPanelTab("planned");
    }
  }, [hydratedKey, plannedCourses.length, customBlocks.length]);

  // Switch directly to Course Lookup when triggered from the outer mobile tab bar
  useEffect(() => {
    if (!searchTabTrigger || lastSearchTriggerRef.current === searchTabTrigger) {
      return;
    }
    lastSearchTriggerRef.current = searchTabTrigger;
    setPanelTab("search");
  }, [searchTabTrigger]);

  // Switch directly to My Courses when triggered (e.g. degree plan import or edit with unselected sections)
  const lastPlannedTriggerRef = useRef(0);
  useEffect(() => {
    if (
      !plannedTabTrigger ||
      lastPlannedTriggerRef.current === plannedTabTrigger
    ) {
      return;
    }
    lastPlannedTriggerRef.current = plannedTabTrigger;
    setPanelTab("planned");
  }, [plannedTabTrigger]);

  // React to "Switch Section" click from the timetable grid
  useEffect(() => {
    if (!focusedCourseCode) return;
    const timer = setTimeout(() => {
      setPanelTab("planned");
      setExpandedCourses(new Set([focusedCourseCode]));
      setExpandedDescriptions((prev) =>
        prev.has(focusedCourseCode) ? prev : new Set(),
      );
      onClearFocus();
    }, 0);
    return () => clearTimeout(timer);
  }, [focusedCourseCode, onClearFocus]);

  const plannedByCode = useMemo(
    () => new Map(plannedCourses.map((p) => [p.courseCode, p])),
    [plannedCourses],
  );

  const { catalogLookupList, titleByCode } = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of catalog.courses) {
      map.set(c.courseCode.toUpperCase(), c.title || c.courseCode);
    }
    for (const item of catalog.allCatalogCourses ?? []) {
      const upper = item.code.toUpperCase();
      if (!map.has(upper)) {
        map.set(upper, item.title);
      }
    }
    const items = Array.from(map.entries())
      .map(([code, title]) => ({ code, title }))
      .sort((a, b) => a.code.localeCompare(b.code, "en"));
    return { catalogLookupList: items, titleByCode: map };
  }, [catalog.allCatalogCourses, catalog.courses]);

  const completedSuggestions = useMemo(() => {
    const q = completedInput.trim().toLowerCase();
    if (!q) return [];
    const compactQ = q.replace(/\s+/g, "");
    const existing = new Set(
      completedCourses.map((c) => c.trim().toUpperCase()),
    );

    const prefixMatches: Array<{ code: string; title: string }> = [];
    const codeMatches: Array<{ code: string; title: string }> = [];
    const titleMatches: Array<{ code: string; title: string }> = [];

    for (const item of catalogLookupList) {
      const upperCode = item.code.toUpperCase();
      if (existing.has(upperCode)) continue;
      const codeLower = upperCode.toLowerCase();
      const compactCode = codeLower.replace(/\s+/g, "");
      const titleLower = item.title.toLowerCase();

      if (codeLower.startsWith(q) || compactCode.startsWith(compactQ)) {
        prefixMatches.push(item);
      } else if (codeLower.includes(q) || compactCode.includes(compactQ)) {
        codeMatches.push(item);
      } else if (titleLower.includes(q)) {
        titleMatches.push(item);
      }
    }

    return [...prefixMatches, ...codeMatches, ...titleMatches].slice(0, 8);
  }, [completedInput, catalogLookupList, completedCourses]);

  const safeCompletedIdx = Math.min(
    completedActiveIdx,
    Math.max(0, completedSuggestions.length - 1),
  );

  const allElectiveOptions = useMemo(() => {
    const seenIds = new Set<string>();
    const combined: Array<{ id: string; label: string; match: ElectiveMatch }> = [];
    for (const pe of programElectives) {
      const id = `prog:${pe.id}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      combined.push({
        id,
        label: `Program: ${pe.label}`,
        match: pe.match,
      });
    }
    for (const p of ELECTIVE_PRESETS) {
      if (seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      combined.push({
        id: p.id,
        label: p.label,
        match: p.match,
      });
    }
    return combined;
  }, [programElectives]);

  const electiveDropdownOptions = useMemo<DropdownOption[]>(
    () =>
      allElectiveOptions.map((opt) => ({
        value: opt.id,
        label: opt.label,
      })),
    [allElectiveOptions],
  );

  const selectedElectiveSet = useMemo(
    () => (electiveId === "all" ? new Set<string>() : new Set([electiveId])),
    [electiveId],
  );

  const selectElectivePreset = (id: string) => {
    if (id === "all") {
      setElectiveId("all");
      setSelectedSubjects(new Set());
      setSelectedLevels(new Set());
      setVisibleLimit(30);
      return;
    }

    const preset = allElectiveOptions.find((o) => o.id === id);
    if (!preset) return;

    const { match } = preset;
    const catalogSubjectSet = new Set(catalog.subjects);
    const nextSubjects = new Set<string>();
    const hasSubjectConstraint =
      Boolean(match.subjects?.length) ||
      Boolean(match.faculties?.length) ||
      Boolean(match.exclude_subjects?.length) ||
      Boolean(match.exclude_faculties?.length);

    if (hasSubjectConstraint) {
      if (match.subjects?.length) {
        for (const s of match.subjects) {
          if (catalogSubjectSet.has(s)) nextSubjects.add(s);
        }
      }
      if (match.faculties?.length) {
        const facultySet = new Set(match.faculties);
        const explicitSubjects = new Set(match.subjects ?? []);
        for (const c of catalog.courses) {
          if (
            c.subject === "SCCO" &&
            facultySet.has("Faculty of Science") &&
            !explicitSubjects.has("SCCO")
          ) {
            continue;
          }
          if (c.faculty && facultySet.has(c.faculty)) {
            nextSubjects.add(c.subject);
          }
        }
      }
      if (!match.subjects?.length && !match.faculties?.length) {
        for (const s of catalog.subjects) {
          nextSubjects.add(s);
        }
      }
      if (match.exclude_subjects?.length) {
        for (const s of match.exclude_subjects) {
          nextSubjects.delete(s);
        }
      }
      if (match.exclude_faculties?.length) {
        const excludeFacultySet = new Set(match.exclude_faculties);
        for (const c of catalog.courses) {
          if (c.faculty && excludeFacultySet.has(c.faculty)) {
            nextSubjects.delete(c.subject);
          }
        }
      }
      if (
        catalog.subjects.length > 0 &&
        nextSubjects.size === catalog.subjects.length
      ) {
        nextSubjects.clear();
      }
    }

    const nextLevels = new Set<string>();
    if (match.min_level != null || match.max_level != null) {
      for (const opt of LEVEL_OPTIONS) {
        if (opt.value === "5000+") continue;
        const lvl = Number(opt.value);
        const minOk = match.min_level == null || lvl >= match.min_level;
        const maxOk = match.max_level == null || lvl <= match.max_level;
        if (minOk && maxOk) {
          nextLevels.add(opt.value);
        }
      }
      if (nextLevels.size === LEVEL_OPTIONS.length) {
        nextLevels.clear();
      }
    } else {
      // Presets never include 5000+ level
      nextLevels.add("1000");
      nextLevels.add("2000");
      nextLevels.add("3000");
      nextLevels.add("4000");
    }

    setElectiveId(id);
    setSelectedSubjects(nextSubjects);
    setSelectedLevels(nextLevels);
    setVisibleLimit(30);
  };

  const deferredQuery = useDeferredValue(query);

  const courseSearchIndex = useMemo(() => {
    const map = new Map<
      string,
      {
        codeLower: string;
        compactCode: string;
        titleLower: string;
        descLower: string;
        secSearchLower: string;
      }
    >();
    for (const c of catalog.courses) {
      map.set(c.courseCode, {
        codeLower: c.courseCode.toLowerCase(),
        compactCode: `${c.subject}${c.courseNumber}`.toLowerCase(),
        titleLower: c.title.toLowerCase(),
        descLower: (c.description ?? "").toLowerCase(),
        secSearchLower: c.sections
          .map((s) => `${s.crn} ${(s.instructor ?? "").toLowerCase()}`)
          .join("\n"),
      });
    }
    return map;
  }, [catalog.courses]);

  const completedOrPlannedSet = useMemo(() => {
    const out = new Set(expandedCompletedSet);
    for (const entry of plannedCourses) {
      if (entry.mode === "planned") {
        out.add(entry.courseCode.trim().toUpperCase());
      }
    }
    return out;
  }, [expandedCompletedSet, plannedCourses]);

  const prereqByCourse = useMemo(() => {
    const map = new Map<
      string,
      {
        prereqStatus: boolean | null;
        missingPrereqs: string[];
        bannerBlockedReason?: string | null;
      }
    >();
    for (const course of catalog.courses) {
      const isGrad = course.level >= 5000;
      const concCodes = course.prerequisiteConcurrencyCodes ?? [];
      const missingConc = concCodes.filter(
        (dep) => !completedOrPlannedSet.has(dep.trim().toUpperCase()),
      );

      let prereqStatus = isGrad
        ? false
        : !course.prerequisiteAst && course.prerequisiteText
          ? null
          : evalPrereq(
              course.prerequisiteAst,
              expandedCompletedSet,
              prereqEvalContext,
            );

      const missingPrereqs =
        prereqStatus === false
          ? course.prerequisiteCodes.filter(
              (dep) => !expandedCompletedSet.has(dep),
            )
          : [];

      if (!isGrad && concCodes.length > 0) {
        if (missingConc.length > 0) {
          prereqStatus = false;
          for (const dep of missingConc) {
            if (!missingPrereqs.includes(dep)) missingPrereqs.push(dep);
          }
        } else if (prereqStatus === true && !course.prerequisiteAst) {
          prereqStatus = true;
        }
      }

      const coreqCodes = course.corequisiteCodes ?? [];
      if (!isGrad && (course.corequisiteAst || coreqCodes.length > 0)) {
        const coreqEval = course.corequisiteAst
          ? evalPrereq(
              course.corequisiteAst,
              completedOrPlannedSet,
              prereqEvalContext,
            )
          : coreqCodes.every((dep) =>
              completedOrPlannedSet.has(dep.trim().toUpperCase()),
            );
        if (coreqEval === false) {
          prereqStatus = false;
          for (const dep of coreqCodes) {
            if (
              !completedOrPlannedSet.has(dep.trim().toUpperCase()) &&
              !missingPrereqs.includes(dep)
            ) {
              missingPrereqs.push(dep);
            }
          }
        }
      }

      const bannerRestr = evalBannerRestrictions(
        course.bannerRestrictions,
        prereqEvalContext,
      );
      const bannerBlockedReason =
        bannerRestr.status === "blocked" ? (bannerRestr.reason ?? null) : null;
      if (bannerRestr.status === "blocked") {
        prereqStatus = false;
      }

      if (isGrad && missingPrereqs.length === 0) {
        missingPrereqs.push("Graduate Standing");
      } else if (prereqStatus === false && missingPrereqs.length === 0) {
        missingPrereqs.push(bannerBlockedReason || "Year / Credit req");
      }
      map.set(course.courseCode, {
        prereqStatus,
        missingPrereqs,
        bannerBlockedReason,
      });
    }
    return map;
  }, [
    catalog.courses,
    expandedCompletedSet,
    completedOrPlannedSet,
    prereqEvalContext,
  ]);

  const fitComboByCourse = useMemo(() => {
    const map = new Map<string, Record<string, string> | null>();
    for (const course of catalog.courses) {
      map.set(
        course.courseCode,
        findValidSectionComboForCourse(course, activeBlocks, blockedSlots, {
          requireOnline: filterOnline,
          requireAsync: filterAsync,
          requireOpenSeats: filterOpenSeats,
          ignoreCourseCode: course.courseCode,
        }),
      );
    }
    return map;
  }, [
    catalog.courses,
    activeBlocks,
    blockedSlots,
    filterOnline,
    filterAsync,
    filterOpenSeats,
  ]);

  // Filter & rank courses using precomputed search, prereq, and fit indices
  const { filteredCourses, effectiveLevelFilters } = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const compactQ = q.replace(/\s+/g, "");

    const matched: Array<{
      course: ScheduleCourseGroup;
      prereqStatus: boolean | null;
      missingPrereqs: string[];
      fitCombo: Record<string, string> | null;
    }> = [];

    for (const course of catalog.courses) {
      if (
        selectedSubjects.size > 0 &&
        !selectedSubjects.has(course.subject)
      ) {
        continue;
      }

      if (filterOnline && !course.isFullyOnlineCapable) continue;
      if (filterAsync && !course.isFullyAsyncCapable) continue;
      if (filterLectureOnly && !course.isLectureOnly) continue;
      if (filterOpenSeats && !course.hasOpenSeats) continue;
      if (filterBiweekly && !course.hasBiweeklyComponent) continue;

      if (q) {
        const idx = courseSearchIndex.get(course.courseCode);
        if (
          !idx ||
          (!idx.codeLower.includes(q) &&
            !idx.compactCode.includes(compactQ) &&
            !idx.titleLower.includes(q) &&
            !idx.descLower.includes(q) &&
            !idx.secSearchLower.includes(q))
        ) {
          continue;
        }
      }

      const prereqInfo = prereqByCourse.get(course.courseCode) ?? {
        prereqStatus: null,
        missingPrereqs: [],
      };
      if (filterPrereq && prereqInfo.prereqStatus === false) continue;

      const fitCombo = fitComboByCourse.get(course.courseCode) ?? null;
      if (filterFits && !fitCombo) continue;

      matched.push({
        course,
        prereqStatus: prereqInfo.prereqStatus,
        missingPrereqs: prereqInfo.missingPrereqs,
        fitCombo,
      });
    }

    const matchesLevels = (level: number, levels: Set<string>) => {
      if (levels.size === 0) return true;
      for (const f of levels) {
        if (f === "5000+" && level >= 5000) return true;
        if (f !== "5000+" && level === Number(f)) return true;
      }
      return false;
    };

    const baseLevels =
      selectedLevels ??
      (preferredLevel !== null
        ? new Set([String(preferredLevel)])
        : new Set<string>());

    const isAutoPreferred =
      selectedLevels === null && preferredLevel !== null;

    const hasPreferredMatch =
      isAutoPreferred &&
      matched.some((item) => item.course.level === preferredLevel);

    const resolvedLevels =
      isAutoPreferred && !hasPreferredMatch ? new Set<string>() : baseLevels;

    const levelFiltered =
      resolvedLevels.size === 0
        ? matched
        : matched.filter((item) => matchesLevels(item.course.level, resolvedLevels));

    const preferred: typeof levelFiltered = [];
    const others: typeof levelFiltered = [];
    const completed: typeof levelFiltered = [];
    for (const item of levelFiltered) {
      if (expandedCompletedSet.has(item.course.courseCode)) {
        completed.push(item);
      } else if (
        preferredLevel !== null &&
        item.course.level === preferredLevel
      ) {
        preferred.push(item);
      } else {
        others.push(item);
      }
    }
    return {
      filteredCourses: [...preferred, ...others, ...completed],
      effectiveLevelFilters: resolvedLevels,
    };
  }, [
    catalog.courses,
    deferredQuery,
    courseSearchIndex,
    prereqByCourse,
    fitComboByCourse,
    expandedCompletedSet,
    selectedSubjects,
    selectedLevels,
    preferredLevel,
    filterFits,
    filterPrereq,
    filterOnline,
    filterAsync,
    filterLectureOnly,
    filterOpenSeats,
    filterBiweekly,
  ]);

  const toggleExpandCourse = (code: string) => {
    setExpandedCourses((prev) =>
      prev.has(code) ? new Set() : new Set([code]),
    );
    setExpandedDescriptions((prev) => (prev.has(code) ? prev : new Set()));
  };

  const toggleExpandDescription = (code: string) => {
    setExpandedDescriptions((prev) =>
      prev.has(code) ? new Set() : new Set([code]),
    );
    setExpandedCourses((prev) => (prev.has(code) ? prev : new Set()));
  };

  const handleComponentPillClick = (
    course: ScheduleCourseGroup,
    comp: CourseComponentType,
    isExpanded: boolean,
  ) => {
    const currentComp =
      activeCompTab[course.courseCode] &&
      course.requiredComponents.includes(activeCompTab[course.courseCode])
        ? activeCompTab[course.courseCode]
        : course.requiredComponents[0];
    if (isExpanded && currentComp === comp) {
      setExpandedCourses(new Set());
      onChangeGridSectionPickers?.((prev) =>
        prev.filter((p) => p.courseCode !== course.courseCode),
      );
      return;
    }
    setActiveCompTab((prev) => ({
      ...prev,
      [course.courseCode]: comp,
    }));
    setExpandedCourses(new Set([course.courseCode]));
    setExpandedDescriptions((prev) =>
      prev.has(course.courseCode) ? prev : new Set(),
    );
    onChangeGridSectionPickers?.([{ courseCode: course.courseCode, component: comp }]);
  };

  const handleAddAndPromptSections = (
    course: ScheduleCourseGroup,
    mode: "planned" | "exploring",
  ) => {
    onAddCourse(course.courseCode, mode);
    const firstMultiComp = course.requiredComponents.find(
      (comp) => course.sections.filter((s) => s.component === comp).length > 1,
    );
    setExpandedDescriptions(new Set());
    if (firstMultiComp) {
      setActiveCompTab((prev) => ({
        ...prev,
        [course.courseCode]: firstMultiComp,
      }));
      setExpandedCourses(new Set([course.courseCode]));
    } else {
      setExpandedCourses(new Set());
    }
  };

  const selectCompletedCourse = (code: string) => {
    onAddCompletedCourse(code.trim().toUpperCase().replace(/\s+/g, " "));
    setCompletedInput("");
    setCompletedActiveIdx(0);
  };

  const handleAddCompletedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = completedInput.trim().toUpperCase();
    if (!raw) return;
    const normalized = raw
      .replace(/\s+/g, " ")
      .replace(/^([A-Z]{2,6})(\d.*)$/, "$1 $2");
    if (completedSuggestions.length > 0) {
      const looksLikeCourseCode = /^[A-Z]{2,6}\s?\d{3,4}[A-Z]?$/.test(raw);
      if (
        !looksLikeCourseCode ||
        safeCompletedIdx > 0 ||
        completedSuggestions[0]?.code.toUpperCase() === normalized
      ) {
        selectCompletedCourse(completedSuggestions[safeCompletedIdx].code);
        return;
      }
      if (!titleByCode.has(normalized)) {
        selectCompletedCourse(completedSuggestions[safeCompletedIdx].code);
        return;
      }
    }
    selectCompletedCourse(normalized);
  };

  const handleCreateCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cxCode.trim()) return;
    onAddCustomBlock({
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      courseCode: cxCode.trim().toUpperCase(),
      title: cxTitle.trim() || cxCode.trim().toUpperCase(),
      type: "CUSTOM",
      day: cxDay,
      startTime: cxStart,
      endTime: cxEnd,
      room: cxRoom.trim() || undefined,
      weekPattern: cxWeek,
      mode: "planned",
      color: cxColor,
      isCustom: true,
    });
    setCxCode("");
    setCxTitle("");
    setCxRoom("");
    setCustomOpen(false);
  };

  const toggleGridPickerForCourse = (
    course: ScheduleCourseGroup,
    explicitComp?: SectionGridPickerComponent,
  ) => {
    if (!onChangeGridSectionPickers) return;
    if (!explicitComp) {
      const targetComp: SectionGridPickerComponent | undefined =
        course.requiredComponents.length > 1
          ? "ALL"
          : course.requiredComponents[0];
      if (!targetComp) return;
      onChangeGridSectionPickers((prev) => {
        if (prev.some((t) => t.courseCode === course.courseCode)) {
          return prev.filter((t) => t.courseCode !== course.courseCode);
        }
        setExpandedCourses((curr) => {
          if (!curr.has(course.courseCode)) return curr;
          const next = new Set(curr);
          next.delete(course.courseCode);
          return next;
        });
        return [...prev, { courseCode: course.courseCode, component: targetComp }];
      });
      return;
    }

    onChangeGridSectionPickers((prev) => {
      const existing = prev.find((t) => t.courseCode === course.courseCode);
      if (existing?.component === explicitComp) {
        return prev.filter((t) => t.courseCode !== course.courseCode);
      }
      if (existing) {
        return prev.map((t) =>
          t.courseCode === course.courseCode
            ? { ...t, component: explicitComp }
            : t,
        );
      }
      return [...prev, { courseCode: course.courseCode, component: explicitComp }];
    });
  };

  const renderSectionPicker = (
    course: ScheduleCourseGroup,
    entry?: PlannedCourseEntry,
  ) => {
    const components = course.requiredComponents;
    if (components.length === 0) {
      return (
        <p className="py-2 text-[11px] text-zinc-500">
          No sections available in {catalog.termLabel}.
        </p>
      );
    }

    const activeComp =
      activeCompTab[course.courseCode] &&
      components.includes(activeCompTab[course.courseCode])
        ? activeCompTab[course.courseCode]
        : components[0];

    const sections = course.sections.filter((s) => s.component === activeComp);
    const activePicker = gridSectionPickers.find(
      (t) => t.courseCode === course.courseCode,
    );
    const isGridActiveForComp = activePicker?.component === activeComp;

    return (
      <div className="mt-2.5 rounded-xl border border-slate-200/90 bg-slate-50/75 p-2 dark:border-slate-800 dark:bg-slate-900/60">
        {/* Component Tabs & See All on Grid */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <div className="flex flex-wrap items-center gap-1">
            {components.map((comp) => {
              const count = course.sections.filter(
                (s) => s.component === comp,
              ).length;
              const selectedCrn = entry?.selectedCrns[comp];
              return (
                <button
                  key={comp}
                  type="button"
                  onClick={() => {
                    setActiveCompTab((prev) => ({
                      ...prev,
                      [course.courseCode]: comp,
                    }));
                    if (activePicker) {
                      onChangeGridSectionPickers?.((prev) =>
                        prev.map((t) =>
                          t.courseCode === course.courseCode
                            ? { ...t, component: comp }
                            : t,
                        ),
                      );
                    }
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    activeComp === comp
                      ? "bg-sky-600 text-white shadow-xs dark:bg-sky-500"
                      : "bg-white text-slate-600 hover:bg-sky-50 hover:text-sky-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                  }`}
                >
                  <span>{COMPONENT_LABELS[comp]}</span>
                  <span className="opacity-70">({count})</span>
                  {selectedCrn && (
                    <span className="ml-0.5 rounded bg-emerald-500/20 px-1 text-[9px] font-bold text-emerald-600 dark:text-emerald-300">
                      ✓
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {onChangeGridSectionPickers && (
            <div className="flex items-center gap-1">
              {components.length > 1 && (
                <button
                  type="button"
                  onClick={() => toggleGridPickerForCourse(course, "ALL")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                    activePicker?.component === "ALL"
                      ? "border-sky-600 bg-sky-600 text-white shadow-xs dark:border-sky-500 dark:bg-sky-500"
                      : "border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  }`}
                  title="Show all Lectures, Labs, and Tutorials for this course on the timetable at once"
                >
                  {activePicker?.component === "ALL" ? "Hide All" : "All on Grid"}
                </button>
              )}
              <button
                type="button"
                onClick={() => toggleGridPickerForCourse(course, activeComp)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  isGridActiveForComp
                    ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
                    : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
                }`}
                title="Highlight all sections of this component on the timetable"
              >
                {isGridActiveForComp ? "Hide Grid" : `See ${activeComp} on Grid`}
              </button>
            </div>
          )}
        </div>

        {/* Section Options */}
        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
          {sections.map((sec) => {
            const isSelected = entry?.selectedCrns[activeComp] === sec.crn;
            const fit = checkSectionFit(
              sec,
              activeBlocks,
              blockedSlots,
              course.courseCode,
              sec.component,
            );

            return (
              <button
                key={sec.crn}
                type="button"
                onMouseEnter={() => onHoverSection(sec)}
                onMouseLeave={() => onHoverSection(null)}
                onClick={() => {
                  if (!isEditMode) return;
                  onHoverSection(null);
                  if (entry) {
                    onSelectSection(course.courseCode, sec.component, sec.crn);
                  } else {
                    onAddCourse(course.courseCode, "planned", {
                      [sec.component]: sec.crn,
                    });
                  }
                }}
                className={`flex w-full flex-col gap-1 rounded-lg border p-2 text-left text-[11px] transition ${
                  !isEditMode ? "cursor-default" : "cursor-pointer"
                } ${
                  isSelected
                    ? "border-sky-500 bg-sky-50/90 ring-1 ring-sky-500/30 dark:border-sky-600 dark:bg-sky-950/60"
                    : fit.fits
                      ? "border-slate-200 bg-white hover:border-sky-400 dark:border-slate-800 dark:bg-slate-950/70 dark:hover:border-sky-700"
                      : "border-rose-200/80 bg-rose-50/40 hover:border-rose-400 dark:border-rose-900/50 dark:bg-rose-950/20"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      CRN {sec.crn}
                    </span>
                    {sec.sequenceNumber && (
                      <span className="rounded bg-zinc-100 px-1 py-0.2 text-[10px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                        Sec {sec.sequenceNumber}
                      </span>
                    )}
                    {sec.linkIdentifier && (
                      <span className="rounded bg-zinc-100 px-1 py-0.2 text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                        Link {sec.linkIdentifier}
                      </span>
                    )}
                    {sec.weekPattern !== "both" && (
                      <span
                        className={`rounded px-1.5 py-0.2 text-[9px] font-bold uppercase ${
                          sec.weekPattern === "week1"
                            ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                            : "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200"
                        }`}
                      >
                        {sec.weekPattern === "week1" ? "Week 1" : "Week 2"}
                      </span>
                    )}
                    {sec.isAsync ? (
                      <span className="rounded bg-teal-100 px-1.5 py-0.2 text-[9px] font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-200">
                        Async
                      </span>
                    ) : sec.isOnline ? (
                      <span className="rounded bg-cyan-100 px-1.5 py-0.2 text-[9px] font-medium text-cyan-800 dark:bg-cyan-950 dark:text-cyan-200">
                        Online
                      </span>
                    ) : null}
                  </div>

                  <span
                    className={`shrink-0 text-[10px] font-medium ${
                      isSelected
                        ? "text-blue-700 dark:text-blue-300"
                        : fit.fits
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {isSelected
                      ? "Selected"
                      : fit.fits
                        ? fit.pairedBiweeklyWith.length > 0
                          ? "Side-by-side W1/W2"
                          : "✓ Fits"
                        : `⚠ Conflicts`}
                  </span>
                </div>

                <div className="text-[11px] text-zinc-700 dark:text-zinc-300">
                  {describeSectionSlots(sec)}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-500 dark:text-zinc-400">
                  <span>{sec.instructor || "Instructor TBA"}</span>
                  <div className="flex items-center gap-1.5">
                    <span>
                      Seats:{" "}
                      <strong
                        className={
                          (sec.seatsAvailable ?? 0) > 0
                            ? "text-emerald-700 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }
                      >
                        {sec.seatsAvailable ?? "—"}
                      </strong>
                      /{sec.maximumEnrollment ?? "—"}
                    </span>
                    {(sec.waitCount ?? 0) > 0 && (
                      <span
                        title="Waitlisted / Waitlist capacity"
                        className="text-amber-700 dark:text-amber-400"
                      >
                        WL {sec.waitCount}
                        {sec.waitCapacity != null ? `/${sec.waitCapacity}` : ""}
                      </span>
                    )}
                    {showRmp && (
                      <RmpStarBadge rmp={sec.rmp} interactive={false} />
                    )}
                  </div>
                </div>

                {!fit.fits && fit.conflictsWith.length > 0 && (
                  <div className="text-[10px] text-rose-600 dark:text-rose-400">
                    Overlaps: {fit.conflictsWith.join(", ")}
                  </div>
                )}
                {fit.fits && fit.pairedBiweeklyWith.length > 0 && (
                  <div className="text-[10px] text-indigo-600 dark:text-indigo-400">
                    Alternates opposite week with:{" "}
                    {fit.pairedBiweeklyWith.join(", ")}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderCourseDetailsDrawer = (course: ScheduleCourseGroup) => {
    const metaParts = [
      course.subjectName || course.subject,
      course.faculty,
      course.level ? `${course.level}-level` : null,
    ].filter(Boolean);

    const hoursParts = [
      course.hoursLecture ? `Lecture: ${course.hoursLecture}` : null,
      course.hoursLaboratory ? `Lab: ${course.hoursLaboratory}` : null,
      course.hoursTutorial ? `Tutorial: ${course.hoursTutorial}` : null,
    ].filter(Boolean);

    return (
      <div className="mt-2 rounded-xl border border-line-subtle bg-surface-subtle/80 px-3 py-2.5 text-xs text-ink-secondary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] text-ink-muted">
            {metaParts.join(" · ")}
          </div>
          {course.calendarUrl && (
            <a
              href={course.calendarUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] font-medium text-accent-ink hover:underline"
            >
              Academic Calendar ↗
            </a>
          )}
        </div>

        {course.description ? (
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-secondary">
            {course.description}
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] italic text-ink-muted">
            No official description available.
          </p>
        )}

        {hoursParts.length > 0 && (
          <p className="mt-1.5 text-[11px] text-ink-muted">
            {hoursParts.join(" · ")}
          </p>
        )}

        {course.formerlyCodes.length > 0 && (
          <p className="mt-1 text-[11px] text-ink-secondary">
            <span className="font-medium text-ink">Formerly: </span>
            <span className="font-mono font-medium text-ink">
              {course.formerlyCodes.join(", ")}
            </span>
          </p>
        )}
      </div>
    );
  };

  const renderComponentSummaryPills = (
    course: ScheduleCourseGroup,
    entry: PlannedCourseEntry,
    isExpanded: boolean,
  ) => {
    const currentComp =
      activeCompTab[entry.courseCode] &&
      course.requiredComponents.includes(activeCompTab[entry.courseCode])
        ? activeCompTab[entry.courseCode]
        : course.requiredComponents[0];

    return course.requiredComponents.map((comp) => {
      const crn = entry.selectedCrns[comp];
      const sec = crn
        ? course.sections.find((s) => s.crn === crn)
        : undefined;
      const isCompOpen = isExpanded && currentComp === comp;

      const label = (
        <span>
          {comp}:{" "}
          {sec
            ? sec.isAsync
              ? `CRN ${sec.crn} (Async)`
              : `CRN ${sec.crn}${sec.weekPattern !== "both" ? ` ${sec.weekPattern === "week1" ? "W1" : "W2"}` : ""}`
            : isEditMode
              ? "Pick section"
              : "Unselected"}
        </span>
      );

      if (!isEditMode) {
        return (
          <span
            key={comp}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
              sec
                ? "border-slate-200/90 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
                : "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
            }`}
          >
            {label}
          </span>
        );
      }

      return (
        <button
          key={comp}
          type="button"
          onClick={() => handleComponentPillClick(course, comp, isExpanded)}
          title={isCompOpen ? `Hide ${comp} sections` : `View ${comp} sections`}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium shadow-2xs transition active:scale-[0.98] ${
            isCompOpen
              ? "border-sky-500 bg-sky-50 text-sky-900 ring-1 ring-sky-500/30 dark:border-sky-500 dark:bg-sky-950/70 dark:text-sky-100"
              : sec
                ? "border-slate-200/90 bg-white text-slate-800 hover:border-sky-400 hover:bg-sky-50/60 hover:text-sky-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-sky-500 dark:hover:bg-sky-950/50 dark:hover:text-sky-100"
                : "border-amber-400 bg-amber-50 text-amber-900 hover:border-amber-500 hover:bg-amber-100/80 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:border-amber-500 dark:hover:bg-amber-900/60"
          }`}
        >
          {label}
          <span className="text-[9px] opacity-65">
            {isCompOpen ? "▴" : "▾"}
          </span>
        </button>
      );
    });
  };

  const renderCourseVisibilityButton = (entry: PlannedCourseEntry) => (
    <button
      type="button"
      onClick={() => onToggleCourseVisibility(entry.courseCode)}
      className={`cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
        entry.hidden
          ? "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-900/60"
          : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
      }`}
      title={entry.hidden ? "Show on grid" : "Hide from grid"}
    >
      <FixedWidthSwapLabel
        label={entry.hidden ? "Show" : "Hide"}
        first="Show"
        second="Hide"
      />
    </button>
  );

  const plannedOfficial = plannedCourses.filter((c) => c.mode === "planned");
  const exploringOnly = [
    ...plannedCourses.filter(
      (c) => c.mode === "exploring" && !expandedCompletedSet.has(c.courseCode),
    ),
    ...plannedCourses.filter(
      (c) => c.mode === "exploring" && expandedCompletedSet.has(c.courseCode),
    ),
  ];
  const allCoursesHidden =
    plannedCourses.length > 0 && plannedCourses.every((c) => c.hidden);

  const toggleSubjectFilter = (value: string) => {
    setElectiveId("all");
    setSelectedSubjects((prev) => {
      const next = new Set(prev);
      if (next.has(value)) {
        next.delete(value);
      } else {
        next.add(value);
      }
      if (
        catalog.subjects.length > 0 &&
        next.size === catalog.subjects.length
      ) {
        next.clear();
      }
      return next;
    });
    setVisibleLimit(30);
  };

  const selectAllSubjects = () => {
    setElectiveId("all");
    setSelectedSubjects(new Set());
    setVisibleLimit(30);
  };

  const toggleLevelFilter = (value: string) => {
    setElectiveId("all");
    const next = new Set(effectiveLevelFilters);
    if (next.has(value)) {
      next.delete(value);
    } else {
      next.add(value);
    }
    if (next.size === LEVEL_OPTIONS.length) {
      next.clear();
    }
    setSelectedLevels(next);
    setVisibleLimit(30);
  };

  const selectAllLevels = () => {
    setElectiveId("all");
    setSelectedLevels(new Set());
    setVisibleLimit(30);
  };

  const activeFilterCount = [
    electiveId !== "all",
    selectedSubjects.size > 0,
    effectiveLevelFilters.size > 0,
    filterFits,
    filterPrereq,
    filterOnline,
    filterAsync,
    filterLectureOnly,
    filterOpenSeats,
    filterBiweekly,
  ].filter(Boolean).length;

  const effectiveTab = panelTab;

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)]">
      {/* Top Panel Header / Tabs */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-line-subtle bg-surface-subtle/50 px-3 py-2.5">
        <div className="grid w-full grid-cols-2 rounded-lg border border-line bg-surface-subtle p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setPanelTab("planned")}
            className={`rounded-md px-2.5 py-1.5 transition-colors ${
              effectiveTab === "planned"
                ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            My Courses ({plannedCourses.length})
          </button>
          <button
            type="button"
            onClick={() => setPanelTab("search")}
            className={`rounded-md px-2.5 py-1.5 transition-colors ${
              effectiveTab === "search"
                ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            Course Lookup &amp; Explore
          </button>
        </div>

        {effectiveTab === "planned" &&
          (isEditMode || gridSectionPickers.length > 0) && (() => {
            const unaddedTargets: SectionGridPickerTarget[] = [];
            for (const entry of plannedCourses) {
              const c = courseMap.get(entry.courseCode);
              if (!c) continue;
              const missing = c.requiredComponents.filter(
                (comp) => !entry.selectedCrns[comp],
              );
              if (missing.length > 0) {
                unaddedTargets.push({
                  courseCode: entry.courseCode,
                  component: missing.length > 1 ? "ALL" : missing[0],
                });
              }
            }
            const allUnaddedShown =
              unaddedTargets.length > 0 &&
              unaddedTargets.every((t) =>
                gridSectionPickers.some((p) => p.courseCode === t.courseCode),
              );

            return (
              <div className="flex flex-wrap items-center gap-1.5">
                {isEditMode && (
                  <>
                    <button
                      type="button"
                      onClick={onAutoFitAll}
                      disabled={plannedCourses.length === 0}
                      className="whitespace-nowrap rounded-xl bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-40"
                      title="Randomly pick conflict-free Lecture, Lab, and Tutorial times across all active courses"
                    >
                      Auto-Fit Sections
                    </button>
                    {onAutoFitUnselected && (
                      <button
                        type="button"
                        onClick={onAutoFitUnselected}
                        disabled={plannedCourses.length === 0}
                        className="whitespace-nowrap rounded-xl border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-40 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70"
                        title="Randomly pick conflict-free sections only for courses that weren't already on the schedule"
                      >
                        Auto-fit Unselected
                      </button>
                    )}
                    {onChangeGridSectionPickers && (
                      <button
                        type="button"
                        disabled={unaddedTargets.length === 0}
                        onClick={() => {
                          onChangeGridSectionPickers((prev) => {
                            if (allUnaddedShown) {
                              const unaddedSet = new Set(
                                unaddedTargets.map((t) => t.courseCode),
                              );
                              return prev.filter(
                                (p) => !unaddedSet.has(p.courseCode),
                              );
                            }
                            const existingCodes = new Set(
                              prev.map((p) => p.courseCode),
                            );
                            return [
                              ...prev,
                              ...unaddedTargets.filter(
                                (t) => !existingCodes.has(t.courseCode),
                              ),
                            ];
                          });
                        }}
                        className={`whitespace-nowrap rounded-xl border px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          allUnaddedShown
                            ? "border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
                            : "border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
                        }`}
                        title="Show unpicked section options on the timetable grid for all courses missing sections"
                      >
                        {allUnaddedShown ? "Hide Unadded" : "Show Unadded"}
                      </button>
                    )}
                  </>
                )}

                {onChangeGridSectionPickers &&
                  gridSectionPickers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeGridSectionPickers([])}
                      className="whitespace-nowrap rounded-xl border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200 dark:hover:bg-emerald-950/70"
                      title="Clear all courses currently shown on the timetable grid"
                    >
                      Clear Selected ({gridSectionPickers.length})
                    </button>
                  )}

                {isEditMode && (
                  <button
                    type="button"
                    onClick={onClearPlanner}
                    disabled={
                      plannedCourses.length === 0 && customBlocks.length === 0
                    }
                    className="ml-auto whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-40 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                    title="Clear all planned and exploring courses from the planner"
                  >
                    Clear Planner
                  </button>
                )}
              </div>
            );
          })()}
      </div>

      {effectiveTab === "search" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Search & Filters */}
          <div className="space-y-2.5 border-b border-line-subtle p-3">
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleLimit(30);
              }}
              onKeyDown={(e) => {
                if (
                  isEditMode &&
                  e.key === "Enter" &&
                  query.trim() &&
                  filteredCourses.length > 0
                ) {
                  e.preventDefault();
                  const course = filteredCourses[0].course;
                  onAddCourse(course.courseCode, "planned");
                  const multiComps = course.requiredComponents.filter(
                    (comp) =>
                      course.sections.filter((s) => s.component === comp)
                        .length > 1,
                  );
                  if (multiComps.length > 0 && onChangeGridSectionPickers) {
                    const targetComp: SectionGridPickerComponent =
                      multiComps.length > 1 ? "ALL" : multiComps[0];
                    onChangeGridSectionPickers((prev) =>
                      prev.some((t) => t.courseCode === course.courseCode)
                        ? prev
                        : [
                            ...prev,
                            {
                              courseCode: course.courseCode,
                              component: targetComp,
                            },
                          ],
                    );
                  }
                  setQuery("");
                  setVisibleLimit(30);
                }
              }}
              placeholder="Search code, title, prof, or CRN"
              className="w-full rounded-lg border border-line bg-surface-subtle px-3 py-1.5 text-xs text-ink transition-colors placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:ring-2 focus:ring-focus focus:outline-none"
            />

            {/* Elective Category, Subject & Level Dropdowns */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <FilterDropdown
                ariaLabel="Filter by elective category"
                allLabel="All Electives / Categories"
                options={electiveDropdownOptions}
                selectedValues={selectedElectiveSet}
                onToggle={selectElectivePreset}
                onSelectAll={() => selectElectivePreset("all")}
                multiple={false}
                align="left"
                menuMinWidthClass="min-w-[240px]"
                formatSummary={(sel) => {
                  if (sel.size === 0) return "All Electives / Categories";
                  const id = [...sel][0];
                  return (
                    allElectiveOptions.find((o) => o.id === id)?.label ??
                    "All Electives / Categories"
                  );
                }}
              />

              <div className="grid grid-cols-2 gap-1.5">
                <FilterDropdown
                  ariaLabel="Filter by subject"
                  allLabel="All Subjects"
                  options={subjectOptions}
                  selectedValues={selectedSubjects}
                  onToggle={toggleSubjectFilter}
                  onSelectAll={selectAllSubjects}
                  sortSelectedToTop
                  searchable
                  searchPlaceholder="Search subjects..."
                  align="left"
                  formatSummary={(sel) => {
                    if (sel.size === 0) return "All Subjects";
                    if (sel.size <= 2) return [...sel].join(", ");
                    return `${sel.size} Subjects`;
                  }}
                />

                <FilterDropdown
                  ariaLabel="Filter by course level"
                  allLabel="All Levels"
                  options={LEVEL_OPTIONS}
                  selectedValues={effectiveLevelFilters}
                  onToggle={toggleLevelFilter}
                  onSelectAll={selectAllLevels}
                  align="right"
                  formatSummary={(sel) => {
                    if (sel.size === 0) return "All Levels";
                    if (sel.size === 1) {
                      const val = [...sel][0];
                      return val === "5000+" ? "5000+ Grad" : `${val}-level`;
                    }
                    if (sel.size === 2) return [...sel].join(", ");
                    return `${sel.size} Levels`;
                  }}
                />
              </div>
            </div>

            {/* Smart Toggle Chips */}
            <div className="flex flex-wrap gap-1.5">
              {[
                {
                  label: "Fits Schedule",
                  active: filterFits,
                  onClick: () => setFilterFits((v) => !v),
                  tone: "emerald",
                },
                {
                  label: "Prereqs Met",
                  active: filterPrereq,
                  onClick: () => setFilterPrereq((v) => !v),
                  tone: "blue",
                },
                {
                  label: "Fully Online",
                  active: filterOnline,
                  onClick: () => setFilterOnline((v) => !v),
                  tone: "cyan",
                },
                {
                  label: "Fully Async",
                  active: filterAsync,
                  onClick: () => setFilterAsync((v) => !v),
                  tone: "teal",
                },
                {
                  label: "Lecture Only",
                  active: filterLectureOnly,
                  onClick: () => setFilterLectureOnly((v) => !v),
                  tone: "indigo",
                },
                {
                  label: "Open Seats",
                  active: filterOpenSeats,
                  onClick: () => setFilterOpenSeats((v) => !v),
                  tone: "amber",
                },
                {
                  label: "Biweekly",
                  active: filterBiweekly,
                  onClick: () => setFilterBiweekly((v) => !v),
                  tone: "purple",
                },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={chip.active}
                  onClick={() => {
                    chip.onClick();
                    setVisibleLimit(30);
                  }}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    chip.active
                      ? "border-accent-line bg-accent-soft text-accent-ink"
                      : "border-line bg-surface-subtle text-ink-secondary hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Status & Completed Courses Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                <strong className="text-slate-800 dark:text-slate-200">
                  {filteredCourses.length}
                </strong>{" "}
                {catalog.isPreview ? "preview " : ""}course
                {filteredCourses.length === 1 ? "" : "s"} in{" "}
                {catalog.isPreview && catalog.previewTermLabel
                  ? `${catalog.previewTermLabel} (Unofficial)`
                  : catalog.termLabel}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCompletedOpen((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
                >
                  Completed ({completedCourses.length})
                </button>
                {(activeFilterCount > 0 || query.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setElectiveId("all");
                      setSelectedSubjects(new Set());
                      setSelectedLevels(new Set());
                      setFilterFits(false);
                      setFilterPrereq(false);
                      setFilterOnline(false);
                      setFilterAsync(false);
                      setFilterLectureOnly(false);
                      setFilterOpenSeats(false);
                      setFilterBiweekly(false);
                    }}
                    className="font-medium text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            {/* Completed Courses Editor */}
            {completedOpen && (
              <div className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    Completed / Prior Courses (for Prereq Checks)
                  </span>
                  <button
                    type="button"
                    onClick={() => setCompletedOpen(false)}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    &times;
                  </button>
                </div>
                <form
                  onSubmit={handleAddCompletedSubmit}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={completedInput}
                    onChange={(e) => {
                      setCompletedInput(e.target.value);
                      setCompletedActiveIdx(0);
                    }}
                    onKeyDown={(e) => {
                      if (completedSuggestions.length === 0) return;
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setCompletedActiveIdx((i) =>
                          Math.min(completedSuggestions.length - 1, i + 1),
                        );
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setCompletedActiveIdx((i) => Math.max(0, i - 1));
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setCompletedInput("");
                      }
                    }}
                    placeholder="Search course code or name (e.g. CSCI 1030U or Calculus)..."
                    className="flex-1 rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <button
                    type="submit"
                    className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    Add
                  </button>
                </form>
                {completedSuggestions.length > 0 && (
                  <div className="mt-1 max-h-40 divide-y divide-zinc-100 overflow-y-auto rounded-md border border-zinc-200 bg-white shadow-md dark:divide-zinc-800 dark:border-zinc-700 dark:bg-zinc-950">
                    {completedSuggestions.map((item, idx) => (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => selectCompletedCourse(item.code)}
                        onMouseEnter={() => setCompletedActiveIdx(idx)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] transition ${
                          idx === safeCompletedIdx
                            ? "bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-100"
                            : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-zinc-900"
                        }`}
                      >
                        <span className="shrink-0 font-mono font-semibold">
                          {item.code}
                        </span>
                        <span className="truncate text-[10.5px] text-zinc-500 dark:text-zinc-400">
                          {item.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                  {completedCourses.length === 0 ? (
                    <span className="text-[11px] text-zinc-500">
                      No prior courses recorded yet. Sign in with a Degree Plan
                      or add courses above.
                    </span>
                  ) : (
                    completedCourses.map((code) => {
                      const courseTitle = titleByCode.get(code.toUpperCase());
                      return (
                        <span
                          key={code}
                          title={courseTitle ? `${code} — ${courseTitle}` : code}
                          className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        >
                          {code}
                          <button
                            type="button"
                            onClick={() => onRemoveCompletedCourse(code)}
                            className="text-zinc-400 hover:text-rose-500"
                            title={`Remove ${code}`}
                          >
                            &times;
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Course Cards List */}
          <div className="min-h-0 max-h-[680px] flex-1 lg:max-h-none space-y-2.5 overflow-y-auto p-3">
            {filteredCourses.length === 0 ? (
              catalog.courses.length === 0 && !catalog.hasOfficialCourses ? (
                <div className="space-y-3 rounded-lg border border-dashed border-amber-300/80 bg-amber-50/50 p-5 text-center text-xs text-zinc-600 dark:border-amber-800/70 dark:bg-amber-950/20 dark:text-zinc-300">
                  <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                    No {catalog.termLabel} courses in database yet
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Official {catalog.termLabel} sections have not been published yet.
                    {(catalog.availablePreviewTerms?.length ?? 0) > 0 &&
                      " Preview a previous year (unofficial reference only):"}
                  </p>
                  {(catalog.availablePreviewTerms?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {catalog.availablePreviewTerms?.map((p) => (
                        <button
                          key={p.code}
                          type="button"
                          disabled={loadingPreviewTerm}
                          onClick={() => onSelectPreviewTerm?.(p.code)}
                          className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/70"
                        >
                          Preview {p.label} (Unofficial)
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800">
                  No courses in {catalog.termLabel} match these filters.
                </div>
              )
            ) : (
              <>
                {filteredCourses
                  .slice(0, visibleLimit)
                  .map(({ course, prereqStatus, missingPrereqs, fitCombo }) => {
                    const entry = plannedByCode.get(course.courseCode);
                    const isCompleted = expandedCompletedSet.has(
                      course.courseCode,
                    );
                    const isExpanded = expandedCourses.has(course.courseCode);
                    const isDescExpanded = expandedDescriptions.has(
                      course.courseCode,
                    );
                    const cardRmp = getCourseCardRmp(course, entry, true);
                    const hasLeftActionControls = isEditMode || Boolean(entry);
                    const profTrigger = renderCourseProfTrigger(
                      course,
                      entry,
                      cardRmp,
                      !hasLeftActionControls,
                    );

                    return (
                      <div
                        key={course.courseCode}
                        className={`rounded-xl border p-3 shadow-[0_1px_3px_rgba(15,23,42,0.03)] transition ${
                          entry?.mode === "planned"
                            ? "border-sky-300/90 bg-sky-50/40 dark:border-sky-800/80 dark:bg-sky-950/25"
                            : entry?.mode === "exploring"
                              ? "border-dashed border-amber-300 bg-amber-50/35 dark:border-amber-700/80 dark:bg-amber-950/20"
                              : isCompleted
                                ? "border-slate-200/75 bg-slate-100/70 opacity-60 hover:opacity-85 dark:border-slate-800/80 dark:bg-slate-900/50"
                                : "border-slate-200/85 bg-white/95 hover:border-sky-300/70 dark:border-slate-800 dark:bg-slate-950/55 dark:hover:border-sky-800/70"
                        }`}
                      >
                        {/* Top Header */}
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              toggleExpandDescription(course.courseCode)
                            }
                            aria-expanded={isDescExpanded}
                            className="min-w-0 flex-1 cursor-pointer text-left"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`font-code text-sm font-semibold ${
                                  isCompleted
                                    ? "text-slate-500 dark:text-slate-400"
                                    : "text-slate-900 dark:text-slate-100"
                                }`}
                              >
                                {course.courseCode}
                              </span>
                              {isCompleted && (
                                <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                  Done
                                </span>
                              )}
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                {course.creditHours} cr
                              </span>
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                {course.requiredComponents.join(" + ")}
                              </span>
                              {course.isFullyAsyncCapable && (
                                <span className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                                  Async
                                </span>
                              )}
                              {!course.isFullyAsyncCapable &&
                                course.isFullyOnlineCapable && (
                                  <span className="rounded bg-cyan-50 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300">
                                    Online
                                  </span>
                                )}
                              {course.hasBiweeklyComponent && (
                                <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                                  Biweekly
                                </span>
                              )}
                              {(() => {
                                const mainComp =
                                  course.requiredComponents[0] ??
                                  course.sections[0]?.component;
                                if (!mainComp) return null;
                                const mainSecs = course.sections.filter(
                                  (s) => s.component === mainComp,
                                );
                                let totalAvail = 0;
                                let totalCap = 0;
                                let totalWaitCount = 0;
                                let totalWaitCap = 0;
                                let hasAvail = false;
                                let hasCap = false;
                                let hasWaitCount = false;
                                let hasWaitCap = false;
                                for (const s of mainSecs) {
                                  if (
                                    typeof s.seatsAvailable === "number" &&
                                    Number.isFinite(s.seatsAvailable)
                                  ) {
                                    hasAvail = true;
                                    totalAvail += Math.max(0, s.seatsAvailable);
                                  }
                                  if (
                                    typeof s.maximumEnrollment === "number" &&
                                    Number.isFinite(s.maximumEnrollment)
                                  ) {
                                    hasCap = true;
                                    totalCap += s.maximumEnrollment;
                                  }
                                  if (
                                    typeof s.waitCount === "number" &&
                                    Number.isFinite(s.waitCount)
                                  ) {
                                    hasWaitCount = true;
                                    totalWaitCount += Math.max(0, s.waitCount);
                                  }
                                  if (
                                    typeof s.waitCapacity === "number" &&
                                    Number.isFinite(s.waitCapacity)
                                  ) {
                                    hasWaitCap = true;
                                    totalWaitCap += Math.max(0, s.waitCapacity);
                                  }
                                }
                                if (!hasAvail) return null;
                                const numTone =
                                  totalAvail === 0
                                    ? "text-rose-600 dark:text-rose-400"
                                    : totalAvail < 10
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-emerald-600 dark:text-emerald-400";
                                const showWaitlist =
                                  hasWaitCount && totalWaitCount > 0;
                                const waitTone =
                                  hasWaitCap &&
                                  totalWaitCap > 0 &&
                                  totalWaitCount >= totalWaitCap
                                    ? "text-rose-600 dark:text-rose-400"
                                    : "text-amber-600 dark:text-amber-400";
                                return (
                                  <>
                                    <span
                                      title={`${totalAvail}${hasCap ? ` of ${totalCap}` : ""} seats available across ${mainSecs.length} ${mainComp} section${mainSecs.length === 1 ? "" : "s"}${showWaitlist ? ` · ${totalWaitCount}${hasWaitCap ? `/${totalWaitCap}` : ""} on waitlist` : ""}`}
                                      className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-400"
                                    >
                                      <span
                                        className={`font-semibold ${numTone}`}
                                      >
                                        {totalAvail}
                                      </span>
                                      {hasCap ? `/${totalCap}` : ""}
                                    </span>
                                    {showWaitlist && (
                                      <span
                                        title={`${totalWaitCount}${hasWaitCap ? ` of ${totalWaitCap}` : ""} on waitlist across ${mainSecs.length} ${mainComp} section${mainSecs.length === 1 ? "" : "s"}`}
                                        className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 tabular-nums dark:bg-slate-800 dark:text-slate-400"
                                      >
                                        WL{" "}
                                        <span
                                          className={`font-semibold ${waitTone}`}
                                        >
                                          {totalWaitCount}
                                        </span>
                                        {hasWaitCap ? `/${totalWaitCap}` : ""}
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                            <h4 className="mt-0.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                              {course.title}
                            </h4>
                          </button>

                          {/* Fit Badge */}
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                              fitCombo
                                ? "bg-positive-soft text-positive"
                                : "bg-danger-soft text-danger"
                            }`}
                          >
                            {fitCombo ? "Fits" : "Conflict"}
                          </span>
                        </div>

                        {/* Course Description / Official Details */}
                        {isDescExpanded ? (
                          renderCourseDetailsDrawer(course)
                        ) : (
                          course.description && (
                            <button
                              type="button"
                              onClick={() =>
                                toggleExpandDescription(course.courseCode)
                              }
                              className="mt-1.5 block w-full cursor-pointer text-left text-[11px] leading-relaxed text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                            >
                              <p className="line-clamp-2">
                                {course.description}
                              </p>
                            </button>
                          )
                        )}

                        {/* Prerequisites (including concurrency) */}
                        {(() => {
                          const sanitizedPrereqText = course.prerequisiteText
                            ? sanitizePrerequisiteText(course.prerequisiteText)
                            : "";
                          const concText = course.prerequisiteConcurrencyText
                            ? sanitizePrerequisiteText(
                                course.prerequisiteConcurrencyText,
                              )
                            : "";
                          const concCodes =
                            course.prerequisiteConcurrencyCodes ?? [];
                          if (
                            !sanitizedPrereqText &&
                            course.prerequisiteCodes.length === 0 &&
                            !concText &&
                            concCodes.length === 0 &&
                            course.level < 5000
                          ) {
                            return null;
                          }
                          return (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="font-medium text-zinc-500">
                                {concText && !sanitizedPrereqText
                                  ? "Prereqs (w/ concurrency):"
                                  : "Prereqs:"}
                              </span>
                              {prereqStatus === true && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  ✓ Met
                                </span>
                              )}
                              {prereqStatus === false && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  Missing:{" "}
                                  {missingPrereqs.join(" / ") || "Prerequisite"}
                                </span>
                              )}
                              {sanitizedPrereqText && (
                                <span className="text-zinc-500 dark:text-zinc-400">
                                  {sanitizedPrereqText}
                                </span>
                              )}
                              {concText && (
                                <span className="text-zinc-500 dark:text-zinc-400">
                                  {sanitizedPrereqText
                                    ? `With concurrency: ${concText}`
                                    : concText}
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {/* Corequisites */}
                        {(course.corequisiteText ||
                          (course.corequisiteCodes?.length ?? 0) > 0) && (() => {
                          const coreqCodes = course.corequisiteCodes ?? [];
                          const coreqEval = course.corequisiteAst
                            ? evalPrereq(
                                course.corequisiteAst,
                                completedOrPlannedSet,
                                prereqEvalContext,
                              )
                            : coreqCodes.length > 0
                              ? coreqCodes.every((c) =>
                                  completedOrPlannedSet.has(
                                    c.trim().toUpperCase(),
                                  ),
                                )
                              : null;
                          const missingCoreqs = coreqCodes.filter(
                            (c) =>
                              !completedOrPlannedSet.has(
                                c.trim().toUpperCase(),
                              ),
                          );
                          return (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="font-medium text-zinc-500">
                                Coreqs:
                              </span>
                              {coreqEval === true && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  ✓ Met
                                </span>
                              )}
                              {coreqEval === false && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  Missing:{" "}
                                  {missingCoreqs.join(" / ") || "Corequisite"}
                                </span>
                              )}
                              {course.corequisiteText && (
                                <span className="text-zinc-500 dark:text-zinc-400">
                                  {course.corequisiteText}
                                </span>
                              )}
                            </div>
                          );
                        })()}

                        {/* Credit Restrictions */}
                        {(course.creditRestrictionText ||
                          (course.creditRestrictionCodes?.length ?? 0) > 0) && (() => {
                          const restrictCodes =
                            course.creditRestrictionCodes ?? [];
                          const takenRestricted = restrictCodes.filter((c) =>
                            completedOrPlannedSet.has(c.trim().toUpperCase()),
                          );
                          return (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="font-medium text-zinc-500">
                                Credit restriction:
                              </span>
                              {takenRestricted.length > 0 && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  Taken: {takenRestricted.join(", ")}
                                </span>
                              )}
                              <span className="text-zinc-500 dark:text-zinc-400">
                                {course.creditRestrictionText ||
                                  restrictCodes.join(", ")}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Banner Enrollment Restrictions */}
                        {course.bannerRestrictionsText && (() => {
                          const bannerBlocked = prereqByCourse.get(
                            course.courseCode,
                          )?.bannerBlockedReason;
                          return (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="font-medium text-zinc-500">
                                Restrictions:
                              </span>
                              {bannerBlocked && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  {bannerBlocked}
                                </span>
                              )}
                              <span className="text-zinc-500 dark:text-zinc-400">
                                {course.bannerRestrictionsText}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Recommended */}
                        {course.recommendedText && (() => {
                          const recCodes = course.recommendedCodes ?? [];
                          const missingRec = recCodes.filter(
                            (code) =>
                              !expandedCompletedSet.has(
                                code.trim().toUpperCase(),
                              ),
                          );
                          const highSchoolRec =
                            recCodes.length === 0
                              ? [
                                  ...new Set(
                                    course.recommendedText.match(
                                      /\b[A-Z]{3}4[UMC]\b/g,
                                    ) ?? [],
                                  ),
                                ]
                              : [];
                          const allRecMet =
                            recCodes.length > 0 && missingRec.length === 0;
                          const pillLabel =
                            missingRec.join(" / ") ||
                            highSchoolRec.join(" / ") ||
                            "Recommended";
                          return (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px]">
                              <span className="font-medium text-zinc-500">
                                Recommended:
                              </span>
                              {allRecMet ? (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                  ✓ Met
                                </span>
                              ) : (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  {pillLabel}
                                </span>
                              )}
                              <span className="basis-full text-zinc-500 dark:text-zinc-400">
                                {course.recommendedText}
                              </span>
                            </div>
                          );
                        })()}

                        {/* Instructor */}
                        {hasLeftActionControls && profTrigger && (
                          <div className="mt-2 min-w-0">{profTrigger}</div>
                        )}

                        {/* Action Buttons */}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                            {isEditMode ? (
                              !entry ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddAndPromptSections(
                                        course,
                                        "planned",
                                      )
                                    }
                                    className="rounded-md bg-brand px-2.5 py-1 text-[11px] font-medium text-brand-fg transition-colors hover:bg-brand-hover"
                                  >
                                    + Plan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddAndPromptSections(
                                        course,
                                        "exploring",
                                      )
                                    }
                                    className="rounded-md border border-dashed border-amber-400 bg-amber-50/70 px-2.5 py-1 text-[11px] font-medium text-amber-800 transition hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                                    title="Try on timetable without officially adding to your saved schedule"
                                  >
                                    Explore
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSetCourseMode(
                                        course.courseCode,
                                        entry.mode === "planned"
                                          ? "exploring"
                                          : "planned",
                                      )
                                    }
                                    className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                                      entry.mode === "planned"
                                        ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                                        : "border border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                                    }`}
                                  >
                                    {entry.mode === "planned"
                                      ? "✓ Planned"
                                      : "Exploring (Promote)"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRemoveCourse(course.courseCode)
                                    }
                                    className="rounded-md px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                  >
                                    Remove
                                  </button>
                                </>
                              )
                            ) : entry ? (
                              <span
                                className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                                  entry.mode === "planned"
                                    ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                                    : "border border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                                }`}
                              >
                                {entry.mode === "planned"
                                  ? "In Schedule"
                                  : "Exploring"}
                              </span>
                            ) : (
                              profTrigger
                            )}
                          </div>

                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                toggleExpandCourse(course.courseCode)
                              }
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50/60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {isExpanded
                                ? "Hide Sections ▲"
                                : `Sections (${course.sections.length}) ▾`}
                            </button>
                            {showRmp && <RmpStarBadge rmp={cardRmp} />}
                          </div>
                        </div>

                        {isExpanded && renderSectionPicker(course, entry)}
                      </div>
                    );
                  })}

                {filteredCourses.length > visibleLimit && (
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((v) => v + 30)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/80 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-sky-300 hover:bg-sky-50/50 dark:border-slate-800 dark:bg-slate-800/80 dark:text-slate-300"
                  >
                    Show more ({filteredCourses.length - visibleLimit} remaining)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* My Courses Tab (Necessary Planned + Exploring + Custom Blocks) */
        <div className="flex min-h-0 flex-1 flex-col">
          {isEditMode && (customOpen || isCustomBlockDragMode) && (
            <form
              onSubmit={handleCreateCustomSubmit}
              className="space-y-2 border-b border-slate-200/80 bg-slate-50/80 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60"
            >
              <div className="flex items-center justify-between border-b border-slate-200/70 pb-1.5 dark:border-slate-800">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Add Custom Time Block
                </span>
                {customBlocks.length > 0 && onClearCustomBlocks && (
                  <button
                    type="button"
                    onClick={onClearCustomBlocks}
                    className="text-[11px] text-rose-600 hover:underline dark:text-rose-400"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {onToggleCustomBlockDragMode && (
                <button
                  type="button"
                  onClick={() => onToggleCustomBlockDragMode()}
                  className={`w-full cursor-pointer rounded-xl border px-2.5 py-1.5 text-left font-medium transition ${
                    isCustomBlockDragMode
                      ? "border-teal-500 bg-teal-50 text-teal-800 dark:bg-teal-950/70 dark:text-teal-200"
                      : "border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  }`}
                >
                  {isCustomBlockDragMode
                    ? "Drag-to-create custom block active (drag across hours & days)"
                    : "Drag on grid to add custom block"}
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. WORK)"
                  value={cxCode}
                  onChange={(e) => setCxCode(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900 focus:border-sky-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="text"
                  placeholder="Title (e.g. Study Group)"
                  value={cxTitle}
                  onChange={(e) => setCxTitle(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900 focus:border-sky-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <SelectDropdown
                  value={cxDay}
                  onChange={(val) => setCxDay(val as DayOfWeek)}
                  ariaLabel="Custom block day"
                  options={DAYS_OF_WEEK.map((d) => ({
                    value: d.key,
                    label: d.shortLabel,
                  }))}
                />
                <input
                  type="time"
                  required
                  value={cxStart}
                  onChange={(e) => setCxStart(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900 focus:border-sky-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <input
                  type="time"
                  required
                  value={cxEnd}
                  onChange={(e) => setCxEnd(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900 focus:border-sky-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Room (optional)"
                  value={cxRoom}
                  onChange={(e) => setCxRoom(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-slate-900 focus:border-sky-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <SelectDropdown
                  value={cxWeek}
                  onChange={(val) =>
                    setCxWeek(val as "both" | "week1" | "week2")
                  }
                  ariaLabel="Custom block week"
                  align="right"
                  options={[
                    { value: "both", label: "Both Weeks" },
                    { value: "week1", label: "Week 1 Only" },
                    { value: "week2", label: "Week 2 Only" },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-1">
                  {(["blue", "emerald", "purple", "amber", "teal"] as ColorTheme[]).map(
                    (c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCxColor(c)}
                        className={`h-4 w-4 rounded-full ${THEME_STYLES[c].accent} ${
                          cxColor === c ? "ring-2 ring-zinc-900 dark:ring-white" : ""
                        }`}
                      />
                    ),
                  )}
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomOpen(false);
                      if (isCustomBlockDragMode) {
                        onToggleCustomBlockDragMode?.();
                      }
                    }}
                    className="rounded px-2 py-1 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
                  >
                    Add
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="flex min-h-0 max-h-[680px] flex-1 flex-col gap-3 overflow-y-auto p-2.5 lg:max-h-none">
            {plannedCourses.length === 0 && customBlocks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800">
                <p className="font-medium text-zinc-700 dark:text-zinc-300">
                  Nothing here yet
                </p>
                <p className="mt-1">
                  You don&apos;t have any courses planned for{" "}
                  {catalog.termLabel}. Browse courses in the{" "}
                  <strong>Course Lookup &amp; Explore</strong> tab
                  {isEditMode
                    ? " to add them to your schedule."
                    : ", or enable Edit Schedule to start building your timetable."}
                </p>
              </div>
            ) : (
              <>
                {plannedOfficial.length > 0 && (
                  <div className="flex flex-1 flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                        Necessary / Planned Courses ({plannedOfficial.length})
                      </h3>
                      {onToggleAllCoursesVisibility && (
                        <button
                          type="button"
                          onClick={onToggleAllCoursesVisibility}
                          className="cursor-pointer whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition hover:border-sky-300 hover:bg-sky-50/50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
                          title={
                            allCoursesHidden
                              ? "Show all courses on the grid"
                              : "Hide all courses from the grid"
                          }
                        >
                          <FixedWidthSwapLabel
                            label={allCoursesHidden ? "Show All" : "Hide All"}
                            first="Show All"
                            second="Hide All"
                          />
                        </button>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col gap-2">
                    {plannedOfficial.map((entry) => {
                      const course = courseMap.get(entry.courseCode);
                      const isExpanded = expandedCourses.has(entry.courseCode);
                      const isDescExpanded = expandedDescriptions.has(
                        entry.courseCode,
                      );
                      const style = THEME_STYLES[entry.color];
                      const selectedRmp = getCourseCardRmp(
                        course,
                        entry,
                        false,
                      );
                      return (
                        <div
                          key={entry.courseCode}
                          className={`flex grow shrink-0 flex-col justify-between rounded-xl border p-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] transition ${
                            entry.hidden
                              ? "border-slate-200 bg-slate-50/80 opacity-60 dark:border-slate-800 dark:bg-slate-900/70"
                              : "border-slate-200/85 bg-white/95 hover:border-sky-300/70 dark:border-slate-800 dark:bg-slate-950/55 dark:hover:border-sky-800/70"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() =>
                                  course &&
                                  toggleExpandDescription(entry.courseCode)
                                }
                                aria-expanded={isDescExpanded}
                                className="w-full cursor-pointer text-left"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`h-2.5 w-2.5 rounded-full ${style.accent}`}
                                  />
                                  <span className="font-code text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    {entry.courseCode}
                                  </span>
                                  {course && (
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                      {course.creditHours} cr
                                    </span>
                                  )}
                                  {showRmp && <RmpStarBadge rmp={selectedRmp} />}
                                </div>
                                <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                                  {course?.title ?? "Course not offered this term"}
                                </p>
                              </button>
                              {renderCourseProfTrigger(course, entry, selectedRmp)}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {renderCourseVisibilityButton(entry)}
                              {isEditMode && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRemoveCourse(entry.courseCode)
                                  }
                                  className="rounded px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                >
                                  &times;
                                </button>
                              )}
                            </div>
                          </div>

                          {course &&
                            isDescExpanded &&
                            renderCourseDetailsDrawer(course)}

                          {/* Component summary pills */}
                          {course && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {renderComponentSummaryPills(
                                course,
                                entry,
                                isExpanded,
                              )}

                              <div className="ml-auto flex items-center gap-2">
                                {onChangeGridSectionPickers &&
                                  course.requiredComponents.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleGridPickerForCourse(course)
                                      }
                                      className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                                        gridSectionPickers.some(
                                          (t) =>
                                            t.courseCode === entry.courseCode,
                                        )
                                          ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                          : "text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                                      }`}
                                    >
                                      <FixedWidthSwapLabel
                                        label={
                                          gridSectionPickers.some(
                                            (t) =>
                                              t.courseCode === entry.courseCode,
                                          )
                                            ? "Showing on Grid"
                                            : "See on Grid"
                                        }
                                        first="Showing on Grid"
                                        second="See on Grid"
                                      />
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleExpandCourse(entry.courseCode)
                                  }
                                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                                >
                                  <FixedWidthSwapLabel
                                    label={
                                      isExpanded ? "Sections ▴" : "Sections ▾"
                                    }
                                    first="Sections ▴"
                                    second="Sections ▾"
                                  />
                                </button>
                              </div>
                            </div>
                          )}

                          {isEditMode && isExpanded && (
                            <div className="mt-2 flex items-center gap-1">
                              <span className="text-[10px] text-zinc-500">
                                Color:
                              </span>
                              {(Object.keys(THEME_STYLES) as ColorTheme[]).map(
                                (c) => (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() =>
                                      onChangeCourseColor(entry.courseCode, c)
                                    }
                                    className={`h-3.5 w-3.5 rounded-full ${THEME_STYLES[c].accent} ${
                                      entry.color === c
                                        ? "ring-2 ring-zinc-900 dark:ring-white"
                                        : "opacity-70"
                                    }`}
                                  />
                                ),
                              )}
                            </div>
                          )}

                          {course &&
                            isExpanded &&
                            renderSectionPicker(course, entry)}
                        </div>
                      );
                    })}
                    </div>
                  </div>
                )}

                {exploringOnly.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      Exploring Courses — Not Officially Added (
                      {exploringOnly.length})
                    </h3>
                    {exploringOnly.map((entry) => {
                      const course = courseMap.get(entry.courseCode);
                      const isCompleted = expandedCompletedSet.has(
                        entry.courseCode,
                      );
                      const isExpanded = expandedCourses.has(entry.courseCode);
                      const selectedRmp = getCourseCardRmp(
                        course,
                        entry,
                        false,
                      );
                      return (
                        <div
                          key={entry.courseCode}
                          className={`rounded-xl border border-dashed p-3 ${
                            isCompleted
                              ? "border-slate-300/80 bg-slate-100/60 opacity-60 dark:border-slate-700/80 dark:bg-slate-900/40"
                              : "border-amber-300 bg-amber-50/30 dark:border-amber-800/80 dark:bg-amber-950/20"
                          } ${entry.hidden ? "opacity-60" : ""}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`font-code text-sm font-semibold ${
                                    isCompleted
                                      ? "text-slate-500 dark:text-slate-400"
                                      : "text-zinc-900 dark:text-zinc-100"
                                  }`}
                                >
                                  {entry.courseCode}
                                </span>
                                {isCompleted && (
                                  <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                    Done
                                  </span>
                                )}
                                {showRmp && <RmpStarBadge rmp={selectedRmp} />}
                              </div>
                              <p className="truncate text-xs text-zinc-600 dark:text-zinc-400">
                                {course?.title ?? entry.courseCode}
                              </p>
                              {renderCourseProfTrigger(course, entry, selectedRmp)}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {renderCourseVisibilityButton(entry)}
                              {isEditMode && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSetCourseMode(
                                        entry.courseCode,
                                        "planned",
                                      )
                                    }
                                    className="rounded bg-blue-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-blue-700"
                                  >
                                    Add Officially
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRemoveCourse(entry.courseCode)
                                    }
                                    className="rounded px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50 dark:text-rose-400"
                                  >
                                    &times;
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {course && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {renderComponentSummaryPills(
                                course,
                                entry,
                                isExpanded,
                              )}
                              <div className="ml-auto flex items-center gap-2">
                                {onChangeGridSectionPickers &&
                                  course.requiredComponents.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toggleGridPickerForCourse(course)
                                      }
                                      className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                                        gridSectionPickers.some(
                                          (t) =>
                                            t.courseCode === entry.courseCode,
                                        )
                                          ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                          : "text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                                      }`}
                                    >
                                      <FixedWidthSwapLabel
                                        label={
                                          gridSectionPickers.some(
                                            (t) =>
                                              t.courseCode === entry.courseCode,
                                          )
                                            ? "Showing on Grid"
                                            : "See on Grid"
                                        }
                                        first="Showing on Grid"
                                        second="See on Grid"
                                      />
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleExpandCourse(entry.courseCode)
                                  }
                                  className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                                >
                                  <FixedWidthSwapLabel
                                    label={
                                      isExpanded ? "Sections ▴" : "Sections ▾"
                                    }
                                    first="Sections ▴"
                                    second="Sections ▾"
                                  />
                                </button>
                              </div>
                            </div>
                          )}

                          {course &&
                            isExpanded &&
                            renderSectionPicker(course, entry)}
                        </div>
                      );
                    })}
                  </div>
                )}

                {customBlocks.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Custom Blocks ({customBlocks.length})
                    </h3>
                    {customBlocks.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between rounded-xl border border-slate-200/85 bg-slate-50/80 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                      >
                        <div>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {b.courseCode}
                          </span>{" "}
                          <span className="text-slate-500 dark:text-slate-400">
                            ({b.day.slice(0, 3)} {formatTimeDisplay(b.startTime)}
                            –{formatTimeDisplay(b.endTime)})
                          </span>
                        </div>
                        {isEditMode && (
                          <button
                            type="button"
                            onClick={() => onRemoveCustomBlock(b.id)}
                            className="text-rose-600 hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {showRmp && (
        <InstructorProfilePopover
          profile={profProfile}
          courses={catalog.courses}
          onClose={() => setProfProfile(null)}
        />
      )}
    </aside>
  );
}
