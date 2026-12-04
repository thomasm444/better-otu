"use client";

import React, { useMemo, useState } from "react";

import {
  allocateBuckets,
  assignBreadthBuckets,
  type BucketAllocation,
  collectWarnings,
  courseOf,
  creditsOf,
  earnedCodes,
  evaluateDegreeRules,
  evaluatePlanRequirements,
  expandWithEquivalents,
  findEquivalentInSet,
  futureOfferingCaveat,
  isOffered,
  matchesBucket,
  MAX_SLOTS_PER_TERM,
  offeredIn,
  parseSectionYearRange,
  placedTermIndex,
  resolveActiveCourseCode,
  resolveCourseYearForSection,
  seasonsOf,
  termCalendarYear,
  transferCodes,
} from "@/lib/degree-planner";
import type {
  CatalogCourse,
  CustomCourse,
  DegreeProgramDetail,
  ElectiveBucket,
  OfferingContext,
  OfferingEntry,
  PlannerTerm,
  ProgramSummary,
  RequirementModel,
  UnscheduledItem,
} from "@/lib/degree-types";
import {
  getBaseDegreeDisplayName,
  getSpecializationShortName,
  type SpecializationDelta,
} from "@/lib/program-specializations";

type RequirementsSidebarProps = {
  baseProgram: DegreeProgramDetail;
  program: DegreeProgramDetail;
  model: RequirementModel;
  terms: PlannerTerm[];
  catalogMap: Map<string, CatalogCourse>;
  offeringsMap: Map<string, OfferingEntry>;
  offeringContext: OfferingContext;
  startYear: number;
  customs: Map<string, CustomCourse>;
  unscheduled: UnscheduledItem[];
  planMismatches?: Map<string, string>;
  equivMap?: Map<string, Set<string>>;
  plannedCredits?: number;
  transferCredits?: number;
  totalTargetCredits?: number;
  onPickBucket: (bucketKey: string) => void;
  onOpenTransferPicker: () => void;
  onRemoveTransfer: (code: string) => void;
  activeTab: "major" | "spec" | "minor";
  onTabChange: (tab: "major" | "spec" | "minor") => void;
  specializationProgram: DegreeProgramDetail | null;
  specDelta: SpecializationDelta | null;
  specializationOptions: ProgramSummary[];
  loadingSpecialization?: boolean;
  onSelectSpecialization: (summary: ProgramSummary) => void;
  onRemoveSpecialization: () => void;
  minorProgram: DegreeProgramDetail | null;
  minorModel: RequirementModel | null;
  minorOptions: ProgramSummary[];
  loadingMinor?: boolean;
  onSelectMinor: (summary: ProgramSummary) => void;
  onRemoveMinor: () => void;
  onPickMinorBucket: (bucketKey: string) => void;
  onPlaceCourseInTerm: (termIndex: number, code: string) => void;
  onOpenMinorSearch: (initialQuery?: string) => void;
  activeTermIndex?: number;
  inModal?: boolean;
};

function parseSectionNotes(raw: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "[]") return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === "string" ? item.trim() : ""))
          .filter(Boolean);
      }
    } catch {
      // Fall through to plain text
    }
  }
  return [trimmed];
}

export function RequirementsSidebar({
  baseProgram,
  program,
  model,
  terms,
  catalogMap,
  offeringsMap,
  offeringContext,
  startYear,
  customs,
  unscheduled,
  planMismatches,
  equivMap,
  plannedCredits: plannedCreditsProp,
  transferCredits: transferCreditsProp,
  totalTargetCredits,
  onPickBucket,
  onOpenTransferPicker,
  onRemoveTransfer,
  activeTab,
  onTabChange,
  specializationProgram,
  specDelta,
  specializationOptions,
  loadingSpecialization = false,
  onSelectSpecialization,
  onRemoveSpecialization,
  minorProgram,
  minorModel,
  minorOptions,
  loadingMinor = false,
  onSelectMinor,
  onRemoveMinor,
  onPickMinorBucket,
  onPlaceCourseInTerm,
  onOpenMinorSearch,
  activeTermIndex,
  inModal = false,
}: RequirementsSidebarProps) {
  const [minorQuery, setMinorQuery] = useState("");
  const [changingMinor, setChangingMinor] = useState(false);
  const [changingSpec, setChangingSpec] = useState(false);
  const [pendingAddKey, setPendingAddKey] = useState<string | null>(null);
  const [selectedTermIndex, setSelectedTermIndex] = useState<number>(0);
  const [breadthOverrides, setBreadthOverrides] = useState<
    Record<string, string>
  >({});
  const [draggingBreadthCode, setDraggingBreadthCode] = useState<string | null>(
    null,
  );
  const [dragOverBucketKey, setDragOverBucketKey] = useState<string | null>(
    null,
  );
  const [expandedChoiceGroups, setExpandedChoiceGroups] = useState<
    Record<string, boolean>
  >({});
  const [hideCompletedChoiceGroups, setHideCompletedChoiceGroups] =
    useState(true);
  const [sectionOpenOverrides, setSectionOpenOverrides] = useState<
    Record<string, boolean>
  >({});
  const isSectionOpen = (sectionKey: string, defaultOpen: boolean) =>
    sectionKey in sectionOpenOverrides
      ? sectionOpenOverrides[sectionKey]
      : defaultOpen;
  const toggleSectionOpen = (sectionKey: string, defaultOpen: boolean) => {
    setSectionOpenOverrides((prev) => {
      const current = sectionKey in prev ? prev[sectionKey] : defaultOpen;
      return { ...prev, [sectionKey]: !current };
    });
  };

  const programCourseYear = useMemo(() => {
    const map = new Map<string, number>();
    const collectItemCodes = (
      node: DegreeProgramDetail["sections"][number]["groups"][number]["items"][number],
      range: { startYear: number; endYear: number },
    ) => {
      if (node.type === "course" || node.type === "course_set") {
        for (const c of node.courses ?? []) {
          if (c.code && !map.has(c.code)) {
            map.set(
              c.code,
              resolveCourseYearForSection(c.code, range, catalogMap),
            );
          }
        }
      } else if (node.type === "any_of") {
        for (const opt of node.options ?? []) collectItemCodes(opt, range);
      }
    };

    for (const section of program.sections) {
      if (section.role === "info" || section.is_alternative_track) continue;
      const titleText = section.title_clean || section.title || "";
      const range = parseSectionYearRange(titleText);
      if (!range) continue;
      for (const group of section.groups ?? []) {
        for (const item of group.items ?? []) {
          collectItemCodes(item, range);
        }
      }
    }
    return map;
  }, [program.sections, catalogMap]);

  const updateBreadthOverride = (code: string, bucketKey: string) => {
    setBreadthOverrides((prev) => ({ ...prev, [code]: bucketKey }));
  };

  const toggleChoiceGroupExpanded = (groupKey: string) => {
    setExpandedChoiceGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey],
    }));
  };

  const openInlineTermChooser = (rowKey: string, code: string) => {
    if (pendingAddKey === rowKey) {
      setPendingAddKey(null);
      return;
    }
    const course = courseOf(code, catalogMap, customs);
    const targetYear =
      programCourseYear.get(code) ??
      (course?.level
        ? Math.max(1, Math.min(4, Math.floor(course.level / 1000)))
        : 1);

    // Pick a sensible default term: non-full, offered, preferring recommended year
    let bestIndex = -1;
    let bestScore = -1;
    for (let i = 0; i < terms.length; i++) {
      const t = terms[i];
      const usedCount = t.slots.filter(Boolean).length;
      if (usedCount >= MAX_SLOTS_PER_TERM) continue;
      const calYear = termCalendarYear(startYear, t.year, t.season);
      const runs = offeredIn(code, t.season, offeringsMap, customs, {
        calendarYear: calYear,
        context: offeringContext,
      });
      const hasCaveat =
        runs &&
        Boolean(
          futureOfferingCaveat(
            code,
            t.season,
            calYear,
            offeringsMap,
            customs,
            offeringContext,
          ),
        );
      const hasEmpty = t.slots.includes(null);
      const yearMatch = t.year === targetYear ? 4 : t.year > targetYear ? 1 : 0;
      const score =
        (runs ? (hasCaveat ? 4 : 6) : 0) + yearMatch + (hasEmpty ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    setSelectedTermIndex(bestIndex >= 0 ? bestIndex : 0);
    setPendingAddKey(rowKey);
  };

  const renderInlineTermChooser = (
    rowKey: string,
    code: string,
    accent: "major" | "spec" | "minor" = "minor",
  ) => {
    if (pendingAddKey !== rowKey) return null;
    const course = courseOf(code, catalogMap, customs);
    const safeTermIndex =
      selectedTermIndex >= 0 && selectedTermIndex < terms.length
        ? selectedTermIndex
        : 0;
    const targetTerm = terms[safeTermIndex];
    const targetFull =
      !targetTerm ||
      targetTerm.slots.filter(Boolean).length >= MAX_SLOTS_PER_TERM;
    const offeredSeasons = seasonsOf(code, offeringsMap, customs, {
      academicBaseYear: targetTerm
        ? startYear + (targetTerm.year - 1)
        : startYear,
      context: offeringContext,
    });
    const isMajor = accent === "major";
    const isSpec = accent === "spec";
    const recYear = isMajor || isSpec ? programCourseYear.get(code) : undefined;

    return (
      <div
        className={`mt-1.5 rounded-xl border p-2.5 ${
          isMajor
            ? "border-sky-200/90 bg-sky-50/75 shadow-[0_1px_4px_rgba(14,165,233,0.06)] dark:border-sky-800/70 dark:bg-sky-950/35"
            : isSpec
              ? "border-teal-200/90 bg-teal-50/75 shadow-[0_1px_4px_rgba(20,184,166,0.06)] dark:border-teal-800/70 dark:bg-teal-950/35"
              : "border-violet-200/90 bg-violet-50/75 shadow-[0_1px_4px_rgba(124,58,237,0.06)] dark:border-violet-800/70 dark:bg-violet-950/35"
        }`}
      >
        <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200">
          Add{" "}
          <span
            className={`font-mono font-semibold ${
              isMajor
                ? "text-sky-700 dark:text-sky-300"
                : isSpec
                  ? "text-teal-700 dark:text-teal-300"
                  : "text-violet-700 dark:text-violet-300"
            }`}
          >
            {code}
          </span>
          {course?.title ? ` — ${course.title}` : ""}
        </div>
        <div className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400">
          {creditsOf(code, catalogMap, customs)} cr
          {recYear !== undefined ? ` · Recommended: Year ${recYear}` : ""}
          {offeredSeasons.length > 0
            ? ` · Usually offered: ${offeredSeasons.join(", ")}`
            : ""}
        </div>

        {terms.length === 0 ? (
          <div className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400">
            Add a year to your degree plan first.
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-1.5">
            <label className="text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
              Choose year &amp; term:
              <select
                value={safeTermIndex}
                onChange={(e) => setSelectedTermIndex(Number(e.target.value))}
                className={`mt-1 w-full rounded-lg border bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:ring-2 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
                  isMajor
                    ? "border-sky-200/90 focus:border-sky-400 focus:ring-sky-400/20 dark:border-sky-800/80"
                    : isSpec
                      ? "border-teal-200/90 focus:border-teal-400 focus:ring-teal-400/20 dark:border-teal-800/80"
                      : "border-violet-200/90 focus:border-violet-400 focus:ring-violet-400/20 dark:border-violet-800/80"
                }`}
              >
                {terms.map((t, idx) => {
                  const usedCount = t.slots.filter(Boolean).length;
                  const isFull = usedCount >= MAX_SLOTS_PER_TERM;
                  const calYear = termCalendarYear(startYear, t.year, t.season);
                  const runs = offeredIn(code, t.season, offeringsMap, customs, {
                    calendarYear: calYear,
                    context: offeringContext,
                  });
                  return (
                    <option key={`${t.year}-${t.season}-${idx}`} value={idx} disabled={isFull}>
                      Year {t.year} · {t.season} {calYear} ({usedCount}/
                      {MAX_SLOTS_PER_TERM}
                      {isFull ? " full" : ""}
                      {runs ? " · offered" : ""})
                    </option>
                  );
                })}
              </select>
            </label>

            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setPendingAddKey(null)}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={targetFull}
                onClick={() => {
                  onPlaceCourseInTerm(safeTermIndex, code);
                  setPendingAddKey(null);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  isMajor
                    ? "bg-sky-600 hover:bg-sky-700"
                    : isSpec
                      ? "bg-teal-600 hover:bg-teal-700"
                      : "bg-violet-600 hover:bg-violet-700"
                }`}
              >
                Add to plan
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const specCourseSet = useMemo(
    () => specDelta?.specCourseSet ?? new Set<string>(),
    [specDelta],
  );

  const activeTerm =
    inModal && activeTermIndex !== undefined
      ? (terms[activeTermIndex] ?? null)
      : null;
  const activeTermCalYear = activeTerm
    ? termCalendarYear(startYear, activeTerm.year, activeTerm.season)
    : null;

  const resolveDisplayCourseList = (
    codes: string[],
    placedSet: Set<string>,
  ): Array<{ code: string; formerCode?: string }> => {
    const out: Array<{ code: string; formerCode?: string }> = [];
    const seen = new Set<string>();
    for (const rawCode of codes) {
      const active = placedSet.has(rawCode)
        ? rawCode
        : resolveActiveCourseCode(rawCode, offeringsMap, catalogMap);
      if (seen.has(active)) continue;
      seen.add(active);
      out.push({
        code: active,
        formerCode: active !== rawCode ? rawCode : undefined,
      });
    }
    return out;
  };

  const renderCourseOptionRow = ({
    rowKey,
    code,
    formerCode,
    placedSet,
    accent,
    compact = false,
  }: {
    rowKey: string;
    code: string;
    formerCode?: string;
    placedSet: Set<string>;
    accent: "major" | "spec" | "minor";
    compact?: boolean;
  }) => {
    const matchedCode = findEquivalentInSet(code, placedSet, equivMap);
    const picked = Boolean(matchedCode);
    const atIdx = matchedCode ? placedTermIndex(terms, matchedCode) : -1;
    const placedTerm = atIdx >= 0 ? terms[atIdx] : null;
    const course = courseOf(code, catalogMap, customs);
    const isAdding = pendingAddKey === rowKey;
    const isMajor = accent === "major";
    const isSpec = accent === "spec";
    const isSpecInMajor = isMajor && specCourseSet.has(code);
    const isUnavailableInActiveTerm =
      Boolean(
        activeTerm &&
          activeTermCalYear !== null &&
          !picked &&
          offeringsMap.size > 0,
      ) &&
      (!isOffered(code, offeringsMap, customs) ||
        !offeredIn(code, activeTerm!.season, offeringsMap, customs, {
          calendarYear: activeTermCalYear!,
          context: offeringContext,
        }));
    const activeTermCaveat =
      activeTerm &&
      activeTermCalYear !== null &&
      !picked &&
      !isUnavailableInActiveTerm &&
      offeringsMap.size > 0
        ? futureOfferingCaveat(
            code,
            activeTerm.season,
            activeTermCalYear,
            offeringsMap,
            customs,
            offeringContext,
          )
        : null;

    return (
      <li
        key={rowKey}
        className={compact ? "py-0.5 text-[11px]" : "py-0.5 text-[12px]"}
      >
        <div
          className={`flex items-center gap-1.5 transition-opacity ${
            isUnavailableInActiveTerm && !isAdding ? "opacity-40" : ""
          }`}
        >
          <span
            className={`w-3 shrink-0 text-center text-[10.5px] ${
              picked
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-slate-300 dark:text-slate-600"
            }`}
          >
            {picked ? "✓" : "○"}
          </span>
          <span
            className={`shrink-0 font-mono font-medium ${
              compact ? "text-[10.5px]" : "text-[11px]"
            } ${
              isUnavailableInActiveTerm
                ? "text-slate-400 dark:text-slate-500"
                : isSpec || isSpecInMajor
                  ? "text-teal-700 dark:text-teal-300"
                  : isMajor
                    ? "text-sky-700 dark:text-sky-300"
                    : "text-violet-700 dark:text-violet-300"
            }`}
          >
            {code}
          </span>
          <span
            className={`min-w-0 flex-1 truncate ${
              compact ? "text-[11px]" : "text-[11.5px]"
            } ${
              picked || isUnavailableInActiveTerm
                ? "text-slate-400 dark:text-slate-500"
                : "text-slate-700 dark:text-slate-300"
            }`}
            title={(() => {
              const titleWithFormer =
                formerCode && !picked && course?.title
                  ? `${code} — ${course.title} (formerly ${formerCode})`
                  : course?.title
                    ? `${code} — ${course.title}`
                    : code;
              const base =
                matchedCode && matchedCode !== code && course?.title
                  ? `${code} — ${course.title} (satisfied by ${matchedCode})`
                  : titleWithFormer;
              if (
                isUnavailableInActiveTerm &&
                activeTerm &&
                activeTermCalYear !== null
              ) {
                return `${base} — Not offered in ${activeTerm.season} ${activeTermCalYear}`;
              }
              return activeTermCaveat ? `${base} — ${activeTermCaveat}` : base;
            })()}
          >
            {course?.title ?? "Course title unavailable"}
          </span>
          {isSpecInMajor && (
            <span className="shrink-0 rounded-full bg-teal-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
              Spec
            </span>
          )}
          {activeTermCaveat && (
            <span
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[10px] font-bold text-amber-700 dark:bg-amber-950/80 dark:text-amber-300"
              title={`Notice: ${activeTermCaveat}`}
              aria-label={`Notice: ${activeTermCaveat}`}
            >
              ⚠
            </span>
          )}
          {picked && placedTerm ? (
            <>
              <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                Y{placedTerm.year} {placedTerm.season}
              </span>
              {matchedCode && matchedCode !== code && (
                <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  via {matchedCode}
                </span>
              )}
            </>
          ) : picked ? (
            <>
              <span className="shrink-0 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                Transfer
              </span>
              {matchedCode && matchedCode !== code && (
                <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[9.5px] text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  via {matchedCode}
                </span>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => openInlineTermChooser(rowKey, code)}
              className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                isAdding
                  ? isMajor
                    ? "border-sky-500 bg-sky-600 text-white"
                    : isSpec
                      ? "border-teal-500 bg-teal-600 text-white"
                      : "border-violet-500 bg-violet-600 text-white"
                  : isMajor
                    ? "border-slate-200 bg-white text-slate-600 hover:border-sky-400 hover:bg-sky-50/70 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-sky-500"
                    : isSpec
                      ? "border-slate-200 bg-white text-slate-700 hover:border-teal-400 hover:bg-teal-50/70 hover:text-teal-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-teal-500"
                      : "border-slate-200 bg-white text-slate-700 hover:border-violet-400 hover:bg-violet-50/70 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-violet-500"
              }`}
            >
              {isAdding ? "Close" : "+ Add"}
            </button>
          )}
        </div>
        {!picked && renderInlineTermChooser(rowKey, code, accent)}
      </li>
    );
  };

  const placed = useMemo(() => earnedCodes(terms, customs), [terms, customs]);
  const doneRequired = model.required.filter((r) =>
    Boolean(findEquivalentInSet(r.code, placed, equivMap)),
  );

  const { freeCodes, chooseHits } = useMemo(
    () =>
      evaluatePlanRequirements(placed, model, catalogMap, customs, equivMap),
    [placed, model, catalogMap, customs, equivMap],
  );

  const breadthAssignment = useMemo(
    () =>
      assignBreadthBuckets(
        freeCodes,
        model.breadth,
        catalogMap,
        customs,
        breadthOverrides,
      ),
    [freeCodes, model.breadth, catalogMap, customs, breadthOverrides],
  );

  const degreeRules = useMemo(
    () => evaluateDegreeRules(program, placed, catalogMap, customs),
    [program, placed, catalogMap, customs],
  );

  const majorElectiveAllocations = useMemo(
    () => allocateBuckets(model.buckets, freeCodes, catalogMap, customs),
    [model.buckets, freeCodes, catalogMap, customs],
  );

  const minorCourseSet = useMemo(() => {
    if (!minorModel) return new Set<string>();
    const raw = new Set<string>(minorModel.required.map((r) => r.code));
    for (const g of minorModel.chooseGroups) {
      for (const c of g.options) raw.add(c);
    }
    return expandWithEquivalents(raw, equivMap);
  }, [minorModel, equivMap]);

  const minorStats = useMemo(() => {
    if (!minorProgram || !minorModel) return null;

    const doneReq = minorModel.required.filter((r) =>
      Boolean(findEquivalentInSet(r.code, placed, equivMap)),
    );
    const { freeCodes: minorFree, chooseHits: minorChooseHits } =
      evaluatePlanRequirements(
        placed,
        minorModel,
        catalogMap,
        customs,
        equivMap,
      );
    const minorFixed = new Set(minorModel.required.map((r) => r.code));
    for (const g of minorModel.chooseGroups) {
      for (const code of g.options) minorFixed.add(code);
    }
    const minorBucketAllocations = allocateBuckets(
      minorModel.buckets,
      minorFree,
      catalogMap,
      customs,
    );

    let completedSteps = doneReq.length;
    let totalSteps = minorModel.required.length;
    let placedCredits = doneReq.reduce(
      (sum, r) => sum + creditsOf(r.code, catalogMap, customs),
      0,
    );

    for (const g of minorModel.chooseGroups) {
      const taken = Math.min(minorChooseHits.get(g.id) ?? 0, g.required);
      completedSteps += taken;
      totalSteps += g.required;
      const hits = g.options.filter((c) =>
        Boolean(findEquivalentInSet(c, placed, equivMap)),
      );
      for (const c of hits.slice(0, taken)) {
        placedCredits += creditsOf(c, catalogMap, customs);
      }
      if (taken > hits.length && g.elective) {
        placedCredits += (taken - hits.length) * (g.elective.credits || 3);
      }
    }

    for (const b of minorModel.buckets) {
      const bCredits = minorBucketAllocations.get(b.key)?.credits ?? 0;
      placedCredits += Math.min(bCredits, b.credits);
    }

    const subjectCounts = new Map<string, number>();
    for (const code of minorFixed) {
      const subj = code.split(/\s+/)[0];
      if (subj) subjectCounts.set(subj, (subjectCounts.get(subj) ?? 0) + 1);
    }
    const primarySubject =
      [...subjectCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

    const notes = minorProgram.sections
      .filter((s) => s.role === "info")
      .map((s) => ({
        id: s.section_id,
        title: s.title_clean || s.title || "",
        lines: parseSectionNotes(s.description),
      }))
      .filter(
        (entry) =>
          entry.lines.length > 0 &&
          !/admission|academic requirements to major\/minor/i.test(entry.title),
      );

    return {
      doneReq,
      minorFree,
      minorBucketAllocations,
      completedSteps,
      totalSteps,
      placedCredits,
      primarySubject,
      notes,
    };
  }, [minorProgram, minorModel, placed, equivMap, catalogMap, customs]);

  const filteredMinors = useMemo(() => {
    const q = minorQuery.trim().toLowerCase();
    return minorOptions.filter(
      (m) =>
        !q ||
        `${m.name} ${m.degree ?? ""} ${m.faculty ?? ""}`
          .toLowerCase()
          .includes(q),
    );
  }, [minorOptions, minorQuery]);

  const transfers = [...customs.values()].filter((c) => c.transfer);
  const creditSummary = useMemo(() => {
    if (
      plannedCreditsProp !== undefined &&
      transferCreditsProp !== undefined
    ) {
      return {
        planned: plannedCreditsProp,
        transfer: transferCreditsProp,
        total: plannedCreditsProp + transferCreditsProp,
      };
    }
    const transferSet = transferCodes(customs);
    let planned = 0;
    let transfer = 0;
    for (const code of placed) {
      const cr = creditsOf(code, catalogMap, customs);
      if (transferSet.has(code)) transfer += cr;
      else planned += cr;
    }
    return { planned, transfer, total: planned + transfer };
  }, [plannedCreditsProp, transferCreditsProp, customs, placed, catalogMap]);
  const warnings = collectWarnings(
    terms,
    model,
    unscheduled,
    catalogMap,
    offeringsMap,
    customs,
    {
      startYear,
      context: offeringContext,
      planMismatches,
      equivMap,
      program,
      minorProgram,
    },
  );

  const specStats = useMemo(() => {
    if (!specializationProgram || !specDelta) return null;
    const doneAddedReq = specDelta.addedRequired.filter((r) =>
      Boolean(findEquivalentInSet(r.code, placed, equivMap)),
    );
    let completedSteps = doneAddedReq.length;
    let totalSteps = specDelta.addedRequired.length;

    for (const g of specDelta.addedChooseGroups) {
      const hits = g.options.filter((c) =>
        Boolean(findEquivalentInSet(c, placed, equivMap)),
      );
      completedSteps += Math.min(hits.length, g.required);
      totalSteps += g.required;
    }

    const baseNoteText = new Set(
      baseProgram.sections
        .filter((s) => s.role === "info")
        .flatMap((s) => parseSectionNotes(s.description)),
    );
    const notes = specializationProgram.sections
      .filter((s) => s.role === "info")
      .map((s) => ({
        id: s.section_id,
        title: s.title_clean || s.title || "",
        lines: parseSectionNotes(s.description).filter(
          (line) => !baseNoteText.has(line),
        ),
      }))
      .filter(
        (entry) =>
          entry.lines.length > 0 &&
          !/general information|admission|program details|learning outcomes|employability competencies/i.test(
            entry.title,
          ),
      );

    return {
      doneAddedReq,
      completedSteps,
      totalSteps,
      notes,
    };
  }, [specializationProgram, specDelta, placed, equivMap, baseProgram.sections]);

  const baseDisplayName = getBaseDegreeDisplayName(baseProgram);
  const subheader = [
    baseDisplayName,
    specializationProgram
      ? getSpecializationShortName(specializationProgram)
      : null,
    program.credential && !specializationProgram ? program.credential : null,
    program.degree_abbrev,
  ]
    .filter(Boolean)
    .join(" · ");

  const renderBucket = (
    bucket: ElectiveBucket,
    allocation: BucketAllocation | undefined,
    poolFreeCodes: string[],
    onFindCourse: (bucketKey: string) => void,
    accent: "major" | "minor" = "major",
    labelOverride?: string,
  ) => {
    const rawCredits = allocation?.credits ?? 0;
    const assignedCodes = allocation?.assignedCodes ?? [];
    const shownCredits = Math.min(rawCredits, bucket.credits);
    const extraCredits = Math.max(0, rawCredits - bucket.credits);
    const pct = Math.min(
      100,
      Math.round((shownCredits / Math.max(1, bucket.credits)) * 100),
    );
    const done = rawCredits >= bucket.credits;
    const displayLabel = labelOverride ?? bucket.label;

    return (
      <div
        key={bucket.key}
        className="rounded-xl px-2 py-2 pl-5 transition-colors hover:bg-slate-50/90 dark:hover:bg-slate-800/50"
      >
        <div className="flex items-baseline gap-2 text-[12.5px]">
          <span className="min-w-0 flex-1 text-slate-800 dark:text-slate-200">
            {displayLabel}
          </span>
          <span
            className={`shrink-0 tabular-nums text-[11.5px] ${
              done
                ? "font-semibold text-emerald-700 dark:text-emerald-400"
                : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {shownCredits}/{bucket.credits} cr{done ? " ✓" : ""}
            {extraCredits > 0 && (
              <span className="ml-1 font-normal text-slate-400 dark:text-slate-500">
                (+{extraCredits} extra)
              </span>
            )}
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              done
                ? "bg-gradient-to-r from-emerald-400 to-teal-400"
                : "bg-gradient-to-r from-sky-400 to-teal-400"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {assignedCodes.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {assignedCodes.slice(0, 4).map((code) => {
              const c = courseOf(code, catalogMap, customs);
              const fromMinor = minorCourseSet.has(code);
              return (
                <span
                  key={code}
                  title={`${code}${c?.title ? ` — ${c.title}` : ""}${fromMinor ? " (also in Minor)" : ""}`}
                  className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] ${
                    fromMinor
                      ? "border-violet-200/80 bg-violet-50/75 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-300"
                      : "border-slate-200/85 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  }`}
                >
                  <span>{code}</span>
                  {fromMinor && (
                    <span className="font-sans text-[9px] font-semibold opacity-80">
                      · Minor
                    </span>
                  )}
                </span>
              );
            })}
            {assignedCodes.length > 4 && (
              <span
                title={assignedCodes.slice(4).join(", ")}
                className="text-[10px] font-medium text-slate-400 dark:text-slate-500"
              >
                +{assignedCodes.length - 4} more
              </span>
            )}
          </div>
        )}
        {bucket.subs.map((sub) => {
          const rawSubCredits = poolFreeCodes.reduce((sum, code) => {
            const c = courseOf(code, catalogMap, customs);
            return (
              sum +
              (matchesBucket(c, bucket.match) && matchesBucket(c, sub.match)
                ? creditsOf(code, catalogMap, customs)
                : 0)
            );
          }, 0);
          const shownSub = Math.min(rawSubCredits, sub.credits);
          const subDone = rawSubCredits >= sub.credits;
          return (
            <div
              key={sub.key}
              className={`mt-1 ml-2 text-[11px] ${
                subDone
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              ↳ {sub.label}: {shownSub}/{sub.credits} cr{subDone ? " ✓" : ""}
            </div>
          );
        })}
        <div className="mt-1">
          <button
            type="button"
            onClick={() => onFindCourse(bucket.key)}
            className={`text-[11.5px] font-medium hover:underline ${
              accent === "minor"
                ? "text-violet-600 dark:text-violet-400"
                : "text-sky-600 dark:text-sky-400"
            }`}
          >
            {done ? "Browse more courses" : "Find a course"}
          </button>
        </div>
      </div>
    );
  };

  const hasSpecializations =
    specializationOptions.length > 0 || Boolean(specializationProgram);

  return (
    <aside
      className={
        inModal
          ? "flex h-full max-h-full flex-col overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)]"
          : "overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)] phone-landscape:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-1rem)]! phone-landscape:overflow-auto! md:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--planner-header-h,152px)-24px)] md:overflow-auto"
      }
    >
      <div className="sticky top-0 z-10 border-b border-line-subtle bg-surface-subtle/60 px-4 pt-3 pb-2.5 backdrop-blur-sm phone-landscape:static!">
        <div>
          <h2 className="text-sm font-semibold text-ink">
            What you need
          </h2>
          <p className="mt-0.5 truncate text-xs text-ink-muted">
            {activeTab === "major"
              ? subheader || "—"
              : activeTab === "spec"
                ? specializationProgram
                  ? getSpecializationShortName(specializationProgram)
                  : "No specialization selected"
                : minorProgram?.name || "No minor selected"}
          </p>
        </div>

        {activeTab === "major" && (
          <div className="mt-1 text-[11px] text-ink-muted tabular-nums">
            {creditSummary.transfer > 0 ? (
              <span>
                {creditSummary.planned} cr planned + {creditSummary.transfer} cr transfer ={" "}
                <strong className="font-semibold text-ink">
                  {creditSummary.total} cr
                </strong>
                {totalTargetCredits ? ` / ${totalTargetCredits} cr` : ""}
              </span>
            ) : (
              <span>
                {creditSummary.planned}
                {totalTargetCredits ? ` / ${totalTargetCredits}` : ""} cr planned
              </span>
            )}
          </div>
        )}

        {/* Major | Spec | Minor Switcher Tabs */}
        <div
          className={`mt-2.5 grid gap-1 rounded-lg border border-line bg-surface-subtle p-0.5 ${
            hasSpecializations ? "grid-cols-3" : "grid-cols-2"
          }`}
        >
          <button
            type="button"
            onClick={() => onTabChange("major")}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              activeTab === "major"
                ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <span>Major</span>
            <span
              className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
                activeTab === "major"
                  ? "bg-accent-soft text-accent-ink"
                  : "bg-surface-hover text-ink-secondary"
              }`}
            >
              {doneRequired.length}/{model.required.length}
            </span>
          </button>

          {hasSpecializations && (
            <button
              type="button"
              onClick={() => onTabChange("spec")}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-all ${
                activeTab === "spec"
                  ? "bg-white text-teal-900 shadow-xs ring-1 ring-teal-200/75 dark:bg-slate-900 dark:text-teal-200 dark:ring-teal-800/60"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <span>Spec</span>
              {specializationProgram && specStats ? (
                <span className="rounded-full bg-teal-100/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-teal-700 dark:bg-teal-950/75 dark:text-teal-300">
                  {specStats.completedSteps}/{specStats.totalSteps}
                </span>
              ) : (
                <span className="rounded-full bg-teal-100/70 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                  + Add
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => onTabChange("minor")}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-all ${
              activeTab === "minor"
                ? "bg-white text-violet-900 shadow-xs ring-1 ring-violet-200/75 dark:bg-slate-900 dark:text-violet-200 dark:ring-violet-800/60"
                : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
          >
            <span>Minor</span>
            {minorProgram && minorStats ? (
              <span className="rounded-full bg-violet-100/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-violet-700 dark:bg-violet-950/75 dark:text-violet-300">
                {minorStats.completedSteps}/{minorStats.totalSteps}
              </span>
            ) : (
              <span className="rounded-full bg-violet-100/70 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                + Add
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === "major" ? (
      <div className="space-y-1 p-2.5 pb-4">
        {/* Required courses */}
        {(() => {
          const isComplete =
            model.required.length > 0 &&
            doneRequired.length === model.required.length;
          const defaultOpen = !isComplete;
          return (
            <details
              className="group"
              open={isSectionOpen("major-required", defaultOpen)}
            >
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  toggleSectionOpen("major-required", defaultOpen);
                }}
                className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
              >
                <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                  ▸
                </span>
                <span>Required courses</span>
                <span
                  className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                    isComplete
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                      : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                  }`}
                >
                  {doneRequired.length}/{model.required.length}
                </span>
              </summary>
              <ul className="mb-1.5 space-y-0.5 pl-4 pr-1">
                {resolveDisplayCourseList(
                  model.required.map((r) => r.code),
                  placed,
                ).map((item) =>
                  renderCourseOptionRow({
                    rowKey: `major-req:${item.code}`,
                    code: item.code,
                    formerCode: item.formerCode,
                    placedSet: placed,
                    accent: "major",
                  }),
                )}
              </ul>
            </details>
          );
        })()}

        {/* Choice groups */}
        {model.chooseGroups.length > 0 &&
          (() => {
            const doneGroups = model.chooseGroups.filter(
              (g) => (chooseHits.get(g.id) ?? 0) >= g.required,
            ).length;
            const isComplete = doneGroups === model.chooseGroups.length;
            const defaultOpen = !isComplete;
            const canHideCompleted =
              doneGroups > 0 && doneGroups < model.chooseGroups.length;
            const hidingCompleted =
              canHideCompleted && hideCompletedChoiceGroups;
            const visibleChooseGroups = hidingCompleted
              ? model.chooseGroups.filter(
                  (g) => (chooseHits.get(g.id) ?? 0) < g.required,
                )
              : model.chooseGroups;
            return (
              <details
                className="group"
                open={isSectionOpen("major-choose", defaultOpen)}
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    toggleSectionOpen("major-choose", defaultOpen);
                  }}
                  className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                >
                  <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                    ▸
                  </span>
                  <span>Choice groups</span>
                  <span
                    className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                      isComplete
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                    }`}
                  >
                    {doneGroups}/{model.chooseGroups.length}
                  </span>
                </summary>
            <div className="space-y-2 pl-3 pr-1 pb-1">
              {canHideCompleted && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      setHideCompletedChoiceGroups((prev) => !prev)
                    }
                    className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    {hidingCompleted
                      ? `Show ${doneGroups} completed`
                      : `Hide ${doneGroups} completed`}
                  </button>
                </div>
              )}
              {visibleChooseGroups.map((group) => {
                const hitCount = chooseHits.get(group.id) ?? 0;
                const ok = hitCount >= group.required;
                const resolvedOptions = resolveDisplayCourseList(
                  group.options,
                  placed,
                );
                const available = resolvedOptions.filter((item) =>
                  isOffered(item.code, offeringsMap, customs),
                );
                const hidden = resolvedOptions.length - available.length;
                const listItems =
                  available.length > 0 ? available : resolvedOptions;
                const groupKey = `major-choose:${group.id}`;
                const expanded = Boolean(expandedChoiceGroups[groupKey]);
                const visibleItems =
                  expanded || listItems.length <= 6
                    ? listItems
                    : listItems.slice(0, 6);
                return (
                  <div
                    key={group.id}
                    className="rounded-xl border border-slate-200/75 bg-slate-50/65 p-2.5 dark:border-slate-800 dark:bg-slate-950/45"
                  >
                    <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px]">
                      <span className="min-w-0 flex-1 font-medium text-slate-800 dark:text-slate-200">
                        {group.label || "Choose"}
                      </span>
                      <span
                        className={`shrink-0 tabular-nums text-[11px] ${
                          ok
                            ? "font-semibold text-emerald-700 dark:text-emerald-400"
                            : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        {Math.min(hitCount, group.required)}/{group.required}
                      </span>
                    </div>
                    <ul className="space-y-0.5">
                      {visibleItems.map((item) =>
                        renderCourseOptionRow({
                          rowKey: `major-choose:${group.id}:${item.code}`,
                          code: item.code,
                          formerCode: item.formerCode,
                          placedSet: placed,
                          accent: "major",
                          compact: true,
                        }),
                      )}
                    </ul>
                    {group.elective && (
                      <div className="mt-1 pl-4 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                        Or: {group.elective.label}
                      </div>
                    )}
                    {(listItems.length > 6 || hidden > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        {listItems.length > 6 ? (
                          <button
                            type="button"
                            onClick={() => toggleChoiceGroupExpanded(groupKey)}
                            className="font-medium text-sky-600 hover:underline dark:text-sky-400"
                          >
                            {expanded
                              ? "Show fewer ▴"
                              : `Show all ${listItems.length} options ▾`}
                          </button>
                        ) : (
                          <span />
                        )}
                        {hidden > 0 && (
                          <span
                            title="Not offered in recent Fall / Winter terms"
                            className="text-amber-700 dark:text-amber-400"
                          >
                            {hidden} not offered
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </details>
            );
          })()}

        {/* Electives */}
        {model.buckets.length > 0 &&
          (() => {
            const doneBuckets = model.buckets.filter(
              (b) =>
                (majorElectiveAllocations.get(b.key)?.credits ?? 0) >=
                b.credits,
            ).length;
            const isComplete = doneBuckets === model.buckets.length;
            const defaultOpen = !isComplete;
            return (
              <details
                className="group"
                open={isSectionOpen("major-electives", defaultOpen)}
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    toggleSectionOpen("major-electives", defaultOpen);
                  }}
                  className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                >
                  <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                    ▸
                  </span>
                  <span>Electives</span>
                  <span
                    className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                      isComplete
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                    }`}
                  >
                    {doneBuckets}/{model.buckets.length}
                  </span>
                </summary>
                <div className="space-y-1">
                  {model.buckets.map((b) =>
                    renderBucket(
                      b,
                      majorElectiveAllocations.get(b.key),
                      freeCodes,
                      onPickBucket,
                      "major",
                    ),
                  )}
                </div>
              </details>
            );
          })()}

        {/* Elective mix (Breadth) */}
        {model.breadth.length > 0 &&
          (() => {
            const doneBreadth = model.breadth.filter((b) => {
              const assigned =
                breadthAssignment.assignedByBucket.get(b.key) ?? [];
              const credits = assigned.reduce(
                (sum, code) => sum + creditsOf(code, catalogMap, customs),
                0,
              );
              return credits >= b.credits;
            }).length;
            const isComplete = doneBreadth === model.breadth.length;
            const defaultOpen = !isComplete;
            return (
              <details
                className="group"
                open={isSectionOpen("major-breadth", defaultOpen)}
              >
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    toggleSectionOpen("major-breadth", defaultOpen);
                  }}
                  className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                >
                  <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                    ▸
                  </span>
                  <span>Elective mix (Breadth)</span>
                  <span
                    className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                      isComplete
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                    }`}
                  >
                    {doneBreadth}/{model.breadth.length}
                  </span>
                </summary>
            <p className="px-2 pb-1 pl-5 text-[11.5px] text-slate-500 dark:text-slate-400">
              Mutually exclusive — drag courses between eligible buckets to
              rearrange.
            </p>
            <div className="space-y-1.5">
              {model.breadth.map((b) => {
                const assigned =
                  breadthAssignment.assignedByBucket.get(b.key) ?? [];
                const credits = assigned.reduce(
                  (sum, code) => sum + creditsOf(code, catalogMap, customs),
                  0,
                );
                const pct = Math.min(
                  100,
                  Math.round((credits / Math.max(1, b.credits)) * 100),
                );
                const done = credits >= b.credits;
                const isNonCsciScience =
                  Boolean(b.match.faculties?.includes("Faculty of Science")) &&
                  Boolean(b.match.exclude_subjects?.includes("CSCI"));
                const canDropHere = Boolean(
                  draggingBreadthCode &&
                    matchesBucket(
                      courseOf(draggingBreadthCode, catalogMap, customs),
                      b.match,
                    ),
                );
                const isDropTarget = dragOverBucketKey === b.key && canDropHere;

                return (
                  <details
                    key={b.key}
                    open
                    onDragOver={(e) => {
                      if (!canDropHere) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverBucketKey !== b.key) {
                        setDragOverBucketKey(b.key);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverBucketKey === b.key) {
                        setDragOverBucketKey(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const code =
                        e.dataTransfer.getData("text/breadth-code") ||
                        draggingBreadthCode;
                      setDragOverBucketKey(null);
                      setDraggingBreadthCode(null);
                      if (!code) return;
                      if (
                        matchesBucket(
                          courseOf(code, catalogMap, customs),
                          b.match,
                        )
                      ) {
                        updateBreadthOverride(code, b.key);
                      }
                    }}
                    className={`group/bucket rounded-xl border px-2 py-2 pl-3 transition-all ${
                      isDropTarget
                        ? "border-sky-400 bg-sky-50/70 ring-2 ring-sky-400/35 dark:border-sky-600 dark:bg-sky-950/40"
                        : canDropHere
                          ? "border-dashed border-sky-300/80 bg-sky-50/25 dark:border-sky-800/70 dark:bg-sky-950/15"
                          : "border-transparent hover:bg-slate-50/90 dark:hover:bg-slate-800/50"
                    }`}
                  >
                    <summary className="cursor-pointer list-none">
                      <div className="flex items-baseline gap-2 text-[12.5px]">
                        <span className="text-[10px] text-slate-400 transition-transform group-open/bucket:rotate-90">
                          ▸
                        </span>
                        <span className="min-w-0 flex-1 text-slate-800 dark:text-slate-200">
                          {b.label}
                        </span>
                        <span
                          className={`tabular-nums text-[11.5px] ${
                            done
                              ? "font-semibold text-emerald-700 dark:text-emerald-400"
                              : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {credits}/{b.credits}
                        </span>
                      </div>
                      <div className="mt-1.5 ml-4 h-1.5 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            done
                              ? "bg-gradient-to-r from-emerald-400 to-teal-400"
                              : "bg-gradient-to-r from-sky-400 to-teal-400"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </summary>

                    <div className="mt-1.5 space-y-1.5 pl-4">
                      {b.subs.map((sub) => {
                        const subCredits = assigned.reduce(
                          (sum, code) =>
                            sum +
                            (matchesBucket(
                              courseOf(code, catalogMap, customs),
                              sub.match,
                            )
                              ? creditsOf(code, catalogMap, customs)
                              : 0),
                          0,
                        );
                        const subDone = subCredits >= sub.credits;
                        return (
                          <div
                            key={sub.key}
                            className={`text-[11.5px] ${
                              subDone
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            ↳ {sub.label}: {subCredits}/{sub.credits} cr
                          </div>
                        );
                      })}

                      {isNonCsciScience && (
                        <div className="text-[10.5px] text-slate-400 dark:text-slate-500">
                          Eligible: MATH, PHY, BIOL, CHEM, ENVS, FSCI, STAT,
                          SUST 1001U (not CSCI)
                        </div>
                      )}

                      {assigned.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {assigned.map((code) => {
                            const course = courseOf(code, catalogMap, customs);
                            const eligibleCount = model.breadth.filter((bk) =>
                              matchesBucket(course, bk.match),
                            ).length;
                            const fromMinor = minorCourseSet.has(code);
                            const displayLabel =
                              course &&
                              "transfer" in course &&
                              course.transfer &&
                              course.transfer_kind === "general"
                                ? `General (${course.credit_hours} cr)`
                                : code;
                            return (
                              <span
                                key={code}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData(
                                    "text/breadth-code",
                                    code,
                                  );
                                  e.dataTransfer.effectAllowed = "move";
                                  setDraggingBreadthCode(code);
                                }}
                                onDragEnd={() => {
                                  setDraggingBreadthCode(null);
                                  setDragOverBucketKey(null);
                                }}
                                title={`${
                                  eligibleCount > 1
                                    ? "Drag to another eligible bucket"
                                    : "Only eligible for this bucket"
                                }${fromMinor ? " (also in Minor)" : ""}`}
                                className={`inline-flex cursor-grab items-center gap-1 rounded-lg border px-1.5 py-0.5 font-mono text-[10.5px] font-medium shadow-2xs transition-colors active:cursor-grabbing ${
                                  fromMinor
                                    ? "border-violet-200/80 bg-violet-50/75 text-violet-700 hover:border-violet-300 dark:border-violet-800/70 dark:bg-violet-950/40 dark:text-violet-300"
                                    : "border-slate-200/85 bg-white text-slate-700 hover:border-sky-300 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300"
                                }`}
                              >
                                <span className="text-[9px] text-slate-400">
                                  ⋮⋮
                                </span>
                                <span>{displayLabel}</span>
                                {fromMinor && (
                                  <span className="font-sans text-[9px] font-semibold opacity-80">
                                    · Minor
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      <div>
                        <button
                          type="button"
                          onClick={() => onPickBucket(b.key)}
                          className="text-[11.5px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                          Find a course
                        </button>
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          </details>
            );
          })()}

        {/* Level & credit rules (from Note:) */}
        {(degreeRules.rules.maxFirstYearCredits !== null ||
          degreeRules.rules.min4000CsciCredits !== null) && (
          <details className="group" open>
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60">
              <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                ▸
              </span>
              <span>Level &amp; credit rules</span>
            </summary>
            <div className="space-y-1.5 px-2 pb-2 pl-5">
              {degreeRules.rules.maxFirstYearCredits !== null && (
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-slate-700 dark:text-slate-300">
                    First-year (1000-level) limit
                  </span>
                  <span
                    className={`tabular-nums font-semibold ${
                      degreeRules.firstYearCredits <=
                      degreeRules.rules.maxFirstYearCredits
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {degreeRules.firstYearCredits}/
                    {degreeRules.rules.maxFirstYearCredits} max cr
                  </span>
                </div>
              )}
              {degreeRules.rules.min4000CsciCredits !== null && (
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-slate-700 dark:text-slate-300">
                    4000-level CSCI minimum
                  </span>
                  <span
                    className={`tabular-nums font-semibold ${
                      degreeRules.csci4000Credits >=
                      degreeRules.rules.min4000CsciCredits
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {degreeRules.csci4000Credits}/
                    {degreeRules.rules.min4000CsciCredits} min cr
                  </span>
                </div>
              )}
            </div>
          </details>
        )}

        {/* Transfer credits */}
        <details className="group" open={transfers.length > 0}>
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60">
            <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
              ▸
            </span>
            <span>Transfer credits</span>
            <span
              className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                transfers.length > 0
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                  : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
              }`}
            >
              {transfers.length}
            </span>
          </summary>
          <div className="px-2 pb-2 pt-1">
            {transfers.length === 0 ? (
              <p className="px-1 py-1.5 text-xs text-slate-500 dark:text-slate-400">
                Credit earned at another institution? Add it here — it counts
                toward your degree without taking a term slot.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {transfers.map((course) => {
                  const isEquivalent =
                    course.transfer_kind === "equivalent" ||
                    Boolean(course.equivalent_code) ||
                    Boolean(course.subject);
                  const displayCode = isEquivalent
                    ? course.equivalent_code || course.code
                    : "General";
                  return (
                    <div
                      key={course.code}
                      className="flex items-center gap-2 py-1.5"
                    >
                      <span
                        className={`w-24 shrink-0 font-mono text-[11.5px] font-medium ${
                          isEquivalent
                            ? "text-indigo-700 dark:text-indigo-300"
                            : "text-teal-700 dark:text-teal-300"
                        }`}
                      >
                        {displayCode}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] text-slate-800 dark:text-slate-200">
                          {course.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {course.credit_hours} cr · {course.level} level ·{" "}
                          {isEquivalent
                            ? "equivalent class"
                            : "outside FSci / general"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveTransfer(course.code)}
                        title="Remove"
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11.5px] text-slate-500 transition-colors hover:border-rose-400 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={onOpenTransferPicker}
              className="mt-2 w-full rounded-xl border border-dashed border-indigo-200/90 bg-indigo-50/40 px-3 py-1.5 text-xs font-medium text-indigo-700 transition-colors hover:border-indigo-400 hover:bg-indigo-50/80 dark:border-indigo-800/70 dark:bg-indigo-950/25 dark:text-indigo-300 dark:hover:bg-indigo-950/45"
            >
              ＋ Add a transfer credit
            </button>
          </div>
        </details>

        {/* Warnings */}
        {warnings.length > 0 && (
          <div className="mx-1 mt-2 rounded-2xl border border-amber-200/90 bg-amber-50/80 px-3.5 py-2.5 text-[12.5px] dark:border-amber-900/60 dark:bg-amber-950/30">
            <h4 className="mb-1.5 text-[11px] font-semibold tracking-wider text-amber-800 uppercase dark:text-amber-400">
              {warnings.length} thing{warnings.length > 1 ? "s" : ""} to check
            </h4>
            <ul className="list-disc space-y-1 pl-4 text-slate-700 dark:text-slate-300">
              {warnings.slice(0, 8).map((w) => (
                <li key={w.id}>{w.text}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      ) : activeTab === "spec" ? (
      <div className="space-y-3 p-3 pb-4">
        {loadingSpecialization ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading specialization requirements…
          </div>
        ) : !specializationProgram || !specDelta || !specStats || changingSpec ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {specializationProgram
                    ? "Switch specialization"
                    : "Add a specialization"}
                </div>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                  Specialization requirements merge into your {baseDisplayName} plan.
                </p>
              </div>
              {specializationProgram && (
                <button
                  type="button"
                  onClick={() => setChangingSpec(false)}
                  className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="max-h-72 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200/80 bg-slate-50/40 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
              {specializationOptions.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No specializations available for {baseDisplayName} ({baseProgram.catalog_year}).
                </div>
              ) : (
                specializationOptions.map((spec) => {
                  const isSelected =
                    specializationProgram?.program_id === spec.program_id;
                  const isFutureYear =
                    spec.catalog_year > baseProgram.catalog_year;
                  return (
                    <button
                      key={spec.program_id}
                      type="button"
                      onClick={() => {
                        setChangingSpec(false);
                        onSelectSpecialization(spec);
                      }}
                      className={`block w-full px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? "bg-teal-50/90 dark:bg-teal-950/45"
                          : "hover:bg-white dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {getSpecializationShortName(spec)}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              isFutureYear
                                ? "bg-teal-100/80 text-teal-800 dark:bg-teal-900/60 dark:text-teal-200"
                                : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                            }`}
                          >
                            {spec.catalog_year} plan
                          </span>
                          {spec.total_credit_hours && (
                            <span className="text-[10.5px] text-slate-500 tabular-nums dark:text-slate-400">
                              {spec.total_credit_hours} cr
                            </span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {/* Active Specialization Banner */}
            <div className="rounded-xl border border-teal-200/85 bg-gradient-to-r from-teal-50/90 via-emerald-50/65 to-cyan-50/45 px-3 py-2.5 dark:border-teal-800/60 dark:from-teal-950/45 dark:via-emerald-950/30 dark:to-slate-900/40">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {getSpecializationShortName(specializationProgram)}
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-teal-700 tabular-nums dark:text-teal-300">
                    {specStats.totalSteps > 0
                      ? `${specStats.completedSteps}/${specStats.totalSteps} specialization courses checked`
                      : "All courses for this specialization are tracked in the Major tab."}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setChangingSpec(true)}
                    className="rounded-lg border border-teal-200/90 bg-white/90 px-2 py-0.5 text-[11px] font-medium text-teal-700 transition-colors hover:bg-teal-100 dark:border-teal-800 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950/60"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveSpecialization}
                    title="Remove specialization"
                    aria-label="Remove specialization"
                    className="rounded-lg border border-slate-200/90 bg-white/90 px-1.5 py-0.5 text-[11px] text-slate-500 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                  >
                    ×
                  </button>
                </div>
              </div>
            </div>

            {/* Specialization Required Courses */}
            {specDelta.addedRequired.length > 0 &&
              (() => {
                const isComplete =
                  specStats.doneAddedReq.length ===
                  specDelta.addedRequired.length;
                const defaultOpen = !isComplete;
                return (
                  <details
                    className="group"
                    open={isSectionOpen("spec-required", defaultOpen)}
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleSectionOpen("spec-required", defaultOpen);
                      }}
                      className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Required specialization courses</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                          isComplete
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                        }`}
                      >
                        {specStats.doneAddedReq.length}/
                        {specDelta.addedRequired.length}
                      </span>
                    </summary>
                    <ul className="mb-1.5 space-y-1 pl-4 pr-1">
                      {resolveDisplayCourseList(
                        specDelta.addedRequired.map((r) => r.code),
                        placed,
                      ).map((item) =>
                        renderCourseOptionRow({
                          rowKey: `spec-req:${item.code}`,
                          code: item.code,
                          formerCode: item.formerCode,
                          placedSet: placed,
                          accent: "spec",
                        }),
                      )}
                    </ul>
                  </details>
                );
              })()}

            {/* Specialization Choice Groups */}
            {specDelta.addedChooseGroups.length > 0 &&
              (() => {
                const doneGroups = specDelta.addedChooseGroups.filter(
                  (g) =>
                    g.options.filter((c) =>
                      Boolean(findEquivalentInSet(c, placed, equivMap)),
                    ).length >= g.required,
                ).length;
                const isComplete =
                  doneGroups === specDelta.addedChooseGroups.length;
                const defaultOpen = !isComplete;
                const canHideCompleted =
                  doneGroups > 0 &&
                  doneGroups < specDelta.addedChooseGroups.length;
                const hidingCompleted =
                  canHideCompleted && hideCompletedChoiceGroups;
                const visibleSpecGroups = hidingCompleted
                  ? specDelta.addedChooseGroups.filter(
                      (g) =>
                        g.options.filter((c) =>
                          Boolean(findEquivalentInSet(c, placed, equivMap)),
                        ).length < g.required,
                    )
                  : specDelta.addedChooseGroups;
                return (
                  <details
                    className="group"
                    open={isSectionOpen("spec-choose", defaultOpen)}
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleSectionOpen("spec-choose", defaultOpen);
                      }}
                      className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Specialization choices</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                          isComplete
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                        }`}
                      >
                        {doneGroups}/{specDelta.addedChooseGroups.length}
                      </span>
                    </summary>
                <div className="space-y-2.5 pl-3 pr-1 pb-1">
                  {canHideCompleted && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setHideCompletedChoiceGroups((prev) => !prev)
                        }
                        className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        {hidingCompleted
                          ? `Show ${doneGroups} completed`
                          : `Hide ${doneGroups} completed`}
                      </button>
                    </div>
                  )}
                  {visibleSpecGroups.map((group) => {
                    const hits = group.options.filter((c) =>
                      Boolean(findEquivalentInSet(c, placed, equivMap)),
                    );
                    const ok = hits.length >= group.required;
                    const resolvedOptions = resolveDisplayCourseList(
                      group.options,
                      placed,
                    );
                    const available = resolvedOptions.filter((item) =>
                      isOffered(item.code, offeringsMap, customs),
                    );
                    const listItems =
                      available.length > 0 ? available : resolvedOptions;
                    return (
                      <div
                        key={group.id}
                        className="rounded-xl border border-slate-200/75 bg-slate-50/65 p-2.5 dark:border-slate-800 dark:bg-slate-950/45"
                      >
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {group.label || `Choose ${group.required}`}
                          </span>
                          <span
                            className={`tabular-nums text-[11px] ${
                              ok
                                ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {Math.min(hits.length, group.required)}/{group.required}
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {listItems.map((item) =>
                            renderCourseOptionRow({
                              rowKey: `spec-choose:${group.id}:${item.code}`,
                              code: item.code,
                              formerCode: item.formerCode,
                              placedSet: placed,
                              accent: "spec",
                            }),
                          )}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </details>
                );
              })()}

            {/* Replaced Base Courses */}
            {specDelta.removedRequired.length > 0 && (
              <div className="mx-1 rounded-xl border border-teal-200/70 bg-teal-50/50 px-3 py-2 text-[11.5px] text-teal-900 dark:border-teal-800/60 dark:bg-teal-950/30 dark:text-teal-200">
                Replaces from {baseProgram.name}:{" "}
                <span className="font-mono font-medium">
                  {specDelta.removedRequired.map((r) => r.code).join(", ")}
                </span>
              </div>
            )}

            {/* Specialization Notes */}
            {specStats.notes.length > 0 && (
              <details
                className="group"
                open={
                  specDelta.addedRequired.length === 0 &&
                  specDelta.addedChooseGroups.length === 0
                }
              >
                <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60">
                  <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                    ▸
                  </span>
                  <span>Specialization notes</span>
                </summary>
                <div className="space-y-2 px-3 pb-2 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {specStats.notes.map((n) => (
                    <div key={n.id}>
                      {n.title && (
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {n.title}
                        </div>
                      )}
                      {n.lines.map((line, i) => (
                        <p key={i} className="mt-0.5">
                          {line}
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
      ) : (
      <div className="space-y-3 p-3 pb-4">
        {loadingMinor ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading minor requirements…
          </div>
        ) : !minorProgram || !minorModel || !minorStats || changingMinor ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {minorProgram ? "Switch minor" : "Add a minor to your degree"}
                </div>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                  Minor courses share the same term grid and count automatically.
                </p>
              </div>
              {minorProgram && (
                <button
                  type="button"
                  onClick={() => setChangingMinor(false)}
                  className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
              )}
            </div>

            <input
              type="text"
              value={minorQuery}
              onChange={(e) => setMinorQuery(e.target.value)}
              placeholder={`Search ${minorOptions.length} minors (${program.catalog_year})…`}
              className="w-full rounded-xl border border-slate-200/90 bg-slate-50/70 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-violet-400 focus:bg-white focus:ring-2 focus:ring-violet-400/20 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
            />

            <div className="max-h-72 divide-y divide-slate-100 overflow-auto rounded-xl border border-slate-200/80 bg-slate-50/40 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/40">
              {filteredMinors.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No minors match for {program.catalog_year}.
                </div>
              ) : (
                filteredMinors.map((m) => {
                  const isSelected = minorProgram?.program_id === m.program_id;
                  return (
                    <button
                      key={m.program_id}
                      type="button"
                      onClick={() => {
                        setChangingMinor(false);
                        setMinorQuery("");
                        onSelectMinor(m);
                      }}
                      className={`block w-full px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? "bg-violet-50/90 dark:bg-violet-950/45"
                          : "hover:bg-white dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {m.name}
                        </span>
                        {m.total_credit_hours && (
                          <span className="shrink-0 text-[10.5px] text-slate-500 tabular-nums dark:text-slate-400">
                            {m.total_credit_hours} cr
                          </span>
                        )}
                      </div>
                      {m.degree && (
                        <span className="block text-[10.5px] text-slate-500 dark:text-slate-400">
                          {m.degree}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {/* Active Minor Banner */}
            <div className="rounded-xl border border-violet-200/85 bg-gradient-to-r from-violet-50/90 via-purple-50/65 to-fuchsia-50/45 px-3 py-2.5 dark:border-violet-800/60 dark:from-violet-950/45 dark:via-purple-950/30 dark:to-slate-900/40">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {minorProgram.name}
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-violet-700 tabular-nums dark:text-violet-300">
                    {minorStats.placedCredits}
                    {minorProgram.total_credit_hours
                      ? ` / ${minorProgram.total_credit_hours} cr`
                      : " cr"}{" "}
                    · {minorStats.completedSteps}/{minorStats.totalSteps} core
                    checked
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setChangingMinor(true)}
                    className="rounded-lg border border-violet-200/90 bg-white/90 px-2 py-0.5 text-[11px] font-medium text-violet-700 transition-colors hover:bg-violet-100 dark:border-violet-800 dark:bg-slate-900 dark:text-violet-300 dark:hover:bg-violet-950/60"
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveMinor}
                    title="Remove minor"
                    aria-label="Remove minor"
                    className="rounded-lg border border-slate-200/90 bg-white/90 px-1.5 py-0.5 text-[11px] text-slate-500 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                  >
                    ×
                  </button>
                </div>
              </div>
            </div>

            {/* Minor Required Courses */}
            {minorModel.required.length > 0 &&
              (() => {
                const isComplete =
                  minorStats.doneReq.length === minorModel.required.length;
                const defaultOpen = !isComplete;
                return (
                  <details
                    className="group"
                    open={isSectionOpen("minor-required", defaultOpen)}
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleSectionOpen("minor-required", defaultOpen);
                      }}
                      className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Required minor courses</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                          isComplete
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                        }`}
                      >
                        {minorStats.doneReq.length}/{minorModel.required.length}
                      </span>
                    </summary>
                    <ul className="mb-1.5 space-y-1 pl-4 pr-1">
                      {resolveDisplayCourseList(
                        minorModel.required.map((r) => r.code),
                        placed,
                      ).map((item) =>
                        renderCourseOptionRow({
                          rowKey: `req:${item.code}`,
                          code: item.code,
                          formerCode: item.formerCode,
                          placedSet: placed,
                          accent: "minor",
                        }),
                      )}
                    </ul>
                  </details>
                );
              })()}

            {/* Minor Electives (Choose From) */}
            {minorModel.chooseGroups.length > 0 &&
              (() => {
                const doneGroups = minorModel.chooseGroups.filter(
                  (g) =>
                    g.options.filter((c) =>
                      Boolean(findEquivalentInSet(c, placed, equivMap)),
                    ).length >= g.required,
                ).length;
                const isComplete = doneGroups === minorModel.chooseGroups.length;
                const defaultOpen = !isComplete;
                const canHideCompleted =
                  doneGroups > 0 &&
                  doneGroups < minorModel.chooseGroups.length;
                const hidingCompleted =
                  canHideCompleted && hideCompletedChoiceGroups;
                const visibleMinorGroups = hidingCompleted
                  ? minorModel.chooseGroups.filter(
                      (g) =>
                        g.options.filter((c) =>
                          Boolean(findEquivalentInSet(c, placed, equivMap)),
                        ).length < g.required,
                    )
                  : minorModel.chooseGroups;
                return (
                  <details
                    className="group"
                    open={isSectionOpen("minor-choose", defaultOpen)}
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleSectionOpen("minor-choose", defaultOpen);
                      }}
                      className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Minor electives (choose from)</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                          isComplete
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400"
                        }`}
                      >
                        {doneGroups}/{minorModel.chooseGroups.length}
                      </span>
                    </summary>
                <div className="space-y-2.5 pl-3 pr-1 pb-1">
                  {canHideCompleted && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setHideCompletedChoiceGroups((prev) => !prev)
                        }
                        className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        {hidingCompleted
                          ? `Show ${doneGroups} completed`
                          : `Hide ${doneGroups} completed`}
                      </button>
                    </div>
                  )}
                  {visibleMinorGroups.map((group) => {
                    const hits = group.options.filter((c) =>
                      Boolean(findEquivalentInSet(c, placed, equivMap)),
                    );
                    const ok = hits.length >= group.required;
                    const resolvedOptions = resolveDisplayCourseList(
                      group.options,
                      placed,
                    );
                    const available = resolvedOptions.filter((item) =>
                      isOffered(item.code, offeringsMap, customs),
                    );
                    const listItems =
                      available.length > 0 ? available : resolvedOptions;
                    return (
                      <div
                        key={group.id}
                        className="rounded-xl border border-slate-200/75 bg-slate-50/65 p-2.5 dark:border-slate-800 dark:bg-slate-950/45"
                      >
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px]">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {group.label || `Choose ${group.required}`}
                          </span>
                          <span
                            className={`tabular-nums text-[11px] ${
                              ok
                                ? "font-semibold text-emerald-700 dark:text-emerald-400"
                                : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {Math.min(hits.length, group.required)}/{group.required}
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {listItems.map((item) =>
                            renderCourseOptionRow({
                              rowKey: `choose:${group.id}:${item.code}`,
                              code: item.code,
                              formerCode: item.formerCode,
                              placedSet: placed,
                              accent: "minor",
                            }),
                          )}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </details>
                );
              })()}

            {/* Minor Elective Buckets */}
            {minorModel.buckets.length > 0 &&
              (() => {
                const doneBuckets = minorModel.buckets.filter(
                  (b) =>
                    (minorStats.minorBucketAllocations.get(b.key)?.credits ??
                      0) >= b.credits,
                ).length;
                const isComplete = doneBuckets === minorModel.buckets.length;
                const defaultOpen = !isComplete;
                return (
                  <details
                    className="group"
                    open={isSectionOpen("minor-electives", defaultOpen)}
                  >
                    <summary
                      onClick={(e) => {
                        e.preventDefault();
                        toggleSectionOpen("minor-electives", defaultOpen);
                      }}
                      className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span>Minor electives</span>
                      <span
                        className={`ml-auto rounded-full px-2 py-0.5 tabular-nums text-[11px] font-semibold ${
                          isComplete
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {doneBuckets}/{minorModel.buckets.length}
                      </span>
                    </summary>
                    <div className="space-y-1">
                      {minorModel.buckets.map((b) =>
                        renderBucket(
                          b,
                          minorStats.minorBucketAllocations.get(b.key),
                          minorStats.minorFree,
                          onPickMinorBucket,
                          "minor",
                        ),
                      )}
                    </div>
                  </details>
                );
              })()}

            {/* Minor Elective Rules & Additional Course Notes (for calendar text minors) */}
            {minorStats.notes.length > 0 && (
              <details
                className="group"
                open={minorModel.buckets.length === 0}
              >
                <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-2 py-2 text-[13px] font-semibold text-slate-800 transition-colors hover:bg-slate-50/90 dark:text-slate-100 dark:hover:bg-slate-800/60">
                  <span className="text-[10px] text-slate-400 transition-transform group-open:rotate-90">
                    ▸
                  </span>
                  <span>Additional minor courses &amp; notes</span>
                </summary>
                <div className="space-y-2 px-3 pb-2 text-[11.5px] leading-relaxed text-slate-600 dark:text-slate-400">
                  {minorStats.notes.map((n) => (
                    <div key={n.id}>
                      {n.title && (
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {n.title}
                        </div>
                      )}
                      {n.lines.map((line, i) => (
                        <p key={i} className="mt-0.5">
                          {line}
                        </p>
                      ))}
                    </div>
                  ))}
                  {minorModel.buckets.length === 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMinorSearch(minorStats.primarySubject)
                      }
                      className="mt-1 inline-flex items-center gap-1 rounded-xl border border-violet-200/90 bg-violet-50 px-2.5 py-1 text-[11.5px] font-medium text-violet-700 transition-colors hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300"
                    >
                      + Browse{" "}
                      {minorStats.primarySubject
                        ? `${minorStats.primarySubject} courses`
                        : "minor electives"}
                    </button>
                  )}
                </div>
              </details>
            )}
          </div>
        )}
      </div>
      )}
    </aside>
  );
}
