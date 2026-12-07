"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useMemo, useState } from "react";

import { ProfilePreferencesCard } from "@/components/profile-preferences-card";
import { ShortcutsSettingsCard } from "@/components/shortcuts-settings-card";
import {
  mergeProgramsPreferringCatalogYear,
  ProgramCombobox,
  programIdentityKey,
  sortDegreePrograms,
  sortMinorPrograms,
} from "@/components/program-combobox";
import {
  findProgramInCatalogYear,
  resolveCatalogYearForStartYear,
  startYearToCatalogYear,
} from "@/lib/degree-planner";
import type { ProgramSummary } from "@/lib/degree-types";
import {
  filterBaseDegreePrograms,
  getSpecializationsForBaseProgram,
  getSpecializationsForBaseProgramFromYear,
  getSpecializationShortName,
  normalizeDegreeAndSpecialization,
} from "@/lib/program-specializations";
import {
  YEAR_OF_STUDY_OPTIONS,
  yearOfStudyToStartYear,
  type YearOfStudy,
} from "@/lib/onboarding";
import { invalidateDegreePlansCache } from "@/lib/degree-plan-storage";
import {
  invalidateStudentProfileCache,
  type StudentProfile,
} from "@/lib/student-courses";

interface ProfileViewProps {
  programs: ProgramSummary[];
  availableCatalogYears: string[];
  initialProfile: StudentProfile | null;
  displayName: string;
  email: string;
  currentAcademicStartYear: number;
  embedded?: boolean;
}

type EditableField = "year" | "degree" | "specialization" | "minor";

export function ProfileView({
  programs,
  availableCatalogYears,
  initialProfile,
  displayName,
  email,
  currentAcademicStartYear,
  embedded = false,
}: ProfileViewProps) {
  const router = useRouter();

  const [profileOverride, setProfileOverride] = useState<{
    forProfile: StudentProfile | null;
    year: YearOfStudy | null;
    degreeId: string | null;
    specializationId: string | null;
    minorId: string | null;
  } | null>(null);

  const activeOverride =
    profileOverride && profileOverride.forProfile === initialProfile
      ? profileOverride
      : null;

  const normalizedInitialPrograms = useMemo(() => {
    const rawDegreeId = initialProfile?.degree_program_id ?? null;
    const rawSpecId =
      initialProfile?.has_specialization === false
        ? null
        : (initialProfile?.specialization_program_id ?? null);
    return normalizeDegreeAndSpecialization(rawDegreeId, rawSpecId, programs);
  }, [initialProfile, programs]);

  const yearOfStudy = activeOverride
    ? activeOverride.year
    : (initialProfile?.year_of_study ?? null);
  const degreeProgramId = activeOverride
    ? activeOverride.degreeId
    : normalizedInitialPrograms.degreeProgramId;
  const specializationProgramId = activeOverride
    ? activeOverride.specializationId
    : normalizedInitialPrograms.specializationProgramId;
  const minorProgramId = activeOverride
    ? activeOverride.minorId
    : initialProfile?.has_minor === false
      ? null
      : (initialProfile?.minor_program_id ?? null);

  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [draftYear, setDraftYear] = useState<YearOfStudy | null>(yearOfStudy);
  const [draftDegreeId, setDraftDegreeId] = useState<string | null>(
    degreeProgramId,
  );
  const [draftSpecializationId, setDraftSpecializationId] = useState<
    string | null
  >(specializationProgramId);
  const [draftMinorId, setDraftMinorId] = useState<string | null>(
    minorProgramId,
  );

  const [saving, setSaving] = useState(false);
  const [savedField, setSavedField] = useState<EditableField | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!savedField) return;
    const timer = window.setTimeout(() => setSavedField(null), 2000);
    return () => window.clearTimeout(timer);
  }, [savedField]);

  const programsById = useMemo(() => {
    const map = new Map<string, ProgramSummary>();
    for (const p of programs) {
      map.set(p.program_id, p);
    }
    return map;
  }, [programs]);

  const allDegreePrograms = useMemo(
    () => filterBaseDegreePrograms(programs),
    [programs],
  );

  const degreeProgramsById = useMemo(() => {
    const map = new Map<string, ProgramSummary>();
    for (const p of allDegreePrograms) {
      map.set(p.program_id, p);
    }
    return map;
  }, [allDegreePrograms]);

  const allMinorPrograms = useMemo(
    () => programs.filter((p) => p.credential === "Minor"),
    [programs],
  );

  const derivedStartYear = useMemo(
    () => yearOfStudyToStartYear(yearOfStudy, currentAcademicStartYear),
    [yearOfStudy, currentAcademicStartYear],
  );

  const targetCatalogYear = useMemo(() => {
    if (availableCatalogYears.length > 0) {
      return resolveCatalogYearForStartYear(
        derivedStartYear,
        availableCatalogYears,
      );
    }
    return startYearToCatalogYear(derivedStartYear);
  }, [derivedStartYear, availableCatalogYears]);

  const selectedDegree = useMemo(
    () =>
      degreeProgramId
        ? (degreeProgramsById.get(degreeProgramId) ??
          programsById.get(degreeProgramId) ??
          null)
        : null,
    [degreeProgramId, degreeProgramsById, programsById],
  );

  const selectedSpecialization = useMemo(
    () =>
      specializationProgramId
        ? (programsById.get(specializationProgramId) ?? null)
        : null,
    [specializationProgramId, programsById],
  );

  const selectedMinor = useMemo(
    () => (minorProgramId ? (programsById.get(minorProgramId) ?? null) : null),
    [minorProgramId, programsById],
  );

  const draftSelectedDegree = useMemo(
    () =>
      draftDegreeId
        ? (degreeProgramsById.get(draftDegreeId) ??
          programsById.get(draftDegreeId) ??
          null)
        : null,
    [draftDegreeId, degreeProgramsById, programsById],
  );

  const draftSelectedSpecialization = useMemo(
    () =>
      draftSpecializationId
        ? (programsById.get(draftSpecializationId) ?? null)
        : null,
    [draftSpecializationId, programsById],
  );

  const draftSelectedMinor = useMemo(
    () => (draftMinorId ? (programsById.get(draftMinorId) ?? null) : null),
    [draftMinorId, programsById],
  );

  const degreeOptions = useMemo(() => {
    const merged = mergeProgramsPreferringCatalogYear(
      allDegreePrograms,
      targetCatalogYear,
    );
    return sortDegreePrograms(merged, "");
  }, [allDegreePrograms, targetCatalogYear]);

  const minSpecCatalogYear =
    selectedDegree && selectedDegree.catalog_year < targetCatalogYear
      ? selectedDegree.catalog_year
      : targetCatalogYear;

  const specializationOptions = useMemo(
    () =>
      getSpecializationsForBaseProgramFromYear(
        selectedDegree,
        programs,
        minSpecCatalogYear,
      ),
    [selectedDegree, programs, minSpecCatalogYear],
  );

  const draftAvailableDegreePlans = useMemo(() => {
    if (!draftSelectedDegree) return [];
    const targetIdentity = programIdentityKey(draftSelectedDegree);
    return allDegreePrograms
      .filter(
        (p) =>
          programIdentityKey(p) === targetIdentity &&
          (p.catalog_year >= targetCatalogYear ||
            p.program_id === draftSelectedDegree.program_id),
      )
      .sort((a, b) => a.catalog_year.localeCompare(b.catalog_year));
  }, [draftSelectedDegree, allDegreePrograms, targetCatalogYear]);

  const minorOptions = useMemo(() => {
    const merged = mergeProgramsPreferringCatalogYear(
      allMinorPrograms,
      selectedDegree?.catalog_year ?? targetCatalogYear,
    );
    return sortMinorPrograms(merged, "");
  }, [allMinorPrograms, selectedDegree, targetCatalogYear]);

  function startEdit(field: EditableField) {
    if (saving) return;
    setErrorMessage(null);
    setSavedField(null);
    setDraftYear(yearOfStudy);
    setDraftDegreeId(degreeProgramId);
    setDraftSpecializationId(specializationProgramId);
    setDraftMinorId(minorProgramId);
    setEditingField(field);
  }

  function cancelEdit() {
    if (saving) return;
    setErrorMessage(null);
    setEditingField(null);
  }

  async function persistProfile(
    field: EditableField,
    nextValues: {
      year: YearOfStudy | null;
      degreeId: string | null;
      specializationId: string | null;
      minorId: string | null;
    },
  ) {
    if (saving) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "complete",
          yearOfStudy: nextValues.year,
          degreeProgramId: nextValues.degreeId,
          hasSpecialization: Boolean(nextValues.specializationId),
          specializationProgramId: nextValues.specializationId,
          hasMinor: Boolean(nextValues.minorId),
          minorProgramId: nextValues.minorId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "Could not update your profile.");
      }

      setProfileOverride({
        forProfile: initialProfile,
        year: nextValues.year,
        degreeId: nextValues.degreeId,
        specializationId: nextValues.specializationId,
        minorId: nextValues.minorId,
      });
      invalidateStudentProfileCache();
      invalidateDegreePlansCache();
      setEditingField(null);
      setSavedField(field);
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not update your profile.",
      );
    } finally {
      setSaving(false);
    }
  }

  function handleSaveYear() {
    const nextStartYear = yearOfStudyToStartYear(
      draftYear,
      currentAcademicStartYear,
    );
    const nextCatalogYear =
      availableCatalogYears.length > 0
        ? resolveCatalogYearForStartYear(nextStartYear, availableCatalogYears)
        : startYearToCatalogYear(nextStartYear);

    let remappedDegree = selectedDegree;
    let remappedDegreeId = degreeProgramId;
    if (selectedDegree && selectedDegree.catalog_year !== nextCatalogYear) {
      const match = findProgramInCatalogYear(
        allDegreePrograms,
        selectedDegree,
        nextCatalogYear,
      );
      if (match) {
        remappedDegree = match;
        remappedDegreeId = match.program_id;
      }
    }

    let remappedSpecializationId = specializationProgramId;
    if (selectedSpecialization && remappedDegree) {
      const candidateSpecs = getSpecializationsForBaseProgram(
        remappedDegree,
        programs,
        remappedDegree.catalog_year,
      );
      const match = findProgramInCatalogYear(
        candidateSpecs,
        selectedSpecialization,
        remappedDegree.catalog_year,
      );
      remappedSpecializationId = match ? match.program_id : null;
    } else if (!remappedDegree) {
      remappedSpecializationId = null;
    }

    const effectiveCatYear = remappedDegree?.catalog_year ?? nextCatalogYear;
    let remappedMinorId = minorProgramId;
    if (selectedMinor && selectedMinor.catalog_year !== effectiveCatYear) {
      const match = findProgramInCatalogYear(
        allMinorPrograms,
        selectedMinor,
        effectiveCatYear,
      );
      if (match) remappedMinorId = match.program_id;
    }

    void persistProfile("year", {
      year: draftYear,
      degreeId: remappedDegreeId,
      specializationId: remappedSpecializationId,
      minorId: remappedMinorId,
    });
  }

  function handleSaveDegree() {
    const nextDegree = draftDegreeId
      ? (degreeProgramsById.get(draftDegreeId) ??
        programsById.get(draftDegreeId) ??
        null)
      : null;
    let nextSpecializationId = specializationProgramId;
    if (nextSpecializationId && nextDegree) {
      const validSpecs = getSpecializationsForBaseProgram(
        nextDegree,
        programs,
        nextDegree.catalog_year,
      );
      const exactMatch = validSpecs.find(
        (s) => s.program_id === nextSpecializationId,
      );
      const remappedSpec =
        exactMatch ??
        (selectedSpecialization
          ? findProgramInCatalogYear(
              validSpecs,
              selectedSpecialization,
              nextDegree.catalog_year,
            )
          : null);
      nextSpecializationId = remappedSpec ? remappedSpec.program_id : null;
    } else if (!nextDegree) {
      nextSpecializationId = null;
    }
    let nextMinorId = minorProgramId;
    if (selectedMinor && nextDegree && selectedMinor.catalog_year !== nextDegree.catalog_year) {
      const matchedMinor = findProgramInCatalogYear(
        allMinorPrograms,
        selectedMinor,
        nextDegree.catalog_year,
      );
      if (matchedMinor) nextMinorId = matchedMinor.program_id;
    }
    void persistProfile("degree", {
      year: yearOfStudy,
      degreeId: draftDegreeId,
      specializationId: nextSpecializationId,
      minorId: nextMinorId,
    });
  }

  function handleSaveSpecialization() {
    let nextDegreeId = degreeProgramId;
    let nextMinorId = minorProgramId;

    if (
      draftSelectedSpecialization &&
      selectedDegree &&
      draftSelectedSpecialization.catalog_year !== selectedDegree.catalog_year
    ) {
      const matchedDegree = findProgramInCatalogYear(
        allDegreePrograms,
        selectedDegree,
        draftSelectedSpecialization.catalog_year,
      );
      if (matchedDegree) {
        nextDegreeId = matchedDegree.program_id;
      }

      if (
        selectedMinor &&
        selectedMinor.catalog_year !== draftSelectedSpecialization.catalog_year
      ) {
        const matchedMinor = findProgramInCatalogYear(
          allMinorPrograms,
          selectedMinor,
          draftSelectedSpecialization.catalog_year,
        );
        if (matchedMinor) {
          nextMinorId = matchedMinor.program_id;
        }
      }
    }

    void persistProfile("specialization", {
      year: yearOfStudy,
      degreeId: nextDegreeId,
      specializationId: draftSpecializationId,
      minorId: nextMinorId,
    });
  }

  function handleSaveMinor() {
    void persistProfile("minor", {
      year: yearOfStudy,
      degreeId: degreeProgramId,
      specializationId: specializationProgramId,
      minorId: draftMinorId,
    });
  }

  const yearLabel =
    YEAR_OF_STUDY_OPTIONS.find((opt) => opt.value === yearOfStudy)?.title ??
    null;

  return (
    <div
      className={
        embedded
          ? "flex w-full flex-col"
          : "mx-auto flex w-full max-w-xl flex-1 flex-col px-4 py-8 sm:px-6 sm:py-12"
      }
    >
      {!embedded && (
        <>
          <Link
            href="/"
            className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-ink-muted transition-colors hover:text-ink"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
            <span>Back to Home</span>
          </Link>

          <header className="mt-6">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">
              {displayName}
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              {email}
            </p>
          </header>

          <div className="mt-6 space-y-6">
            <ProfilePreferencesCard />
            <ShortcutsSettingsCard />
          </div>
        </>
      )}

      {errorMessage && (
        <div
          role="alert"
          className={`${embedded ? "mb-4" : "mt-5"} flex items-center justify-between gap-3 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-xs text-danger`}
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="shrink-0 font-medium hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <section
        className={`${embedded ? "" : "mt-6 "}divide-y divide-line-subtle overflow-visible rounded-xl border border-line bg-surface shadow-[var(--shadow-sm)]`}
      >
        {/* Row 1: Year */}
        <div className="px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-ink-muted">
                Year
              </p>
              {editingField !== "year" && (
                <p
                  className={`mt-0.5 text-sm font-medium ${
                    yearLabel
                      ? "text-ink"
                      : "text-ink-muted"
                  }`}
                >
                  {yearLabel ?? "Not set"}
                </p>
              )}
            </div>

            {editingField !== "year" && (
              <div className="flex shrink-0 items-center gap-2.5">
                {savedField === "year" && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    Saved
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => startEdit("year")}
                  disabled={saving}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
                >
                  Change
                </button>
              </div>
            )}
          </div>

          {editingField === "year" && (
            <div className="mt-3">
              <div
                role="radiogroup"
                aria-label="Year of study"
                className="space-y-2"
              >
                {YEAR_OF_STUDY_OPTIONS.map((option) => {
                  const selected = draftYear === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() =>
                        setDraftYear(selected ? null : option.value)
                      }
                      className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none ${
                        selected
                          ? "border-accent-line bg-accent-soft text-ink"
                          : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:bg-surface-subtle"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                          selected
                            ? "border-accent bg-accent"
                            : "border-line-strong bg-surface"
                        }`}
                      >
                        {selected && (
                          <span className="h-1.5 w-1.5 rounded-full bg-accent-fg" />
                        )}
                      </span>
                      <span>{option.title}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelEdit}
                  disabled={saving}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveYear}
                  disabled={saving}
                  className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Row 2: Degree */}
        <div className="px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-ink-muted">
                Degree
              </p>
              {editingField !== "degree" && (
                <p
                  className={`mt-0.5 text-sm font-medium ${
                    selectedDegree
                      ? "text-ink"
                      : "text-ink-muted"
                  }`}
                >
                  {selectedDegree?.name ?? "Not set"}
                  {selectedDegree &&
                    selectedDegree.catalog_year !== targetCatalogYear && (
                      <span className="ml-2 font-mono text-xs font-normal text-ink-muted">
                        ({selectedDegree.catalog_year} plan)
                      </span>
                    )}
                </p>
              )}
            </div>

            {editingField !== "degree" && (
              <div className="flex shrink-0 items-center gap-2.5">
                {savedField === "degree" && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    Saved
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => startEdit("degree")}
                  disabled={saving}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
                >
                  Change
                </button>
              </div>
            )}
          </div>

          {editingField === "degree" && (
            <div className="mt-3">
              <ProgramCombobox
                options={degreeOptions}
                value={draftDegreeId}
                selectedProgram={draftSelectedDegree}
                onChange={setDraftDegreeId}
                placeholder="Select or type your degree"
                ariaLabel="Degree program"
                emptyMessage="No matching degrees found"
                showCredential
                disabled={saving}
              />

              {draftAvailableDegreePlans.length > 1 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-ink-muted">
                    Plan year
                  </span>
                  <div
                    role="group"
                    aria-label="Course map plan year"
                    className="flex flex-wrap gap-1.5"
                  >
                    {draftAvailableDegreePlans.map((plan) => {
                      const isSelectedPlan =
                        plan.program_id === draftSelectedDegree?.program_id;
                      return (
                        <button
                          key={plan.program_id}
                          type="button"
                          disabled={saving}
                          aria-pressed={isSelectedPlan}
                          onClick={() => setDraftDegreeId(plan.program_id)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-medium transition-colors disabled:opacity-50 ${
                            isSelectedPlan
                              ? "border-accent-line bg-accent-soft text-accent-ink"
                              : "border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink"
                          }`}
                        >
                          {plan.catalog_year}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelEdit}
                  disabled={saving}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveDegree}
                  disabled={saving}
                  className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Row 3: Specialization */}
        {(specializationOptions.length > 0 || selectedSpecialization) && (
          <div className="px-5 py-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs text-ink-muted">
                  Specialization
                </p>
                {editingField !== "specialization" && (
                  <p
                    className={`mt-0.5 text-sm font-medium ${
                      selectedSpecialization ? "text-ink" : "text-ink-muted"
                    }`}
                  >
                    {selectedSpecialization
                      ? getSpecializationShortName(selectedSpecialization)
                      : "None"}
                  </p>
                )}
              </div>

              {editingField !== "specialization" && (
                <div className="flex shrink-0 items-center gap-2.5">
                  {savedField === "specialization" && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                      <svg
                        className="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                      Saved
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => startEdit("specialization")}
                    disabled={saving}
                    className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
                  >
                    Change
                  </button>
                </div>
              )}
            </div>

            {editingField === "specialization" && (
              <div className="mt-3">
                <ProgramCombobox
                  options={specializationOptions}
                  value={draftSpecializationId}
                  selectedProgram={draftSelectedSpecialization}
                  onChange={setDraftSpecializationId}
                  preferredCatalogYear={
                    selectedDegree?.catalog_year ?? targetCatalogYear
                  }
                  getOptionLabel={getSpecializationShortName}
                  getOptionBadge={(p) => `${p.catalog_year} plan`}
                  formatSelectedLabel={(p) =>
                    `${getSpecializationShortName(p)} (${p.catalog_year})`
                  }
                  placeholder="None (optional)"
                  ariaLabel="Specialization program"
                  emptyMessage="No matching specializations found"
                  showCredential={false}
                  disabled={saving}
                />

                {draftSelectedSpecialization &&
                  selectedDegree &&
                  draftSelectedSpecialization.catalog_year !==
                    selectedDegree.catalog_year && (
                    <p className="mt-2 text-xs text-ink-muted">
                      Saving will switch your degree plan to{" "}
                      {draftSelectedSpecialization.catalog_year}.
                    </p>
                  )}

                <div className="mt-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={cancelEdit}
                    disabled={saving}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSpecialization}
                    disabled={saving}
                    className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Row 4: Minor */}
        <div className="px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-ink-muted">
                Minor
              </p>
              {editingField !== "minor" && (
                <p
                  className={`mt-0.5 text-sm font-medium ${
                    selectedMinor
                      ? "text-ink"
                      : "text-ink-muted"
                  }`}
                >
                  {selectedMinor?.name ?? "None"}
                </p>
              )}
            </div>

            {editingField !== "minor" && (
              <div className="flex shrink-0 items-center gap-2.5">
                {savedField === "minor" && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-positive">
                    <svg
                      className="h-3.5 w-3.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    Saved
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => startEdit("minor")}
                  disabled={saving}
                  className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none disabled:opacity-50"
                >
                  Change
                </button>
              </div>
            )}
          </div>

          {editingField === "minor" && (
            <div className="mt-3">
              <ProgramCombobox
                options={minorOptions}
                value={draftMinorId}
                selectedProgram={draftSelectedMinor}
                onChange={setDraftMinorId}
                placeholder="None (optional)"
                ariaLabel="Minor program"
                emptyMessage="No matching minors found"
                showCredential={false}
                disabled={saving}
              />

              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelEdit}
                  disabled={saving}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveMinor}
                  disabled={saving}
                  className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-medium text-brand-fg transition-colors hover:bg-brand-hover disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
