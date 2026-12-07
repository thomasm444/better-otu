"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useBackdropClose } from "@/hooks/use-backdrop-close";

import {
  completedBefore,
  completedBeforeOrDuring,
  type CourseRecommendation,
  type CourseRecommendationKind,
  createCourseRecommender,
  creditsOf,
  earnedCodes,
  evalBannerRestrictions,
  evalPrereq,
  evaluateDegreeRules,
  findBucket,
  findEquivalentInSet,
  futureOfferingCaveat,
  lastOfferedInSeason,
  matchesBucket,
  matchingBuckets,
  MAX_SLOTS_PER_TERM,
  normalizeCode,
  offeredIn,
  offeringOf,
  RECOMMENDED_EASY_ELECTIVE_CODES,
  seasonsOf,
  termCalendarYear,
} from "@/lib/degree-planner";
import type {
  CatalogCourse,
  CustomCourse,
  DegreeProgramDetail,
  DegreeSubject,
  ElectiveMatch,
  OfferingContext,
  OfferingEntry,
  PickerState,
  PlannerTerm,
  ProgramSummary,
  RequirementModel,
  TransferKind,
} from "@/lib/degree-types";

function isGraduateProgram(
  program: ProgramSummary | DegreeProgramDetail | null | undefined,
): boolean {
  if (!program) return false;
  const credentialFields = [
    program.credential,
    program.degree,
    program.degree_abbrev,
  ]
    .filter(Boolean)
    .join(" ");
  if (
    /\b(master|masters|doctor|doctoral|ph\.?d|graduate|m\.?sc|m\.?eng|m\.?a\.?sc|m\.?ed|m\.?h\.?sc|mba)\b/i.test(
      credentialFields,
    )
  ) {
    return true;
  }
  return /\b(master of|doctor of|ph\.?d|graduate diploma|graduate certificate)\b/i.test(
    program.name,
  );
}

function isGraduateCourse(course: CatalogCourse): boolean {
  return course.level >= 5000 || /\d{4}G$/i.test(course.code);
}

function getCourseDisplayTitle(course: Pick<CatalogCourse, "code" | "title">): {
  title: string;
  isFallback: boolean;
} {
  const trimmedTitle = course.title.trim();
  const trimmedCode = course.code.trim();
  if (
    !trimmedTitle ||
    trimmedTitle.toLowerCase() === trimmedCode.toLowerCase()
  ) {
    return {
      title: "Catalog title unavailable (offering only)",
      isFallback: true,
    };
  }
  return { title: trimmedTitle, isFallback: false };
}

function coopVariantKey(course: Pick<CatalogCourse, "code" | "title">): string | null {
  const m = course.code.trim().match(/^([A-Z]{2,6})\s+(\d{4})([CWU])$/i);
  if (!m) return null;
  const titleKey = course.title.trim().toLowerCase();
  if (!titleKey || titleKey === course.code.trim().toLowerCase()) return null;
  return `${m[1].toUpperCase()}:${m[2]}:${titleKey}`;
}

interface CategoryFilterOption {
  key: string;
  label: string;
  bucketMatch?: { label: string; credits: number; match: ElectiveMatch };
  matches: (course: CatalogCourse) => boolean;
}

function isGenericAnyBucketMatch(
  match: ElectiveMatch | null | undefined,
): boolean {
  if (!match) return true;
  return (
    !(match.subjects ?? []).length &&
    !(match.exclude_subjects ?? []).length &&
    !(match.faculties ?? []).length &&
    !(match.exclude_faculties ?? []).length &&
    !match.min_level &&
    !match.max_level
  );
}

const RECOMMENDATION_BADGE_STYLES: Record<CourseRecommendationKind, string> = {
  required:
    "border-sky-200/90 bg-sky-50 text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300",
  choose:
    "border-indigo-200/90 bg-indigo-50 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300",
  pool:
    "border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300",
  bucket:
    "border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300",
  easy:
    "border-teal-200/90 bg-teal-50 text-teal-700 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-300",
};

const CHOOSE_GROUP_PALETTE = [
  {
    pill: "border-indigo-200/90 bg-indigo-50 text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/55 dark:text-indigo-300",
    row: "border-l-[3px] border-l-indigo-400 bg-indigo-50/35 hover:bg-indigo-50/70 dark:border-l-indigo-500 dark:bg-indigo-950/20 dark:hover:bg-indigo-950/35",
  },
  {
    pill: "border-violet-200/90 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/55 dark:text-violet-300",
    row: "border-l-[3px] border-l-violet-400 bg-violet-50/35 hover:bg-violet-50/70 dark:border-l-violet-500 dark:bg-violet-950/20 dark:hover:bg-violet-950/35",
  },
  {
    pill: "border-cyan-200/90 bg-cyan-50 text-cyan-800 dark:border-cyan-800/70 dark:bg-cyan-950/55 dark:text-cyan-300",
    row: "border-l-[3px] border-l-cyan-400 bg-cyan-50/35 hover:bg-cyan-50/70 dark:border-l-cyan-500 dark:bg-cyan-950/20 dark:hover:bg-cyan-950/35",
  },
  {
    pill: "border-rose-200/90 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/55 dark:text-rose-300",
    row: "border-l-[3px] border-l-rose-400 bg-rose-50/35 hover:bg-rose-50/70 dark:border-l-rose-500 dark:bg-rose-950/20 dark:hover:bg-rose-950/35",
  },
  {
    pill: "border-emerald-200/90 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/55 dark:text-emerald-300",
    row: "border-l-[3px] border-l-emerald-400 bg-emerald-50/35 hover:bg-emerald-50/70 dark:border-l-emerald-500 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/35",
  },
  {
    pill: "border-amber-200/90 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/55 dark:text-amber-300",
    row: "border-l-[3px] border-l-amber-400 bg-amber-50/35 hover:bg-amber-50/70 dark:border-l-amber-500 dark:bg-amber-950/20 dark:hover:bg-amber-950/35",
  },
];

function matchesCourseQuery(
  course: CatalogCourse,
  rawQuery: string,
  equivCodes?: Set<string>,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (
    course.code.toLowerCase().includes(q) ||
    course.title.toLowerCase().includes(q)
  ) {
    return true;
  }
  const qCompact = q.replace(/\s+/g, "");
  if (course.code.toLowerCase().replace(/\s+/g, "").includes(qCompact)) {
    return true;
  }
  if (equivCodes) {
    for (const eq of equivCodes) {
      if (
        eq.toLowerCase().includes(q) ||
        eq.toLowerCase().replace(/\s+/g, "").includes(qCompact)
      ) {
        return true;
      }
    }
  }
  return false;
}

type CoursePickerModalProps = {
  picker: PickerState;
  initialTransferMode: boolean;
  program?: ProgramSummary | DegreeProgramDetail | null;
  minorProgram?: ProgramSummary | DegreeProgramDetail | null;
  terms: PlannerTerm[];
  model: RequirementModel | null;
  catalogCourses: CatalogCourse[];
  catalogMap: Map<string, CatalogCourse>;
  offeringsMap: Map<string, OfferingEntry>;
  offeringContext: OfferingContext;
  equivMap?: Map<string, Set<string>>;
  startYear: number;
  customs: Map<string, CustomCourse>;
  subjects: string[];
  degreeSubjects?: DegreeSubject[];
  subjectFaculty: Map<string, string | null>;
  onClose: () => void;
  onPlaceCourse: (termIndex: number, slotIndex: number, code: string) => void;
  onClearSlot?: (termIndex: number, slotIndex: number) => void;
  onSaveCustom: (
    course: CustomCourse,
    target: { termIndex: number; slotIndex: number } | null,
    options?: { keepOpen?: boolean },
  ) => void;
  onRemoveTransfer?: (code: string) => void;
  onToast: (message: string) => void;
  sidebarSlot?: React.ReactNode;
  suppressEscape?: boolean;
  onSelectedTermChange?: (termIndex: number) => void;
};

export function CoursePickerModal({
  picker,
  initialTransferMode,
  program,
  minorProgram,
  terms,
  model,
  catalogCourses,
  catalogMap,
  offeringsMap,
  offeringContext,
  equivMap,
  startYear,
  customs,
  subjects,
  degreeSubjects,
  subjectFaculty,
  onClose,
  onPlaceCourse,
  onClearSlot,
  onSaveCustom,
  onRemoveTransfer,
  onToast,
  sidebarSlot,
  suppressEscape = false,
  onSelectedTermChange,
}: CoursePickerModalProps) {
  const outerBackdropProps = useBackdropClose(onClose);
  const innerGapBackdropProps = useBackdropClose(onClose);
  const initialSubjectCode = (() => {
    const raw = picker.initialQuery?.trim().toUpperCase();
    if (raw && subjects.includes(raw)) return raw;
    return "";
  })();

  const [query, setQuery] = useState(() =>
    initialSubjectCode ? "" : (picker.initialQuery ?? ""),
  );
  const deferredQuery = useDeferredValue(query);
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectCode);
  const [selectedTermIndex, setSelectedTermIndex] = useState(
    () => picker.termIndex,
  );
  const [filterTerm, setFilterTerm] = useState(() => !picker.bucketKey);
  const [filterOffered, setFilterOffered] = useState(true);
  const [filterPrereq, setFilterPrereq] = useState(true);
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(
    () => (picker.bucketKey ? `bucket:${picker.bucketKey}` : null),
  );

  const [customOpen, setCustomOpen] = useState(false);
  const [cxCode, setCxCode] = useState("");
  const [cxTitle, setCxTitle] = useState("");
  const [cxCredits, setCxCredits] = useState("3");
  const [cxSubject, setCxSubject] = useState("");
  const [cxLevel, setCxLevel] = useState("1000");

  const [transferKind, setTransferKind] = useState<TransferKind>("general");
  const [txLevel, setTxLevel] = useState("1000");
  const [txCredits, setTxCredits] = useState("3");
  const [txNote, setTxNote] = useState("");
  const [txEquivQuery, setTxEquivQuery] = useState("");
  const deferredTxEquivQuery = useDeferredValue(txEquivQuery);
  const [txEquivCourse, setTxEquivCourse] = useState<CatalogCourse | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const txEquivInputRef = useRef<HTMLInputElement>(null);
  const sidebarContainerRef = useRef<HTMLDivElement>(null);
  const [mobilePane, setMobilePane] = useState<"picker" | "requirements">(
    "picker",
  );
  const [expandedCourseCode, setExpandedCourseCode] = useState<string | null>(
    null,
  );

  const bucket = useMemo(
    () => (picker.bucketKey ? findBucket(model, picker.bucketKey) : null),
    [model, picker],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (
        !initialTransferMode &&
        typeof window !== "undefined" &&
        window.innerWidth >= 640
      ) {
        searchInputRef.current?.focus();
      }
    }, 30);
    return () => clearTimeout(timer);
  }, [initialTransferMode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const scrollY = window.scrollY;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;

    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.width = prevBodyWidth;
      window.scrollTo({ top: scrollY, behavior: "instant" });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (suppressEscape) return;
        onClose();
        return;
      }
      if (event.key === "Tab" && !initialTransferMode && !customOpen) {
        if (sidebarContainerRef.current?.contains(event.target as Node)) {
          return;
        }
        if (terms.length === 0) return;
        event.preventDefault();
        const delta = event.shiftKey ? -1 : 1;
        const nextIdx =
          (selectedTermIndex + delta + terms.length) % terms.length;
        setSelectedTermIndex(nextIdx);
        onSelectedTermChange?.(nextIdx);
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    onClose,
    initialTransferMode,
    customOpen,
    terms,
    selectedTermIndex,
    suppressEscape,
    onSelectedTermChange,
  ]);

  const term = terms[selectedTermIndex] ?? terms[picker.termIndex];
  const activeSlotIndex = useMemo(() => {
    const t = terms[selectedTermIndex];
    if (!t) return 0;
    if (
      selectedTermIndex === picker.termIndex &&
      t.slots[picker.slotIndex] === null
    ) {
      return picker.slotIndex;
    }
    const emptyIdx = t.slots.indexOf(null);
    return emptyIdx >= 0 ? emptyIdx : t.slots.length;
  }, [selectedTermIndex, picker.termIndex, picker.slotIndex, terms]);
  const calYear = term
    ? termCalendarYear(startYear, term.year, term.season)
    : startYear;
  const academicBaseYear = term ? startYear + (term.year - 1) : startYear;

  const openCustomForm = (prefill = "") => {
    const cleanPrefill = /[a-z]/i.test(prefill)
      ? prefill.toUpperCase().trim()
      : "";
    setMobilePane("picker");
    setCxSubject(subjectFilter || "");
    setCxLevel("1000");
    setCxCode(cleanPrefill);
    setCxTitle("");
    setCxCredits("3");
    setCustomOpen(true);
    applyCodeInference(cleanPrefill, "");
    setTimeout(() => codeInputRef.current?.focus(), 20);
  };

  const applyCodeInference = (rawCode: string, currentTitle: string) => {
    const code = normalizeCode(rawCode);
    const parts = code.match(/^([A-Z]{2,6}) (\d{4})/);

    if (parts && subjects.includes(parts[1])) {
      setCxSubject(parts[1]);
    }
    if (parts) {
      const lvl = Math.floor(Number(parts[2]) / 1000) * 1000;
      if (lvl >= 1000 && lvl <= 4000) {
        setCxLevel(String(lvl));
      }
    }

    const known = catalogMap.get(code);
    if (known) {
      if (!currentTitle) setCxTitle(known.title || "");
      if (known.credit_hours) setCxCredits(String(known.credit_hours));
      if (known.subject && subjects.includes(known.subject)) {
        setCxSubject(known.subject);
      }
      if (known.level) setCxLevel(String(known.level));
    }
  };

  const customDraft = useMemo<CustomCourse>(() => {
    const subject = cxSubject || null;
    return {
      code: normalizeCode(cxCode),
      title: cxTitle.trim() || "Custom course",
      credit_hours: Number(cxCredits) || 0,
      subject,
      level: Number(cxLevel) || 0,
      faculty: subject ? (subjectFaculty.get(subject) ?? null) : null,
      custom: true,
      transfer: false,
    };
  }, [cxCode, cxTitle, cxCredits, cxSubject, cxLevel, subjectFaculty]);

  const isUndergradProgram = useMemo(
    () => !isGraduateProgram(program),
    [program],
  );

  const visibleCatalogCourses = useMemo(
    () =>
      isUndergradProgram
        ? catalogCourses.filter((c) => !isGraduateCourse(c))
        : catalogCourses,
    [catalogCourses, isUndergradProgram],
  );

  const categoryOptions = useMemo<CategoryFilterOption[]>(() => {
    const opts: CategoryFilterOption[] = [];
    const seenLabels = new Set<string>();
    const addOpt = (opt: CategoryFilterOption) => {
      const labelKey = opt.label.trim().toLowerCase();
      if (!labelKey || seenLabels.has(labelKey)) return;
      seenLabels.add(labelKey);
      opts.push(opt);
    };

    if (model && model.required.length > 0) {
      const requiredSet = new Set<string>();
      for (const r of model.required) {
        requiredSet.add(r.code);
        for (const eq of equivMap?.get(r.code) ?? []) {
          requiredSet.add(eq);
        }
      }
      addOpt({
        key: "cat:required",
        label: "Required",
        matches: (c) => requiredSet.has(c.code),
      });
    }

    if (model && model.chooseGroups.length > 0) {
      const chooseSet = new Set<string>();
      const chooseMatches: ElectiveMatch[] = [];
      for (const g of model.chooseGroups) {
        for (const optCode of g.options) {
          chooseSet.add(optCode);
          for (const eq of equivMap?.get(optCode) ?? []) {
            chooseSet.add(eq);
          }
        }
        if (g.elective?.match) {
          chooseMatches.push(g.elective.match);
        }
      }
      addOpt({
        key: "cat:choose",
        label: "One of / Choose",
        matches: (c) =>
          chooseSet.has(c.code) ||
          chooseMatches.some((m) => matchesBucket(c, m)),
      });
    }

    if (model) {
      for (const pool of [model.buckets, model.breadth]) {
        for (const item of pool) {
          if (
            !isGenericAnyBucketMatch(item.match) ||
            item.key === picker.bucketKey
          ) {
            addOpt({
              key: `bucket:${item.key}`,
              label: item.label,
              bucketMatch: item,
              matches: (c) => matchesBucket(c, item.match),
            });
          }
          for (const sub of item.subs) {
            if (
              !isGenericAnyBucketMatch(sub.match) ||
              sub.key === picker.bucketKey
            ) {
              addOpt({
                key: `bucket:${sub.key}`,
                label: sub.label,
                bucketMatch: sub,
                matches: (c) => matchesBucket(c, sub.match),
              });
            }
          }
        }
      }
    }

    if (
      isUndergradProgram &&
      visibleCatalogCourses.some((c) => RECOMMENDED_EASY_ELECTIVE_CODES.has(c.code))
    ) {
      addOpt({
        key: "cat:easy",
        label: "Easy elective",
        matches: (c) => RECOMMENDED_EASY_ELECTIVE_CODES.has(c.code),
      });
    }

    return opts;
  }, [model, equivMap, picker.bucketKey, isUndergradProgram, visibleCatalogCourses]);

  const selectedCategory = useMemo(
    () => categoryOptions.find((opt) => opt.key === selectedCategoryKey) ?? null,
    [categoryOptions, selectedCategoryKey],
  );

  // Unlinked co-op/work-term code transitions (e.g. SCCO 0999U -> SCCO 0999C)
  // have no `formerly_codes` link in catalog_courses; index active C/W successors.
  const coopSuccessorByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of visibleCatalogCourses) {
      if (!/[CW]$/i.test(c.code.trim())) continue;
      const key = coopVariantKey(c);
      if (key && !map.has(key)) {
        map.set(key, c.code);
      }
    }
    return map;
  }, [visibleCatalogCourses]);

  const equivCandidates = useMemo(() => {
    if (!initialTransferMode || transferKind !== "equivalent") return [];
    const deduped = visibleCatalogCourses.filter((c) => {
      if (!/U$/i.test(c.code.trim())) return true;
      const key = coopVariantKey(c);
      return !(key && coopSuccessorByKey.has(key));
    });
    const list = deferredTxEquivQuery.trim()
      ? deduped.filter((c) => matchesCourseQuery(c, deferredTxEquivQuery))
      : deduped;
    return list.slice(0, 40);
  }, [
    initialTransferMode,
    transferKind,
    deferredTxEquivQuery,
    visibleCatalogCourses,
    coopSuccessorByKey,
  ]);

  const transferDraft = useMemo<CustomCourse | null>(() => {
    const level = Number(txLevel) || 1000;
    const credits = Number(txCredits) || 0;
    if (transferKind === "general") {
      let idx = 1;
      let code = `TRCR-${level}-${idx}`;
      while (customs.has(code)) {
        idx += 1;
        code = `TRCR-${level}-${idx}`;
      }
      return {
        code,
        title: txNote.trim() || "General transfer credit",
        credit_hours: credits,
        subject: null,
        level,
        faculty: null,
        custom: true,
        transfer: true,
        transfer_kind: "general",
      };
    }
    if (!txEquivCourse) return null;
    return {
      code: txEquivCourse.code,
      title: txEquivCourse.title,
      credit_hours: credits,
      subject: txEquivCourse.subject || null,
      level,
      faculty: txEquivCourse.faculty ?? null,
      custom: true,
      transfer: true,
      transfer_kind: "equivalent",
      equivalent_code: txEquivCourse.code,
    };
  }, [transferKind, txLevel, txCredits, txNote, txEquivCourse, customs]);

  const transferHint = useMemo(() => {
    if (!transferDraft) {
      return {
        line1: "Search and select the equivalent Ontario Tech course.",
        buckets: [] as string[],
        isRequired: false,
      };
    }
    const isRequired = Boolean(
      transferDraft.transfer_kind === "equivalent" &&
        model?.required.some((r) => r.code === transferDraft.code),
    );
    const buckets = isRequired ? [] : matchingBuckets(transferDraft, model);
    return {
      line1: isRequired
        ? `Satisfies required course ${transferDraft.code} and its prerequisites.`
        : transferDraft.transfer_kind === "equivalent"
          ? `Satisfies ${transferDraft.code} (prerequisites & degree requirements).`
          : "Counts toward outside-Science and general electives without taking a term slot.",
      buckets,
      isRequired,
    };
  }, [transferDraft, model]);

  const customHint = useMemo(() => {
    if (!customDraft.code) {
      return {
        line1:
          "Type a course code — the subject and level decide which requirements it can count for.",
        line2: "",
        buckets: [] as string[],
      };
    }

    const known = catalogMap.get(customDraft.code);
    const notes = [`${customDraft.credit_hours} cr`];
    if (customDraft.transfer) notes.push("transfer credit");
    else if (known && !offeringOf(customDraft.code, offeringsMap)) {
      notes.push("in the calendar, never offered");
    } else if (known) {
      notes.push("matches a calendar course");
    }

    if (!customDraft.subject) {
      return {
        line1: notes.join(" · "),
        line2:
          "Pick a subject — that's what makes it count as science, business, communication, a general elective, and so on.",
        buckets: [] as string[],
      };
    }

    notes.push(`${customDraft.subject} ${customDraft.level}`);
    const labels = matchingBuckets(customDraft, model);
    return {
      line1: notes.join(" · "),
      line2: labels.length
        ? "Counts toward:"
        : "Counts toward the total credits only.",
      buckets: labels,
    };
  }, [customDraft, catalogMap, offeringsMap, model]);

  const subjectNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of degreeSubjects ?? []) {
      if (s.code && s.name) map.set(s.code, s.name);
    }
    for (const c of catalogCourses) {
      if (c.subject && c.subject_name && !map.has(c.subject)) {
        map.set(c.subject, c.subject_name);
      }
    }
    return map;
  }, [degreeSubjects, catalogCourses]);

  const placed = useMemo(() => earnedCodes(terms, customs), [terms, customs]);
  const completed = useMemo(
    () => completedBefore(terms, selectedTermIndex, equivMap, customs),
    [terms, selectedTermIndex, equivMap, customs],
  );
  const completedOrCurrent = useMemo(
    () => completedBeforeOrDuring(terms, selectedTermIndex, equivMap, customs),
    [terms, selectedTermIndex, equivMap, customs],
  );
  const priorCredits = useMemo(() => {
    let total = 0;
    for (const c of customs.values()) {
      if (c.transfer) total += Number(c.credit_hours) || 0;
    }
    for (let i = 0; i < selectedTermIndex && i < terms.length; i++) {
      for (const code of terms[i].slots) {
        if (code) total += creditsOf(code, catalogMap, customs);
      }
    }
    return total;
  }, [terms, selectedTermIndex, catalogMap, customs]);
  const evalCtx = useMemo(
    () => ({
      termYear: term?.year,
      priorCredits,
      program,
      minorProgram,
    }),
    [term?.year, priorCredits, program, minorProgram],
  );

  const baseRows = useMemo(() => {
    if (!term) return [];

    const inThisTerm = new Set(term.slots.filter((s): s is string => Boolean(s)));
    let rows = visibleCatalogCourses.filter((c) => !inThisTerm.has(c.code));
    if (filterOffered) {
      rows = rows.filter(
        (c) =>
          seasonsOf(c.code, offeringsMap, customs, {
            academicBaseYear,
            context: offeringContext,
          }).length > 0,
      );
    }

    if (filterTerm) {
      rows = rows.filter((c) =>
        offeredIn(c.code, term.season, offeringsMap, customs, {
          calendarYear: calYear,
          context: offeringContext,
        }),
      );
    }
    if (selectedCategory) {
      rows = rows.filter((c) => selectedCategory.matches(c));
    }
    if (deferredQuery.trim()) {
      rows = rows.filter((c) =>
        matchesCourseQuery(c, deferredQuery, equivMap?.get(c.code)),
      );
    }
    if (filterPrereq) {
      rows = rows.filter((c) => {
        const concSet = new Set([
          ...(c.prerequisite_concurrency_codes ?? []),
          ...(c.corequisite_codes ?? []),
        ]);
        const effCompleted =
          concSet.size > 0
            ? (() => {
                const s = new Set(completed);
                for (const cc of concSet) {
                  if (completedOrCurrent.has(cc)) s.add(cc);
                }
                return s;
              })()
            : completed;
        if (evalPrereq(c.prerequisite_ast, effCompleted, evalCtx) === false) {
          return false;
        }
        if (
          c.corequisite_ast &&
          evalPrereq(c.corequisite_ast, completedOrCurrent, evalCtx) === false
        ) {
          return false;
        }
        const conflictCodes = [
          ...(c.credit_restriction_codes ?? []),
          ...(c.mutual_exclusion_codes ?? []),
        ];
        if (conflictCodes.length > 0) {
          const hasConflict = conflictCodes.some((rc) => {
            if (rc === c.code) return false;
            const matched = findEquivalentInSet(rc, placed, equivMap);
            return Boolean(matched && matched !== c.code);
          });
          if (hasConflict) return false;
        }
        if (evalBannerRestrictions(c.banner_restrictions, evalCtx).status === "blocked") {
          return false;
        }
        return true;
      });
    }

    const rowCodes = new Set(rows.map((r) => r.code));
    rows = rows.filter((c) => {
      if (!/U$/i.test(c.code.trim()) || placed.has(c.code)) return true;
      const key = coopVariantKey(c);
      const successor = key ? coopSuccessorByKey.get(key) : undefined;
      if (!successor) return true;
      return !(
        placed.has(successor) ||
        rowCodes.has(successor) ||
        academicBaseYear >= 2026
      );
    });

    return rows;
  }, [
    term,
    visibleCatalogCourses,
    coopSuccessorByKey,
    placed,
    filterOffered,
    filterTerm,
    selectedCategory,
    deferredQuery,
    filterPrereq,
    offeringsMap,
    offeringContext,
    calYear,
    academicBaseYear,
    customs,
    completed,
    completedOrCurrent,
    evalCtx,
    equivMap,
  ]);

  const subjectOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of baseRows) {
      if (!c.subject) continue;
      counts.set(c.subject, (counts.get(c.subject) ?? 0) + 1);
    }
    const allCodes = new Set<string>([
      ...subjects,
      ...counts.keys(),
      ...(subjectFilter ? [subjectFilter] : []),
    ]);
    return [...allCodes]
      .map((code) => ({
        code,
        name: subjectNameMap.get(code) ?? code,
        count: counts.get(code) ?? 0,
      }))
      .sort((a, b) => {
        if ((a.count > 0) !== (b.count > 0)) return a.count > 0 ? -1 : 1;
        return a.name.localeCompare(b.name) || a.code.localeCompare(b.code);
      });
  }, [baseRows, subjects, subjectFilter, subjectNameMap]);

  const programDetail = useMemo<DegreeProgramDetail | null>(
    () => (program && "sections" in program ? program : null),
    [program],
  );

  const recommender = useMemo(
    () =>
      createCourseRecommender({
        program: programDetail,
        model,
        terms,
        selectedTermIndex,
        catalogMap,
        customs,
        equivMap,
        activeBucket: selectedCategory?.bucketMatch ?? null,
      }),
    [
      programDetail,
      model,
      terms,
      selectedTermIndex,
      catalogMap,
      customs,
      equivMap,
      selectedCategory,
    ],
  );

  const {
    recommendedRows,
    otherRows,
    filteredRows,
    recommendationMap,
    totalMatchingCount,
  } = useMemo(() => {
    if (!term) {
      return {
        recommendedRows: [] as CatalogCourse[],
        otherRows: [] as CatalogCourse[],
        filteredRows: [] as CatalogCourse[],
        recommendationMap: new Map<string, CourseRecommendation>(),
        totalMatchingCount: 0,
      };
    }

    const matching = subjectFilter
      ? baseRows.filter((c) => c.subject === subjectFilter)
      : baseRows;

    const recMap = new Map<string, CourseRecommendation>();
    for (const c of matching) {
      const rec = recommender.recommend(c);
      if (rec) recMap.set(c.code, rec);
    }

    const targetLevel = recommender.targetLevel;
    const sorted = matching.slice().sort((a, b) => {
      const usedA = placed.has(a.code) ? 1 : 0;
      const usedB = placed.has(b.code) ? 1 : 0;
      if (usedA !== usedB) return usedA - usedB;
      const seasonA = offeredIn(a.code, term.season, offeringsMap, customs, {
        calendarYear: calYear,
        context: offeringContext,
      })
        ? 0
        : 1;
      const seasonB = offeredIn(b.code, term.season, offeringsMap, customs, {
        calendarYear: calYear,
        context: offeringContext,
      })
        ? 0
        : 1;
      if (seasonA !== seasonB) return seasonA - seasonB;

      const recA = recMap.get(a.code);
      const recB = recMap.get(b.code);
      const tierA = recA ? recA.tier : 999;
      const tierB = recB ? recB.tier : 999;
      if (tierA !== tierB) return tierA - tierB;
      if (recA && recB && recA.subRank !== recB.subRank) {
        return recA.subRank - recB.subRank;
      }

      if (tierA >= 40 && tierA < 999) {
        const secA =
          offeringOf(a.code, offeringsMap)?.sections ??
          a.sections_in_offerings ??
          0;
        const secB =
          offeringOf(b.code, offeringsMap)?.sections ??
          b.sections_in_offerings ??
          0;
        if (secA !== secB) return secB - secA;
      }

      const gapA = Math.abs((a.level || 0) - targetLevel);
      const gapB = Math.abs((b.level || 0) - targetLevel);
      if (gapA !== gapB) return gapA - gapB;
      return a.code.localeCompare(b.code);
    });

    const isBrowsing = !subjectFilter && !deferredQuery.trim();
    if (!isBrowsing) {
      return {
        recommendedRows: [] as CatalogCourse[],
        otherRows: sorted,
        filteredRows: sorted,
        recommendationMap: recMap,
        totalMatchingCount: matching.length,
      };
    }

    const recommended: CatalogCourse[] = [];
    const rest: CatalogCourse[] = [];
    const groupCounts = new Map<string, number>();
    const MAX_PER_BROAD_GROUP = 6;
    const MAX_BROAD_RECOMMENDED = 12;
    let broadCount = 0;

    for (const c of sorted) {
      const rec = recMap.get(c.code);
      if (!rec || !rec.featured || placed.has(c.code)) {
        rest.push(c);
        continue;
      }
      // Always include core plan courses (required, choose-group, pool electives, year-specific electives)
      if (rec.tier <= 38) {
        recommended.push(c);
        continue;
      }
      const gKey = rec.groupKey ?? `tier:${rec.tier}`;
      const usedInGroup = groupCounts.get(gKey) ?? 0;
      if (
        usedInGroup < MAX_PER_BROAD_GROUP &&
        broadCount < MAX_BROAD_RECOMMENDED
      ) {
        groupCounts.set(gKey, usedInGroup + 1);
        broadCount += 1;
        recommended.push(c);
      } else {
        rest.push(c);
      }
    }

    const maxRest = Math.max(0, 80 - recommended.length);
    const visibleRest = rest.slice(0, maxRest);

    return {
      recommendedRows: recommended,
      otherRows: visibleRest,
      filteredRows: [...recommended, ...visibleRest],
      recommendationMap: recMap,
      totalMatchingCount: matching.length,
    };
  }, [
    term,
    baseRows,
    subjectFilter,
    deferredQuery,
    recommender,
    offeringsMap,
    offeringContext,
    calYear,
    customs,
    placed,
  ]);

  const creditProgress = useMemo(() => {
    let total = 0;
    for (const code of placed) {
      total += creditsOf(code, catalogMap, customs);
    }
    const target = program?.total_credit_hours ?? 120;
    const pct = Math.min(100, Math.round((total / Math.max(1, target)) * 100));
    const rulesEval = programDetail
      ? evaluateDegreeRules(programDetail, placed, catalogMap, customs)
      : null;
    return {
      total,
      target,
      pct,
      firstYearCredits: rulesEval?.firstYearCredits ?? 0,
      maxFirstYearCredits: rulesEval?.rules.maxFirstYearCredits ?? null,
    };
  }, [placed, catalogMap, customs, program?.total_credit_hours, programDetail]);

  const chooseGroupCount = model?.chooseGroups.length ?? 0;

  const addedTransfers = useMemo(
    () => [...customs.values()].filter((c) => c.transfer),
    [customs],
  );
  const addedTransferCodeSet = useMemo(
    () => new Set(addedTransfers.map((c) => c.code)),
    [addedTransfers],
  );
  const addedTransferCredits = useMemo(
    () =>
      addedTransfers.reduce(
        (sum, c) => sum + (Number(c.credit_hours) || 0),
        0,
      ),
    [addedTransfers],
  );

  if (!term) return null;

  const handleAddCourse = (code: string) => {
    const alreadyPlaced = placed.has(code);
    onPlaceCourse(selectedTermIndex, activeSlotIndex, code);
    if (activeSlotIndex < MAX_SLOTS_PER_TERM) {
      const notOfferedThisTerm = !offeredIn(
        code,
        term.season,
        offeringsMap,
        customs,
        { calendarYear: calYear, context: offeringContext },
      );
      const baseMsg = alreadyPlaced
        ? `Moved ${code} to Year ${term.year} ${term.season}`
        : `Added ${code} to Year ${term.year} ${term.season}`;
      onToast(
        notOfferedThisTerm
          ? `${baseMsg} (not offered in ${term.season})`
          : baseMsg,
      );
    }
    setQuery("");
    if (typeof window !== "undefined" && window.innerWidth >= 640) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  };

  const handleSaveCustom = () => {
    if (!customDraft.code) {
      onToast("Give the course a code");
      codeInputRef.current?.focus();
      return;
    }
    if (!customDraft.subject) {
      onToast("Pick a subject so it counts toward the right electives");
      return;
    }
    if (customDraft.credit_hours <= 0) {
      onToast("How many credits is it worth?");
      return;
    }
    onSaveCustom(customDraft, {
      termIndex: selectedTermIndex,
      slotIndex: activeSlotIndex,
    });
  };

  const handleSaveTransfer = () => {
    if (transferKind === "equivalent" && !txEquivCourse) {
      onToast("Pick an equivalent OTU course");
      txEquivInputRef.current?.focus();
      return;
    }
    if (!transferDraft || transferDraft.credit_hours <= 0) {
      onToast("How many credits is it worth?");
      return;
    }
    onSaveCustom(transferDraft, null, { keepOpen: true });
    if (transferKind === "equivalent") {
      setTxEquivCourse(null);
      setTxEquivQuery("");
      setTxCredits("3");
      setTxLevel("1000");
      setTimeout(() => txEquivInputRef.current?.focus(), 20);
    } else {
      setTxNote("");
    }
  };

  const handleQuickAddEquivalent = (course: CatalogCourse) => {
    const level =
      course.level >= 1000 && course.level <= 4000 ? course.level : 1000;
    const draft: CustomCourse = {
      code: course.code,
      title: course.title,
      credit_hours: course.credit_hours || 3,
      subject: course.subject || null,
      level,
      faculty: course.faculty ?? null,
      custom: true,
      transfer: true,
      transfer_kind: "equivalent",
      equivalent_code: course.code,
    };
    onSaveCustom(draft, null, { keepOpen: true });
    setTxEquivQuery("");
    setTimeout(() => txEquivInputRef.current?.focus(), 20);
  };

  const renderCourseRow = (course: CatalogCourse) => {
    const concSet = new Set([
      ...(course.prerequisite_concurrency_codes ?? []),
      ...(course.corequisite_codes ?? []),
    ]);
    const effCompleted =
      concSet.size > 0
        ? (() => {
            const s = new Set(completed);
            for (const cc of concSet) {
              if (completedOrCurrent.has(cc)) s.add(cc);
            }
            return s;
          })()
        : completed;
    const check = evalPrereq(course.prerequisite_ast, effCompleted, evalCtx);
    const coreqCheck = course.corequisite_ast
      ? evalPrereq(course.corequisite_ast, completedOrCurrent, evalCtx)
      : true;
    const conflictCodes = [
      ...new Set([
        ...(course.credit_restriction_codes ?? []),
        ...(course.mutual_exclusion_codes ?? []),
      ]),
    ];
    const restrictionConflicts = conflictCodes.filter((rc) => {
      if (rc === course.code) return false;
      const matched = findEquivalentInSet(rc, placed, equivMap);
      return Boolean(matched && matched !== course.code);
    });
    const bannerRestr = evalBannerRestrictions(course.banner_restrictions, evalCtx);
    const used = placed.has(course.code);
    const rec = !used ? recommendationMap.get(course.code) : undefined;
    const isExpanded = expandedCourseCode === course.code;

    const chooseOrdinal =
      rec?.kind === "choose" ? rec.chooseGroupIndex : undefined;
    const choosePalette =
      chooseOrdinal !== undefined
        ? CHOOSE_GROUP_PALETTE[chooseOrdinal % CHOOSE_GROUP_PALETTE.length]
        : null;
    const chooseLetter =
      chooseOrdinal !== undefined
        ? String.fromCharCode(65 + (chooseOrdinal % 26))
        : null;
    const badgeLabel =
      rec &&
      rec.kind === "choose" &&
      chooseLetter &&
      chooseGroupCount > 1
        ? rec.label.replace(
            /^((?:One|Two|Three|Four)\s+of|Choose\s+\d+)/,
            `$1 (${chooseLetter})`,
          )
        : rec?.label;
    const badgeClass = choosePalette
      ? choosePalette.pill
      : rec
        ? RECOMMENDATION_BADGE_STYLES[rec.kind]
        : "";

    const isOfferedThisTerm = offeredIn(
      course.code,
      term.season,
      offeringsMap,
      customs,
      { calendarYear: calYear, context: offeringContext },
    );
    const yearTerms = isOfferedThisTerm
      ? []
      : seasonsOf(course.code, offeringsMap, customs, {
          academicBaseYear,
          context: offeringContext,
        });
    const lastSeasonLabel = isOfferedThisTerm
      ? lastOfferedInSeason(
          course.code,
          term.season,
          calYear,
          offeringsMap,
          customs,
          offeringContext,
        )
      : null;
    const offered = isOfferedThisTerm
      ? lastSeasonLabel
        ? `Last offered in ${lastSeasonLabel}`
        : `Offered in ${term.season} ${calYear}`
      : yearTerms.length > 0
        ? `Offered in ${yearTerms.join(" · ")}`
        : `Not offered in ${academicBaseYear}–${academicBaseYear + 1}`;
    const futureCaveat = isOfferedThisTerm
      ? futureOfferingCaveat(
          course.code,
          term.season,
          calYear,
          offeringsMap,
          customs,
          offeringContext,
        )
      : null;

    let missingText = "";
    if (check === false) {
      const missing = course.prerequisite_codes.filter(
        (c) => !effCompleted.has(c),
      );
      if (missing.length > 0) {
        missingText = `needs ${missing.join(" / ")}`;
      } else if (course.prerequisite_text) {
        const raw = course.prerequisite_text.trim();
        missingText = `requires ${raw.length > 60 ? `${raw.slice(0, 57)}…` : raw}`;
      } else {
        missingText = "needs a prerequisite";
      }
    } else if (coreqCheck === false) {
      const missingCoreqs = (course.corequisite_codes ?? []).filter(
        (c) => !completedOrCurrent.has(c),
      );
      missingText = `needs coreq ${missingCoreqs.join(" / ") || "required"}`;
    } else if (restrictionConflicts.length > 0) {
      missingText = `mutual exclusion / credit restriction with ${restrictionConflicts.join(" / ")}`;
    } else if (bannerRestr.status === "blocked") {
      missingText = bannerRestr.reason ?? "restricted";
    }
    const hasUnmetGate =
      check === false ||
      coreqCheck === false ||
      restrictionConflicts.length > 0 ||
      bannerRestr.status === "blocked";
    const hasUnknownGate =
      !hasUnmetGate &&
      (check === null || coreqCheck === null || bannerRestr.status === "approval");

    const { title: displayTitle, isFallback: isTitleFallback } =
      getCourseDisplayTitle(course);

    const detailOfferings = isExpanded
      ? seasonsOf(course.code, offeringsMap, customs, {
          academicBaseYear,
          context: offeringContext,
        })
      : [];
    const detailBuckets = isExpanded ? matchingBuckets(course, model) : [];

    return (
      <div
        key={course.code}
        className={`rounded-lg transition-colors ${
          choosePalette
            ? `my-0.5 ${choosePalette.row}`
            : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
        } ${used ? "opacity-55" : ""}`}
      >
        <div className="flex items-center gap-2 px-2 py-1.5 sm:gap-2.5 sm:px-2.5 sm:py-2">
          <button
            type="button"
            onClick={() =>
              setExpandedCourseCode((prev) =>
                prev === course.code ? null : course.code,
              )
            }
            className="w-20 shrink-0 text-left font-mono text-xs text-blue-800 hover:underline sm:w-24 dark:text-blue-300"
            title="Click for course & prerequisite details"
          >
            {course.code}
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setExpandedCourseCode((prev) =>
                    prev === course.code ? null : course.code,
                  )
                }
                aria-expanded={isExpanded}
                title="Click for course & prerequisite details"
                className={`min-w-0 truncate text-left text-[13px] hover:underline ${
                  isTitleFallback
                    ? "italic text-zinc-500 dark:text-zinc-400"
                    : "text-zinc-900 dark:text-zinc-100"
                }`}
              >
                {displayTitle}
              </button>
              {rec && badgeLabel && (
                <span
                  className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none font-medium ${badgeClass}`}
                >
                  {badgeLabel}
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-500 sm:text-[11.5px] dark:text-zinc-400">
              {course.credit_hours} cr · {offered}{" "}
              {hasUnmetGate && (
                <span className="text-amber-700 dark:text-amber-400">
                  · {missingText}
                </span>
              )}
              {!hasUnmetGate && futureCaveat && (
                <span
                  title={futureCaveat}
                  className="text-amber-700/90 dark:text-amber-400/90"
                >
                  · not in latest {term.season}, may not run in {term.season} {calYear}
                </span>
              )}
              {hasUnknownGate && (
                <span className="text-zinc-400">
                  · {bannerRestr.status === "approval" ? bannerRestr.reason : "conditions"}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleAddCourse(course.code)}
            className="shrink-0 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:border-blue-500 hover:text-blue-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
          >
            {used ? "move here" : "add"}
          </button>
        </div>

        {isExpanded && (
          <div className="mx-2 mb-2 rounded-xl border border-line-subtle bg-surface-subtle/80 px-3 py-2.5 text-xs text-ink-secondary sm:mx-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-ink-muted">
                {[
                  course.subject_name || course.subject,
                  course.faculty,
                  course.level ? `${course.level}-level` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {course.calendar_url && (
                <a
                  href={course.calendar_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-medium text-accent-ink hover:underline"
                >
                  Academic Calendar ↗
                </a>
              )}
            </div>

            {course.description && (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-secondary">
                {course.description}
              </p>
            )}

            {(() => {
              const supersededBy = offeringOf(course.code, offeringsMap)?.supersededBy;
              if (supersededBy) {
                return (
                  <p className="mt-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    Replaced by:{" "}
                    <span className="font-mono font-semibold">
                      {supersededBy}
                    </span>
                  </p>
                );
              }
              if ((equivMap?.get(course.code)?.size ?? 0) > 0) {
                return (
                  <p className="mt-1.5 text-[11px] text-ink-secondary">
                    <span className="font-medium text-ink">
                      Equivalent / Formerly:{" "}
                    </span>
                    <span className="font-mono font-medium text-ink">
                      {[...(equivMap?.get(course.code) ?? [])].sort().join(", ")}
                    </span>
                  </p>
                );
              }
              return null;
            })()}

            <div className="mt-2 space-y-1.5 border-t border-line-subtle/80 pt-2 text-[11.5px]">
              <div>
                <span className="font-medium text-ink">Prerequisites: </span>
                {course.prerequisite_text ? (
                  <span>{course.prerequisite_text}</span>
                ) : course.prerequisite_codes.length > 0 ? (
                  <span>{course.prerequisite_codes.join(", ")}</span>
                ) : (
                  <span className="text-ink-muted">None</span>
                )}
              </div>
              {(() => {
                const coreqSet = new Set(course.corequisite_codes ?? []);
                const prereqPills = course.prerequisite_codes.filter(
                  (dep) => !coreqSet.has(dep),
                );
                if (prereqPills.length === 0) return null;
                return (
                  <div className="flex flex-wrap gap-1">
                    {prereqPills.map((dep) => {
                      const met = effCompleted.has(dep);
                      return (
                        <span
                          key={dep}
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] ${
                            met
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                              : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                          }`}
                        >
                          <span>{met ? "✓" : "⚠"}</span>
                          <span>{dep}</span>
                        </span>
                      );
                    })}
                  </div>
                );
              })()}
              {(course.corequisite_text ||
                (course.corequisite_codes ?? []).length > 0) && (
                <>
                  <div>
                    <span className="font-medium text-ink">
                      Corequisites (same or earlier term):{" "}
                    </span>
                    <span>
                      {course.corequisite_text ||
                        (course.corequisite_codes ?? []).join(", ")}
                    </span>
                  </div>
                  {(course.corequisite_codes ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {(course.corequisite_codes ?? []).map((dep) => {
                        const met = completedOrCurrent.has(dep);
                        return (
                          <span
                            key={`coreq:${dep}`}
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] ${
                              met
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                            }`}
                          >
                            <span>{met ? "✓" : "⚠"}</span>
                            <span>{dep}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
              {(course.credit_restriction_text ||
                (course.credit_restriction_codes ?? []).length > 0) && (
                <div>
                  <span className="font-medium text-ink">
                    Credit restrictions:{" "}
                  </span>
                  <span>
                    {course.credit_restriction_text ||
                      (course.credit_restriction_codes ?? []).join(", ")}
                  </span>
                </div>
              )}
              {(course.mutual_exclusion_text ||
                (course.mutual_exclusion_codes ?? []).length > 0) && (
                <div>
                  <span className="font-medium text-ink">
                    Mutual exclusions:{" "}
                  </span>
                  <span>
                    {course.mutual_exclusion_text ||
                      (course.mutual_exclusion_codes ?? []).join(", ")}
                  </span>
                </div>
              )}
              {course.banner_restrictions_text && (
                <div>
                  <span className="font-medium text-ink">
                    Enrollment restrictions:{" "}
                  </span>
                  <span
                    className={
                      bannerRestr.status === "blocked"
                        ? "text-amber-700 dark:text-amber-400"
                        : undefined
                    }
                  >
                    {course.banner_restrictions_text}
                  </span>
                </div>
              )}
              <div>
                <span className="font-medium text-ink">
                  Offerings ({academicBaseYear}–{academicBaseYear + 1}):{" "}
                </span>
                <span>
                  {detailOfferings.length > 0
                    ? detailOfferings.join(" · ")
                    : "None recorded for this year"}
                </span>
                {futureCaveat && (
                  <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                    ℹ {futureCaveat}
                  </div>
                )}
              </div>
              {detailBuckets.length > 0 && (
                <div>
                  <span className="font-medium text-ink">Counts toward: </span>
                  <span>{detailBuckets.join(", ")}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const titleText = initialTransferMode
    ? "Add transfer credits"
    : bucket
      ? `Add a course for “${bucket.label}”`
      : `Add a course — Year ${term.year} ${term.season}`;

  const subText = initialTransferMode
    ? "Add as many transfer credits as you need — they count toward your degree without taking a term slot."
    : bucket
      ? `${bucket.credits} credits needed · choosing from the whole catalogue`
      : "Defaults to courses offered in this term whose prerequisites you already meet.";

  const pickerCardContent = (
    <>
        {/* Header */}
        <div className="flex shrink-0 flex-col gap-2 border-b border-line-subtle bg-surface-subtle/60 px-3.5 py-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-3 sm:px-5 sm:py-3.5">
          <div className="flex items-start justify-between gap-2 sm:min-w-0 sm:flex-1">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-ink sm:text-[15px]">
                  {titleText}
                </h3>
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums"
                  title={`Total planned + transfer credits: ${creditProgress.total} of ${creditProgress.target} credits`}
                >
                  <span className="h-1.5 w-10 overflow-hidden rounded-full bg-surface-subtle">
                    <span
                      className={`block h-full rounded-full transition-all ${
                        creditProgress.total >= creditProgress.target
                          ? "bg-emerald-500"
                          : "bg-accent"
                      }`}
                      style={{ width: `${creditProgress.pct}%` }}
                    />
                  </span>
                  <span>
                    {creditProgress.total}/{creditProgress.target} cr
                  </span>
                  {creditProgress.maxFirstYearCredits !== null && (
                    <span
                      className={`border-l border-line pl-1.5 text-[10.5px] ${
                        creditProgress.firstYearCredits >=
                        creditProgress.maxFirstYearCredits
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-ink-muted"
                      }`}
                      title="1000-level credits used vs program limit"
                    >
                      1000-lvl: {creditProgress.firstYearCredits}/
                      {creditProgress.maxFirstYearCredits}
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-ink-muted sm:text-xs">
                {subText}
              </p>
            </div>
            {!sidebarSlot && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="shrink-0 rounded-lg px-2 py-1 text-base leading-none text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink sm:hidden"
              >
                ×
              </button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 sm:justify-start">
            {!initialTransferMode && terms.length > 0 && (
              <label className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-ink-secondary sm:flex-initial">
                <span className="shrink-0">Add to:</span>
                <span className="relative inline-flex min-w-0 flex-1 items-center sm:flex-initial">
                  <select
                    value={selectedTermIndex}
                    onChange={(e) => {
                      const nextIdx = Number(e.target.value);
                      setSelectedTermIndex(nextIdx);
                      onSelectedTermChange?.(nextIdx);
                    }}
                    aria-label="Target year and term"
                    className="w-full appearance-none rounded-lg border border-line bg-surface py-1.5 pr-8 pl-2.5 text-xs font-medium text-ink focus:border-accent focus:ring-2 focus:ring-focus focus:outline-none sm:w-auto sm:pl-3"
                  >
                    {terms.map((t, idx) => {
                      const usedCount = t.slots.filter(Boolean).length;
                      const isFull =
                        usedCount >= MAX_SLOTS_PER_TERM &&
                        idx !== picker.termIndex;
                      const yCal = termCalendarYear(startYear, t.year, t.season);
                      return (
                        <option
                          key={`${t.year}-${t.season}-${idx}`}
                          value={idx}
                          disabled={isFull}
                        >
                          Year {t.year} · {t.season} {yCal} ({usedCount}/
                          {MAX_SLOTS_PER_TERM}
                          {isFull ? " full" : ""})
                        </option>
                      );
                    })}
                  </select>
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-ink-muted"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m6 8 4 4 4-4"
                    />
                  </svg>
                </span>
              </label>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={`hidden rounded-lg px-2 py-1 text-base text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink ${
                sidebarSlot ? "lg:inline-flex" : "sm:inline-flex"
              }`}
            >
              ×
            </button>
          </div>
        </div>

        {/* Search, Subject Box & Filter Chips */}
        {!initialTransferMode && !customOpen && (
          <div className="shrink-0 space-y-2 border-b border-line-subtle px-3.5 py-2 sm:space-y-2.5 sm:px-5 sm:py-3">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !customOpen &&
                    filteredRows.length > 0
                  ) {
                    e.preventDefault();
                    handleAddCourse(filteredRows[0].code);
                  }
                }}
                placeholder="Search code or title"
                autoComplete="off"
                className="min-w-0 w-full rounded-lg border border-line bg-surface-subtle px-3 py-1.5 text-base text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:ring-2 focus:ring-focus focus:outline-none sm:w-auto sm:min-w-[200px] sm:flex-1 sm:text-sm"
              />
              {[
                {
                  label: `Offered ${term.season} ${calYear}`,
                  active: filterTerm,
                  onClick: () => setFilterTerm((v) => !v),
                },
                {
                  label: `Offered ${String(academicBaseYear).slice(-2)}–${String(academicBaseYear + 1).slice(-2)}`,
                  active: filterOffered,
                  onClick: () => setFilterOffered((v) => !v),
                },
                {
                  label: "Prereqs met",
                  active: filterPrereq,
                  onClick: () => setFilterPrereq((v) => !v),
                },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={chip.active}
                  onClick={chip.onClick}
                  className={`rounded-md border px-2 py-1 text-[11px] transition-colors sm:px-2.5 sm:text-xs ${
                    chip.active
                      ? "border-accent-line bg-accent-soft font-medium text-accent-ink"
                      : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => openCustomForm(query)}
                title="A course not listed in the timetable"
                className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-accent-line hover:text-accent-ink sm:px-2.5 sm:text-xs"
              >
                + Custom course
              </button>
            </div>

            {categoryOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-ink-muted">
                  Category:
                </span>
                {categoryOptions.map((cat) => {
                  const active = selectedCategoryKey === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setSelectedCategoryKey((prev) =>
                          prev === cat.key ? null : cat.key,
                        )
                      }
                      className={`rounded-md border px-2 py-1 text-[11px] transition-colors sm:px-2.5 sm:text-xs ${
                        active
                          ? "border-accent-line bg-accent-soft font-medium text-accent-ink"
                          : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Dedicated Subject / Department Filter Box */}
            <div className="flex flex-col gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/75 px-2.5 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2 sm:px-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2 sm:contents">
                <span className="shrink-0 text-xs font-medium text-slate-600 dark:text-slate-300">
                  Only show subject:
                </span>
                <span className="text-[11px] text-slate-500 tabular-nums sm:order-3 sm:ml-auto dark:text-slate-400">
                  {filteredRows.length === totalMatchingCount
                    ? `${totalMatchingCount} ${totalMatchingCount === 1 ? "course" : "courses"} shown`
                    : `Showing ${filteredRows.length} of ${totalMatchingCount} courses`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:contents">
                <span className="relative inline-flex min-w-0 flex-1 items-center sm:min-w-[220px] sm:max-w-xs">
                  <select
                    value={subjectFilter}
                    onChange={(e) => setSubjectFilter(e.target.value)}
                    aria-label="Only show courses from subject"
                    className={`w-full appearance-none rounded-xl border py-1.5 pr-8 pl-3 text-xs font-medium focus:outline-none ${
                      subjectFilter
                        ? "border-sky-300 bg-sky-50/80 text-sky-900 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-100"
                        : "border-slate-200 bg-white text-slate-800 focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    }`}
                  >
                    <option value="">
                      All subjects ({baseRows.length} courses)
                    </option>
                    {subjectOptions.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.name === opt.code
                          ? `${opt.code} (${opt.count})`
                          : `${opt.name} (${opt.code}) · ${opt.count}`}
                      </option>
                    ))}
                  </select>
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className={`pointer-events-none absolute right-2.5 h-3.5 w-3.5 ${
                      subjectFilter
                        ? "text-sky-600 dark:text-sky-300"
                        : "text-slate-500 dark:text-slate-400"
                    }`}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="m6 8 4 4 4-4"
                    />
                  </svg>
                </span>

                {subjectFilter && (
                  <button
                    type="button"
                    onClick={() => setSubjectFilter("")}
                    className="shrink-0 rounded-lg border border-sky-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-sky-700 transition-colors hover:bg-sky-50 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-300 dark:hover:bg-sky-950/50"
                  >
                    Show all subjects ×
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Dedicated Transfer Credit panel */}
        {initialTransferMode && (
          <div className="flex flex-1 flex-col overflow-auto overscroll-contain px-3.5 py-3 phone-landscape:flex-none! phone-landscape:overflow-visible! sm:px-5 sm:py-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setTransferKind("general")}
                className={`rounded-xl border p-3 text-left transition-all ${
                  transferKind === "general"
                    ? "border-indigo-400 bg-indigo-50/70 ring-2 ring-indigo-400/20 dark:border-indigo-700 dark:bg-indigo-950/40"
                    : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:border-zinc-700"
                }`}
              >
                <div className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                  General transfer credit
                </div>
                <div className="mt-0.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  No specific OTU equivalent · covers outside-Science and/or general electives
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransferKind("equivalent");
                  setTimeout(() => txEquivInputRef.current?.focus(), 20);
                }}
                className={`rounded-xl border p-3 text-left transition-all ${
                  transferKind === "equivalent"
                    ? "border-indigo-400 bg-indigo-50/70 ring-2 ring-indigo-400/20 dark:border-indigo-700 dark:bg-indigo-950/40"
                    : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/70 dark:hover:border-zinc-700"
                }`}
              >
                <div className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">
                  Equivalent OTU class
                </div>
                <div className="mt-0.5 text-[11.5px] text-zinc-500 dark:text-zinc-400">
                  Matches a specific OTU course · satisfies core, prereqs, or electives
                </div>
              </button>
            </div>

            {transferKind === "equivalent" && (
              <div className="mt-3.5">
                {txEquivCourse ? (
                  (() => {
                    const { title: equivTitle, isFallback: isEquivFallback } =
                      getCourseDisplayTitle(txEquivCourse);
                    return (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 dark:border-indigo-800/70 dark:bg-indigo-950/30">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                          {txEquivCourse.code}
                        </span>
                        <span
                          className={`truncate text-[13px] font-medium ${
                            isEquivFallback
                              ? "italic text-zinc-500 dark:text-zinc-400"
                              : "text-zinc-900 dark:text-zinc-100"
                          }`}
                        >
                          {equivTitle}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {[txEquivCourse.subject, txEquivCourse.faculty]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setTxEquivCourse(null);
                        setTimeout(() => txEquivInputRef.current?.focus(), 20);
                      }}
                      className="shrink-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                    >
                      Change
                    </button>
                  </div>
                    );
                  })()
                ) : (
                  <div>
                    <label className="flex flex-col gap-1 text-[11.5px] font-medium text-zinc-600 dark:text-zinc-400">
                      Equivalent OTU course
                      <input
                        ref={txEquivInputRef}
                        type="search"
                        value={txEquivQuery}
                        onChange={(e) => setTxEquivQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && equivCandidates.length > 0) {
                            e.preventDefault();
                            const first = equivCandidates[0];
                            setTxEquivCourse(first);
                            setTxCredits(String(first.credit_hours || 3));
                            if (first.level >= 1000 && first.level <= 4000) {
                              setTxLevel(String(first.level));
                            }
                          }
                        }}
                        placeholder="Search code or title (e.g. CSCI 1060U, MATH 1010U)…"
                        autoComplete="off"
                        className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-[13px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                    </label>
                    <div className="mt-1.5 max-h-48 overflow-auto rounded-xl border border-zinc-200 bg-zinc-50/40 p-1 dark:border-zinc-800 dark:bg-zinc-950/40">
                      {equivCandidates.length === 0 ? (
                        <div className="py-5 text-center text-xs text-zinc-500">
                          No matching courses found.
                        </div>
                      ) : (
                        equivCandidates.map((c) => {
                          const { title: rowTitle, isFallback: isRowFallback } =
                            getCourseDisplayTitle(c);
                          const alreadyAdded = addedTransferCodeSet.has(c.code);
                          return (
                            <div
                              key={c.code}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1 hover:bg-white dark:hover:bg-zinc-800/70"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setTxEquivCourse(c);
                                  setTxCredits(String(c.credit_hours || 3));
                                  if (c.level >= 1000 && c.level <= 4000) {
                                    setTxLevel(String(c.level));
                                  }
                                }}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <span className="w-24 shrink-0 font-mono text-xs font-medium text-indigo-700 dark:text-indigo-300">
                                  {c.code}
                                </span>
                                <span
                                  className={`min-w-0 flex-1 truncate text-[12.5px] ${
                                    isRowFallback
                                      ? "italic text-zinc-500 dark:text-zinc-400"
                                      : "text-zinc-800 dark:text-zinc-200"
                                  }`}
                                >
                                  {rowTitle}
                                </span>
                                <span className="shrink-0 text-[11px] text-zinc-400">
                                  {c.credit_hours} cr · {c.level}
                                </span>
                              </button>
                              {alreadyAdded ? (
                                <span className="shrink-0 rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                  Added
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAddEquivalent(c)}
                                  className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-700 transition-colors hover:border-indigo-400 hover:bg-indigo-100 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                                >
                                  + Add
                                </button>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                Level
                <select
                  value={txLevel}
                  onChange={(e) => setTxLevel(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="1000">1000 level</option>
                  <option value="2000">2000 level</option>
                  <option value="3000">3000 level</option>
                  <option value="4000">4000 level</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                Credits
                <input
                  type="number"
                  min={0.5}
                  max={18}
                  step={0.5}
                  value={txCredits}
                  onChange={(e) => setTxCredits(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </label>
              {transferKind === "general" && (
                <label className="flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:col-span-2 dark:text-zinc-400">
                  Label (optional)
                  <input
                    value={txNote}
                    onChange={(e) => setTxNote(e.target.value)}
                    placeholder="General transfer credit"
                    autoComplete="off"
                    className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </label>
              )}
            </div>

            <div className="mt-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3 py-2 text-[11.5px] leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
              <div>{transferHint.line1}</div>
              {transferHint.buckets.length > 0 && (
                <div className="mt-0.5">
                  Counts toward:{" "}
                  <strong className="text-indigo-700 dark:text-indigo-300">
                    {transferHint.buckets.join(", ")}
                  </strong>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleSaveTransfer}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
              >
                + Add transfer credit
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                Done
              </button>
            </div>

            {addedTransfers.length > 0 && (
              <div className="mt-4 border-t border-zinc-200/80 pt-3 dark:border-zinc-800">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                  <span>Transfer credits in your plan</span>
                  <span className="tabular-nums">
                    {addedTransfers.length}{" "}
                    {addedTransfers.length === 1 ? "credit" : "credits"} ·{" "}
                    {addedTransferCredits} cr
                  </span>
                </div>
                <div className="space-y-1">
                  {addedTransfers.map((tx) => (
                    <div
                      key={tx.code}
                      className="flex items-center gap-2 rounded-lg border border-indigo-200/70 bg-indigo-50/40 px-2.5 py-1.5 text-xs dark:border-indigo-900/50 dark:bg-indigo-950/25"
                    >
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                        {tx.transfer_kind === "equivalent"
                          ? tx.code
                          : `${tx.level}-lvl`}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">
                        {tx.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-zinc-500 tabular-nums dark:text-zinc-400">
                        {tx.credit_hours} cr
                      </span>
                      {onRemoveTransfer && (
                        <button
                          type="button"
                          onClick={() => onRemoveTransfer(tx.code)}
                          title="Remove transfer credit"
                          className="shrink-0 rounded px-1 text-sm leading-none text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Custom course panel */}
        {!initialTransferMode && customOpen && (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-50/70 px-3.5 py-3 phone-landscape:flex-none! phone-landscape:overflow-visible! sm:px-5 sm:py-4 dark:bg-zinc-950/60">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h4 className="text-[11.5px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                Custom course
              </h4>
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              >
                ← Back to list
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <label className="col-span-2 flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:col-span-1 dark:text-zinc-400">
                Course code
                <input
                  ref={codeInputRef}
                  value={cxCode}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCxCode(next);
                    applyCodeInference(next, cxTitle);
                  }}
                  placeholder="CSCI 4150U"
                  autoComplete="off"
                  spellCheck={false}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-base text-zinc-900 focus:border-blue-500 focus:outline-none sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:col-span-1 dark:text-zinc-400">
                Title
                <input
                  value={cxTitle}
                  onChange={(e) => setCxTitle(e.target.value)}
                  placeholder="Machine Learning II"
                  autoComplete="off"
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-base text-zinc-900 focus:border-blue-500 focus:outline-none sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-zinc-600 dark:text-zinc-400">
                Credits
                <input
                  type="number"
                  min={0}
                  max={12}
                  step={0.5}
                  value={cxCredits}
                  onChange={(e) => setCxCredits(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-base text-zinc-900 focus:border-blue-500 focus:outline-none sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:order-5 dark:text-zinc-400">
                Level
                <select
                  value={cxLevel}
                  onChange={(e) => setCxLevel(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-base text-zinc-900 focus:border-blue-500 focus:outline-none sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="1000">1000</option>
                  <option value="2000">2000</option>
                  <option value="3000">3000</option>
                  <option value="4000">4000</option>
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:order-4 sm:col-span-1 dark:text-zinc-400">
                Subject (drives what it counts for)
                <select
                  value={cxSubject}
                  onChange={(e) => setCxSubject(e.target.value)}
                  className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-base text-zinc-900 focus:border-blue-500 focus:outline-none sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="">— pick a subject —</option>
                  {subjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-[11.5px] text-zinc-600 sm:order-6 sm:col-span-1 dark:text-zinc-400">
                Faculty (from subject)
                <input
                  readOnly
                  tabIndex={-1}
                  value={customDraft.faculty || "—"}
                  className="rounded-lg border border-zinc-200 bg-zinc-100 px-2.5 py-1.5 text-sm text-zinc-500 sm:text-[13px] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400"
                />
              </label>
            </div>

            <div className="mt-2.5 text-[11.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
              <div>{customHint.line1}</div>
              {customHint.line2 && (
                <div>
                  {customHint.line2}{" "}
                  {customHint.buckets.length > 0 && (
                    <strong className="text-blue-800 dark:text-blue-300">
                      {customHint.buckets.join(", ")}
                    </strong>
                  )}
                </div>
              )}
            </div>

            <div className="mt-3 flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleSaveCustom}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 sm:py-1.5"
              >
                Add to this term
              </button>
              <button
                type="button"
                onClick={() => setCustomOpen(false)}
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-600 hover:border-zinc-300 sm:py-1.5 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Course list */}
        {!initialTransferMode && !customOpen && (
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-1.5 pb-3 phone-landscape:flex-none! phone-landscape:overflow-visible! sm:p-2 sm:pb-3">
            {term.slots.map((code, sIdx) => {
              if (!code) return null;
              const cat = catalogMap.get(code);
              const cust = customs.get(code);
              const titleInfo = cat
                ? getCourseDisplayTitle(cat)
                : { title: cust?.title ?? code, isFallback: false };
              const title = titleInfo.title;
              const cr = cat?.credit_hours ?? cust?.credit_hours ?? 3;
              if (query.trim()) {
                const q = query.trim().toLowerCase();
                const qCompact = q.replace(/\s+/g, "");
                const hit =
                  code.toLowerCase().includes(q) ||
                  code.toLowerCase().replace(/\s+/g, "").includes(qCompact) ||
                  title.toLowerCase().includes(q);
                if (!hit) return null;
              }
              return (
                <div
                  key={`added:${sIdx}:${code}`}
                  className="flex items-center gap-2 rounded-lg bg-blue-50/45 px-2 py-1.5 hover:bg-blue-50/80 sm:gap-2.5 sm:px-2.5 sm:py-2 dark:bg-blue-950/20 dark:hover:bg-blue-950/35"
                >
                  <span className="w-20 shrink-0 font-mono text-xs font-medium text-blue-800 sm:w-24 dark:text-blue-300">
                    {code}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-[13px] ${
                        titleInfo.isFallback
                          ? "italic text-zinc-500 dark:text-zinc-400"
                          : "text-zinc-900 dark:text-zinc-100"
                      }`}
                    >
                      {title}
                    </div>
                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      {cr} cr · Added to Year {term.year} {term.season}
                    </div>
                  </div>
                  {onClearSlot && (
                    <button
                      type="button"
                      onClick={() => onClearSlot(selectedTermIndex, sIdx)}
                      className="shrink-0 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-600 hover:border-rose-400 hover:bg-rose-50 dark:border-rose-800/70 dark:bg-zinc-800 dark:text-rose-400 dark:hover:bg-rose-950/40"
                    >
                      remove
                    </button>
                  )}
                </div>
              );
            })}
            {filteredRows.length === 0 ? (
                  <div className="px-6 py-8 text-center text-[13px] text-slate-500 dark:text-slate-400">
                    {query.trim()
                      ? `Nothing here matches “${query.trim()}”${subjectFilter ? ` in ${subjectNameMap.get(subjectFilter) ?? subjectFilter}` : ""}.`
                      : subjectFilter
                        ? `No ${subjectNameMap.get(subjectFilter) ?? subjectFilter} (${subjectFilter}) courses match those filters.`
                        : "Nothing matches those filters."}
                    <br />
                    Try turning off &ldquo;Prereqs met&rdquo; or &ldquo;Offered {term.season} {calYear}&rdquo;, or add a custom course.
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                      {filterPrereq && (
                        <button
                          type="button"
                          onClick={() => setFilterPrereq(false)}
                          className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                        >
                          Show courses with unmet prereqs
                        </button>
                      )}
                      {filterTerm && (
                        <button
                          type="button"
                          onClick={() => setFilterTerm(false)}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          Show all terms
                        </button>
                      )}
                      {selectedCategory && (
                        <button
                          type="button"
                          onClick={() => setSelectedCategoryKey(null)}
                          className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          Show all categories
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openCustomForm(query)}
                        className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-1.5 text-xs font-medium text-sky-800 hover:border-sky-400 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                      >
                        ＋ Add a custom course
                      </button>
                    </div>
                  </div>
                ) : recommendedRows.length > 0 ? (
                  <>
                    <div className="flex items-center justify-between gap-2 px-2 pt-1.5 pb-1 sm:px-2.5">
                      <span className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                        {selectedCategory
                          ? `Recommended for ${selectedCategory.label}`
                          : `Recommended for Year ${term.year} ${term.season}`}
                      </span>
                      <span className="text-[10.5px] text-ink-muted tabular-nums">
                        {recommendedRows.length}{" "}
                        {recommendedRows.length === 1 ? "course" : "courses"}
                      </span>
                    </div>
                    {recommendedRows.map(renderCourseRow)}
                    {otherRows.length > 0 && (
                      <>
                        <div className="mt-2 flex items-center justify-between gap-2 border-t border-line-subtle px-2 pt-2.5 pb-1 sm:px-2.5">
                          <span className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                            All matching courses
                          </span>
                        </div>
                        {otherRows.map(renderCourseRow)}
                      </>
                    )}
                  </>
                ) : (
                  filteredRows.map(renderCourseRow)
                )}

                <div className="mt-1 flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-50 sm:gap-2.5 sm:px-2.5 sm:py-2 dark:hover:bg-zinc-800/60">
                  <span className="w-20 shrink-0 font-mono text-xs text-zinc-400 sm:w-24">
                    —
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-zinc-900 dark:text-zinc-100">
                      Course not in the list?
                    </div>
                    <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                      Not offered this year, a transfer credit, or a summer
                      course — add it yourself.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCustomForm(query)}
                    className="shrink-0 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:border-blue-500 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                  >
                    ＋ custom
                  </button>
                </div>
          </div>
        )}
    </>
  );

  return (
    <div
      className="fixed inset-0 z-[1300] flex items-start justify-center overscroll-contain bg-[#0b1018]/55 px-2 pt-[calc(var(--site-nav-height,2.75rem)+0.5rem)] pb-[calc(var(--site-footer-height,2.5rem)+0.5rem)] backdrop-blur-sm phone-landscape:px-2.5! phone-landscape:pt-[calc(var(--site-nav-height,2.75rem)+0.35rem)]! phone-landscape:pb-[0.35rem]! sm:px-5 sm:pt-[calc(var(--site-nav-height,2.75rem)+3vh)] sm:pb-[3vh]"
      {...outerBackdropProps}
    >
      {sidebarSlot ? (
        <div
          className="flex h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2.5rem)-1rem)] w-full max-w-[1240px] flex-col gap-2 phone-landscape:h-[calc(100dvh-var(--site-nav-height,2.75rem)-0.75rem)]! phone-landscape:gap-1.5! sm:h-[calc(100dvh-var(--site-nav-height,2.75rem)-6vh)] sm:gap-3 lg:flex-row lg:items-stretch lg:gap-4"
          {...innerGapBackdropProps}
        >
          <div className="flex shrink-0 items-center gap-1.5 lg:hidden">
            <div className="grid flex-1 grid-cols-2 gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-[var(--shadow-sm)]">
              <button
                type="button"
                onClick={() => {
                  setMobilePane("picker");
                  setCustomOpen(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  mobilePane === "picker"
                    ? "bg-brand text-brand-fg shadow-2xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                Add course
              </button>
              <button
                type="button"
                onClick={() => setMobilePane("requirements")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  mobilePane === "requirements"
                    ? "bg-brand text-brand-fg shadow-2xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                What you need
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex w-10 shrink-0 self-stretch items-center justify-center rounded-xl border border-line bg-surface/95 text-lg leading-none text-ink-muted shadow-[var(--shadow-sm)] transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
            >
              ×
            </button>
          </div>

          <div
            className={`${
              mobilePane === "picker" ? "flex" : "hidden lg:flex"
            } min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)] phone-landscape:overflow-y-auto! phone-landscape:overscroll-contain`}
          >
            {pickerCardContent}
          </div>

          <div
            ref={sidebarContainerRef}
            className={`${
              mobilePane === "requirements" ? "flex" : "hidden lg:flex"
            } min-h-0 w-full flex-1 flex-col lg:w-[390px] lg:flex-none xl:w-[410px]`}
          >
            {sidebarSlot}
          </div>
        </div>
      ) : (
        <div className="flex max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-var(--site-footer-height,2.5rem)-1rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-lg)] phone-landscape:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-0.75rem)]! phone-landscape:overflow-y-auto! phone-landscape:overscroll-contain sm:max-h-[calc(100dvh-var(--site-nav-height,2.75rem)-6vh)]">
          {pickerCardContent}
        </div>
      )}
    </div>
  );
}
