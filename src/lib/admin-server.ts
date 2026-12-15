import "server-only";

import type { User } from "@supabase/supabase-js";
import { isAdminEmail } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function requireAdminUser(): Promise<User | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isAdminEmail(user.email)) {
    return null;
  }
  return user;
}

export interface TableCountEntry {
  table: string;
  category: "Users & Plans" | "Feedback" | "Courses & Catalog" | "Campus Map" | "Instructors";
  rows: number | null;
}

export interface AdminFeedbackItem {
  id: number;
  kind: "bug" | "feature";
  title: string;
  description: string;
  pageArea: string | null;
  contactEmail: string | null;
  isAnonymous: boolean;
  status: string;
  createdAt: string;
  attachmentUrl: string | null;
  attachmentName: string | null;
}

export interface AdminUserPlanSummary {
  id: string;
  programId: string;
  degreeName: string;
  catalogYear: string | null;
  startYear: number | null;
  totalCourses: number;
  updatedAt: string;
}

export interface AdminUserCourseSummary {
  courseCode: string;
  semester: string;
  status: string;
  selectedCrn: string | null;
}

export interface AdminUserRecord {
  id: string;
  email: string;
  fullName: string | null;
  yearOfStudy: number | null;
  degreeProgramId: string | null;
  degreeProgramName: string | null;
  minorProgramId: string | null;
  onboardingStatus: "completed" | "skipped" | "pending";
  hasShortcuts: boolean;
  createdAt: string;
  updatedAt: string;
  lastSignInAt: string | null;
  degreePlansCount: number;
  scheduleCoursesCount: number;
  completedCoursesCount: number;
  plannedCoursesCount: number;
  termsUsed: string[];
  plans: AdminUserPlanSummary[];
  courses: AdminUserCourseSummary[];
}

export interface TermOfferingStats {
  term: string;
  sections: number;
  openSeats: number;
  fullSections: number;
  waitlistedSections: number;
  totalWaitCount: number;
}

export interface TimeSeriesPoint {
  date: string;
  label: string;
  value: number;
  cumulative?: number;
}

export interface SupabaseTelemetry {
  projectRef: string | null;
  hasAccessToken: boolean;
  dbSizeBytes: number | null;
  egressBytes: number | null;
  totalApiRequests: number | null;
  restRequests: number | null;
  authRequests: number | null;
  storageRequests: number | null;
  apiRequestsSeries: TimeSeriesPoint[];
}

export interface AdminDashboardData {
  generatedAt: string;
  adminEmail: string;
  tableCounts: TableCountEntry[];
  totalDatabaseRows: number;
  storageStats: {
    bucket: string;
    fileCount: number;
    totalBytes: number;
  };
  supabaseTelemetry: SupabaseTelemetry;
  signupSeries: TimeSeriesPoint[];
  activitySeries: TimeSeriesPoint[];
  userStats: {
    totalUsers: number;
    activeLast7d: number;
    activeLast30d: number;
    onboardedCount: number;
    skippedCount: number;
    pendingCount: number;
    usersWithPlans: number;
    usersWithCourses: number;
    yearDistribution: Array<{ label: string; count: number }>;
    topPrograms: Array<{ label: string; count: number }>;
  };
  users: AdminUserRecord[];
  feedback: AdminFeedbackItem[];
  termStats: TermOfferingStats[];
}

const TRACKED_TABLES: Array<{
  table: string;
  category: TableCountEntry["category"];
}> = [
  { table: "profiles", category: "Users & Plans" },
  { table: "degree_plans", category: "Users & Plans" },
  { table: "student_courses", category: "Users & Plans" },
  { table: "bug_reports", category: "Feedback" },
  { table: "feature_suggestions", category: "Feedback" },
  { table: "courses", category: "Courses & Catalog" },
  { table: "course_faculty", category: "Courses & Catalog" },
  { table: "course_meetings", category: "Courses & Catalog" },
  { table: "catalog_courses", category: "Courses & Catalog" },
  { table: "degree_programs", category: "Courses & Catalog" },
  { table: "course_banner_rules", category: "Courses & Catalog" },
  { table: "exam_schedules", category: "Courses & Catalog" },
  { table: "course_offerings_summary_cache", category: "Courses & Catalog" },
  { table: "rmp_professors", category: "Instructors" },
  { table: "rmp_professor_courses", category: "Instructors" },
  { table: "professor_salaries", category: "Instructors" },
  { table: "campus_spaces", category: "Campus Map" },
  { table: "room_booking_details", category: "Campus Map" },
  { table: "library_study_rooms", category: "Campus Map" },
  { table: "room_detailed_reservations", category: "Campus Map" },
  { table: "campus_map_cache", category: "Campus Map" },
];

async function countTableRows(
  admin: ReturnType<typeof createAdminClient>,
  table: string,
): Promise<number | null> {
  const { count, error } = await admin
    .from(table)
    .select("*", { count: "exact", head: true });
  if (error) return null;
  return count ?? 0;
}

export async function getAdminDashboardData(
  adminEmail: string,
): Promise<AdminDashboardData> {
  const admin = createAdminClient();

  const [
    tableCounts,
    profilesRes,
    plansRes,
    studentCoursesRes,
    programsRes,
    bugsRes,
    featuresRes,
    authUsersRes,
    storageListRes,
    termCoursesRes,
  ] = await Promise.all([
    Promise.all(
      TRACKED_TABLES.map(async (t) => ({
        table: t.table,
        category: t.category,
        rows: await countTableRows(admin, t.table),
      })),
    ),
    admin
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(2000),
    admin
      .from("degree_plans")
      .select(
        "id, user_id, user_email, program_id, degree_name, catalog_year, start_year, terms, updated_at",
      )
      .order("updated_at", { ascending: false })
      .limit(5000),
    admin
      .from("student_courses")
      .select("user_id, course_code, semester, status, selected_crn")
      .limit(10000),
    admin
      .from("degree_programs")
      .select("program_id, name")
      .limit(2000),
    admin
      .from("bug_reports")
      .select(
        "id, title, description, page_area, contact_email, is_anonymous, status, created_at, attachments",
      )
      .order("created_at", { ascending: false })
      .limit(500),
    admin
      .from("feature_suggestions")
      .select(
        "id, title, description, page_area, contact_email, is_anonymous, status, created_at, attachments",
      )
      .order("created_at", { ascending: false })
      .limit(500),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    admin.storage.from("feedback-attachments").list("", { limit: 1000 }),
    admin
      .from("courses")
      .select("term, seats_available, wait_count")
      .in("term", ["202609", "202701", "202705"])
      .limit(10000),
  ]);

  const totalDatabaseRows = tableCounts.reduce(
    (sum, t) => sum + (t.rows ?? 0),
    0,
  );

  // Storage stats
  let storageFileCount = 0;
  let storageTotalBytes = 0;
  for (const item of storageListRes.data ?? []) {
    const size =
      item.metadata && typeof item.metadata.size === "number"
        ? item.metadata.size
        : 0;
    if (item.id) {
      storageFileCount += 1;
      storageTotalBytes += size;
    }
  }

  // Program name map
  const programNameMap = new Map<string, string>();
  for (const p of programsRes.data ?? []) {
    if (p.program_id && p.name) {
      programNameMap.set(String(p.program_id), String(p.name));
    }
  }

  // Auth last_sign_in_at map
  const lastSignInByUser = new Map<string, string | null>();
  for (const u of authUsersRes.data?.users ?? []) {
    lastSignInByUser.set(u.id, u.last_sign_in_at ?? null);
  }

  // Group plans by user_id and email
  const plansByUserId = new Map<string, AdminUserPlanSummary[]>();
  const plansByEmail = new Map<string, AdminUserPlanSummary[]>();
  for (const row of plansRes.data ?? []) {
    const termsArr = Array.isArray(row.terms) ? row.terms : [];
    let totalCourses = 0;
    for (const t of termsArr) {
      const slots = (t as { slots?: unknown })?.slots;
      if (Array.isArray(slots)) {
        totalCourses += slots.filter(Boolean).length;
      }
    }
    const summary: AdminUserPlanSummary = {
      id: String(row.id),
      programId: String(row.program_id ?? ""),
      degreeName:
        (row.degree_name as string | null) ??
        programNameMap.get(String(row.program_id ?? "")) ??
        String(row.program_id ?? "Program"),
      catalogYear: (row.catalog_year as string | null) ?? null,
      startYear:
        typeof row.start_year === "number" ? row.start_year : null,
      totalCourses,
      updatedAt: String(row.updated_at ?? ""),
    };
    if (row.user_id) {
      const list = plansByUserId.get(String(row.user_id)) ?? [];
      list.push(summary);
      plansByUserId.set(String(row.user_id), list);
    }
    if (row.user_email) {
      const emailKey = String(row.user_email).trim().toLowerCase();
      const list = plansByEmail.get(emailKey) ?? [];
      list.push(summary);
      plansByEmail.set(emailKey, list);
    }
  }

  // Group student_courses by user_id
  const coursesByUserId = new Map<string, AdminUserCourseSummary[]>();
  for (const row of studentCoursesRes.data ?? []) {
    const uid = String(row.user_id ?? "");
    const code = String(row.course_code ?? "").trim().toUpperCase();
    if (!uid || !code || code.startsWith("__")) continue;
    const list = coursesByUserId.get(uid) ?? [];
    list.push({
      courseCode: code,
      semester: String(row.semester ?? ""),
      status: String(row.status ?? "planned"),
      selectedCrn: (row.selected_crn as string | null) ?? null,
    });
    coursesByUserId.set(uid, list);
  }

  // Build user records + aggregate stats
  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

  let activeLast7d = 0;
  let activeLast30d = 0;
  let onboardedCount = 0;
  let skippedCount = 0;
  let pendingCount = 0;
  let usersWithPlans = 0;
  let usersWithCourses = 0;
  const yearCounts = new Map<string, number>();
  const programCounts = new Map<string, number>();

  const users: AdminUserRecord[] = (profilesRes.data ?? []).map((p) => {
    const uid = String(p.id);
    const email = String(p.email ?? "").trim().toLowerCase();
    const lastSignInAt = lastSignInByUser.get(uid) ?? null;
    const lastSignInMs = lastSignInAt ? Date.parse(lastSignInAt) : NaN;
    if (Number.isFinite(lastSignInMs)) {
      if (lastSignInMs >= sevenDaysAgo) activeLast7d += 1;
      if (lastSignInMs >= thirtyDaysAgo) activeLast30d += 1;
    }

    const onboardingStatus: AdminUserRecord["onboardingStatus"] =
      p.onboarding_completed_at
        ? "completed"
        : p.onboarding_skipped_at
          ? "skipped"
          : "pending";
    if (onboardingStatus === "completed") onboardedCount += 1;
    else if (onboardingStatus === "skipped") skippedCount += 1;
    else pendingCount += 1;

    const yr =
      typeof p.year_of_study === "number" ? p.year_of_study : null;
    const yrLabel = yr ? (yr >= 4 ? "Year 4+" : `Year ${yr}`) : "Unspecified";
    yearCounts.set(yrLabel, (yearCounts.get(yrLabel) ?? 0) + 1);

    const degId = (p.degree_program_id as string | null) ?? null;
    const degName = degId ? (programNameMap.get(degId) ?? degId) : null;
    if (degName) {
      programCounts.set(degName, (programCounts.get(degName) ?? 0) + 1);
    }

    const userPlans =
      plansByUserId.get(uid) ?? plansByEmail.get(email) ?? [];
    if (userPlans.length > 0) usersWithPlans += 1;

    const userCourses = coursesByUserId.get(uid) ?? [];
    if (userCourses.length > 0) usersWithCourses += 1;

    const completedCoursesCount = userCourses.filter(
      (c) => c.status === "completed",
    ).length;
    const plannedCoursesCount = userCourses.filter(
      (c) => c.status === "planned",
    ).length;
    const termsUsed = [
      ...new Set(userCourses.map((c) => c.semester).filter(Boolean)),
    ].sort();

    return {
      id: uid,
      email,
      fullName: (p.full_name as string | null) ?? null,
      yearOfStudy: yr,
      degreeProgramId: degId,
      degreeProgramName: degName,
      minorProgramId: (p.minor_program_id as string | null) ?? null,
      onboardingStatus,
      hasShortcuts: (p as { shortcuts?: unknown }).shortcuts != null,
      createdAt: String(p.created_at ?? ""),
      updatedAt: String(p.updated_at ?? ""),
      lastSignInAt,
      degreePlansCount: userPlans.length,
      scheduleCoursesCount: userCourses.length,
      completedCoursesCount,
      plannedCoursesCount,
      termsUsed,
      plans: userPlans,
      courses: userCourses,
    };
  });

  const yearDistribution = ["Year 1", "Year 2", "Year 3", "Year 4+", "Unspecified"]
    .map((label) => ({ label, count: yearCounts.get(label) ?? 0 }))
    .filter((entry) => entry.count > 0);

  const topPrograms = [...programCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, count]) => ({ label, count }));

  // Build feedback list with signed attachment URLs
  const rawFeedback: Array<{
    kind: "bug" | "feature";
    row: Record<string, unknown>;
  }> = [
    ...(bugsRes.data ?? []).map((row) => ({
      kind: "bug" as const,
      row: row as Record<string, unknown>,
    })),
    ...(featuresRes.data ?? []).map((row) => ({
      kind: "feature" as const,
      row: row as Record<string, unknown>,
    })),
  ];

  const feedback: AdminFeedbackItem[] = await Promise.all(
    rawFeedback.map(async ({ kind, row }) => {
      const attachments = Array.isArray(row.attachments)
        ? (row.attachments as Array<{ path?: unknown; name?: unknown }>)
        : [];
      const firstAtt = attachments[0];
      let attachmentUrl: string | null = null;
      const attachmentName =
        typeof firstAtt?.name === "string" ? firstAtt.name : null;

      if (typeof firstAtt?.path === "string" && firstAtt.path) {
        const { data: signed } = await admin.storage
          .from("feedback-attachments")
          .createSignedUrl(firstAtt.path, 3600);
        attachmentUrl = signed?.signedUrl ?? null;
      }

      return {
        id: Number(row.id),
        kind,
        title: String(row.title ?? ""),
        description: String(row.description ?? ""),
        pageArea: (row.page_area as string | null) ?? null,
        contactEmail: (row.contact_email as string | null) ?? null,
        isAnonymous: Boolean(row.is_anonymous),
        status: String(row.status ?? "open"),
        createdAt: String(row.created_at ?? ""),
        attachmentUrl,
        attachmentName,
      };
    }),
  );

  feedback.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Term stats
  const termAgg = new Map<string, TermOfferingStats>();
  for (const row of termCoursesRes.data ?? []) {
    const term = String(row.term ?? "");
    if (!term) continue;
    let entry = termAgg.get(term);
    if (!entry) {
      entry = {
        term,
        sections: 0,
        openSeats: 0,
        fullSections: 0,
        waitlistedSections: 0,
        totalWaitCount: 0,
      };
      termAgg.set(term, entry);
    }
    entry.sections += 1;
    const avail = Number(row.seats_available ?? 0);
    const wait = Number(row.wait_count ?? 0);
    if (avail > 0) entry.openSeats += 1;
    else entry.fullSections += 1;
    if (wait > 0) {
      entry.waitlistedSections += 1;
      entry.totalWaitCount += wait;
    }
  }
  const termStats = [...termAgg.values()].sort((a, b) =>
    a.term.localeCompare(b.term),
  );

  // Build 30-day user signup series & 14-day sign-in activity series
  const toIsoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const formatDayLabel = (isoDay: string) => {
    const d = new Date(`${isoDay}T00:00:00Z`);
    return d.toLocaleDateString("en-CA", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  };

  const signupByDay = new Map<string, number>();
  const activityByDay = new Map<string, number>();
  for (const u of users) {
    const createdMs = Date.parse(u.createdAt);
    if (Number.isFinite(createdMs)) {
      const day = toIsoDay(createdMs);
      signupByDay.set(day, (signupByDay.get(day) ?? 0) + 1);
    }
    const lastMs = u.lastSignInAt ? Date.parse(u.lastSignInAt) : NaN;
    if (Number.isFinite(lastMs)) {
      const day = toIsoDay(lastMs);
      activityByDay.set(day, (activityByDay.get(day) ?? 0) + 1);
    }
  }

  const todayMidnightMs = Date.parse(`${toIsoDay(now)}T00:00:00Z`);
  const signupStartMs = todayMidnightMs - 29 * 86_400_000;
  let cumulativeBeforeWindow = 0;
  for (const [day, cnt] of signupByDay.entries()) {
    if (Date.parse(`${day}T00:00:00Z`) < signupStartMs) {
      cumulativeBeforeWindow += cnt;
    }
  }

  const signupSeries: TimeSeriesPoint[] = [];
  let runningTotal = cumulativeBeforeWindow;
  for (let i = 29; i >= 0; i -= 1) {
    const day = toIsoDay(todayMidnightMs - i * 86_400_000);
    const val = signupByDay.get(day) ?? 0;
    runningTotal += val;
    signupSeries.push({
      date: day,
      label: formatDayLabel(day),
      value: val,
      cumulative: runningTotal,
    });
  }

  const activitySeries: TimeSeriesPoint[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = toIsoDay(todayMidnightMs - i * 86_400_000);
    activitySeries.push({
      date: day,
      label: formatDayLabel(day),
      value: activityByDay.get(day) ?? 0,
    });
  }

  // Optional Supabase Management API telemetry (if SUPABASE_ACCESS_TOKEN is set)
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const refMatch = supabaseUrl.match(/https:\/\/([a-z0-9-]+)\.supabase\.co/i);
  const projectRef = refMatch?.[1] ?? null;
  const accessToken = process.env.SUPABASE_ACCESS_TOKEN?.trim() || null;

  let dbSizeBytes: number | null = null;
  const egressBytes: number | null = null;
  let totalApiRequests: number | null = null;
  let restRequests: number | null = null;
  let authRequests: number | null = null;
  let storageRequests: number | null = null;
  const apiRequestsSeries: TimeSeriesPoint[] = [];

  if (projectRef && accessToken) {
    try {
      const headers = { Authorization: `Bearer ${accessToken}` };
      const [apiCountsRes, totalCountRes, dbSizeRes] = await Promise.all([
        fetch(
          `https://api.supabase.com/v1/projects/${projectRef}/analytics/endpoints/usage.api-counts?interval=1day`,
          { headers, cache: "no-store" },
        ),
        fetch(
          `https://api.supabase.com/v1/projects/${projectRef}/analytics/endpoints/usage.api-requests-count`,
          { headers, cache: "no-store" },
        ),
        fetch(
          `https://api.supabase.com/v1/projects/${projectRef}/database/query`,
          {
            method: "POST",
            headers: {
              ...headers,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query: "SELECT pg_database_size(current_database()) AS bytes;",
            }),
            cache: "no-store",
          },
        ),
      ]);
      if (dbSizeRes.ok) {
        const rows = (await dbSizeRes.json()) as Array<{ bytes?: number }>;
        const bytes = Number(rows?.[0]?.bytes);
        if (Number.isFinite(bytes)) {
          dbSizeBytes = bytes;
        }
      }
      if (apiCountsRes.ok) {
        const json = (await apiCountsRes.json()) as {
          result?: Array<{
            timestamp?: string;
            total_rest_requests?: number;
            total_auth_requests?: number;
            total_storage_requests?: number;
            total_realtime_requests?: number;
          }>;
        };
        let reqSum = 0;
        let restSum = 0;
        let authSum = 0;
        let storageSum = 0;
        for (const row of json.result ?? []) {
          const rest = Number(row.total_rest_requests ?? 0);
          const auth = Number(row.total_auth_requests ?? 0);
          const storage = Number(row.total_storage_requests ?? 0);
          const rt = Number(row.total_realtime_requests ?? 0);
          const total = rest + auth + storage + rt;
          reqSum += total;
          restSum += rest;
          authSum += auth;
          storageSum += storage;
          if (row.timestamp) {
            const label = new Date(`${row.timestamp}Z`).toLocaleTimeString(
              "en-CA",
              {
                month: "short",
                day: "numeric",
                hour: "numeric",
                timeZone: "America/Toronto",
              },
            );
            apiRequestsSeries.push({
              date: row.timestamp,
              label,
              value: total,
            });
          }
        }
        totalApiRequests = reqSum;
        restRequests = restSum;
        authRequests = authSum;
        storageRequests = storageSum;
      }
      if (totalCountRes.ok) {
        const json = (await totalCountRes.json()) as {
          result?: Array<{ count?: number }>;
        };
        const count = Number(json.result?.[0]?.count);
        if (Number.isFinite(count) && totalApiRequests === null) {
          totalApiRequests = count;
        }
      }
    } catch {
      // Ignore Management API failures gracefully
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    adminEmail,
    tableCounts,
    totalDatabaseRows,
    storageStats: {
      bucket: "feedback-attachments",
      fileCount: storageFileCount,
      totalBytes: storageTotalBytes,
    },
    supabaseTelemetry: {
      projectRef,
      hasAccessToken: Boolean(accessToken),
      dbSizeBytes,
      egressBytes,
      totalApiRequests,
      restRequests,
      authRequests,
      storageRequests,
      apiRequestsSeries,
    },
    signupSeries,
    activitySeries,
    userStats: {
      totalUsers: users.length,
      activeLast7d,
      activeLast30d,
      onboardedCount,
      skippedCount,
      pendingCount,
      usersWithPlans,
      usersWithCourses,
      yearDistribution,
      topPrograms,
    },
    users,
    feedback,
    termStats,
  };
}

const BUG_STATUSES = new Set(["open", "in_progress", "resolved", "closed"]);
const FEATURE_STATUSES = new Set(["open", "planned", "completed", "declined"]);

export async function updateFeedbackStatus(params: {
  kind: "bug" | "feature";
  id: number;
  status: string;
}): Promise<void> {
  const validSet = params.kind === "bug" ? BUG_STATUSES : FEATURE_STATUSES;
  if (!validSet.has(params.status)) {
    throw new Error("Invalid status");
  }
  const table = params.kind === "bug" ? "bug_reports" : "feature_suggestions";
  const admin = createAdminClient();
  const { error } = await admin
    .from(table)
    .update({ status: params.status })
    .eq("id", params.id);
  if (error) throw error;
}

export async function deleteFeedbackItem(params: {
  kind: "bug" | "feature";
  id: number;
}): Promise<void> {
  const table = params.kind === "bug" ? "bug_reports" : "feature_suggestions";
  const admin = createAdminClient();
  const { error } = await admin.from(table).delete().eq("id", params.id);
  if (error) throw error;
}
