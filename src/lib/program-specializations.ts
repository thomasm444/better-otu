import {
  expandWithEquivalents,
  findEquivalentInSet,
} from "@/lib/degree-planner";
import type {
  ChooseGroup,
  ProgramSummary,
  RequirementModel,
} from "@/lib/degree-types";

export interface ParsedSpecializationName {
  baseName: string;
  specName: string;
}

export interface SpecializationDelta {
  addedRequired: { code: string }[];
  removedRequired: { code: string }[];
  addedChooseGroups: ChooseGroup[];
  specCourseSet: Set<string>;
}

/** Normalize program names for matching base degrees and specializations across dashes/spaces. */
export function normalizeProgramBaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\u2013\u2014-]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse `<Base Name> – <Spec Name> specialization` (supports en-dash, em-dash, or hyphen). */
export function parseSpecializationName(
  name: string,
): ParsedSpecializationName | null {
  const match = name.match(
    /^(.+?)\s+[–—-]\s+(.+?)(?:\s+specialization)?$/i,
  );
  if (!match) return null;
  const baseName = match[1].trim();
  const specName = match[2].trim();
  if (!baseName || !specName) return null;
  return { baseName, specName };
}

/** Return the clean short label for a specialization (e.g. "Data Science"). */
export function getSpecializationShortName(
  program: Pick<ProgramSummary, "name">,
): string {
  const parsed = parseSpecializationName(program.name);
  if (parsed) return parsed.specName;
  return program.name.replace(/\s+specialization$/i, "").trim();
}

/** Return the clean base degree name, stripping any specialization suffix when grouped. */
export function getBaseDegreeDisplayName(
  program: Pick<ProgramSummary, "name" | "credential">,
): string {
  if (program.credential === "Specialization") {
    return parseSpecializationName(program.name)?.baseName ?? program.name;
  }
  return program.name;
}

/**
 * Find the standalone base degree program corresponding to a Specialization record.
 * Prefers the same catalog year as `spec`, falling back to the newest catalog year.
 */
export function findBaseProgramForSpecialization<
  T extends Pick<ProgramSummary, "program_id" | "name" | "credential" | "catalog_year">,
>(spec: T, allPrograms: T[]): T | null {
  if (spec.credential !== "Specialization") return null;
  const parsed = parseSpecializationName(spec.name);
  if (!parsed) return null;
  const targetBase = normalizeProgramBaseName(parsed.baseName);

  const candidates = allPrograms.filter(
    (p) =>
      p.credential !== "Minor" &&
      p.credential !== "Specialization" &&
      normalizeProgramBaseName(p.name) === targetBase,
  );
  if (candidates.length === 0) return null;

  const sameYear = candidates.find((p) => p.catalog_year === spec.catalog_year);
  if (sameYear) return sameYear;

  return [...candidates].sort((a, b) =>
    b.catalog_year.localeCompare(a.catalog_year),
  )[0];
}

function groupSpecializationOnlyByBaseYear<T extends ProgramSummary>(
  unmatchedSpecs: T[],
): Map<string, { canonical: T; baseName: string }> {
  const groups = new Map<string, T[]>();
  const baseDisplayByKey = new Map<string, string>();

  for (const spec of unmatchedSpecs) {
    const parsed = parseSpecializationName(spec.name);
    if (!parsed) continue;
    const key = `${normalizeProgramBaseName(parsed.baseName)}::${spec.catalog_year}`;
    const list = groups.get(key) ?? [];
    list.push(spec);
    groups.set(key, list);
    if (!baseDisplayByKey.has(key)) {
      baseDisplayByKey.set(key, parsed.baseName);
    }
  }

  const result = new Map<string, { canonical: T; baseName: string }>();
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) =>
      getSpecializationShortName(a).localeCompare(getSpecializationShortName(b)),
    );
    result.set(key, {
      canonical: sorted[0],
      baseName: baseDisplayByKey.get(key)!,
    });
  }
  return result;
}

/**
 * Filter out Minors and all `Specialization` records.
 * Specializations that have a standalone base degree are excluded, while
 * specialization-only degree families (e.g. Forensic Science, Health Sciences)
 * are grouped into a single clean `Major` entry backed by a canonical `program_id`.
 */
export function filterBaseDegreePrograms<T extends ProgramSummary>(
  allPrograms: T[],
): T[] {
  const baseNames = new Set<string>();
  const nonSpecNonMinor: T[] = [];

  for (const p of allPrograms) {
    if (p.credential === "Minor" || p.credential === "Specialization") continue;
    baseNames.add(normalizeProgramBaseName(p.name));
    nonSpecNonMinor.push(p);
  }

  const unmatchedSpecs = allPrograms.filter((p) => {
    if (p.credential !== "Specialization") return false;
    const parsed = parseSpecializationName(p.name);
    return !parsed || !baseNames.has(normalizeProgramBaseName(parsed.baseName));
  });

  const grouped = groupSpecializationOnlyByBaseYear(unmatchedSpecs);
  const synthesized: T[] = [];
  for (const { canonical, baseName } of grouped.values()) {
    synthesized.push({
      ...canonical,
      name: baseName,
      credential: "Major",
    });
  }

  return [...nonSpecNonMinor, ...synthesized];
}

/**
 * Return all Specialization options belonging to `baseProgram` in `catalogYear`
 * (defaults to `baseProgram.catalog_year`), sorted alphabetically by short name.
 */
export function getSpecializationsForBaseProgram<T extends ProgramSummary>(
  baseProgram: Pick<ProgramSummary, "name" | "catalog_year" | "credential"> | null,
  allPrograms: T[],
  catalogYear?: string,
): T[] {
  if (!baseProgram || baseProgram.credential === "Minor") return [];

  if (baseProgram.credential === "Specialization") {
    const hasStandaloneBase = allPrograms.some(
      (p) =>
        p.credential !== "Minor" &&
        p.credential !== "Specialization" &&
        normalizeProgramBaseName(p.name) ===
          normalizeProgramBaseName(getBaseDegreeDisplayName(baseProgram)),
    );
    if (hasStandaloneBase) return [];
  }

  const targetYear = catalogYear ?? baseProgram.catalog_year;
  const targetBase = normalizeProgramBaseName(
    getBaseDegreeDisplayName(baseProgram),
  );

  return allPrograms
    .filter((p) => {
      if (p.credential !== "Specialization" || p.catalog_year !== targetYear) {
        return false;
      }
      const parsed = parseSpecializationName(p.name);
      return (
        parsed !== null && normalizeProgramBaseName(parsed.baseName) === targetBase
      );
    })
    .sort((a, b) =>
      getSpecializationShortName(a).localeCompare(getSpecializationShortName(b)),
    );
}

/**
 * Return all Specialization options for `baseProgram` starting from `startCatalogYear`:
 * - First: specializations offered in `startCatalogYear`, sorted alphabetically.
 * - Below: distinct specializations introduced in later catalog years (`> startCatalogYear`)
 *   that were not offered in `startCatalogYear`, sorted by catalog year ascending then name.
 */
export function getSpecializationsForBaseProgramFromYear<T extends ProgramSummary>(
  baseProgram: Pick<ProgramSummary, "name" | "credential"> | null,
  allPrograms: T[],
  startCatalogYear: string,
): T[] {
  if (!baseProgram || baseProgram.credential === "Minor") return [];

  const targetBase = normalizeProgramBaseName(
    getBaseDegreeDisplayName(baseProgram),
  );
  if (baseProgram.credential === "Specialization") {
    const hasStandaloneBase = allPrograms.some(
      (p) =>
        p.credential !== "Minor" &&
        p.credential !== "Specialization" &&
        normalizeProgramBaseName(p.name) === targetBase,
    );
    if (hasStandaloneBase) return [];
  }

  const eligible = allPrograms.filter((p) => {
    if (p.credential !== "Specialization" || p.catalog_year < startCatalogYear) {
      return false;
    }
    const parsed = parseSpecializationName(p.name);
    return (
      parsed !== null && normalizeProgramBaseName(parsed.baseName) === targetBase
    );
  });

  const startYearSpecs = eligible
    .filter((p) => p.catalog_year === startCatalogYear)
    .sort((a, b) =>
      getSpecializationShortName(a).localeCompare(getSpecializationShortName(b)),
    );

  const seenNames = new Set(
    startYearSpecs.map((p) =>
      normalizeProgramBaseName(getSpecializationShortName(p)),
    ),
  );

  // For specializations introduced in later years, keep the newest version per distinct name.
  const laterByName = new Map<string, T>();
  const laterCandidates = eligible
    .filter((p) => p.catalog_year > startCatalogYear)
    .sort((a, b) => b.catalog_year.localeCompare(a.catalog_year));

  for (const spec of laterCandidates) {
    const key = normalizeProgramBaseName(getSpecializationShortName(spec));
    if (seenNames.has(key) || laterByName.has(key)) continue;
    laterByName.set(key, spec);
  }

  const laterYearSpecs = [...laterByName.values()].sort((a, b) => {
    const yrCmp = a.catalog_year.localeCompare(b.catalog_year);
    if (yrCmp !== 0) return yrCmp;
    return getSpecializationShortName(a).localeCompare(
      getSpecializationShortName(b),
    );
  });

  return [...startYearSpecs, ...laterYearSpecs];
}

/**
 * Backward-compatibility helper: if a saved plan/profile has a separated Specialization
 * stored directly as `degreeProgramId` and `specializationProgramId` is empty,
 * split it into `{ degreeProgramId: base.program_id, specializationProgramId: spec.program_id }`.
 */
export function normalizeDegreeAndSpecialization(
  degreeProgramId: string | null,
  specializationProgramId: string | null,
  allPrograms: ProgramSummary[],
): {
  degreeProgramId: string | null;
  specializationProgramId: string | null;
} {
  if (!degreeProgramId) {
    return {
      degreeProgramId: null,
      specializationProgramId: specializationProgramId ?? null,
    };
  }

  const degProg = allPrograms.find((p) => p.program_id === degreeProgramId);
  if (degProg && degProg.credential === "Specialization") {
    const base = findBaseProgramForSpecialization(degProg, allPrograms);
    if (base) {
      return {
        degreeProgramId: base.program_id,
        specializationProgramId: specializationProgramId ?? degProg.program_id,
      };
    }

    const parsed = parseSpecializationName(degProg.name);
    if (parsed) {
      const grouped = filterBaseDegreePrograms(allPrograms);
      const targetBase = normalizeProgramBaseName(parsed.baseName);
      const canonical = grouped.find(
        (p) =>
          p.catalog_year === degProg.catalog_year &&
          normalizeProgramBaseName(p.name) === targetBase,
      );
      if (canonical) {
        return {
          degreeProgramId: canonical.program_id,
          specializationProgramId: specializationProgramId ?? degProg.program_id,
        };
      }
    }
  }

  return {
    degreeProgramId,
    specializationProgramId: specializationProgramId ?? null,
  };
}

function chooseGroupSignature(group: ChooseGroup): string {
  const opts = [...group.options].sort().join(",");
  const elec = (group.elective?.label ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  return `${group.required}::${opts}::${elec}`;
}

/**
 * Diff a full specialization RequirementModel against its base degree RequirementModel
 * to surface added required courses, added choice groups, and replaced base courses.
 */
export function computeSpecializationDelta(
  baseModel: RequirementModel,
  specModel: RequirementModel,
  equivMap?: Map<string, Set<string>>,
): SpecializationDelta {
  const baseReqSet = new Set(baseModel.required.map((r) => r.code));
  const specReqSet = new Set(specModel.required.map((r) => r.code));

  const addedRequired = specModel.required.filter(
    (r) => !findEquivalentInSet(r.code, baseReqSet, equivMap),
  );
  const removedRequired = baseModel.required.filter(
    (r) => !findEquivalentInSet(r.code, specReqSet, equivMap),
  );

  const baseGroupCounts = new Map<string, number>();
  for (const g of baseModel.chooseGroups) {
    const sig = chooseGroupSignature(g);
    baseGroupCounts.set(sig, (baseGroupCounts.get(sig) ?? 0) + 1);
  }

  const addedChooseGroups: ChooseGroup[] = [];
  for (const g of specModel.chooseGroups) {
    const sig = chooseGroupSignature(g);
    const remaining = baseGroupCounts.get(sig) ?? 0;
    if (remaining > 0) {
      baseGroupCounts.set(sig, remaining - 1);
    } else {
      addedChooseGroups.push(g);
    }
  }

  const rawCodes = new Set<string>(addedRequired.map((r) => r.code));
  for (const g of addedChooseGroups) {
    for (const c of g.options) rawCodes.add(c);
  }

  return {
    addedRequired,
    removedRequired,
    addedChooseGroups,
    specCourseSet: expandWithEquivalents(rawCodes, equivMap),
  };
}
