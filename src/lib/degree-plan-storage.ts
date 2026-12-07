import type { SupabaseClient } from "@supabase/supabase-js";

import type { CustomCourse, PlannerTerm } from "@/lib/degree-types";

export const MAX_DEGREE_PLANS = 5;
export const MAX_DEGREE_PLANS_MESSAGE =
  "You can save up to 5 degree plans. Delete an existing plan to add another.";

export interface DegreePlanRecord {
  id: string;
  user_id: string;
  user_email: string;
  degree_name: string | null;
  start_year: number | null;
  catalog_year: string | null;
  program_id: string;
  specialization_program_id: string | null;
  minor_program_id: string | null;
  terms: PlannerTerm[];
  customs: CustomCourse[];
  created_at: string;
  updated_at: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const DEGREE_PLAN_COLUMNS =
  "id, user_id, user_email, degree_name, start_year, catalog_year, program_id, specialization_program_id, minor_program_id, terms, customs, created_at, updated_at";

const DEGREE_PLANS_CACHE_TTL_MS = 300_000;
const degreePlansCache = new Map<
  string,
  { value: DegreePlanRecord[]; expiresAt: number }
>();
const degreePlansInFlight = new Map<string, Promise<DegreePlanRecord[]>>();

export function invalidateDegreePlansCache(userEmail?: string): void {
  if (userEmail) {
    degreePlansCache.delete(normalizeEmail(userEmail));
    return;
  }
  degreePlansCache.clear();
}

function updateDegreePlansCacheRecord(
  userEmail: string,
  saved: DegreePlanRecord,
  previousProgramId?: string,
) {
  const email = normalizeEmail(userEmail);
  const cached = degreePlansCache.get(email);
  if (!cached) return;
  const next = [
    saved,
    ...cached.value.filter(
      (p) =>
        p.program_id !== saved.program_id &&
        (!previousProgramId || p.program_id !== previousProgramId),
    ),
  ];
  degreePlansCache.set(email, {
    value: next,
    expiresAt: Date.now() + DEGREE_PLANS_CACHE_TTL_MS,
  });
}

export async function fetchAllDegreePlans(
  supabase: SupabaseClient,
  userEmail: string,
): Promise<DegreePlanRecord[]> {
  const email = normalizeEmail(userEmail);
  const cached = degreePlansCache.get(email);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let inFlight = degreePlansInFlight.get(email);
  if (!inFlight) {
    inFlight = (async () => {
      const { data, error } = await supabase
        .from("degree_plans")
        .select(DEGREE_PLAN_COLUMNS)
        .eq("user_email", email)
        .order("updated_at", { ascending: false });

      if (error) throw error;
      const rows = (data ?? []) as DegreePlanRecord[];
      degreePlansCache.set(email, {
        value: rows,
        expiresAt: Date.now() + DEGREE_PLANS_CACHE_TTL_MS,
      });
      return rows;
    })().finally(() => {
      degreePlansInFlight.delete(email);
    });
    degreePlansInFlight.set(email, inFlight);
  }

  return inFlight;
}

export async function fetchLatestDegreePlan(
  supabase: SupabaseClient,
  userEmail: string,
): Promise<DegreePlanRecord | null> {
  const email = normalizeEmail(userEmail);
  const cached = degreePlansCache.get(email);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value[0] ?? null;
  }

  const { data, error } = await supabase
    .from("degree_plans")
    .select(DEGREE_PLAN_COLUMNS)
    .eq("user_email", email)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as DegreePlanRecord | null;
}

export async function fetchDegreePlanByProgram(
  supabase: SupabaseClient,
  userEmail: string,
  programId: string,
): Promise<DegreePlanRecord | null> {
  const email = normalizeEmail(userEmail);
  const cached = degreePlansCache.get(email);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value.find((p) => p.program_id === programId) ?? null;
  }

  const { data, error } = await supabase
    .from("degree_plans")
    .select(DEGREE_PLAN_COLUMNS)
    .eq("user_email", email)
    .eq("program_id", programId)
    .maybeSingle();

  if (error) throw error;
  return data as DegreePlanRecord | null;
}

export async function upsertDegreePlan(
  supabase: SupabaseClient,
  params: {
    userId: string;
    userEmail: string;
    degreeName: string;
    startYear: number;
    catalogYear?: string | null;
    programId: string;
    specializationProgramId?: string | null;
    minorProgramId?: string | null;
    terms: PlannerTerm[];
    customs: CustomCourse[];
  },
): Promise<DegreePlanRecord> {
  const email = normalizeEmail(params.userEmail);
  const { data, error } = await supabase
    .from("degree_plans")
    .upsert(
      {
        user_id: params.userId,
        user_email: email,
        degree_name: params.degreeName,
        start_year: params.startYear,
        catalog_year: params.catalogYear ?? null,
        program_id: params.programId,
        specialization_program_id: params.specializationProgramId ?? null,
        minor_program_id: params.minorProgramId ?? null,
        terms: params.terms,
        customs: params.customs,
      },
      { onConflict: "user_email,program_id" },
    )
    .select(DEGREE_PLAN_COLUMNS)
    .single();

  if (error) {
    if (
      error.code === "23514" ||
      error.message?.toLowerCase().includes("up to 5 degree plans")
    ) {
      throw new Error(MAX_DEGREE_PLANS_MESSAGE);
    }
    throw error;
  }
  const saved = data as DegreePlanRecord;
  updateDegreePlansCacheRecord(email, saved);
  return saved;
}

export async function updateDegreePlanProgram(
  supabase: SupabaseClient,
  params: {
    userId: string;
    userEmail: string;
    previousProgramId: string;
    newProgramId: string;
    degreeName: string;
    startYear: number;
    catalogYear?: string | null;
    specializationProgramId?: string | null;
    minorProgramId?: string | null;
    terms: PlannerTerm[];
    customs: CustomCourse[];
  },
): Promise<DegreePlanRecord> {
  const email = normalizeEmail(params.userEmail);
  const { data, error } = await supabase
    .from("degree_plans")
    .update({
      program_id: params.newProgramId,
      degree_name: params.degreeName,
      start_year: params.startYear,
      catalog_year: params.catalogYear ?? null,
      specialization_program_id: params.specializationProgramId ?? null,
      minor_program_id: params.minorProgramId ?? null,
      terms: params.terms,
      customs: params.customs,
    })
    .eq("user_email", email)
    .eq("program_id", params.previousProgramId)
    .select(DEGREE_PLAN_COLUMNS)
    .maybeSingle();

  if (error) throw error;
  if (data) {
    const saved = data as DegreePlanRecord;
    updateDegreePlansCacheRecord(email, saved, params.previousProgramId);
    return saved;
  }

  return upsertDegreePlan(supabase, {
    userId: params.userId,
    userEmail: email,
    degreeName: params.degreeName,
    startYear: params.startYear,
    catalogYear: params.catalogYear,
    programId: params.newProgramId,
    specializationProgramId: params.specializationProgramId,
    minorProgramId: params.minorProgramId,
    terms: params.terms,
    customs: params.customs,
  });
}

export async function deleteDegreePlan(
  supabase: SupabaseClient,
  userEmail: string,
  programId: string,
): Promise<void> {
  const email = normalizeEmail(userEmail);
  const { error } = await supabase
    .from("degree_plans")
    .delete()
    .eq("user_email", email)
    .eq("program_id", programId);

  if (error) throw error;
  const cached = degreePlansCache.get(email);
  if (cached) {
    degreePlansCache.set(email, {
      value: cached.value.filter((p) => p.program_id !== programId),
      expiresAt: cached.expiresAt,
    });
  }
}
