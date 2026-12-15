import {
  DEFAULT_START_YEAR,
  MAX_START_YEAR,
  MIN_START_YEAR,
} from "@/lib/onboarding";
import type {
  BannerRestrictions,
  CatalogCourse,
  ChooseGroup,
  CourseOffering,
  CustomCourse,
  DegreeProgramDetail,
  ElectiveBucket,
  ElectiveMatch,
  OfferingContext,
  OfferingEntry,
  PlannerTerm,
  PrereqAstNode,
  PrereqFlag,
  ProgramItemNode,
  RequirementModel,
  TermSeason,
  UnscheduledItem,
} from "@/lib/degree-types";

export const STORE_PREFIX = "otu-plan-v3:";
export const SLOTS_PER_TERM = 5;
export const ENGINEERING_SLOTS_PER_TERM = 6;
export const MAX_SLOTS_PER_TERM = 8;
export const CREDIT_CAP = 15;
export const ENGINEERING_CREDIT_CAP = 18;

export function isEngineeringProgram(
  program?: ProgramIdentity | null,
): boolean {
  if (!program) return false;
  const credentialHay = [program.faculty, program.degree, program.degree_abbrev]
    .filter(Boolean)
    .join(" ");
  if (credentialHay) {
    return /\b(engineering|b\.?eng|m\.?eng|m\.?a\.?sc)\b/i.test(credentialHay);
  }
  return /\bengineering\b/i.test(program.name ?? "");
}

export function creditCapForProgram(
  program?: ProgramIdentity | null,
): number {
  return isEngineeringProgram(program) ? ENGINEERING_CREDIT_CAP : CREDIT_CAP;
}

export function slotsPerTermForProgram(
  program?: ProgramIdentity | null,
): number {
  return isEngineeringProgram(program)
    ? ENGINEERING_SLOTS_PER_TERM
    : SLOTS_PER_TERM;
}

/**
 * Compacts all non-empty courses to the top of a term's slot list (no blank
 * gaps between courses), caps at MAX_SLOTS_PER_TERM (8), and pads up to
 * SLOTS_PER_TERM (5) with trailing empty slots.
 */
export function normalizeTermSlots(
  slots: (string | null)[],
): (string | null)[] {
  const courses = slots.filter((code): code is string => Boolean(code));
  const next: (string | null)[] = courses.slice(0, MAX_SLOTS_PER_TERM);
  while (next.length < SLOTS_PER_TERM) {
    next.push(null);
  }
  return next;
}
export { DEFAULT_START_YEAR, MAX_START_YEAR, MIN_START_YEAR };
export const MIN_PLAN_CATALOG_YEAR = "2021-22";

/**
 * Builds an undirected equivalence map from explicit `formerly_codes` AND inferred
 * course renumbers/rebrands (same normalized title + mutual credit restriction, where
 * either both share the same subject code or their offered term keys never overlap).
 * Each key maps to the set of *other* equivalent course codes.
 */
export function buildEquivalenceMap(
  courses: CatalogCourse[],
): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  const addEdge = (a: string, b: string) => {
    const codeA = a.trim().toUpperCase();
    const codeB = b.trim().toUpperCase();
    if (!codeA || !codeB || codeA === codeB) return;
    let sa = adj.get(codeA);
    if (!sa) {
      sa = new Set();
      adj.set(codeA, sa);
    }
    sa.add(codeB);
    let sb = adj.get(codeB);
    if (!sb) {
      sb = new Set();
      adj.set(codeB, sb);
    }
    sb.add(codeA);
  };

  const byCode = new Map<string, CatalogCourse>();
  for (const course of courses) {
    byCode.set(course.code.trim().toUpperCase(), course);
    for (const former of course.formerly_codes ?? []) {
      addEdge(course.code, former);
    }
  }
  // CSCI 1050U (2026-27+) replaced CSCI 2050U (2025-26 and earlier)
  addEdge("CSCI 1050U", "CSCI 2050U");

  const normTitle = (title: string | null | undefined) =>
    String(title ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const termKeysByCode = new Map<string, Set<string>>();
  const getKeys = (c: CatalogCourse): Set<string> => {
    const key = c.code.trim().toUpperCase();
    let set = termKeysByCode.get(key);
    if (!set) {
      set = extractTermKeys(c.terms_offered ?? []);
      termKeysByCode.set(key, set);
    }
    return set;
  };

  const termsOverlap = (a: CatalogCourse, b: CatalogCourse): boolean => {
    const keysA = getKeys(a);
    const keysB = getKeys(b);
    if (keysA.size === 0 || keysB.size === 0) return false;
    for (const k of keysA) {
      if (keysB.has(k)) return true;
    }
    return false;
  };

  // Infer rename/renumber equivalence pairs missing from `formerly_codes`
  for (const course of courses) {
    const titleA = normTitle(course.title);
    if (!titleA) continue;
    const targets = [
      ...(course.credit_restriction_codes ?? []),
      ...(course.mutual_exclusion_codes ?? []),
    ];
    for (const rawTarget of targets) {
      const targetCode = rawTarget.trim().toUpperCase();
      const other = byCode.get(targetCode);
      if (!other || other.code === course.code) continue;
      if (normTitle(other.title) !== titleA) continue;
      if (course.subject === other.subject || !termsOverlap(course, other)) {
        addEdge(course.code, other.code);
      }
    }
  }

  // Compute connected components so transitive renames are all linked
  const equiv = new Map<string, Set<string>>();
  const visited = new Set<string>();
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const comp: string[] = [];
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    for (const code of comp) {
      const peers = new Set(comp.filter((c) => c !== code));
      if (peers.size > 0) equiv.set(code, peers);
    }
  }

  return equiv;
}

/**
 * Ensures credit restrictions and mutual exclusions are bidirectional across courses:
 * if course A restricts/excludes course B (or A and B are `Formerly:` equivalents),
 * both courses include each other in `credit_restriction_codes`.
 */
export function symmetrizeCreditRestrictions(
  courses: CatalogCourse[],
): CatalogCourse[] {
  const reverseMap = new Map<string, Set<string>>();
  const addRestriction = (targetCode: string, sourceCode: string) => {
    if (!targetCode || !sourceCode || targetCode === sourceCode) return;
    let peers = reverseMap.get(targetCode);
    if (!peers) {
      peers = new Set();
      reverseMap.set(targetCode, peers);
    }
    peers.add(sourceCode);
  };

  for (const course of courses) {
    const selfCode = course.code.trim().toUpperCase();
    if (!selfCode) continue;
    const restricted = [
      ...(course.credit_restriction_codes ?? []),
      ...(course.mutual_exclusion_codes ?? []),
    ];
    for (const raw of restricted) {
      addRestriction(raw.trim().toUpperCase(), selfCode);
    }
  }

  const equivMap = buildEquivalenceMap(courses);
  for (const [code, peers] of equivMap) {
    const targetCode = code.trim().toUpperCase();
    for (const peer of peers) {
      addRestriction(targetCode, peer.trim().toUpperCase());
    }
  }

  return courses.map((course) => {
    const selfCode = course.code.trim().toUpperCase();
    const inferred = reverseMap.get(selfCode);
    if (!inferred || inferred.size === 0) return course;

    const existing = course.credit_restriction_codes ?? [];
    const existingSet = new Set(existing.map((c) => c.trim().toUpperCase()));
    const added: string[] = [];
    for (const code of inferred) {
      if (!existingSet.has(code)) {
        added.push(code);
      }
    }
    if (added.length === 0) return course;

    added.sort();
    const mergedCodes = [...new Set([...existing, ...added])];

    let nextText = course.credit_restriction_text ?? null;
    if (nextText && nextText.trim()) {
      const lowerText = nextText.toLowerCase();
      const missing = added.filter(
        (code) => !lowerText.includes(code.toLowerCase()),
      );
      if (missing.length > 0) {
        nextText = `${nextText.trim()} · Also restricted with ${missing.join(", ")}`;
      }
    }

    return {
      ...course,
      credit_restriction_codes: mergedCodes,
      credit_restriction_text: nextText,
    };
  });
}

export function findEquivalentInSet(
  code: string,
  codeSet: Set<string>,
  equivMap?: Map<string, Set<string>>,
): string | null {
  if (codeSet.has(code)) return code;
  const peers = equivMap?.get(code);
  if (!peers) return null;
  for (const peer of peers) {
    if (codeSet.has(peer)) return peer;
  }
  return null;
}

export const HIGH_SCHOOL_ONLY_PREREQ_RE =
  /\b(?:grade\s*12|mhf4u|mcv4u|mdm4u|sph4u|sch4u|sbi4u|eng4u|4u|high\s*school)\b/i;

export const UNIVERSITY_COURSE_CODE_RE = /\b[A-Z]{2,6}\s*\d{4}[A-Z]?\b/;

/**
 * Checks whether a prerequisite code matches an entry in `coreqSet`,
 * either directly/via `equivMap` or by sharing the same 4-digit course number
 * when Banner uses an updated/old subject prefix (e.g. `HLSC 1503U` <-> `NURS 1503U`).
 */
export function matchesCoreqOrPrefixRename(
  dep: string,
  coreqSet: Set<string>,
  equivMap?: Map<string, Set<string>>,
): boolean {
  if (findEquivalentInSet(dep, coreqSet, equivMap)) return true;
  const depNum = dep.match(/\b(\d{4}[A-Z]?)\b/i)?.[1]?.toUpperCase();
  if (!depNum) return false;
  for (const c of coreqSet) {
    const cNum = c.match(/\b(\d{4}[A-Z]?)\b/i)?.[1]?.toUpperCase();
    if (cNum === depNum) return true;
  }
  return false;
}

/**
 * Strips false prerequisites injected when Banner HTML omits its Concurrent column,
 * turning high-school-only or corequisite requirements into blocking prerequisites.
 */
export function sanitizeMergedCoursePrerequisites(
  courses: CatalogCourse[],
): CatalogCourse[] {
  const equivMap = buildEquivalenceMap(courses);
  return courses.map((course) => {
    if ((course.prerequisite_codes ?? []).length === 0) return course;

    const prereqText = course.prerequisite_text ?? "";
    const hasUniversityCodeInText = UNIVERSITY_COURSE_CODE_RE.test(prereqText);

    if (
      HIGH_SCHOOL_ONLY_PREREQ_RE.test(prereqText) &&
      !hasUniversityCodeInText
    ) {
      return {
        ...course,
        prerequisite_codes: [],
        prerequisite_ast: null,
      };
    }

    const coreqCodes = course.corequisite_codes ?? [];
    if (coreqCodes.length > 0 && (!prereqText || !hasUniversityCodeInText)) {
      const coreqSet = new Set(coreqCodes);
      const allCoreqs = course.prerequisite_codes.every((dep) =>
        matchesCoreqOrPrefixRename(dep, coreqSet, equivMap),
      );
      if (allCoreqs) {
        return {
          ...course,
          prerequisite_codes: [],
          prerequisite_ast: null,
        };
      }
    }

    return course;
  });
}

export function expandWithEquivalents(
  codes: Set<string>,
  equivMap?: Map<string, Set<string>>,
): Set<string> {
  if (!equivMap || equivMap.size === 0) return codes;
  const expanded = new Set<string>(codes);
  for (const code of codes) {
    const peers = equivMap.get(code);
    if (!peers) continue;
    for (const peer of peers) expanded.add(peer);
  }
  return expanded;
}

export function startYearToCatalogYear(year: number): string {
  return `${year}-${String(year + 1).slice(-2)}`;
}

export function catalogYearToStartYear(catalogYear: string): number | null {
  const match = String(catalogYear).match(/^(\d{4})-/);
  return match ? Number(match[1]) : null;
}

export function resolveCatalogYearForStartYear(
  startYear: number,
  availableYears: string[],
): string {
  const exact = startYearToCatalogYear(startYear);
  if (availableYears.length === 0) return exact;
  if (availableYears.includes(exact)) return exact;

  const parsed = availableYears
    .map((cy) => ({ cy, year: catalogYearToStartYear(cy) }))
    .filter((item): item is { cy: string; year: number } => item.year !== null)
    .sort((a, b) => b.year - a.year);

  if (parsed.length === 0) return availableYears[0];
  if (startYear >= parsed[0].year) return parsed[0].cy;
  if (startYear <= parsed[parsed.length - 1].year) {
    return parsed[parsed.length - 1].cy;
  }

  // Pick closest available catalog year <= startYear
  for (const item of parsed) {
    if (item.year <= startYear) return item.cy;
  }
  return parsed[parsed.length - 1].cy;
}

function normalizeProgramNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\u2013\u2014-]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function findProgramInCatalogYear<
  T extends {
    program_id: string;
    catalog_year: string;
    name: string;
    credential?: string | null;
  },
>(
  programs: T[],
  current: { name: string; credential?: string | null },
  targetCatalogYear: string,
): T | null {
  const candidates = programs.filter(
    (p) => p.catalog_year === targetCatalogYear,
  );
  if (candidates.length === 0) return null;

  const targetName = normalizeProgramNameKey(current.name);
  const targetCred = (current.credential ?? "").trim().toLowerCase();

  if (targetCred) {
    const exactWithCred = candidates.find(
      (p) =>
        normalizeProgramNameKey(p.name) === targetName &&
        (p.credential ?? "").trim().toLowerCase() === targetCred,
    );
    if (exactWithCred) return exactWithCred;
  }

  const exactName = candidates.find(
    (p) => normalizeProgramNameKey(p.name) === targetName,
  );
  if (exactName) return exactName;

  return null;
}

export function parseTermDesc(
  termDesc: string,
): { season: TermSeason; calendarYear: number } | null {
  const yearMatch = termDesc.match(/\b(20\d{2})\b/);
  if (!yearMatch) return null;
  const calendarYear = Number(yearMatch[1]);
  const lower = termDesc.toLowerCase();
  if (lower.includes("fall")) return { season: "Fall", calendarYear };
  if (lower.includes("winter")) return { season: "Winter", calendarYear };
  if (lower.includes("summer")) return { season: "Summer", calendarYear };
  return null;
}

export function termKey(season: TermSeason, calendarYear: number): string {
  return `${season}:${calendarYear}`;
}

export function termCalendarYear(
  startYear: number,
  academicYear: number,
  season: TermSeason,
): number {
  const base = startYear + (academicYear - 1);
  return season === "Fall" ? base : base + 1;
}

export function compactCourseKey(code: string | null | undefined): string {
  return String(code ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function normalizeCode(raw: string): string {
  const flat = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const parts = flat.match(/^([A-Z]{2,6})(\d.*)$/);
  return parts ? `${parts[1]} ${parts[2]}` : flat;
}

function extractTermKeys(terms: Iterable<string>): Set<string> {
  const keys = new Set<string>();
  for (const raw of terms) {
    const parsed = parseTermDesc(raw);
    if (parsed) {
      keys.add(termKey(parsed.season, parsed.calendarYear));
    }
  }
  return keys;
}

export function buildOfferingContext(
  offerings: CourseOffering[],
  courses: CatalogCourse[],
): OfferingContext {
  const knownTermKeys = new Set<string>();
  let minCalendarYear = MAX_START_YEAR;
  let maxCalendarYear = MIN_START_YEAR;

  const scan = (terms: Iterable<string>) => {
    for (const raw of terms) {
      const parsed = parseTermDesc(raw);
      if (!parsed) continue;
      knownTermKeys.add(termKey(parsed.season, parsed.calendarYear));
      if (parsed.calendarYear < minCalendarYear) minCalendarYear = parsed.calendarYear;
      if (parsed.calendarYear > maxCalendarYear) maxCalendarYear = parsed.calendarYear;
    }
  };

  for (const row of offerings) scan(row.terms);
  if (knownTermKeys.size === 0) {
    for (const course of courses) scan(course.terms_offered);
  }

  return { knownTermKeys, minCalendarYear, maxCalendarYear };
}

function academicYearOfTermKey(key: string): number {
  const [season, yearStr] = key.split(":");
  const y = Number(yearStr);
  if (!Number.isFinite(y)) return -1;
  return season === "Fall" ? y : y - 1;
}

export function buildOfferingsMap(
  offerings: CourseOffering[],
  courses: CatalogCourse[],
  equivMap?: Map<string, Set<string>>,
): Map<string, OfferingEntry> {
  const map = new Map<string, OfferingEntry>();

  for (const row of offerings) {
    if (!row.subject_course) continue;
    map.set(row.subject_course, {
      terms: new Set(row.terms),
      termKeys: extractTermKeys(row.terms),
      sections: row.sections,
      credits: row.credit_hours,
    });
  }

  // Fallback to terms_offered baked into catalog_courses if offerings view is empty
  if (map.size === 0) {
    for (const course of courses) {
      if (!course.terms_offered.length) continue;
      map.set(compactCourseKey(course.code), {
        terms: new Set(course.terms_offered),
        termKeys: extractTermKeys(course.terms_offered),
        sections: course.sections_in_offerings,
        credits: course.credit_hours,
      });
    }
  }

  // Detect directional renames within `Formerly:` equivalence groups:
  // when a single code ran in a strictly newer academic year than older peer(s),
  // keep each course's own offering history and mark older code(s) as `supersededBy`.
  const eq = equivMap ?? buildEquivalenceMap(courses);
  const visited = new Set<string>();
  const maxAyOf = (code: string): number => {
    const entry = map.get(compactCourseKey(code));
    if (!entry) return -1;
    let maxAy = -1;
    for (const k of entry.termKeys) {
      const ay = academicYearOfTermKey(k);
      if (ay > maxAy) maxAy = ay;
    }
    return maxAy;
  };

  for (const startCode of eq.keys()) {
    if (visited.has(startCode)) continue;
    const group = [startCode, ...(eq.get(startCode) ?? [])];
    for (const code of group) visited.add(code);

    const ayByCode = group.map((code) => ({ code, maxAy: maxAyOf(code) }));
    const bestAy = Math.max(...ayByCode.map((item) => item.maxAy));
    if (bestAy < 0) continue;

    const active = ayByCode.filter((item) => item.maxAy === bestAy);
    if (active.length !== 1) continue;

    const replacement = active[0].code;
    for (const item of ayByCode) {
      if (item.code === replacement || item.maxAy >= bestAy) continue;
      const key = compactCourseKey(item.code);
      const existing = map.get(key);
      if (existing) {
        existing.supersededBy = replacement;
      } else {
        map.set(key, {
          terms: new Set<string>(),
          termKeys: new Set<string>(),
          sections: 0,
          credits: 3,
          supersededBy: replacement,
        });
      }
    }
  }

  return map;
}

/**
 * Resolves a retired (`Formerly:`-superseded) course code to its newer active replacement code.
 */
export function resolveActiveCourseCode(
  code: string,
  offeringsMap: Map<string, OfferingEntry>,
  catalogMap?: Map<string, CatalogCourse>,
): string {
  let cur = code;
  const visited = new Set<string>([cur]);
  for (let i = 0; i < 6; i++) {
    const next = offeringOf(cur, offeringsMap)?.supersededBy;
    if (!next || visited.has(next)) break;
    if (catalogMap && !catalogMap.has(next)) break;
    visited.add(next);
    cur = next;
  }
  return cur;
}

/**
 * Given a course code and a specific target term (`season`, `calendarYear`),
 * returns the code itself if offered in that term, or otherwise an equivalent
 * (`Formerly:`) peer that IS offered in that term (working in both directions:
 * old <-> new). Prefers non-superseded and caveat-free peers.
 */
export function resolveCourseCodeForTerm(
  code: string,
  season: TermSeason,
  calendarYear: number,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  equivMap?: Map<string, Set<string>>,
  context?: OfferingContext,
  catalogMap?: Map<string, CatalogCourse>,
): string {
  if (!code || customs.has(code)) return code;
  if (offeredIn(code, season, offeringsMap, customs, { calendarYear, context })) {
    return code;
  }
  const peers = equivMap?.get(code);
  if (!peers || peers.size === 0) return code;

  const candidates = [...peers].filter(
    (peer) =>
      (!catalogMap || catalogMap.has(peer)) &&
      offeredIn(peer, season, offeringsMap, customs, { calendarYear, context }),
  );
  if (candidates.length === 0) return code;

  candidates.sort((a, b) => {
    const aSup = offeringOf(a, offeringsMap)?.supersededBy ? 1 : 0;
    const bSup = offeringOf(b, offeringsMap)?.supersededBy ? 1 : 0;
    if (aSup !== bSup) return aSup - bSup;
    const aCav = futureOfferingCaveat(
      a,
      season,
      calendarYear,
      offeringsMap,
      customs,
      context,
    )
      ? 1
      : 0;
    const bCav = futureOfferingCaveat(
      b,
      season,
      calendarYear,
      offeringsMap,
      customs,
      context,
    )
      ? 1
      : 0;
    if (aCav !== bCav) return aCav - bCav;
    return a.localeCompare(b);
  });

  return candidates[0];
}

/**
 * Normalizes every placed course across `terms` so that if a course is placed in a
 * term where it isn't offered but an equivalent (`Formerly:`) peer IS offered
 * (and isn't already placed elsewhere), it automatically swaps to that peer.
 */
export function normalizeEquivalentCodesForTerms(
  terms: PlannerTerm[],
  startYear: number,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  equivMap?: Map<string, Set<string>>,
  context?: OfferingContext,
  catalogMap?: Map<string, CatalogCourse>,
): PlannerTerm[] {
  if (!equivMap || equivMap.size === 0 || offeringsMap.size === 0) return terms;
  const occupied = placedCodes(terms);
  let anyChanged = false;

  const nextTerms = terms.map((term) => {
    const calYear = termCalendarYear(startYear, term.year, term.season);
    let termChanged = false;
    const nextSlots = term.slots.map((code) => {
      if (!code) return code;
      const resolved = resolveCourseCodeForTerm(
        code,
        term.season,
        calYear,
        offeringsMap,
        customs,
        equivMap,
        context,
        catalogMap,
      );
      if (resolved !== code && !occupied.has(resolved)) {
        occupied.delete(code);
        occupied.add(resolved);
        termChanged = true;
        anyChanged = true;
        return resolved;
      }
      return code;
    });
    return termChanged ? { ...term, slots: nextSlots } : term;
  });

  return anyChanged ? nextTerms : terms;
}

export function offeringOf(
  code: string,
  offeringsMap: Map<string, OfferingEntry>,
): OfferingEntry | null {
  return offeringsMap.get(compactCourseKey(code)) ?? null;
}

export function isOffered(
  code: string,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
): boolean {
  if (customs.has(code)) return true;
  const entry = offeringOf(code, offeringsMap);
  return Boolean(entry && entry.terms.size > 0);
}

export function offeredIn(
  code: string,
  season: TermSeason,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  options?: {
    calendarYear?: number;
    context?: OfferingContext;
  },
): boolean {
  if (customs.has(code)) return true;
  const entry = offeringOf(code, offeringsMap);
  if (!entry || !entry.terms.size) return false;

  if (options?.calendarYear !== undefined && options?.context) {
    const key = termKey(season, options.calendarYear);
    if (options.context.knownTermKeys.has(key)) {
      return entry.termKeys.has(key);
    }
    if (entry.supersededBy) return false;
    // Future term not yet in the database: check recent 2 years for that season
    const recentCutoff = options.context.maxCalendarYear - 2;
    for (const k of entry.termKeys) {
      const [kSeason, kYearStr] = k.split(":");
      if (kSeason === season && Number(kYearStr) >= recentCutoff) return true;
    }
    return false;
  }

  if (season === "Summer") return false;
  const needle = season.toLowerCase();
  for (const term of entry.terms) {
    if (term.toLowerCase().includes(needle)) return true;
  }
  return false;
}

/**
 * For future terms not yet in `context.knownTermKeys`, returns the latest
 * recorded `<Season> <Year>` (prior to `calendarYear`) in which `code` ran.
 * Returns `null` when `calendarYear` is a known term or no prior year exists.
 */
export function lastOfferedInSeason(
  code: string,
  season: TermSeason,
  calendarYear: number,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  context?: OfferingContext,
): string | null {
  if (!context || customs.has(code)) return null;
  if (context.knownTermKeys.has(termKey(season, calendarYear))) return null;

  const entry = offeringOf(code, offeringsMap);
  if (!entry) return null;

  let lastYear: number | null = null;
  for (const k of entry.termKeys) {
    const [kSeason, kYearStr] = k.split(":");
    if (kSeason !== season) continue;
    const y = Number(kYearStr);
    if (Number.isFinite(y) && y < calendarYear && (lastYear === null || y > lastYear)) {
      lastYear = y;
    }
  }
  return lastYear !== null ? `${season} ${lastYear}` : null;
}

/**
 * For future years only (after the latest recorded calendar year for `season`),
 * returns a caveat when a course is predicted as offered from an older term
 * but did NOT run in the most recent recorded semester of that season.
 */
export function futureOfferingCaveat(
  code: string,
  season: TermSeason,
  calendarYear: number,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  context?: OfferingContext,
): string | null {
  if (!context || customs.has(code)) return null;
  const key = termKey(season, calendarYear);
  if (context.knownTermKeys.has(key)) return null;

  let latestSeasonYear: number | null = null;
  for (const k of context.knownTermKeys) {
    const [kSeason, kYearStr] = k.split(":");
    if (kSeason !== season) continue;
    const y = Number(kYearStr);
    if (Number.isFinite(y) && (latestSeasonYear === null || y > latestSeasonYear)) {
      latestSeasonYear = y;
    }
  }
  if (latestSeasonYear === null || calendarYear <= latestSeasonYear) return null;

  const entry = offeringOf(code, offeringsMap);
  if (!entry || entry.termKeys.has(termKey(season, latestSeasonYear))) {
    return null;
  }

  let lastOfferedYear: number | null = null;
  for (const k of entry.termKeys) {
    const [kSeason, kYearStr] = k.split(":");
    if (kSeason !== season) continue;
    const y = Number(kYearStr);
    if (Number.isFinite(y) && (lastOfferedYear === null || y > lastOfferedYear)) {
      lastOfferedYear = y;
    }
  }
  if (lastOfferedYear === null || lastOfferedYear >= latestSeasonYear) {
    return null;
  }

  return `Last offered ${season} ${lastOfferedYear} (not in ${season} ${latestSeasonYear}) — may not run in ${season} ${calendarYear}`;
}

export function seasonsOf(
  code: string,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  options?: {
    academicBaseYear?: number;
    context?: OfferingContext;
  },
): string[] {
  if (customs.has(code)) return ["custom"];
  const entry = offeringOf(code, offeringsMap);
  if (!entry) return [];

  if (options?.academicBaseYear !== undefined) {
    const base = options.academicBaseYear;
    const checks: [TermSeason, number][] = [
      ["Fall", base],
      ["Winter", base + 1],
      ["Summer", base + 1],
    ];
    return checks
      .filter(([season, calYear]) =>
        offeredIn(code, season, offeringsMap, customs, {
          calendarYear: calYear,
          context: options.context,
        }),
      )
      .map(([season, calYear]) => `${season} ${calYear}`);
  }

  return [...entry.terms];
}

export function courseOf(
  code: string,
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
): CatalogCourse | CustomCourse | null {
  return customs.get(code) ?? catalogMap.get(code) ?? null;
}

export function creditsOf(
  code: string,
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
): number {
  const course = courseOf(code, catalogMap, customs);
  return course ? Number(course.credit_hours) || 0 : 0;
}

export function placedTermIndex(terms: PlannerTerm[], code: string): number {
  for (let i = 0; i < terms.length; i++) {
    if (terms[i].slots.includes(code)) return i;
  }
  return -1;
}

export function placedCodes(terms: PlannerTerm[]): Set<string> {
  const set = new Set<string>();
  for (const term of terms) {
    for (const code of term.slots) {
      if (code) set.add(code);
    }
  }
  return set;
}

export function transferCodes(customs: Map<string, CustomCourse>): Set<string> {
  const set = new Set<string>();
  for (const course of customs.values()) {
    if (course.transfer) set.add(course.code);
  }
  return set;
}

export function earnedCodes(
  terms: PlannerTerm[],
  customs: Map<string, CustomCourse>,
): Set<string> {
  const set = placedCodes(terms);
  for (const code of transferCodes(customs)) {
    set.add(code);
  }
  return set;
}

export function completedBefore(
  terms: PlannerTerm[],
  termIndex: number,
  equivMap?: Map<string, Set<string>>,
  customs?: Map<string, CustomCourse>,
): Set<string> {
  const set = new Set<string>();
  if (customs) {
    for (const code of transferCodes(customs)) {
      set.add(code);
    }
  }
  for (let i = 0; i < termIndex; i++) {
    for (const code of terms[i].slots) {
      if (code) set.add(code);
    }
  }
  return expandWithEquivalents(set, equivMap);
}

/** Courses completed before OR taken concurrently in `termIndex` (for corequisites). */
export function completedBeforeOrDuring(
  terms: PlannerTerm[],
  termIndex: number,
  equivMap?: Map<string, Set<string>>,
  customs?: Map<string, CustomCourse>,
): Set<string> {
  const set = new Set<string>();
  if (customs) {
    for (const code of transferCodes(customs)) {
      set.add(code);
    }
  }
  const end = Math.min(termIndex, terms.length - 1);
  for (let i = 0; i <= end; i++) {
    for (const code of terms[i].slots) {
      if (code) set.add(code);
    }
  }
  return expandWithEquivalents(set, equivMap);
}

const HIGH_SCHOOL_CODE_RE = /^[A-Z]{3}[1-4][UMOECP]$/;
const HIGH_SCHOOL_TEXT_RE =
  /\b(grade\s*(9|10|11|12)|high\s*school|secondary\s*school|ossd)\b/i;
const SCRAPER_NOISE_FRAGMENT_RE =
  /^(?:vectors|recommended|hons\.?|program|i\.e\.?|one\s+of|two\s+of|three\s+of|humanities|justice|higher|above|better|greater|more|third|fourth|fifth)$/i;
const GRADE_ONLY_CONDITION_RE =
  /^(?:with\s+)?(?:a\s+)?(?:minimum\s+)?(?:grade\s+of\s+)?[a-d][+-]?(?:\s+grade)?(?:\s+or\s+(?:higher|better))?$/i;

function isAssumedSatisfiedCondition(text: string | null | undefined): boolean {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return false;
  if (HIGH_SCHOOL_CODE_RE.test(trimmed.toUpperCase())) return true;
  if (HIGH_SCHOOL_TEXT_RE.test(trimmed)) return true;
  if (SCRAPER_NOISE_FRAGMENT_RE.test(trimmed)) return true;
  if (GRADE_ONLY_CONDITION_RE.test(trimmed)) return true;
  if (/(?:must\s+)?(?:be\s+in\s+)?clear\s+(?:academic\s+)?standing/i.test(trimmed)) {
    return true;
  }
  return false;
}

export type ProgramIdentity = {
  name?: string | null;
  degree?: string | null;
  degree_abbrev?: string | null;
  faculty?: string | null;
};

export type PrereqEvalContext = {
  termYear?: number;
  priorCredits?: number;
  program?: ProgramIdentity | null;
  minorProgram?: ProgramIdentity | null;
};

const PROGRAM_RESTRICTION_RULES: Array<{
  pattern: RegExp;
  matchesProgram: (haystack: string) => boolean;
}> = [
  {
    pattern: /\b(?:bcom|b\.?com|commerce\s+program|bachelor\s+of\s+commerce)\b/i,
    matchesProgram: (h) => /\b(bcom|commerce)\b/i.test(h),
  },
  {
    pattern: /\b(?:bit\b|information\s+technology\s+program)\b/i,
    matchesProgram: (h) => /\b(bit|information\s+technology)\b/i.test(h),
  },
  {
    pattern: /\b(?:beng|b\.?eng|engineering\s+program)\b/i,
    matchesProgram: (h) => /\b(beng|engineering)\b/i.test(h),
  },
  {
    pattern: /\b(?:bscn|nursing\s+program)\b/i,
    matchesProgram: (h) => /\b(bscn|nursing)\b/i.test(h),
  },
  {
    pattern: /\b(?:ba\s+esdt|educational\s+studies\s+and\s+digital\s+technology)\b/i,
    matchesProgram: (h) => /\b(esdt|educational\s+studies)\b/i.test(h),
  },
  {
    pattern: /\b(?:fssh|faculty\s+of\s+social\s+science)\b/i,
    matchesProgram: (h) => /\b(social\s+science|fssh)\b/i.test(h),
  },
  {
    pattern: /\bcomputer\s+science\b/i,
    matchesProgram: (h) => /\bcomputer\s+science\b/i.test(h),
  },
  {
    pattern: /\bforensic\s+psychology\b/i,
    matchesProgram: (h) => /\bforensic\s+psychology\b/i.test(h),
  },
  {
    pattern: /\bforensic\s+science\b/i,
    matchesProgram: (h) => /\bforensic\s+science\b/i.test(h),
  },
  {
    pattern: /\bcriminology\b/i,
    matchesProgram: (h) => /\bcriminology\b/i.test(h),
  },
  {
    pattern: /\baccounting\s+(?:major|program)\b/i,
    matchesProgram: (h) => /\baccounting\b/i.test(h),
  },
  {
    pattern: /\bmarine\s+biology\b/i,
    matchesProgram: (h) => /\bmarine\s+biology\b/i.test(h),
  },
  {
    pattern: /\b(?:biological\s+science|biology)\s+program\b/i,
    matchesProgram: (h) => /\bbiolog/i.test(h),
  },
  {
    pattern: /\bsustainability\s+studies\b/i,
    matchesProgram: (h) => /\bsustainability\b/i.test(h),
  },
  {
    pattern: /\bkinesiology\b/i,
    matchesProgram: (h) => /\bkinesiology\b/i.test(h),
  },
];

function programHaystack(p: ProgramIdentity | null | undefined): string {
  if (!p) return "";
  return [p.name, p.degree, p.degree_abbrev, p.faculty]
    .filter(Boolean)
    .join(" ");
}

function checkProgramRestriction(
  text: string,
  ctx?: PrereqEvalContext,
): boolean | undefined {
  const matchedRule = PROGRAM_RESTRICTION_RULES.find((r) =>
    r.pattern.test(text),
  );
  if (!matchedRule) return undefined;
  if (!ctx?.program && !ctx?.minorProgram) return undefined;
  const majorH = programHaystack(ctx.program);
  const minorH = programHaystack(ctx.minorProgram);
  return (
    (Boolean(majorH) && matchedRule.matchesProgram(majorH)) ||
    (Boolean(minorH) && matchedRule.matchesProgram(minorH))
  );
}

function evalConditionText(
  text: string,
  ctx?: PrereqEvalContext,
): boolean | null {
  if (isAssumedSatisfiedCondition(text)) return true;
  if (!ctx) return null;
  const low = text.toLowerCase();

  // Check explicit program / faculty / degree restrictions first
  const progMatch = checkProgramRestriction(text, ctx);
  if (progMatch === false) return false;

  // Keep co-op / instructor-permission / GPA gates informational
  if (
    /co-?op\s+program|permission\s+of|faculty\s+approval|dean['’]?s|cgpa|\bgpa\b|average/i.test(
      low,
    )
  ) {
    return null;
  }

  // Multi-year standing lists like "Year 2, 3, 4 or 5 standing" -> minimum year
  const yearListMatch = low.match(
    /\byear\s+([1-5](?:\s*(?:,|or|and|\/)\s*[1-5])+)\s+(?:standing|level)\b/i,
  );
  if (yearListMatch) {
    const nums = yearListMatch[1].match(/[1-5]/g)?.map(Number) ?? [];
    if (nums.length > 0) {
      const minYear = Math.min(...nums);
      if (ctx.termYear === undefined && ctx.priorCredits === undefined) {
        return null;
      }
      const minCredits = minYear <= 1 ? 0 : (minYear - 1) * 30 - 6;
      return (
        (ctx.termYear ?? 0) >= minYear ||
        (ctx.priorCredits ?? 0) >= minCredits
      );
    }
  }

  // Year standing & year-level checks
  if (
    /(?:fifth|5th)[- ]year\s+(?:standing|level)|year\s+5\s+standing/i.test(low)
  ) {
    if (ctx.termYear === undefined && ctx.priorCredits === undefined) return null;
    return (ctx.termYear ?? 0) >= 5 || (ctx.priorCredits ?? 0) >= 114;
  }
  if (
    /(?:fourth|4th)[- ]year\s+(?:standing|level)|year\s+4\s+standing|4\s+year\s+level|fourth\s+year\s+of|at\s+least\s+three\s+years/i.test(
      low,
    )
  ) {
    if (ctx.termYear === undefined && ctx.priorCredits === undefined) return null;
    return (ctx.termYear ?? 0) >= 4 || (ctx.priorCredits ?? 0) >= 84;
  }
  if (
    /(?:third|3rd)[- ]year\s+(?:standing|level)|year\s+3\s+standing|3\s+year\s+level|third\s+year\s+of|at\s+least\s+two\s+years/i.test(
      low,
    )
  ) {
    if (ctx.termYear === undefined && ctx.priorCredits === undefined) return null;
    return (ctx.termYear ?? 0) >= 3 || (ctx.priorCredits ?? 0) >= 54;
  }
  if (
    /(?:second|2nd)[- ]year\s+(?:standing|level)|year\s+2\s+standing|2\s+year\s+level|second\s+year\s+of|at\s+least\s+one\s+year/i.test(
      low,
    )
  ) {
    if (ctx.termYear === undefined && ctx.priorCredits === undefined) return null;
    return (ctx.termYear ?? 0) >= 2 || (ctx.priorCredits ?? 0) >= 24;
  }

  // Credit hour thresholds (both "completed 60 credit hours" and bare "60 credit hours")
  const crMatch = low.match(
    /(?:(?:completed?|completion\s+of)\s+(?:at\s+least\s+|a\s+minimum\s+of\s+)?)?(\d+)\s+credit(?:\s+hours?|s)\b/i,
  );
  if (crMatch) {
    const needed = Number(crMatch[1]);
    if (ctx.priorCredits !== undefined) return ctx.priorCredits >= needed;
    if (ctx.termYear !== undefined) return (ctx.termYear - 1) * 30 >= needed;
  }

  if (progMatch === true) return true;

  return null;
}

function hasCourseNode(node: PrereqAstNode | null | undefined): boolean {
  if (!node) return false;
  if (node.type === "course") return true;
  if (node.type === "and" || node.type === "or") {
    return node.items.some(hasCourseNode);
  }
  return false;
}

function startsWithComparativeFragment(
  node: PrereqAstNode | null | undefined,
): boolean {
  if (!node) return false;
  if (node.type === "condition") {
    return /^(?:or\s+)?(?:higher|above|better|greater|more)\b/i.test(
      (node.text ?? "").trim(),
    );
  }
  if (node.type === "and" && node.items.length > 0) {
    return startsWithComparativeFragment(node.items[0]);
  }
  return false;
}

const INFORMATIONAL_GATE_RE =
  /co-?op\s+program|permission\s+of|consent\s+of|faculty\s+approval|instructor\s+approval|department(?:al)?\s+approval|program\s+director|dean['’]?s|cgpa|\bgpa\b|average/i;

function isInformationalGateNode(
  node: PrereqAstNode | null | undefined,
): boolean {
  if (!node) return false;
  if (node.type === "condition") {
    return INFORMATIONAL_GATE_RE.test(node.text ?? "");
  }
  return false;
}

export function evalPrereq(
  node: PrereqAstNode | null | undefined,
  completed: Set<string>,
  ctx?: PrereqEvalContext,
): boolean | null {
  if (!node) return true;
  if (node.type === "course") return completed.has(node.code);
  if (node.type === "condition") {
    if (node.kind === "test") return false;
    return evalConditionText(node.text ?? "", ctx);
  }
  if (node.type === "and") {
    let unknown = false;
    for (const item of node.items) {
      const res = evalPrereq(item, completed, ctx);
      if (res === false) return false;
      if (res === null) unknown = true;
    }
    return unknown ? null : true;
  }
  if (node.type === "or") {
    // Handle scraper-split phrases like "BIOL 2030U and ... and third-year level or higher"
    // where "or higher" was mistakenly split into an alternative OR branch without courses.
    const hasCourseBranch = node.items.some(hasCourseNode);
    const hasSplitComparative =
      hasCourseBranch &&
      node.items.some(
        (item) => !hasCourseNode(item) && startsWithComparativeFragment(item),
      );
    if (hasSplitComparative) {
      let unknown = false;
      for (const item of node.items) {
        const res = evalPrereq(item, completed, ctx);
        if (res === false) return false;
        if (res === null) unknown = true;
      }
      return unknown ? null : true;
    }

    const substantiveItems = node.items.filter(
      (item) => !isInformationalGateNode(item),
    );
    const itemsToEval =
      substantiveItems.length > 0 ? substantiveItems : node.items;

    let unknown = false;
    for (const item of itemsToEval) {
      const res = evalPrereq(item, completed, ctx);
      if (res === true) return true;
      if (res === null) unknown = true;
    }
    return unknown ? null : false;
  }
  return null;
}

const BANNER_COLLEGE_MAP: Array<{
  pattern: RegExp;
  faculty: string;
}> = [
  {
    pattern: /\bsocial\s+science\b|\bhumanities\b/i,
    faculty: "Faculty of Social Science and Humanities",
  },
  {
    pattern: /\bengineering\b|\benergy\s+systems/i,
    faculty: "Faculty of Engineering and Applied Science",
  },
  {
    pattern: /\bbusiness\b|\binformation\s+tech/i,
    faculty: "Faculty of Business and Information Technology",
  },
  { pattern: /\bhealth\s+sciences?\b/i, faculty: "Faculty of Health Sciences" },
  { pattern: /\beducation\b/i, faculty: "Faculty of Education" },
  { pattern: /\bscience\b/i, faculty: "Faculty of Science" },
];

function resolveBannerCollegeFaculty(raw: string): string | null {
  const cleaned = raw.replace(/\(\d+\)\s*$/, "").trim();
  // Check Energy Systems & Nuclear Sci before plain "science"
  if (/energy\s+systems/i.test(cleaned)) {
    return "Faculty of Engineering and Applied Science";
  }
  for (const entry of BANNER_COLLEGE_MAP) {
    if (entry.pattern.test(cleaned)) return entry.faculty;
  }
  return null;
}

function extractBannerClassYear(raw: string): number | null {
  const m = raw.match(/\bY([1-5])\b/i);
  if (m) return Number(m[1]);
  const low = raw.toLowerCase();
  if (low.includes("first")) return 1;
  if (low.includes("second")) return 2;
  if (low.includes("third")) return 3;
  if (low.includes("fourth")) return 4;
  if (low.includes("fifth")) return 5;
  return null;
}

function isGradProgramIdentity(p: ProgramIdentity | null | undefined): boolean {
  if (!p) return false;
  const hay = [p.name, p.degree, p.degree_abbrev]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /\b(master|doctor|ph\.?d|graduate|m\.?sc|m\.?eng|m\.?a\.?sc|m\.?ed|m\.?h\.?sc|mba|mits|mfda|mbaa|mspi)\b/i.test(
    hay,
  );
}

function normalizeBannerProgramTokens(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, " ")
    .replace(/[-–&]/g, " ")
    .toLowerCase()
    .replace(/\bco\s*op\b/g, " ")
    .replace(/\bhons\b|\bhonours\b/g, " ")
    .replace(/\bmgt\b|\bmgmt\b/g, "management")
    .replace(/\bcomputing\s+science\b/g, "computer science")
    .replace(/\binteg\.?\b/g, "integrated")
    .replace(/\bcommun\.?\b/g, "communication")
    .replace(/\bstdies\b/g, "studies")
    .replace(/\bpsyc\b/g, "psychology")
    .replace(/\belec\b|\belect\b/g, "electrical")
    .replace(/\bmech\b/g, "mechanical")
    .replace(/\bauto\b/g, "automotive")
    .replace(/\bmanuf\b/g, "manufacturing")
    .replace(/\bindust\b/g, "industrial")
    .replace(/\bmechatron\b/g, "mechatronics")
    .replace(/\binfo\s+tech\b/g, "information technology")
    .replace(/\beduc\.?\b/g, "educational")
    .replace(/\bmath\b/g, "mathematics")
    .replace(/\bsci\.?\b/g, "science")
    .replace(/\beng\.?\b/g, "engineering")
    .replace(/\bopt\.?\b|\badv\.?\b|\bstanding\b|\bbridge\b|\bprogram\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesBannerProgramLabel(
  bannerLabel: string,
  program: ProgramIdentity,
): boolean {
  const normBanner = normalizeBannerProgramTokens(bannerLabel);
  const normProg = normalizeBannerProgramTokens(
    [program.name, program.degree].filter(Boolean).join(" "),
  );
  if (!normBanner || !normProg) return false;
  if (normProg.includes(normBanner) || normBanner.includes(normProg)) return true;

  const stop = new Set(["and", "of", "the", "in", "for", "with", "to", "ba", "bsc", "bcom", "beng", "bit", "bhsc", "bed"]);
  const bTokens = normBanner.split(" ").filter((t) => t.length > 2 && !stop.has(t));
  const pTokens = new Set(normProg.split(" ").filter((t) => t.length > 2 && !stop.has(t)));
  if (!bTokens.length) return false;
  const matched = bTokens.filter((t) => pTokens.has(t));
  return matched.length >= Math.min(2, bTokens.length);
}

function matchesBannerDegree(rawDegree: string, program: ProgramIdentity): boolean {
  const codeMatch = rawDegree.match(/\(([A-Z0-9]+)\)\s*$/);
  const bCode = (codeMatch?.[1] ?? "").toUpperCase();
  const pHay = [program.degree_abbrev, program.degree, program.name]
    .filter(Boolean)
    .join(" ")
    .toUpperCase();

  if (bCode === "BCOMM" || bCode === "BCOM") return /\bBCOM\b|\bCOMMERCE\b/.test(pHay);
  if (bCode === "BSC" || bCode === "BSCM") return /\bBSC\b|\bBACHELOR OF SCIENCE\b/.test(pHay);
  if (bCode === "BIT") return /\bBIT\b|\bINFORMATION TECHNOLOGY\b/.test(pHay);
  if (bCode === "BENG" || bCode === "BENGM") return /\bBENG\b|\bENGINEERING\b/.test(pHay);
  if (bCode === "BHSC") return /\bBHSC\b|\bHEALTH SCIENCE\b/.test(pHay);
  if (bCode === "BED") return /\bBED\b|\bEDUCATION\b/.test(pHay);
  if (bCode === "BA") return /\bBA\b|\bBACHELOR OF ARTS\b/.test(pHay);
  return matchesBannerProgramLabel(rawDegree, program);
}

export type BannerRestrictionEval = {
  status: "ok" | "blocked" | "approval";
  reason?: string;
};

export function evalBannerRestrictions(
  restrictions: BannerRestrictions | null | undefined,
  ctx?: PrereqEvalContext,
): BannerRestrictionEval {
  if (!restrictions) return { status: "ok" };

  const must = restrictions.must;
  const cannot = restrictions.cannot;
  const programs = [ctx?.program, ctx?.minorProgram].filter(
    (p): p is ProgramIdentity => Boolean(p && (p.name || p.faculty || p.degree_abbrev)),
  );

  // 1. Level check (Undergraduate vs Graduate)
  if (must?.levels?.length && ctx?.program) {
    const isGrad = isGradProgramIdentity(ctx.program);
    const allowsGrad = must.levels.some((l) => /graduate|\(gr\)/i.test(l) && !/undergraduate/i.test(l));
    const allowsUndergrad = must.levels.some((l) => /undergraduate|\(ug\)/i.test(l));
    if (!isGrad && !allowsUndergrad && allowsGrad) {
      return {
        status: "blocked",
        reason: `Restricted to ${must.levels.join(" / ")}`,
      };
    }
    if (isGrad && !allowsGrad && allowsUndergrad) {
      return {
        status: "blocked",
        reason: `Restricted to ${must.levels.join(" / ")}`,
      };
    }
  }

  // 2. Class / year standing check
  const creditYear =
    ctx?.priorCredits !== undefined
      ? ctx.priorCredits >= 114
        ? 5
        : ctx.priorCredits >= 84
          ? 4
          : ctx.priorCredits >= 54
            ? 3
            : ctx.priorCredits >= 24
              ? 2
              : 1
      : 0;
  const standingYear = Math.max(ctx?.termYear ?? 0, creditYear);

  if (must?.classes?.length && standingYear > 0) {
    const allowedYears = must.classes
      .map(extractBannerClassYear)
      .filter((y): y is number => y !== null);
    if (allowedYears.length > 0 && !allowedYears.includes(standingYear)) {
      return {
        status: "blocked",
        reason: `Requires ${must.classes.join(" or ")}`,
      };
    }
  }

  if (cannot?.classes?.length && standingYear > 0) {
    const excludedYears = cannot.classes
      .map(extractBannerClassYear)
      .filter((y): y is number => y !== null);
    if (excludedYears.length > 0 && excludedYears.includes(standingYear)) {
      return {
        status: "blocked",
        reason: `Not open to ${cannot.classes.join(" or ")}`,
      };
    }
  }

  // 3. College (Faculty) check
  if (must?.colleges?.length && programs.some((p) => Boolean(p.faculty))) {
    const allowedFaculties = must.colleges
      .map(resolveBannerCollegeFaculty)
      .filter((f): f is string => Boolean(f));
    if (allowedFaculties.length > 0) {
      const ok = programs.some(
        (p) => p.faculty && allowedFaculties.includes(p.faculty),
      );
      if (!ok) {
        return {
          status: "blocked",
          reason: `Restricted to ${must.colleges.join(" / ")}`,
        };
      }
    }
  }

  if (cannot?.colleges?.length && ctx?.program?.faculty) {
    const excludedFaculties = cannot.colleges
      .map(resolveBannerCollegeFaculty)
      .filter((f): f is string => Boolean(f));
    if (excludedFaculties.includes(ctx.program.faculty)) {
      return {
        status: "blocked",
        reason: `Not open to ${ctx.program.faculty}`,
      };
    }
  }

  // 4. Degree check
  if (must?.degrees?.length && programs.length > 0) {
    const ok = programs.some((p) =>
      must.degrees!.some((d) => matchesBannerDegree(d, p)),
    );
    if (!ok) {
      return {
        status: "blocked",
        reason: `Restricted to ${must.degrees.join(" / ")}`,
      };
    }
  }

  if (cannot?.degrees?.length && ctx?.program) {
    if (cannot.degrees.some((d) => matchesBannerDegree(d, ctx.program!))) {
      return {
        status: "blocked",
        reason: `Not open to ${ctx.program.degree_abbrev || ctx.program.degree || "your degree"}`,
      };
    }
  }

  // 5. Majors / Fields of Study / Programs check
  for (const list of [must?.majors, must?.fields_of_study, must?.programs]) {
    if (list?.length && programs.length > 0) {
      const ok = programs.some((p) =>
        list.some((label) => matchesBannerProgramLabel(label, p)),
      );
      if (!ok) {
        const preview = list.slice(0, 2).join(", ");
        return {
          status: "blocked",
          reason: `Restricted to ${preview}${list.length > 2 ? ` (+${list.length - 2} more)` : ""}`,
        };
      }
    }
  }

  for (const list of [cannot?.majors, cannot?.programs]) {
    if (list?.length && ctx?.program) {
      if (list.some((label) => matchesBannerProgramLabel(label, ctx.program!))) {
        return {
          status: "blocked",
          reason: `Not open to ${ctx.program.name || "your major"}`,
        };
      }
    }
  }

  // 6. Special approvals (e.g. Department Approval)
  if (restrictions.special_approvals?.length) {
    return {
      status: "approval",
      reason: `Requires ${restrictions.special_approvals.join(" / ")}`,
    };
  }

  return { status: "ok" };
}

export function prereqFlag(
  code: string,
  termIndex: number,
  terms: PlannerTerm[],
  catalogMap: Map<string, CatalogCourse>,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  options?: {
    startYear?: number;
    context?: OfferingContext;
    equivMap?: Map<string, Set<string>>;
    program?: ProgramIdentity | null;
    minorProgram?: ProgramIdentity | null;
  },
): PrereqFlag | null {
  const term = terms[termIndex];
  const startYear = options?.startYear ?? DEFAULT_START_YEAR;
  if (term) {
    const calYear = termCalendarYear(startYear, term.year, term.season);
    const shouldCheckOfferings =
      term.season !== "Summer" ||
      Boolean(options?.context?.knownTermKeys.has(termKey("Summer", calYear)));
    if (shouldCheckOfferings) {
      if (!isOffered(code, offeringsMap, customs)) {
        return {
          cls: "bad",
          icon: "⚠",
          title: "No recorded offerings in the course database",
        };
      }
      if (
        !offeredIn(code, term.season, offeringsMap, customs, {
          calendarYear: calYear,
          context: options?.context,
        })
      ) {
        return {
          cls: "bad",
          icon: "⚠",
          title: `Not offered in ${term.season} ${calYear}`,
        };
      }
    }
  }

  const course = courseOf(code, catalogMap, customs);
  if (!course || "custom" in course) return null;

  const completed = completedBefore(terms, termIndex, options?.equivMap, customs);
  const completedOrCurrent = completedBeforeOrDuring(
    terms,
    termIndex,
    options?.equivMap,
    customs,
  );
  const concurrentPrereqs = new Set<string>([
    ...(course.prerequisite_concurrency_codes ?? []),
    ...(course.corequisite_codes ?? []),
  ]);
  const effectivePrereqCompleted = new Set(completed);
  for (const cc of concurrentPrereqs) {
    const matched = findEquivalentInSet(
      cc,
      completedOrCurrent,
      options?.equivMap,
    );
    if (matched) {
      effectivePrereqCompleted.add(cc);
      effectivePrereqCompleted.add(matched);
      for (const peer of options?.equivMap?.get(cc) ?? []) {
        effectivePrereqCompleted.add(peer);
      }
    }
  }
  let priorCredits = 0;
  for (const c of customs.values()) {
    if (c.transfer) priorCredits += Number(c.credit_hours) || 0;
  }
  for (let i = 0; i < termIndex; i++) {
    for (const slotCode of terms[i].slots) {
      if (slotCode) priorCredits += creditsOf(slotCode, catalogMap, customs);
    }
  }
  const evalCtx: PrereqEvalContext = {
    termYear: term?.year,
    priorCredits,
    program: options?.program,
    minorProgram: options?.minorProgram,
  };

  let hasUnknown = false;

  // 1. Prerequisites (must be completed in an earlier term, unless listed in concurrency/coreqs)
  if (course.prerequisite_ast) {
    const prereqRes = evalPrereq(
      course.prerequisite_ast,
      effectivePrereqCompleted,
      evalCtx,
    );
    if (prereqRes === false) {
      const missing = (course.prerequisite_codes ?? []).filter(
        (dep) => !effectivePrereqCompleted.has(dep),
      );
      const rawText = (course.prerequisite_text ?? "").trim();
      const shortText =
        rawText.length > 90 ? `${rawText.slice(0, 87)}…` : rawText;
      return {
        kind: "prereq",
        cls: "bad",
        icon: "⚠",
        title: missing.length
          ? `Needs ${missing.join(" / ")} from an earlier term`
          : shortText
            ? `Requires ${shortText}`
            : "Prerequisite not met",
      };
    }
    if (prereqRes === null) hasUnknown = true;
  }

  // 2. Corequisites (may be completed earlier OR taken in the same term)
  if (course.corequisite_ast) {
    const coreqRes = evalPrereq(
      course.corequisite_ast,
      completedOrCurrent,
      evalCtx,
    );
    if (coreqRes === false) {
      const missingCoreqs = (course.corequisite_codes ?? []).filter(
        (dep) => !completedOrCurrent.has(dep),
      );
      return {
        kind: "prereq",
        cls: "bad",
        icon: "⚠",
        title: missingCoreqs.length
          ? `Needs corequisite ${missingCoreqs.join(" / ")} (same or earlier term)`
          : "Corequisite not met",
      };
    }
    if (coreqRes === null) hasUnknown = true;
  }

  // 3. Mutual exclusions & credit restrictions (cannot earn credit for both courses)
  const restrictionConflicts = [
    ...new Set([
      ...(course.credit_restriction_codes ?? []),
      ...(course.mutual_exclusion_codes ?? []),
    ]),
  ];
  if (restrictionConflicts.length > 0) {
    const allEarned = earnedCodes(terms, customs);
    const conflicts = restrictionConflicts.filter((rc) => {
      if (rc === code) return false;
      const matched = findEquivalentInSet(rc, allEarned, options?.equivMap);
      return Boolean(matched && matched !== code);
    });
    if (conflicts.length > 0) {
      return {
        kind: "prereq",
        cls: "bad",
        icon: "⚠",
        title: `Mutual exclusion / credit restriction with ${conflicts.join(" / ")}`,
      };
    }
  }

  // 4. Banner enrollment restrictions (college, class/year, degree, major, approval)
  let approvalReason: string | undefined;
  const bannerEval = evalBannerRestrictions(course.banner_restrictions, evalCtx);
  if (bannerEval.status === "blocked") {
    return {
      kind: "prereq",
      cls: "bad",
      icon: "⚠",
      title: bannerEval.reason ?? "Restricted by MyCampus enrollment rules",
    };
  }
  if (bannerEval.status === "approval") {
    hasUnknown = true;
    approvalReason = bannerEval.reason;
  }

  if (hasUnknown) {
    return {
      cls: "unknown",
      icon: "i",
      title: approvalReason ?? "Has conditions a planner can't verify",
    };
  }

  if (term) {
    const calYear = termCalendarYear(startYear, term.year, term.season);
    const futureNote = futureOfferingCaveat(
      code,
      term.season,
      calYear,
      offeringsMap,
      customs,
      options?.context,
    );
    if (futureNote) {
      return {
        cls: "unknown",
        icon: "i",
        title: futureNote,
      };
    }
  }

  return null;
}

function firstCode(node: ProgramItemNode | undefined): string | null {
  if (!node) return null;
  if (node.type === "course" || node.type === "course_set") {
    return node.courses?.[0]?.code ?? null;
  }
  if (node.type === "any_of") return firstCode(node.options?.[0]);
  return null;
}

function nodeCodes(node: ProgramItemNode | undefined, out: string[] = []): string[] {
  if (!node) return out;
  if (node.type === "course" || node.type === "course_set") {
    for (const c of node.courses ?? []) {
      if (c.code) out.push(c.code);
    }
  } else if (node.type === "any_of") {
    for (const opt of node.options ?? []) nodeCodes(opt, out);
  }
  return out;
}

type RequirementShape =
  | { kind: "required"; code: string; codes?: undefined }
  | { kind: "required"; codes: string[]; code?: undefined }
  | { kind: "choose"; takes: number; options: string[]; label: string }
  | { kind: "none" };

export function requirementShape(item: ProgramItemNode | undefined): RequirementShape {
  if (!item) return { kind: "none" };
  if (item.type === "course") {
    const code = item.courses?.[0]?.code;
    return code ? { kind: "required", code } : { kind: "none" };
  }
  if (item.type === "course_set") {
    const codes = (item.courses ?? []).map((c) => c.code).filter(Boolean);
    if (item.join !== "or") {
      return codes.length ? { kind: "required", codes } : { kind: "none" };
    }
    if (!codes.length) return { kind: "none" };
    if (codes.length === 1) return { kind: "required", code: codes[0] };
    return { kind: "choose", takes: 1, options: codes, label: "Choose one" };
  }
  if (item.type === "any_of") {
    const takes = item.required || 1;
    const options = nodeCodes(item);
    if (!options.length) return { kind: "none" };
    if (options.length <= takes) return { kind: "required", code: options[0] };
    return { kind: "choose", takes, options, label: `Choose ${takes}` };
  }
  return { kind: "none" };
}

function orderWithinYear(
  codes: (string | null)[],
  catalogMap: Map<string, CatalogCourse>,
): (string | null)[] {
  const present = new Set(codes.filter((c): c is string => Boolean(c)));
  const done = new Set<string>();
  let remaining = codes.slice();
  const out: (string | null)[] = [];
  let guard = 0;

  while (remaining.length && guard++ < 200) {
    const next: (string | null)[] = [];
    let progressed = false;
    for (const code of remaining) {
      if (!code) {
        out.push(null);
        progressed = true;
        continue;
      }
      const course = catalogMap.get(code);
      const deps = course?.prerequisite_codes ?? [];
      const blockers = deps.filter((d) => present.has(d) && !done.has(d));
      if (blockers.length) {
        next.push(code);
        continue;
      }
      out.push(code);
      done.add(code);
      progressed = true;
    }
    remaining = next;
    if (!progressed) break;
  }

  return out.concat(remaining);
}

function strictPrereqDepsOf(
  code: string,
  catalogMap: Map<string, CatalogCourse>,
): string[] {
  const course = catalogMap.get(code);
  if (!course) return [];
  const concurrentSet = new Set<string>([
    ...(course.corequisite_codes ?? []),
    ...(course.prerequisite_concurrency_codes ?? []),
  ]);
  return (course.prerequisite_codes ?? []).filter(
    (d) => !concurrentSet.has(d),
  );
}

function distributeYear(
  codes: (string | null)[],
  ownTerms: PlannerTerm[],
  catalogMap: Map<string, CatalogCourse>,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  unscheduled: UnscheduledItem[],
  startYear: number,
  context?: OfferingContext,
  maxSlotsPerTerm: number = SLOTS_PER_TERM,
  creditCap: number = CREDIT_CAP,
): (string | null)[] {
  const present = new Set(codes.filter((c): c is string => Boolean(c)));
  const prereqTargets = new Set<string>();
  for (const code of present) {
    for (const dep of strictPrereqDepsOf(code, catalogMap)) {
      if (present.has(dep)) prereqTargets.add(dep);
    }
  }
  const termOf = new Map<string, number>();
  const remaining: (string | null)[] = [];
  const calStart = ownTerms[0]
    ? startYear + (ownTerms[0].year - 1)
    : startYear;

  const isTermOffered = (code: string, term: PlannerTerm): boolean =>
    offeringsMap.size === 0 ||
    offeredIn(code, term.season, offeringsMap, customs, {
      calendarYear: termCalendarYear(startYear, term.year, term.season),
      context,
    });

  const hasOfferingCaveat = (code: string, term: PlannerTerm): boolean =>
    offeringsMap.size > 0 &&
    Boolean(
      futureOfferingCaveat(
        code,
        term.season,
        termCalendarYear(startYear, term.year, term.season),
        offeringsMap,
        customs,
        context,
      ),
    );

  for (const code of codes) {
    if (
      code &&
      !isOffered(code, offeringsMap, customs) &&
      offeringsMap.size > 0
    ) {
      unscheduled.push({
        code,
        reason: `not offered in ${calStart}–${calStart + 1}`,
      });
      continue;
    }
    remaining.push(code);
  }

  for (let t = 0; t < ownTerms.length; t++) {
    const term = ownTerms[t];
    while (term.slots.length < maxSlotsPerTerm && remaining.length) {
      const currentCredits = termCredits(term, catalogMap, customs);
      const eligible: { index: number; code: string | null; caveat: boolean }[] = [];
      remaining.forEach((code, index) => {
        if (!code) {
          eligible.push({ index, code, caveat: false });
          return;
        }
        const cr = creditsOf(code, catalogMap, customs);
        if (currentCredits > 0 && currentCredits + cr > creditCap) {
          return;
        }
        if (!isTermOffered(code, term)) {
          return;
        }
        const deps = strictPrereqDepsOf(code, catalogMap);
        const ok = deps.every(
          (d) => !present.has(d) || (termOf.has(d) && (termOf.get(d) ?? 0) < t),
        );
        if (!ok) return;

        const caveat = hasOfferingCaveat(code, term);
        if (caveat && !prereqTargets.has(code)) {
          const hasCleanLaterTerm = ownTerms
            .slice(t + 1)
            .some(
              (laterTerm) =>
                isTermOffered(code, laterTerm) &&
                !hasOfferingCaveat(code, laterTerm),
            );
          if (hasCleanLaterTerm) return;
        }

        eligible.push({ index, code, caveat });
      });

      if (!eligible.length) break;
      const pick =
        eligible.find((e) => e.code !== null && !e.caveat) ??
        eligible.find((e) => e.code !== null) ??
        eligible[0];
      remaining.splice(pick.index, 1);
      term.slots.push(pick.code);
      if (pick.code) termOf.set(pick.code, t);
    }
  }

  if (remaining.some(Boolean)) {
    const stillRemaining: (string | null)[] = [];
    for (const code of remaining) {
      if (!code) {
        stillRemaining.push(null);
        continue;
      }
      let placed = false;
      for (let t = 0; t < ownTerms.length; t++) {
        const term = ownTerms[t];
        if (!isTermOffered(code, term)) continue;
        const deps = strictPrereqDepsOf(code, catalogMap);
        const depsOk = deps.every(
          (d) => !present.has(d) || (termOf.has(d) && (termOf.get(d) ?? 0) < t),
        );
        if (!depsOk) continue;
        const currentCredits = termCredits(term, catalogMap, customs);
        const cr = creditsOf(code, catalogMap, customs);
        if (currentCredits > 0 && currentCredits + cr > creditCap) continue;
        const slot =
          term.slots.length < maxSlotsPerTerm
            ? term.slots.length
            : term.slots.indexOf(null);
        if (slot === -1) continue;
        if (slot === term.slots.length) {
          term.slots.push(code);
        } else {
          term.slots[slot] = code;
          stillRemaining.push(null);
        }
        termOf.set(code, t);
        placed = true;
        break;
      }
      if (!placed) stillRemaining.push(code);
    }
    return stillRemaining;
  }

  return remaining;
}

export function parseSectionYearRange(
  title: string | null | undefined,
): { startYear: number; endYear: number } | null {
  const text = (title ?? "").trim();
  const match = text.match(/\byear\s*(\d+)(?:\s*(?:and|&|to|-|–)\s*(\d+))?\b/i);
  if (!match) return null;
  const startYear = Number(match[1]);
  if (!Number.isFinite(startYear) || startYear <= 0) return null;
  const rawEnd = match[2] ? Number(match[2]) : startYear;
  const endYear =
    Number.isFinite(rawEnd) && rawEnd >= startYear ? rawEnd : startYear;
  return { startYear, endYear };
}

export function resolveCourseYearForSection(
  code: string,
  range: { startYear: number; endYear: number },
  catalogMap?: Map<string, CatalogCourse>,
): number {
  if (range.endYear <= range.startYear) return range.startYear;
  const level = catalogMap?.get(code)?.level;
  let courseYear: number | null =
    typeof level === "number" && level >= 1000 ? Math.trunc(level / 1000) : null;
  if (courseYear === null) {
    const numMatch = code.match(/\b[A-Z]{2,6}\s*([1-9])\d{3}/i);
    if (numMatch) courseYear = Number(numMatch[1]);
  }
  if (courseYear === null) return range.startYear;
  return Math.max(range.startYear, Math.min(range.endYear, courseYear));
}

export function buildDefaultPlan(
  program: DegreeProgramDetail,
  catalogMap: Map<string, CatalogCourse>,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  options?: {
    startYear?: number;
    gapYears?: number[];
    context?: OfferingContext;
  },
): { terms: PlannerTerm[]; unscheduled: UnscheduledItem[] } {
  const startYear = options?.startYear ?? DEFAULT_START_YEAR;
  const gapSet = new Set(options?.gapYears ?? []);
  const context = options?.context;
  const defaultSlotsPerTerm = slotsPerTermForProgram(program);
  const defaultCreditCap = creditCapForProgram(program);

  const unscheduled: UnscheduledItem[] = [];
  const terms: PlannerTerm[] = [];
  const studyToAcademicYear = new Map<number, number>();
  let academicYear = 1;
  for (let studyYear = 1; studyYear <= 4; studyYear++) {
    while (gapSet.has(academicYear)) {
      academicYear++;
    }
    studyToAcademicYear.set(studyYear, academicYear);
    terms.push({ label: "Fall", season: "Fall", year: academicYear, slots: [] });
    terms.push({ label: "Winter", season: "Winter", year: academicYear, slots: [] });
    academicYear++;
  }

  const plan = new Map<number, (string | null)[]>();
  const push = (year: number, code: string | null) => {
    const list = plan.get(year) ?? [];
    list.push(code);
    plan.set(year, list);
  };

  const yearSections = program.sections.filter(
    (s) => /^year\s*\d/i.test(s.title || "") && s.groups.length > 0,
  );

  const intendedYearOfCode = new Map<string, number>();
  const pushRequired = (year: number, code: string) => {
    push(year, code);
    if (!intendedYearOfCode.has(code)) intendedYearOfCode.set(code, year);
  };

  if (yearSections.length > 0) {
    const multiYearNullChunks: Array<{
      startYear: number;
      endYear: number;
      count: number;
    }> = [];

    for (const section of yearSections) {
      const range = parseSectionYearRange(section.title);
      if (!range) continue;
      let multiYearNullCount = 0;
      const isMultiYear = range.endYear > range.startYear;
      const addNulls = (n: number) => {
        if (isMultiYear) {
          multiYearNullCount += n;
        } else {
          for (let i = 0; i < n; i++) push(range.startYear, null);
        }
      };

      for (const group of section.groups) {
        if (group.kind === "choose") {
          const takes = group.required || 1;
          addNulls(takes);
          continue;
        }
        for (const item of group.items) {
          if (item.type === "elective") {
            const count =
              item.count || Math.round((item.credit_hours || 0) / 3) || 1;
            addNulls(count);
            continue;
          }
          const shape = requirementShape(item);
          if (shape.kind === "required") {
            if (shape.code) {
              pushRequired(
                resolveCourseYearForSection(shape.code, range, catalogMap),
                shape.code,
              );
            }
            for (const code of shape.codes ?? []) {
              pushRequired(
                resolveCourseYearForSection(code, range, catalogMap),
                code,
              );
            }
          } else if (shape.kind === "choose") {
            addNulls(shape.takes);
          }
        }
      }

      if (multiYearNullCount > 0) {
        multiYearNullChunks.push({
          startYear: range.startYear,
          endYear: range.endYear,
          count: multiYearNullCount,
        });
      }
    }

    // Spread placeholder/elective slots from combined sections (e.g. "Year 3 and 4")
    // evenly across the spanned years without crowding required courses out of their level year.
    for (const chunk of multiYearNullChunks) {
      let left = chunk.count;
      const targetPerYear = defaultSlotsPerTerm * 2;
      for (let y = chunk.startYear; y <= chunk.endYear && left > 0; y++) {
        const existingCount = plan.get(y)?.length ?? 0;
        const needed = Math.max(0, targetPerYear - existingCount);
        const toAdd = Math.min(left, needed);
        for (let i = 0; i < toAdd; i++) push(y, null);
        left -= toAdd;
      }
      let cursor = chunk.startYear;
      while (left > 0) {
        push(cursor, null);
        left--;
        cursor = cursor < chunk.endYear ? cursor + 1 : chunk.startYear;
      }
    }
  } else {
    const codes: (string | null)[] = [];
    for (const section of program.sections) {
      if (section.role !== "requirements" || section.is_alternative_track) {
        continue;
      }
      for (const group of section.groups) {
        if (group.kind === "choose") {
          for (let i = 0; i < (group.required || 1); i++) codes.push(null);
          continue;
        }
        for (const item of group.items) {
          if (item.type === "elective") {
            const count =
              item.count || Math.round((item.credit_hours || 0) / 3) || 1;
            for (let i = 0; i < count; i++) codes.push(null);
            continue;
          }
          const shape = requirementShape(item);
          if (shape.kind === "required") {
            if (shape.code) codes.push(shape.code);
            for (const code of shape.codes ?? []) codes.push(code);
          } else if (shape.kind === "choose") {
            for (let i = 0; i < shape.takes; i++) codes.push(null);
          }
        }
      }
    }
    codes.forEach((code, index) => {
      const targetYear = Math.min(4, Math.floor(index / 10) + 1);
      if (code) pushRequired(targetYear, code);
      else push(targetYear, null);
    });
  }

  const equivMap = buildEquivalenceMap([...catalogMap.values()]);

  let carry: (string | null)[] = [];
  for (let studyYear = 1; studyYear <= 4; studyYear++) {
    const targetAcademicYear = studyToAcademicYear.get(studyYear) ?? studyYear;
    const yearTerms = terms.filter((t) => t.year === targetAcademicYear);
    const codes = (plan.get(studyYear) ?? []).slice();
    const seenYearCodes = new Set<string>();
    const resolvedInput = carry.concat(codes).map((code) => {
      if (!code) return null;
      let chosen = code;
      const codeRunsInYear = yearTerms.some((t) =>
        offeredIn(code, t.season, offeringsMap, customs, {
          calendarYear: termCalendarYear(startYear, t.year, t.season),
          context,
        }),
      );
      if (!codeRunsInYear) {
        const peers = equivMap.get(code);
        const matchingPeers = peers
          ? [...peers].filter(
              (peer) =>
                catalogMap.has(peer) &&
                yearTerms.some((t) =>
                  offeredIn(peer, t.season, offeringsMap, customs, {
                    calendarYear: termCalendarYear(startYear, t.year, t.season),
                    context,
                  }),
                ),
            )
          : [];
        if (matchingPeers.length > 0) {
          matchingPeers.sort((a, b) => {
            const aSup = offeringOf(a, offeringsMap)?.supersededBy ? 1 : 0;
            const bSup = offeringOf(b, offeringsMap)?.supersededBy ? 1 : 0;
            if (aSup !== bSup) return aSup - bSup;
            const aClean = yearTerms.some((t) => {
              const calY = termCalendarYear(startYear, t.year, t.season);
              return (
                offeredIn(a, t.season, offeringsMap, customs, {
                  calendarYear: calY,
                  context,
                }) &&
                !futureOfferingCaveat(
                  a,
                  t.season,
                  calY,
                  offeringsMap,
                  customs,
                  context,
                )
              );
            })
              ? 0
              : 1;
            const bClean = yearTerms.some((t) => {
              const calY = termCalendarYear(startYear, t.year, t.season);
              return (
                offeredIn(b, t.season, offeringsMap, customs, {
                  calendarYear: calY,
                  context,
                }) &&
                !futureOfferingCaveat(
                  b,
                  t.season,
                  calY,
                  offeringsMap,
                  customs,
                  context,
                )
              );
            })
              ? 0
              : 1;
            if (aClean !== bClean) return aClean - bClean;
            return a.localeCompare(b);
          });
          chosen = matchingPeers[0];
          if (!intendedYearOfCode.has(chosen)) {
            intendedYearOfCode.set(
              chosen,
              intendedYearOfCode.get(code) ?? studyYear,
            );
          }
        }
      }
      if (seenYearCodes.has(chosen)) return null;
      seenYearCodes.add(chosen);
      return chosen;
    });
    carry = distributeYear(
      orderWithinYear(resolvedInput, catalogMap),
      yearTerms,
      catalogMap,
      offeringsMap,
      customs,
      unscheduled,
      startYear,
      context,
      defaultSlotsPerTerm,
      defaultCreditCap,
    );
  }

  if (carry.some(Boolean)) {
    const placedAt = new Map<string, number>();
    terms.forEach((term, index) => {
      for (const code of term.slots) {
        if (code && !placedAt.has(code)) placedAt.set(code, index);
      }
    });

    const stillLeft: (string | null)[] = [];
    for (const code of carry) {
      if (!code) continue;
      const intendedStudyYear = intendedYearOfCode.get(code) ?? 1;
      const minAcademicYear =
        studyToAcademicYear.get(intendedStudyYear) ?? intendedStudyYear;
      const termIndices = terms
        .map((_, idx) => idx)
        .sort((a, b) => {
          const aOk = terms[a].year >= minAcademicYear ? 0 : 1;
          const bOk = terms[b].year >= minAcademicYear ? 0 : 1;
          if (aOk !== bOk) return aOk - bOk;
          const aCaveat = futureOfferingCaveat(
            code,
            terms[a].season,
            termCalendarYear(startYear, terms[a].year, terms[a].season),
            offeringsMap,
            customs,
            context,
          )
            ? 1
            : 0;
          const bCaveat = futureOfferingCaveat(
            code,
            terms[b].season,
            termCalendarYear(startYear, terms[b].year, terms[b].season),
            offeringsMap,
            customs,
            context,
          )
            ? 1
            : 0;
          if (aCaveat !== bCaveat) return aCaveat - bCaveat;
          return a - b;
        });

      let done = false;
      for (const index of termIndices) {
        if (done) break;
        const term = terms[index];
        if (term.season === "Summer") continue;
        const calYear = termCalendarYear(startYear, term.year, term.season);
        if (
          !offeredIn(code, term.season, offeringsMap, customs, {
            calendarYear: calYear,
            context,
          })
        ) {
          continue;
        }
        const slot =
          term.slots.length < defaultSlotsPerTerm
            ? term.slots.length
            : term.slots.indexOf(null);
        if (slot === -1) continue;
        const currentCredits = termCredits(term, catalogMap, customs);
        const courseCredits = creditsOf(code, catalogMap, customs);
        if (currentCredits > 0 && currentCredits + courseCredits > defaultCreditCap) {
          continue;
        }
        const deps = strictPrereqDepsOf(code, catalogMap);
        if (
          !deps.every(
            (d) => !placedAt.has(d) || (placedAt.get(d) ?? 0) < index,
          )
        ) {
          continue;
        }
        if (slot === term.slots.length) term.slots.push(code);
        else term.slots[slot] = code;
        if (!placedAt.has(code)) placedAt.set(code, index);
        done = true;
      }
      if (!done) stillLeft.push(code);
    }
    carry = stillLeft;
  }

  for (const code of carry) {
    if (!code) continue;
    unscheduled.push({
      code,
      reason: `could not be fitted into a 4-year, ${defaultSlotsPerTerm}-course-per-term grid`,
    });
  }

  for (const term of terms) {
    term.slots = normalizeTermSlots(term.slots);
  }

  return { terms, unscheduled };
}

const LIBERAL_STUDIES_RE = /liberal\s*studies/i;

export function normalizeElectiveMatch(
  match: ElectiveMatch | null | undefined,
  text?: string | null,
): ElectiveMatch | null | undefined {
  if (!match && !text) return match;
  const isLiberal =
    LIBERAL_STUDIES_RE.test(match?.label ?? "") ||
    LIBERAL_STUDIES_RE.test(text ?? "");
  if (!isLiberal) return match;
  const label =
    match?.label && LIBERAL_STUDIES_RE.test(match.label)
      ? match.label
      : "Liberal Studies";
  return {
    ...match,
    label,
    subjects: ["LBAT"],
    exclude_subjects: [],
    faculties: [],
    exclude_faculties: [],
  };
}

export function matchesBucket(
  course: CatalogCourse | CustomCourse | null | undefined,
  rawMatch: ElectiveMatch | null | undefined,
): boolean {
  const match = normalizeElectiveMatch(rawMatch);
  if (!course || !match) return true;
  if ((course.credit_hours || 0) <= 0) return false;
  if (
    course.subject === "SCCO" &&
    (match.faculties ?? []).includes("Faculty of Science")
  ) {
    return false;
  }
  if (
    (match.subjects ?? []).length > 0 &&
    !(match.subjects ?? []).includes(course.subject ?? "")
  ) {
    return false;
  }
  if ((match.exclude_subjects ?? []).includes(course.subject ?? "")) {
    return false;
  }
  const faculty =
    course.code === "SUST 1001U" ? "Faculty of Science" : (course.faculty ?? null);
  if (
    (match.faculties ?? []).length > 0 &&
    (!faculty || !(match.faculties ?? []).includes(faculty))
  ) {
    return false;
  }
  if (faculty && (match.exclude_faculties ?? []).includes(faculty)) {
    return false;
  }
  const level = course.level || 0;
  if (match.min_level && level < match.min_level) return false;
  if (match.max_level && level > match.max_level) return false;
  return true;
}

export function buildModel(program: DegreeProgramDetail): RequirementModel {
  const required = new Map<string, { code: string }>();
  const chooseGroups: ChooseGroup[] = [];
  const buckets = new Map<string, ElectiveBucket>();
  const breadth = new Map<string, ElectiveBucket>();
  const seenChoose = new Set<string>();

  const addBucket = (
    store: Map<string, ElectiveBucket>,
    item: Extract<ProgramItemNode, { type: "elective" }>,
  ) => {
    const match = normalizeElectiveMatch(item.match ?? {}, item.text) ?? {};
    const key = JSON.stringify([
      match.subjects,
      match.exclude_subjects,
      match.faculties,
      match.exclude_faculties,
      match.min_level,
      match.max_level,
    ]);
    const bucket: ElectiveBucket = store.get(key) ?? {
      key,
      label: match.label || "Elective",
      match,
      credits: 0,
      sources: [],
      subs: [],
    };
    bucket.credits += item.credit_hours || 0;
    if (item.text) bucket.sources.push(item.text);
    for (const sub of item.sub_requirements ?? []) {
      const subMatch = normalizeElectiveMatch(sub.match, sub.text) ?? sub.match;
      const skey = JSON.stringify([
        subMatch.subjects,
        subMatch.exclude_subjects,
        subMatch.faculties,
        subMatch.exclude_faculties,
        subMatch.min_level,
        subMatch.max_level,
      ]);
      if (!bucket.subs.some((s) => s.key === skey)) {
        bucket.subs.push({
          key: skey,
          label: subMatch.label || sub.text || "Sub-requirement",
          credits: sub.credits,
          match: subMatch,
        });
      }
    }
    store.set(key, bucket);
  };

  for (const section of program.sections) {
    if (section.role === "info" || section.is_alternative_track) continue;
    for (const group of section.groups ?? []) {
      if (group.kind === "pool") {
        for (const item of group.items) {
          if (item.type === "elective") addBucket(breadth, item);
        }
        continue;
      }
      if (group.kind === "choose") {
        const electiveItem = group.items.find(
          (item): item is Extract<ProgramItemNode, { type: "elective" }> =>
            item.type === "elective",
        );
        const key = `${group.required || 1}:${group.items.map(firstCode).join("|")}:${electiveItem?.text ?? ""}`;
        if (seenChoose.has(key)) continue;
        const options = group.items.flatMap((item) => nodeCodes(item));
        if (!options.length && !electiveItem) continue;
        seenChoose.add(key);
        chooseGroups.push({
          id: group.group_id,
          required: group.required || 1,
          options,
          label: group.label || `Choose ${group.required || 1}`,
          elective: electiveItem
            ? {
                credits: electiveItem.credit_hours || 3,
                match: electiveItem.match ?? {},
                label:
                  electiveItem.match?.subjects?.includes("CSCI") &&
                  electiveItem.match?.min_level === 3000
                    ? "Senior CS elective (3000/4000-level)"
                    : electiveItem.match?.label ||
                      electiveItem.text ||
                      "Elective",
              }
            : null,
        });
        continue;
      }
      for (const item of group.items) {
        if (item.type === "elective") {
          addBucket(buckets, item);
          continue;
        }
        const shape = requirementShape(item);
        if (shape.kind === "required") {
          if (shape.code) required.set(shape.code, { code: shape.code });
          for (const code of shape.codes ?? []) required.set(code, { code });
        } else if (shape.kind === "choose") {
          const key = `any:${shape.takes}:${shape.options.join("|")}`;
          if (seenChoose.has(key)) continue;
          seenChoose.add(key);
          chooseGroups.push({
            id: `${group.group_id || "any"}_${chooseGroups.length}`,
            required: shape.takes,
            options: shape.options,
            label: shape.label,
          });
        }
      }
    }
  }

  const breadthList = [...breadth.values()].sort((a, b) => b.credits - a.credits);
  const bucketList = [...buckets.values()]
    .filter((b) => {
      if (breadthList.length === 0) return true;
      const m = b.match ?? {};
      const isGenericAny =
        !m.subjects?.length &&
        !m.exclude_subjects?.length &&
        !m.faculties?.length &&
        !m.exclude_faculties?.length &&
        !m.min_level &&
        !m.max_level;
      return !isGenericAny;
    })
    .sort((a, b) => b.credits - a.credits);

  return {
    required: [...required.values()],
    chooseGroups,
    buckets: bucketList,
    breadth: breadthList,
  };
}

export function evaluatePlanRequirements(
  placed: Set<string>,
  model: RequirementModel,
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
  equivMap?: Map<string, Set<string>>,
): {
  freeCodes: string[];
  chooseHits: Map<string, number>;
} {
  const consumed = expandWithEquivalents(
    new Set(model.required.map((r) => r.code)),
    equivMap,
  );
  const chooseHits = new Map<string, number>();

  const consumeCode = (code: string) => {
    consumed.add(code);
    const peers = equivMap?.get(code);
    if (peers) {
      for (const peer of peers) consumed.add(peer);
    }
  };

  // First pass: satisfy chooseGroups using their explicit course options
  for (const group of model.chooseGroups) {
    let hits = 0;
    for (const opt of group.options) {
      if (hits >= group.required) break;
      const matched = findEquivalentInSet(opt, placed, equivMap);
      if (matched && !consumed.has(matched)) {
        consumeCode(matched);
        hits += 1;
      }
    }
    chooseHits.set(group.id, hits);
  }

  // Second pass: for chooseGroups with an elective fallback (e.g. "CSCI 4410U or Senior CS elective")
  for (const group of model.chooseGroups) {
    if (!group.elective) continue;
    let hits = chooseHits.get(group.id) ?? 0;
    if (hits >= group.required) continue;
    for (const code of placed) {
      if (hits >= group.required) break;
      if (consumed.has(code)) continue;
      const course = courseOf(code, catalogMap, customs);
      if (matchesBucket(course, group.elective.match)) {
        consumeCode(code);
        hits += 1;
      }
    }
    chooseHits.set(group.id, hits);
  }

  const freeCodes = [...placed].filter(
    (code) => !consumed.has(code) && creditsOf(code, catalogMap, customs) > 0,
  );
  return { freeCodes, chooseHits };
}

export function assignBreadthBuckets(
  freeCodes: string[],
  breadth: ElectiveBucket[],
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
  overrides: Record<string, string> = {},
): {
  assignedByBucket: Map<string, string[]>;
  assignedBucketOf: Map<string, string>;
} {
  const assignedByBucket = new Map<string, string[]>();
  const bucketCredits = new Map<string, number>();
  const assignedBucketOf = new Map<string, string>();
  for (const b of breadth) {
    assignedByBucket.set(b.key, []);
    bucketCredits.set(b.key, 0);
  }
  if (breadth.length === 0) {
    return { assignedByBucket, assignedBucketOf };
  }

  const bucketByKey = new Map(breadth.map((b) => [b.key, b]));
  const remaining: string[] = [];

  // 1. Apply user overrides first
  for (const code of freeCodes) {
    const targetKey = overrides[code];
    const targetBucket = targetKey ? bucketByKey.get(targetKey) : undefined;
    const course = courseOf(code, catalogMap, customs);
    if (targetBucket && matchesBucket(course, targetBucket.match)) {
      assignedByBucket.get(targetKey)!.push(code);
      bucketCredits.set(
        targetKey,
        (bucketCredits.get(targetKey) ?? 0) +
          creditsOf(code, catalogMap, customs),
      );
      assignedBucketOf.set(code, targetKey);
    } else {
      remaining.push(code);
    }
  }

  // 2. Auto-assign remaining courses: fewest eligible buckets first,
  //    then sub-requirement matches first so BUSI/COMM land in Outside Science.
  const eligibleOf = new Map<string, ElectiveBucket[]>();
  for (const code of remaining) {
    const course = courseOf(code, catalogMap, customs);
    eligibleOf.set(
      code,
      breadth.filter((b) => matchesBucket(course, b.match)),
    );
  }

  const ordered = remaining.slice().sort((a, b) => {
    const ea = eligibleOf.get(a) ?? [];
    const eb = eligibleOf.get(b) ?? [];
    if (ea.length !== eb.length) return ea.length - eb.length;
    const ca = courseOf(a, catalogMap, customs);
    const cb = courseOf(b, catalogMap, customs);
    const subA = ea.some((bk) => bk.subs.some((s) => matchesBucket(ca, s.match)))
      ? 0
      : 1;
    const subB = eb.some((bk) => bk.subs.some((s) => matchesBucket(cb, s.match)))
      ? 0
      : 1;
    if (subA !== subB) return subA - subB;
    // Place specific-subject/faculty courses before general transfer credits
    const genA = ca && "transfer" in ca && ca.transfer && !ca.subject ? 1 : 0;
    const genB = cb && "transfer" in cb && cb.transfer && !cb.subject ? 1 : 0;
    return genA - genB;
  });

  for (const code of ordered) {
    const eligible = eligibleOf.get(code) ?? [];
    if (eligible.length === 0) continue;
    const cr = creditsOf(code, catalogMap, customs);
    const course = courseOf(code, catalogMap, customs);

    // Prefer a bucket with remaining capacity (and matching sub-requirement first);
    // if all eligible buckets are already full, fall back to the broadest eligible
    // bucket (e.g. General electives) so every elective still appears in the sidebar.
    const target =
      eligible.find(
        (b) =>
          (bucketCredits.get(b.key) ?? 0) < b.credits &&
          b.subs.some((s) => matchesBucket(course, s.match)),
      ) ??
      eligible.find((b) => (bucketCredits.get(b.key) ?? 0) < b.credits) ??
      eligible.find(
        (b) =>
          !(b.match.faculties ?? []).length &&
          !(b.match.exclude_faculties ?? []).length &&
          !(b.match.subjects ?? []).length,
      ) ??
      eligible[eligible.length - 1];

    assignedByBucket.get(target.key)!.push(code);
    bucketCredits.set(target.key, (bucketCredits.get(target.key) ?? 0) + cr);
    assignedBucketOf.set(code, target.key);
  }

  return { assignedByBucket, assignedBucketOf };
}

export type DegreeCreditRules = {
  maxFirstYearCredits: number | null;
  min4000CsciCredits: number | null;
};

export function extractDegreeRules(
  program: DegreeProgramDetail,
): DegreeCreditRules {
  let maxFirstYearCredits: number | null = null;
  let min4000CsciCredits: number | null = null;

  for (const sec of program.sections) {
    const text = [sec.title, sec.description].filter(Boolean).join(" ");
    if (!text) continue;
    if (maxFirstYearCredits === null) {
      const m = text.match(
        /no\s+more\s+than\s+(\d+)\s+credit\s+hours?\s+may\s+be\s+taken\s+at\s+the\s+(?:first[- ]year|1000)[- ]level/i,
      );
      if (m) maxFirstYearCredits = Number(m[1]);
    }
    if (min4000CsciCredits === null) {
      const m = text.match(
        /at\s+least\s+(\d+)\s+credit\s+hours?\s+in\s+Computer\s+Science\s+(?:courses\s+)?at\s+the\s+4000[- ]?level/i,
      );
      if (m) min4000CsciCredits = Number(m[1]);
    }
  }

  return { maxFirstYearCredits, min4000CsciCredits };
}

export function evaluateDegreeRules(
  program: DegreeProgramDetail,
  placed: Set<string>,
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
): {
  rules: DegreeCreditRules;
  firstYearCredits: number;
  csci4000Credits: number;
} {
  const rules = extractDegreeRules(program);
  let firstYearCredits = 0;
  let csci4000Credits = 0;

  for (const code of placed) {
    const course = courseOf(code, catalogMap, customs);
    if (!course) continue;
    const cr = Number(course.credit_hours) || 0;
    if (course.level === 1000) firstYearCredits += cr;
    if (course.subject === "CSCI" && (course.level || 0) >= 4000) {
      csci4000Credits += cr;
    }
  }

  return { rules, firstYearCredits, csci4000Credits };
}

export type BucketAllocation = {
  credits: number;
  assignedCodes: string[];
};

function bucketSpecificityScore(bucket: ElectiveBucket): number {
  const m = bucket.match;
  let score = 0;
  if (m.subjects && m.subjects.length > 0) score += 40;
  if (m.faculties && m.faculties.length > 0) score += 30;
  if (m.min_level) score += 20 + m.min_level / 1000;
  if (m.max_level) score += 10;
  if (m.exclude_subjects && m.exclude_subjects.length > 0) score += 8;
  if (m.exclude_faculties && m.exclude_faculties.length > 0) score += 8;
  return score;
}

// Same as bucketSpecificityScore but treats min_level uniformly (+20) so nested
// level-bounded buckets for the same subject/faculty fill lower-level first
// (e.g. CSCI 3000+ before CSCI 4000+ when only 4000+ courses exist).
function bucketStructuralScore(bucket: ElectiveBucket): number {
  const m = bucket.match;
  let score = 0;
  if (m.subjects && m.subjects.length > 0) score += 40;
  if (m.faculties && m.faculties.length > 0) score += 30;
  if (m.min_level) score += 20;
  if (m.max_level) score += 10;
  if (m.exclude_subjects && m.exclude_subjects.length > 0) score += 8;
  if (m.exclude_faculties && m.exclude_faculties.length > 0) score += 8;
  return score;
}

/**
 * Assigns each free elective course to at most one bucket in two passes:
 * Pass 1 fills each bucket up to its required credits (preferring constrained
 * buckets first, lower `min_level` first among nested buckets, and courses that
 * match fewer later buckets so e.g. 3000-level courses free 4000-level courses
 * for `CSCI 4000+`).
 * Pass 2 routes overflow (`+extra`) courses to the most specific matching bucket
 * (e.g. an extra 4000-level CSCI course lands in `CSCI 4000+` rather than `CSCI 3000+`).
 */
export function allocateBuckets(
  buckets: ElectiveBucket[],
  freeCodes: string[],
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
): Map<string, BucketAllocation> {
  const result = new Map<string, BucketAllocation>();
  for (const b of buckets) {
    result.set(b.key, { credits: 0, assignedCodes: [] });
  }
  if (buckets.length === 0 || freeCodes.length === 0) return result;

  const uniqueCodes = [...new Set(freeCodes)];
  const pass1Indices = buckets
    .map((b, idx) => ({
      b,
      idx,
      score: bucketStructuralScore(b),
      minLevel: b.match.min_level ?? 0,
    }))
    .sort(
      (a, b) =>
        b.score - a.score || a.minLevel - b.minLevel || a.idx - b.idx,
    )
    .map((entry) => entry.idx);

  const used = new Set<string>();

  // Pass 1: satisfy each bucket up to its required credit target only.
  for (let pass = 0; pass < pass1Indices.length; pass++) {
    const bucket = buckets[pass1Indices[pass]];
    const entry = result.get(bucket.key)!;
    const laterBuckets = pass1Indices.slice(pass + 1).map((i) => buckets[i]);

    const candidates = uniqueCodes.filter(
      (code) =>
        !used.has(code) &&
        matchesBucket(courseOf(code, catalogMap, customs), bucket.match),
    );

    candidates.sort((a, b) => {
      const ca = courseOf(a, catalogMap, customs);
      const cb = courseOf(b, catalogMap, customs);
      if (bucket.subs.length > 0) {
        const subsA = bucket.subs.filter((s) => matchesBucket(ca, s.match)).length;
        const subsB = bucket.subs.filter((s) => matchesBucket(cb, s.match)).length;
        if (subsA !== subsB) return subsB - subsA;
      }
      const laterA = laterBuckets.filter((lb) =>
        matchesBucket(ca, lb.match),
      ).length;
      const laterB = laterBuckets.filter((lb) =>
        matchesBucket(cb, lb.match),
      ).length;
      if (laterA !== laterB) return laterA - laterB;

      return (ca?.level ?? 0) - (cb?.level ?? 0);
    });

    for (const code of candidates) {
      if (entry.credits >= bucket.credits) break;
      const cr = creditsOf(code, catalogMap, customs);
      if (cr <= 0) continue;
      used.add(code);
      entry.assignedCodes.push(code);
      entry.credits += cr;
    }
  }

  // Pass 2: assign remaining overflow (+extra) courses to the most specific matching bucket.
  const pass2Buckets = buckets
    .map((b, idx) => ({ b, idx, score: bucketSpecificityScore(b) }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .map((entry) => entry.b);

  for (const code of uniqueCodes) {
    if (used.has(code)) continue;
    const cr = creditsOf(code, catalogMap, customs);
    if (cr <= 0) continue;
    const course = courseOf(code, catalogMap, customs);
    const target = pass2Buckets.find((b) => matchesBucket(course, b.match));
    if (!target) continue;
    used.add(code);
    const entry = result.get(target.key)!;
    entry.assignedCodes.push(code);
    entry.credits += cr;
  }

  return result;
}

export function findBucket(
  model: RequirementModel | null,
  key: string | null,
): { label: string; credits: number; match: ElectiveMatch } | null {
  if (!model || !key) return null;
  for (const pool of [model.buckets, model.breadth]) {
    const direct = pool.find((b) => b.key === key);
    if (direct) return direct;
    for (const bucket of pool) {
      const sub = bucket.subs.find((s) => s.key === key);
      if (sub) return sub;
    }
  }
  return null;
}

export function matchingBuckets(
  course: CustomCourse | CatalogCourse,
  model: RequirementModel | null,
): string[] {
  if (!model) return [];
  const labels = new Set<string>();
  for (const pool of [model.buckets, model.breadth]) {
    for (const bucket of pool) {
      if (matchesBucket(course, bucket.match)) labels.add(bucket.label);
      for (const sub of bucket.subs) {
        if (matchesBucket(course, sub.match)) labels.add(sub.label);
      }
    }
  }
  return [...labels];
}

export function termCredits(
  term: PlannerTerm,
  catalogMap: Map<string, CatalogCourse>,
  customs: Map<string, CustomCourse>,
): number {
  return term.slots.reduce(
    (sum, code) => sum + (code ? creditsOf(code, catalogMap, customs) : 0),
    0,
  );
}

export function firstFreeSlot(terms: PlannerTerm[]): {
  termIndex: number;
  slotIndex: number;
} {
  for (let t = 0; t < terms.length; t++) {
    const empty = terms[t].slots.indexOf(null);
    if (empty >= 0) return { termIndex: t, slotIndex: empty };
    if (terms[t].slots.length < SLOTS_PER_TERM) {
      return { termIndex: t, slotIndex: terms[t].slots.length };
    }
  }
  const last = Math.max(0, terms.length - 1);
  return {
    termIndex: last,
    slotIndex: terms[last]?.slots.length ?? 0,
  };
}

export type PlannerWarning = {
  id: string;
  code?: string;
  text: string;
};

export function collectWarnings(
  terms: PlannerTerm[],
  model: RequirementModel,
  unscheduled: UnscheduledItem[],
  catalogMap: Map<string, CatalogCourse>,
  offeringsMap: Map<string, OfferingEntry>,
  customs: Map<string, CustomCourse>,
  options?: {
    startYear?: number;
    context?: OfferingContext;
    planMismatches?: Map<string, string>;
    equivMap?: Map<string, Set<string>>;
    program?: ProgramIdentity | null;
    minorProgram?: ProgramIdentity | null;
  },
): PlannerWarning[] {
  const out: PlannerWarning[] = [];
  const placed = earnedCodes(terms, customs);
  const startYear = options?.startYear ?? DEFAULT_START_YEAR;
  const context = options?.context;
  const planMismatches = options?.planMismatches;
  const equivMap = options?.equivMap;
  const program = options?.program;
  const minorProgram = options?.minorProgram;
  const creditCap = creditCapForProgram(program);

  terms.forEach((term, termIndex) => {
    const calYear = termCalendarYear(startYear, term.year, term.season);
    const credits = termCredits(term, catalogMap, customs);
    if (credits > creditCap) {
      out.push({
        id: `cap-${termIndex}`,
        text: `${term.season} ${calYear} has ${credits} credits (over ${creditCap}).`,
      });
    }

    term.slots.forEach((code, slotIdx) => {
      if (!code) return;
      const mismatchReason = planMismatches?.get(code);
      if (mismatchReason) {
        out.push({
          id: `mismatch-${termIndex}-${slotIdx}`,
          code,
          text: `${code}: ${mismatchReason}.`,
        });
      }
      const shouldCheckOfferings =
        term.season !== "Summer" ||
        Boolean(context?.knownTermKeys.has(termKey("Summer", calYear)));
      if (shouldCheckOfferings) {
        if (!isOffered(code, offeringsMap, customs)) {
          out.push({
            id: `not-offered-${termIndex}-${slotIdx}`,
            code,
            text: `${code} has no recorded offerings in the course database.`,
          });
          return;
        }
        if (
          !offeredIn(code, term.season, offeringsMap, customs, {
            calendarYear: calYear,
            context,
          })
        ) {
          out.push({
            id: `wrong-season-${termIndex}-${slotIdx}`,
            code,
            text: `${code} isn't offered in ${term.season} ${calYear}.`,
          });
          return;
        }
      }

      const flag = prereqFlag(
        code,
        termIndex,
        terms,
        catalogMap,
        offeringsMap,
        customs,
        { startYear, context, equivMap, program, minorProgram },
      );
      if (flag?.kind === "prereq") {
        out.push({
          id: `prereq-${termIndex}-${slotIdx}`,
          code,
          text: `${code} in Year ${term.year} ${term.season}: ${flag.title}.`,
        });
      }
    });
  });

  unscheduled.forEach((item, idx) => {
    out.push({
      id: `unsched-${idx}-${item.code}`,
      code: item.code,
      text: `${item.code} is in the degree map but ${item.reason} — pick an alternative.`,
    });
  });

  const missing = model.required.filter(
    (r) => !findEquivalentInSet(r.code, placed, equivMap),
  );
  if (missing.length > 0) {
    out.push({
      id: "missing-required",
      text: `${missing.length} required course${missing.length > 1 ? "s" : ""} not scheduled yet.`,
    });
  }

  return out;
}

/**
 * Curated list of popular, accessible electives at Ontario Tech (no heavy
 * prerequisite chains, widely used for breadth and general electives).
 */
export const RECOMMENDED_EASY_ELECTIVE_CODES: ReadonlySet<string> = new Set([
  "PSYC 1000U",
  "SOCI 1000U",
  "COMM 1050U",
  "COMM 1100U",
  "COMM 1320U",
  "BUSI 1600U",
  "BUSI 1700U",
  "BUSI 2000U",
  "BUSI 2311U",
  "CRMN 1000U",
  "ENVS 1000U",
  "SSCI 1910U",
  "POSC 1000U",
  "LGLS 1000U",
  "INDG 1000U",
  "ALSU 1101U",
  "ECON 2010U",
  "ECON 2020U",
]);

export type CourseRecommendationKind =
  | "required"
  | "choose"
  | "pool"
  | "bucket"
  | "easy";

export type CourseRecommendation = {
  /** Lower tier = higher priority in the picker list. */
  tier: number;
  /** Secondary tie-breaker within the same tier (lower = higher priority). */
  subRank: number;
  /** Short pill label explaining why the course is recommended. */
  label: string;
  /** Category for badge styling. */
  kind: CourseRecommendationKind;
  /** True when the course should be highlighted in the Recommended section. */
  featured: boolean;
  /** Optional grouping key used to keep featured recommendations balanced. */
  groupKey?: string;
  /** For "choose" ("One of") courses, identifies which choice group they belong to. */
  chooseGroupId?: string;
  /** Stable index of the choice group for color/order grouping. */
  chooseGroupIndex?: number;
};

export type ProgramCourseHints = {
  courseYear: Map<string, number>;
  poolCourses: Map<string, { label: string }>;
  yearElectiveMatches: Map<number, ElectiveMatch[]>;
};

function isGenericAnyMatch(match: ElectiveMatch | null | undefined): boolean {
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

function cleanPoolSectionLabel(rawTitle: string | null | undefined): string {
  const cleaned = (rawTitle ?? "")
    .replace(/^[\s+*•–—-]+/, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/[:\s]+$/, "")
    .trim();
  if (!cleaned) return "Recommended elective";
  if (/^electives?$/i.test(cleaned)) return "Recommended elective";
  return cleaned.replace(/\belectives$/i, "elective");
}

function collectCodesFromNode(
  node: ProgramItemNode,
  out: string[] = [],
): string[] {
  if (node.type === "course" || node.type === "course_set") {
    for (const c of node.courses ?? []) {
      if (c.code) out.push(c.code);
    }
  } else if (node.type === "any_of") {
    for (const opt of node.options ?? []) {
      collectCodesFromNode(opt, out);
    }
  }
  return out;
}

export function extractProgramCourseHints(
  program: DegreeProgramDetail | null | undefined,
  catalogMap: Map<string, CatalogCourse>,
): ProgramCourseHints {
  const courseYear = new Map<string, number>();
  const poolCourses = new Map<string, { label: string }>();
  const yearElectiveMatches = new Map<number, ElectiveMatch[]>();

  if (!program) {
    return { courseYear, poolCourses, yearElectiveMatches };
  }

  for (const section of program.sections) {
    if (section.role === "info" || section.is_alternative_track) continue;
    const titleText = section.title_clean || section.title || "";
    const range = parseSectionYearRange(titleText);

    for (const group of section.groups ?? []) {
      const isPool =
        section.role === "elective_pool" || group.kind === "pool";

      if (isPool) {
        const label = cleanPoolSectionLabel(titleText || group.label);
        for (const item of group.items ?? []) {
          if (item.type === "elective") continue;
          for (const code of collectCodesFromNode(item)) {
            if (!poolCourses.has(code)) {
              poolCourses.set(code, { label });
            }
          }
        }
        continue;
      }

      if (!range) continue;

      for (const item of group.items ?? []) {
        if (item.type === "elective") {
          const norm = normalizeElectiveMatch(item.match ?? {}, item.text);
          if (norm && !isGenericAnyMatch(norm)) {
            for (let y = range.startYear; y <= range.endYear; y++) {
              const list = yearElectiveMatches.get(y) ?? [];
              list.push(norm);
              yearElectiveMatches.set(y, list);
            }
          }
          continue;
        }
        for (const code of collectCodesFromNode(item)) {
          if (!courseYear.has(code)) {
            courseYear.set(
              code,
              resolveCourseYearForSection(code, range, catalogMap),
            );
          }
        }
      }
    }
  }

  return { courseYear, poolCourses, yearElectiveMatches };
}

function inferCourseYear(
  code: string,
  courseYear: Map<string, number>,
  catalogMap: Map<string, CatalogCourse>,
): number {
  const mapped = courseYear.get(code);
  if (mapped !== undefined) return mapped;
  const level = catalogMap.get(code)?.level;
  if (typeof level === "number" && level >= 1000) {
    return Math.max(1, Math.min(4, Math.trunc(level / 1000)));
  }
  const m = code.match(/\b[A-Z]{2,6}\s*([1-9])\d{3}/i);
  if (m) return Math.max(1, Math.min(4, Number(m[1])));
  return 1;
}

export function createCourseRecommender(params: {
  program?: DegreeProgramDetail | null;
  model: RequirementModel | null;
  terms: PlannerTerm[];
  selectedTermIndex: number;
  catalogMap: Map<string, CatalogCourse>;
  customs: Map<string, CustomCourse>;
  equivMap?: Map<string, Set<string>>;
  activeBucket?: { label: string; credits: number; match: ElectiveMatch } | null;
}): {
  studyYear: number;
  targetLevel: number;
  recommend: (course: CatalogCourse) => CourseRecommendation | null;
} {
  const {
    program,
    model,
    terms,
    selectedTermIndex,
    catalogMap,
    customs,
    equivMap,
    activeBucket,
  } = params;

  const term = terms[selectedTermIndex] ?? terms[0];
  const distinctYears = [...new Set(terms.map((t) => t.year))].sort(
    (a, b) => a - b,
  );
  const studyYearIdx = term ? distinctYears.indexOf(term.year) : -1;
  const studyYear =
    studyYearIdx >= 0
      ? Math.min(4, studyYearIdx + 1)
      : Math.max(1, Math.min(4, term?.year ?? 1));
  const isSummer = Boolean(term?.summer) || term?.season === "Summer";
  const nextStudyYear = isSummer ? Math.min(4, studyYear + 1) : studyYear;
  const targetLevel = studyYear * 1000;
  const nextTargetLevel = nextStudyYear * 1000;

  if (!model) {
    return {
      studyYear,
      targetLevel,
      recommend: () => null,
    };
  }

  const placed = earnedCodes(terms, customs);
  const hints = extractProgramCourseHints(program, catalogMap);
  const degreeRulesEval = program
    ? evaluateDegreeRules(program, placed, catalogMap, customs)
    : null;
  const max1000Credits = degreeRulesEval?.rules.maxFirstYearCredits ?? null;
  const used1000Credits = degreeRulesEval?.firstYearCredits ?? 0;
  const canTakeMore1000Level = (course: CatalogCourse) =>
    course.level !== 1000 ||
    max1000Credits === null ||
    used1000Credits + (Number(course.credit_hours) || 3) <= max1000Credits;

  const planSubjects = new Set<string>();
  for (const r of model.required) {
    const subj = r.code.split(/\s+/)[0];
    if (subj) planSubjects.add(subj);
  }
  for (const g of model.chooseGroups) {
    for (const opt of g.options) {
      const subj = opt.split(/\s+/)[0];
      if (subj) planSubjects.add(subj);
    }
  }

  const { freeCodes, chooseHits } = evaluatePlanRequirements(
    placed,
    model,
    catalogMap,
    customs,
    equivMap,
  );
  const bucketAllocations = allocateBuckets(
    model.buckets,
    freeCodes,
    catalogMap,
    customs,
  );
  const { assignedByBucket } = assignBreadthBuckets(
    freeCodes,
    model.breadth,
    catalogMap,
    customs,
  );

  // 1. Unplaced required courses
  const unplacedRequired = new Map<string, number>();
  for (const req of model.required) {
    if (findEquivalentInSet(req.code, placed, equivMap)) continue;
    const intendedYear = inferCourseYear(req.code, hints.courseYear, catalogMap);
    unplacedRequired.set(req.code, intendedYear);
    for (const peer of equivMap?.get(req.code) ?? []) {
      if (!unplacedRequired.has(peer)) {
        unplacedRequired.set(peer, intendedYear);
      }
    }
  }

  // 2. Unsatisfied choose groups ("One of: 0/1", "Two of: 0/2", etc.)
  const formatChoosePrefix = (required: number): string => {
    if (required === 1) return "One of";
    if (required === 2) return "Two of";
    if (required === 3) return "Three of";
    if (required === 4) return "Four of";
    return `Choose ${required}`;
  };

  const unsatisfiedChoose = new Map<
    string,
    { intendedYear: number; groupIndex: number; groupId: string; required: number }
  >();
  const unsatisfiedChooseElectives: Array<{
    label: string;
    match: ElectiveMatch;
  }> = [];

  model.chooseGroups.forEach((group, groupIndex) => {
    const hits = chooseHits.get(group.id) ?? 0;
    if (hits >= group.required) return;
    for (const opt of group.options) {
      if (findEquivalentInSet(opt, placed, equivMap)) continue;
      const intendedYear = inferCourseYear(opt, hints.courseYear, catalogMap);
      const entry = {
        intendedYear,
        groupIndex,
        groupId: group.id,
        required: group.required,
      };
      if (!unsatisfiedChoose.has(opt)) {
        unsatisfiedChoose.set(opt, entry);
      }
      for (const peer of equivMap?.get(opt) ?? []) {
        if (!unsatisfiedChoose.has(peer)) {
          unsatisfiedChoose.set(peer, entry);
        }
      }
    }
    if (group.elective) {
      unsatisfiedChooseElectives.push({
        label: group.elective.label,
        match: group.elective.match,
      });
    }
  });

  // 3. Unsatisfied sub-requirements & elective buckets
  const unsatisfiedSubs: Array<{
    key: string;
    label: string;
    match: ElectiveMatch;
  }> = [];
  const seenSubKeys = new Set<string>();

  const unsatisfiedSpecificBuckets: Array<{
    key: string;
    label: string;
    match: ElectiveMatch;
    specificity: number;
  }> = [];
  const allSpecificBuckets: Array<{
    key: string;
    label: string;
    match: ElectiveMatch;
    specificity: number;
  }> = [];
  const seenBucketKeys = new Set<string>();
  const seenAllBucketKeys = new Set<string>();
  let hasUnsatisfiedAnyElective = false;

  const inspectBucket = (
    bucket: ElectiveBucket,
    assignedCodes: string[],
    earnedCredits: number,
  ) => {
    if (!isGenericAnyMatch(bucket.match) && !seenAllBucketKeys.has(bucket.key)) {
      seenAllBucketKeys.add(bucket.key);
      allSpecificBuckets.push({
        key: bucket.key,
        label: bucket.label,
        match: bucket.match,
        specificity: bucketSpecificityScore(bucket),
      });
    }
    for (const sub of bucket.subs) {
      let subCredits = 0;
      for (const code of assignedCodes) {
        const c = courseOf(code, catalogMap, customs);
        if (matchesBucket(c, sub.match)) {
          subCredits += creditsOf(code, catalogMap, customs);
        }
      }
      if (subCredits < sub.credits && !seenSubKeys.has(sub.key)) {
        seenSubKeys.add(sub.key);
        unsatisfiedSubs.push({
          key: sub.key,
          label: sub.label,
          match: sub.match,
        });
      }
    }
    if (earnedCredits < bucket.credits) {
      if (isGenericAnyMatch(bucket.match)) {
        hasUnsatisfiedAnyElective = true;
      } else if (!seenBucketKeys.has(bucket.key)) {
        seenBucketKeys.add(bucket.key);
        unsatisfiedSpecificBuckets.push({
          key: bucket.key,
          label: bucket.label,
          match: bucket.match,
          specificity: bucketSpecificityScore(bucket),
        });
      }
    }
  };

  for (const bucket of model.buckets) {
    const alloc = bucketAllocations.get(bucket.key);
    inspectBucket(bucket, alloc?.assignedCodes ?? [], alloc?.credits ?? 0);
  }
  for (const bucket of model.breadth) {
    const assigned = assignedByBucket.get(bucket.key) ?? [];
    const earned = assigned.reduce(
      (sum, code) => sum + creditsOf(code, catalogMap, customs),
      0,
    );
    inspectBucket(bucket, assigned, earned);
  }

  unsatisfiedSpecificBuckets.sort((a, b) => b.specificity - a.specificity);
  allSpecificBuckets.sort((a, b) => b.specificity - a.specificity);

  const rawYearMatches = [
    ...(hints.yearElectiveMatches.get(studyYear) ?? []),
    ...(isSummer && nextStudyYear !== studyYear
      ? (hints.yearElectiveMatches.get(nextStudyYear) ?? [])
      : []),
  ];
  const yearSpecificMatches = rawYearMatches
    .filter((m) => {
      const hasMatchingBucket = unsatisfiedSpecificBuckets.some(
        (b) => JSON.stringify(b.match) === JSON.stringify(m),
      );
      const hasMatchingChoose = unsatisfiedChooseElectives.some(
        (c) => JSON.stringify(c.match) === JSON.stringify(m),
      );
      return hasMatchingBucket || hasMatchingChoose;
    })
    .sort((a, b) => (b.min_level ?? 0) - (a.min_level ?? 0));

  const needsAnyElective =
    hasUnsatisfiedAnyElective ||
    unsatisfiedSpecificBuckets.length > 0 ||
    unsatisfiedSubs.length > 0 ||
    unsatisfiedChooseElectives.length > 0;

  const recommend = (course: CatalogCourse): CourseRecommendation | null => {
    if (findEquivalentInSet(course.code, placed, equivMap)) return null;

    const courseLevel = course.level || 0;
    const levelGap = isSummer
      ? Math.min(
          Math.abs(courseLevel - targetLevel),
          Math.abs(courseLevel - nextTargetLevel),
        )
      : Math.abs(courseLevel - targetLevel);
    const isExactYearLevel = courseLevel === targetLevel;
    const isSummerNextLevel =
      isSummer && nextTargetLevel !== targetLevel && courseLevel === nextTargetLevel;
    const isTargetLevel = isExactYearLevel || isSummerNextLevel;
    const is1000EligibleElective =
      courseLevel === 1000 && canTakeMore1000Level(course);
    const is1000OverCap = courseLevel === 1000 && !canTakeMore1000Level(course);
    const isElectiveFeaturedLevel =
      !is1000OverCap && (isTargetLevel || is1000EligibleElective);
    const isEasy = RECOMMENDED_EASY_ELECTIVE_CODES.has(course.code);
    const poolInfo = hints.poolCourses.get(course.code);

    // When filtering by a specific requirement bucket from the sidebar
    if (activeBucket) {
      if (poolInfo) {
        return {
          tier: isTargetLevel ? 10 : is1000EligibleElective ? 15 : 22,
          subRank: levelGap,
          label: poolInfo.label,
          kind: "pool",
          featured: !is1000OverCap,
          groupKey: `pool:${poolInfo.label}`,
        };
      }
      const matchedSub = unsatisfiedSubs.find((s) =>
        matchesBucket(course, s.match),
      );
      if (matchedSub) {
        return {
          tier: isTargetLevel ? 25 : is1000EligibleElective ? 28 : 35,
          subRank: levelGap,
          label: `${matchedSub.label} elective`,
          kind: "bucket",
          featured: isElectiveFeaturedLevel,
          groupKey: `sub:${matchedSub.key}`,
        };
      }
      if (isEasy && !is1000OverCap) {
        return {
          tier: isTargetLevel ? 30 : is1000EligibleElective ? 34 : 42,
          subRank: levelGap,
          label: "Easy elective",
          kind: "easy",
          featured: true,
          groupKey: "easy",
        };
      }
      return null;
    }

    // 1. Unplaced required course
    const reqYear = unplacedRequired.get(course.code);
    if (reqYear !== undefined) {
      if (reqYear === studyYear) {
        return {
          tier: 10,
          subRank: 0,
          label: `Required · Year ${reqYear}`,
          kind: "required",
          featured: true,
          groupKey: "plan",
        };
      }
      if (isSummer && reqYear === nextStudyYear) {
        return {
          tier: 14,
          subRank: 0,
          label: `Required · Year ${reqYear}`,
          kind: "required",
          featured: true,
          groupKey: "plan",
        };
      }
      if (reqYear < studyYear) {
        return {
          tier: 25,
          subRank: reqYear,
          label: `Required · Year ${reqYear}`,
          kind: "required",
          featured: true,
          groupKey: "plan",
        };
      }
      if (reqYear <= studyYear + 1 || (courseLevel > 0 && courseLevel <= targetLevel)) {
        return {
          tier: 27,
          subRank: reqYear,
          label: `Required · Year ${reqYear}`,
          kind: "required",
          featured: true,
          groupKey: "plan",
        };
      }
      return {
        tier: 65,
        subRank: reqYear,
        label: `Required · Year ${reqYear}`,
        kind: "required",
        featured: false,
      };
    }

    // 2. Unsatisfied "One of / Choose" course
    const chooseInfo = unsatisfiedChoose.get(course.code);
    if (chooseInfo) {
      const chooseLabel = `${formatChoosePrefix(chooseInfo.required)} · Year ${chooseInfo.intendedYear}`;
      if (chooseInfo.intendedYear === studyYear) {
        return {
          tier: 20,
          subRank: chooseInfo.groupIndex,
          label: chooseLabel,
          kind: "choose",
          featured: true,
          groupKey: "plan",
          chooseGroupId: chooseInfo.groupId,
          chooseGroupIndex: chooseInfo.groupIndex,
        };
      }
      if (isSummer && chooseInfo.intendedYear === nextStudyYear) {
        return {
          tier: 22,
          subRank: chooseInfo.groupIndex,
          label: chooseLabel,
          kind: "choose",
          featured: true,
          groupKey: "plan",
          chooseGroupId: chooseInfo.groupId,
          chooseGroupIndex: chooseInfo.groupIndex,
        };
      }
      if (chooseInfo.intendedYear < studyYear) {
        return {
          tier: 28,
          subRank: chooseInfo.intendedYear * 100 + chooseInfo.groupIndex,
          label: chooseLabel,
          kind: "choose",
          featured: true,
          groupKey: "plan",
          chooseGroupId: chooseInfo.groupId,
          chooseGroupIndex: chooseInfo.groupIndex,
        };
      }
      if (
        chooseInfo.intendedYear <= studyYear + 1 ||
        (courseLevel > 0 && courseLevel <= targetLevel)
      ) {
        return {
          tier: 29,
          subRank: chooseInfo.intendedYear * 100 + chooseInfo.groupIndex,
          label: chooseLabel,
          kind: "choose",
          featured: true,
          groupKey: "plan",
          chooseGroupId: chooseInfo.groupId,
          chooseGroupIndex: chooseInfo.groupIndex,
        };
      }
      return {
        tier: 68,
        subRank: chooseInfo.intendedYear * 100 + chooseInfo.groupIndex,
        label: chooseLabel,
        kind: "choose",
        featured: false,
        chooseGroupId: chooseInfo.groupId,
        chooseGroupIndex: chooseInfo.groupIndex,
      };
    }

    // 3. Program-recommended pool course (e.g. ++Business electives, +++Communication electives)
    const matchedSub = unsatisfiedSubs.find((s) =>
      matchesBucket(course, s.match),
    );
    const matchedBucket = unsatisfiedSpecificBuckets.find((b) =>
      matchesBucket(course, b.match),
    );
    const anyMatchedSpecificBucket =
      matchedBucket ??
      allSpecificBuckets.find((b) => matchesBucket(course, b.match));

    if (poolInfo) {
      if (matchedSub) {
        if (isElectiveFeaturedLevel) {
          return {
            tier: isTargetLevel ? 30 : 32,
            subRank: isExactYearLevel ? 0 : 1,
            label: poolInfo.label,
            kind: "pool",
            featured: true,
            groupKey: `pool:${poolInfo.label}`,
          };
        }
        if (!is1000OverCap && levelGap <= 1000) {
          return {
            tier: 38,
            subRank: levelGap,
            label: poolInfo.label,
            kind: "pool",
            featured: true,
            groupKey: `pool:${poolInfo.label}`,
          };
        }
        return {
          tier: 52,
          subRank: levelGap,
          label: poolInfo.label,
          kind: "pool",
          featured: false,
        };
      }
      if (matchedBucket || hasUnsatisfiedAnyElective) {
        if (isElectiveFeaturedLevel) {
          return {
            tier: isTargetLevel ? 36 : 38,
            subRank: isExactYearLevel ? 0 : 1,
            label: poolInfo.label,
            kind: "pool",
            featured: true,
            groupKey: `pool:${poolInfo.label}`,
          };
        }
        return {
          tier: 50,
          subRank: levelGap,
          label: poolInfo.label,
          kind: "pool",
          featured: false,
        };
      }
    }

    // 4. Year-specific elective match (e.g. Year 3 CSCI 3000+, Year 4 CSCI 4000+)
    if (isTargetLevel && !is1000OverCap && yearSpecificMatches.length > 0) {
      const yearMatch = yearSpecificMatches.find((m) =>
        matchesBucket(course, m),
      );
      if (yearMatch) {
        return {
          tier: 34,
          subRank: isExactYearLevel ? 0 : 1,
          label: yearMatch.label || "Program elective",
          kind: "bucket",
          featured: true,
          groupKey: `year-elective:${yearMatch.label || "program"}`,
        };
      }
    }

    // 5. Unsatisfied sub-requirement match (non-pool)
    if (matchedSub) {
      if (isElectiveFeaturedLevel) {
        return {
          tier: isTargetLevel ? 40 : 42,
          subRank: isEasy ? 0 : 1,
          label: `${matchedSub.label} elective`,
          kind: "bucket",
          featured: true,
          groupKey: `sub:${matchedSub.key}`,
        };
      }
      return {
        tier: 54,
        subRank: levelGap,
        label: `${matchedSub.label} elective`,
        kind: "bucket",
        featured: false,
      };
    }

    // 6. Unsatisfied specific elective bucket (e.g. Non-CSCI Science, outside Science)
    if (matchedBucket) {
      const isPlanSubject = planSubjects.has(course.subject);
      const specPenalty = (100 - Math.min(99, matchedBucket.specificity)) * 10;
      const affinityBonus = isEasy ? 0 : isPlanSubject ? 2 : 5;
      if (isElectiveFeaturedLevel) {
        return {
          tier: isTargetLevel ? 45 : 47,
          subRank: specPenalty + affinityBonus,
          label: isEasy
            ? `${matchedBucket.label} · Easy`
            : matchedBucket.label,
          kind: isEasy ? "easy" : "bucket",
          featured: true,
          groupKey: `bucket:${matchedBucket.key}`,
        };
      }
      return {
        tier: 56,
        subRank: specPenalty + affinityBonus,
        label:
          isEasy && !is1000OverCap
            ? `${matchedBucket.label} · Easy`
            : matchedBucket.label,
        kind: isEasy && !is1000OverCap ? "easy" : "bucket",
        featured: false,
      };
    }

    // 7. Curated easy elective when electives are still needed
    if (isEasy && needsAnyElective && !is1000OverCap) {
      const eligibleForBucket =
        hasUnsatisfiedAnyElective ||
        Boolean(matchedBucket) ||
        Boolean(matchedSub);
      if (eligibleForBucket) {
        return {
          tier: courseLevel <= Math.max(targetLevel, nextTargetLevel) ? 55 : 60,
          subRank: levelGap,
          label: "Easy elective",
          kind: "easy",
          featured: courseLevel <= Math.max(targetLevel, nextTargetLevel),
          groupKey: "easy",
        };
      }
    }

    // 8. Even if a specific bucket is already satisfied, still label courses
    //    that belong to it (e.g. Non-CSCI Science) so search results stay clear.
    if (anyMatchedSpecificBucket) {
      return {
        tier: 72,
        subRank: 100 - Math.min(99, anyMatchedSpecificBucket.specificity),
        label: anyMatchedSpecificBucket.label,
        kind: "bucket",
        featured: false,
      };
    }

    return null;
  };

  return { studyYear, targetLevel, recommend };
}
