"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { SelectDropdown } from "@/components/select-dropdown";
import { useBackdropClose, useEscapeClose } from "@/hooks/use-backdrop-close";
import { AreaTimeChart, DonutRingChart } from "./admin-charts";
import type {
  AdminDashboardData,
  AdminFeedbackItem,
  AdminUserRecord,
} from "@/lib/admin-server";

type AdminTab = "overview" | "feedback" | "users" | "catalog";

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString("en-CA", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const BUG_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
] as const;

const FEATURE_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "planned", label: "Planned" },
  { value: "completed", label: "Completed" },
  { value: "declined", label: "Declined" },
] as const;

const TERM_LABELS: Record<string, string> = {
  "202609": "Fall 2026",
  "202701": "Winter 2027",
  "202705": "Spring/Summer 2027",
};

export function AdminDashboardClient({
  initialData,
}: {
  initialData: AdminDashboardData;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<AdminTab>("overview");
  const [refreshing, setRefreshing] = useState(false);

  // Feedback state
  const [feedbackItems, setFeedbackItems] = useState<AdminFeedbackItem[]>(
    initialData.feedback,
  );
  const [fbSearch, setFbSearch] = useState("");
  const [fbKind, setFbKind] = useState("all");
  const [fbStatus, setFbStatus] = useState("all");
  const [updatingFbKey, setUpdatingFbKey] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    name: string;
  } | null>(null);

  // Users state
  const [userSearch, setUserSearch] = useState("");
  const [userSort, setUserSort] = useState("lastSignIn");
  const [selectedUser, setSelectedUser] = useState<AdminUserRecord | null>(
    null,
  );

  const userModalBackdrop = useBackdropClose(() => setSelectedUser(null));
  const imageModalBackdrop = useBackdropClose(() => setPreviewImage(null));
  useEscapeClose(() => setPreviewImage(null), Boolean(previewImage));
  useEscapeClose(
    () => setSelectedUser(null),
    Boolean(selectedUser) && !previewImage,
  );

  const openFeedbackCount = useMemo(
    () => feedbackItems.filter((f) => f.status === "open").length,
    [feedbackItems],
  );

  const filteredFeedback = useMemo(() => {
    const q = fbSearch.trim().toLowerCase();
    return feedbackItems.filter((item) => {
      if (fbKind !== "all" && item.kind !== fbKind) return false;
      if (fbStatus !== "all" && item.status !== fbStatus) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.pageArea ?? "").toLowerCase().includes(q) ||
        (item.contactEmail ?? "").toLowerCase().includes(q)
      );
    });
  }, [feedbackItems, fbSearch, fbKind, fbStatus]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    const list = initialData.users.filter((u) => {
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        (u.fullName ?? "").toLowerCase().includes(q) ||
        (u.degreeProgramName ?? "").toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (userSort === "courses") {
        return b.scheduleCoursesCount - a.scheduleCoursesCount;
      }
      if (userSort === "plans") {
        return b.degreePlansCount - a.degreePlansCount;
      }
      if (userSort === "joined") {
        return b.createdAt.localeCompare(a.createdAt);
      }
      return (b.lastSignInAt ?? "").localeCompare(a.lastSignInAt ?? "");
    });
    return list;
  }, [initialData.users, userSearch, userSort]);

  const tableCategories = useMemo(() => {
    const groups = new Map<string, typeof initialData.tableCounts>();
    for (const entry of initialData.tableCounts) {
      const list = groups.get(entry.category) ?? [];
      list.push(entry);
      groups.set(entry.category, list);
    }
    return [...groups.entries()];
  }, [initialData]);

  const tableDonutSegments = useMemo(() => {
    const palette = ["#187f9e", "#6366f1", "#10b981", "#f59e0b", "#ec4899"];
    const sorted = [...initialData.tableCounts]
      .filter((t) => (t.rows ?? 0) > 0)
      .sort((a, b) => (b.rows ?? 0) - (a.rows ?? 0));
    const top = sorted.slice(0, 5);
    const restSum = sorted
      .slice(5)
      .reduce((sum, t) => sum + (t.rows ?? 0), 0);
    const segs = top.map((t, i) => ({
      label: t.table,
      value: t.rows ?? 0,
      color: palette[i % palette.length],
    }));
    if (restSum > 0) {
      segs.push({ label: "Other tables", value: restSum, color: "#94a3b8" });
    }
    return segs;
  }, [initialData.tableCounts]);

  const feedbackDonutSegments = useMemo(() => {
    const openBugs = feedbackItems.filter(
      (f) => f.kind === "bug" && f.status === "open",
    ).length;
    const activeOrDoneBugs = feedbackItems.filter(
      (f) => f.kind === "bug" && f.status !== "open",
    ).length;
    const openFeatures = feedbackItems.filter(
      (f) => f.kind === "feature" && f.status === "open",
    ).length;
    const activeOrDoneFeatures = feedbackItems.filter(
      (f) => f.kind === "feature" && f.status !== "open",
    ).length;
    return [
      { label: "Open Bugs", value: openBugs, color: "#ef4444" },
      { label: "Triaged Bugs", value: activeOrDoneBugs, color: "#f97316" },
      { label: "Open Features", value: openFeatures, color: "#0ea5e9" },
      {
        label: "Triaged Features",
        value: activeOrDoneFeatures,
        color: "#10b981",
      },
    ].filter((s) => s.value > 0);
  }, [feedbackItems]);

  async function handleStatusChange(
    item: AdminFeedbackItem,
    nextStatus: string,
  ) {
    const key = `${item.kind}:${item.id}`;
    setUpdatingFbKey(key);
    try {
      const res = await fetch("/api/admin/feedback", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: item.kind,
          id: item.id,
          status: nextStatus,
        }),
      });
      if (!res.ok) throw new Error("Failed to update status");
      setFeedbackItems((prev) =>
        prev.map((f) =>
          f.kind === item.kind && f.id === item.id
            ? { ...f, status: nextStatus }
            : f,
        ),
      );
    } finally {
      setUpdatingFbKey(null);
    }
  }

  async function handleDeleteFeedback(item: AdminFeedbackItem) {
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    const key = `${item.kind}:${item.id}`;
    setUpdatingFbKey(key);
    try {
      const res = await fetch("/api/admin/feedback", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: item.kind, id: item.id }),
      });
      if (!res.ok) throw new Error("Failed to delete feedback");
      setFeedbackItems((prev) =>
        prev.filter((f) => !(f.kind === item.kind && f.id === item.id)),
      );
    } finally {
      setUpdatingFbKey(null);
    }
  }

  return (
    <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              Admin Panel
            </h1>
            <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
              Restricted
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">
            Signed in as {initialData.adminEmail} · Snapshot{" "}
            {formatDateTime(initialData.generatedAt)}
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => {
            setRefreshing(true);
            router.refresh();
            setTimeout(() => setRefreshing(false), 600);
          }}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-subtle disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh Data"}
        </button>
      </div>

      {/* Tabs */}
      <div className="mt-4 flex flex-wrap gap-1.5 border-b border-line-subtle pb-3">
        {(
          [
            { id: "overview", label: "Overview & Supabase" },
            {
              id: "feedback",
              label: `Feedback (${feedbackItems.length}${openFeedbackCount > 0 ? ` · ${openFeedbackCount} open` : ""})`,
            },
            {
              id: "users",
              label: `Users & Usage (${initialData.userStats.totalUsers})`,
            },
            { id: "catalog", label: "Catalog & Offerings" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === t.id
                ? "bg-accent text-accent-fg"
                : "border border-line bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Overview & Supabase */}
      {tab === "overview" && (
        <div className="mt-5 space-y-5">
          {/* Top KPI Grid */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <div className="text-[11px] font-medium text-ink-muted">
                Total Users
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {initialData.userStats.totalUsers}
              </div>
              <div className="mt-1 text-[11px] text-ink-secondary">
                {initialData.userStats.activeLast7d} active (7d) ·{" "}
                {initialData.userStats.activeLast30d} active (30d)
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <div className="text-[11px] font-medium text-ink-muted">
                Planner &amp; Schedule Adoption
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {initialData.userStats.usersWithPlans}
                <span className="text-sm font-normal text-ink-muted">
                  {" "}
                  plans
                </span>
              </div>
              <div className="mt-1 text-[11px] text-ink-secondary">
                {initialData.userStats.usersWithCourses} users with saved
                schedule courses
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <div className="text-[11px] font-medium text-ink-muted">
                Feedback Queue
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {openFeedbackCount}
                <span className="text-sm font-normal text-ink-muted">
                  {" "}
                  open
                </span>
              </div>
              <div className="mt-1 text-[11px] text-ink-secondary">
                {feedbackItems.filter((f) => f.kind === "bug").length} bugs ·{" "}
                {feedbackItems.filter((f) => f.kind === "feature").length}{" "}
                features total
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <div className="text-[11px] font-medium text-ink-muted">
                Supabase Rows
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink tabular-nums">
                {initialData.totalDatabaseRows.toLocaleString()}
                <span className="text-sm font-normal text-ink-muted">
                  {" "}
                  rows
                </span>
              </div>
              <div className="mt-1 text-[11px] text-ink-secondary">
                Storage: {initialData.storageStats.fileCount} files (
                {formatBytes(initialData.storageStats.totalBytes)})
              </div>
            </div>
          </div>

          {/* Supabase Free-Tier Quotas & Telemetry */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Supabase Free-Tier Quotas
                </h2>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  {initialData.supabaseTelemetry.hasAccessToken
                    ? "Live telemetry connected via SUPABASE_ACCESS_TOKEN."
                    : "MAU & Storage are live. Add SUPABASE_ACCESS_TOKEN to embed live Egress & API Requests."}
                </p>
              </div>
              {initialData.supabaseTelemetry.projectRef && (
                <div className="flex items-center gap-2">
                  <a
                    href={`https://supabase.com/dashboard/project/${initialData.supabaseTelemetry.projectRef}/reports/api-overview`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-accent-ink hover:border-line-strong"
                  >
                    API Reports ↗
                  </a>
                  <a
                    href={`https://supabase.com/dashboard/project/${initialData.supabaseTelemetry.projectRef}/settings/billing/usage`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-accent-ink hover:border-line-strong"
                  >
                    Usage &amp; Egress ↗
                  </a>
                </div>
              )}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* MAU */}
              {(() => {
                const used = initialData.userStats.activeLast30d;
                const limit = 50000;
                const pct = Math.min(100, (used / limit) * 100);
                return (
                  <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-ink-secondary">
                        Monthly Active Users
                      </span>
                      <span className="font-mono text-ink-muted tabular-nums">
                        {pct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold text-ink tabular-nums">
                      {used.toLocaleString()}{" "}
                      <span className="text-[11px] font-normal text-ink-muted">
                        / 50,000
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.max(pct, used > 0 ? 2 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Storage */}
              {(() => {
                const used = initialData.storageStats.totalBytes;
                const limit = 1024 * 1024 * 1024;
                const pct = Math.min(100, (used / limit) * 100);
                return (
                  <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-ink-secondary">
                        File Storage
                      </span>
                      <span className="font-mono text-ink-muted tabular-nums">
                        {pct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold text-ink tabular-nums">
                      {formatBytes(used)}{" "}
                      <span className="text-[11px] font-normal text-ink-muted">
                        / 1 GB
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-sky-500"
                        style={{ width: `${Math.max(pct, used > 0 ? 2 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Database Size */}
              {(() => {
                const used = initialData.supabaseTelemetry.dbSizeBytes;
                const limit = 500 * 1024 * 1024;
                const pct =
                  used !== null ? Math.min(100, (used / limit) * 100) : 0;
                return (
                  <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-ink-secondary">
                        Database Size
                      </span>
                      <span className="font-mono text-ink-muted tabular-nums">
                        {used !== null ? `${pct.toFixed(1)}%` : "—"}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold text-ink tabular-nums">
                      {used !== null ? (
                        <>
                          {formatBytes(used)}{" "}
                          <span className="text-[11px] font-normal text-ink-muted">
                            / 500 MB
                          </span>
                        </>
                      ) : initialData.supabaseTelemetry.projectRef ? (
                        <a
                          href={`https://supabase.com/dashboard/project/${initialData.supabaseTelemetry.projectRef}/settings/billing/usage`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-medium text-accent-ink hover:underline"
                        >
                          View on Supabase ↗
                        </a>
                      ) : (
                        <span className="text-xs font-normal text-ink-muted">
                          Needs Management Token
                        </span>
                      )}
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                      <div
                        className={`h-full rounded-full ${
                          pct >= 85
                            ? "bg-rose-500"
                            : pct >= 65
                              ? "bg-amber-500"
                              : "bg-indigo-500"
                        }`}
                        style={{
                          width: `${used !== null ? Math.max(pct, used > 0 ? 2 : 0) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* API Requests */}
              <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-ink-secondary">
                    API Requests
                  </span>
                  <span className="font-mono text-ink-muted">Unlimited</span>
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-ink tabular-nums">
                  {initialData.supabaseTelemetry.totalApiRequests !== null ? (
                    initialData.supabaseTelemetry.totalApiRequests.toLocaleString()
                  ) : (
                    <span className="text-xs font-normal text-ink-muted">
                      Needs Management Token
                    </span>
                  )}
                </div>
                <div className="mt-2 text-[10.5px] text-ink-muted">
                  {initialData.supabaseTelemetry.restRequests !== null
                    ? `REST ${initialData.supabaseTelemetry.restRequests.toLocaleString()} · Auth ${(initialData.supabaseTelemetry.authRequests ?? 0).toLocaleString()} · Storage ${(initialData.supabaseTelemetry.storageRequests ?? 0).toLocaleString()}`
                    : "REST · Auth · Storage requests"}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Time-Series Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <AreaTimeChart
              title="Cumulative Users"
              subtitle="Total registered accounts over the last 30 days"
              data={initialData.signupSeries}
              valueKey="cumulative"
              accentColor="#187f9e"
            />
            <AreaTimeChart
              title="Daily Sign-in Activity"
              subtitle="Unique users by most recent sign-in (last 14 days)"
              data={initialData.activitySeries}
              valueKey="value"
              accentColor="#10b981"
            />
          </div>

          {initialData.supabaseTelemetry.apiRequestsSeries.length > 0 && (
            <AreaTimeChart
              title="Supabase API Requests"
              subtitle="Daily REST, Auth, Storage, and Realtime requests"
              data={initialData.supabaseTelemetry.apiRequestsSeries}
              valueKey="value"
              accentColor="#6366f1"
            />
          )}

          {/* Donut Charts Row */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DonutRingChart
              title="Database Rows by Table"
              centerValue={initialData.totalDatabaseRows.toLocaleString()}
              centerLabel="Total rows"
              segments={tableDonutSegments}
            />
            <DonutRingChart
              title="Feedback Breakdown"
              centerValue={String(feedbackItems.length)}
              centerLabel="Total items"
              segments={
                feedbackDonutSegments.length > 0
                  ? feedbackDonutSegments
                  : [{ label: "No feedback yet", value: 1, color: "#94a3b8" }]
              }
            />
          </div>

          {/* Onboarding + Year Distribution + Top Programs */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Onboarding Funnel
              </h2>
              <div className="mt-3 space-y-2 text-xs">
                {[
                  {
                    label: "Completed",
                    count: initialData.userStats.onboardedCount,
                    tone: "bg-emerald-500",
                  },
                  {
                    label: "Skipped",
                    count: initialData.userStats.skippedCount,
                    tone: "bg-amber-500",
                  },
                  {
                    label: "Pending",
                    count: initialData.userStats.pendingCount,
                    tone: "bg-slate-400",
                  },
                ].map((row) => {
                  const pct =
                    initialData.userStats.totalUsers > 0
                      ? Math.round(
                          (row.count / initialData.userStats.totalUsers) * 100,
                        )
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex justify-between text-ink-secondary">
                        <span>{row.label}</span>
                        <span className="font-mono tabular-nums">
                          {row.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-subtle">
                        <div
                          className={`h-full rounded-full ${row.tone}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Year of Study
              </h2>
              <div className="mt-3 space-y-2 text-xs">
                {initialData.userStats.yearDistribution.map((row) => {
                  const pct =
                    initialData.userStats.totalUsers > 0
                      ? Math.round(
                          (row.count / initialData.userStats.totalUsers) * 100,
                        )
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex justify-between text-ink-secondary">
                        <span>{row.label}</span>
                        <span className="font-mono tabular-nums">
                          {row.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-subtle">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Top Degree Programs
              </h2>
              {initialData.userStats.topPrograms.length === 0 ? (
                <p className="mt-3 text-xs text-ink-muted">
                  No degree programs selected yet.
                </p>
              ) : (
                <div className="mt-3 space-y-1.5 text-xs">
                  {initialData.userStats.topPrograms.map((p) => (
                    <div
                      key={p.label}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-ink-secondary">
                        {p.label}
                      </span>
                      <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink tabular-nums">
                        {p.count}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Supabase Table Row Counts */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Supabase Tables ({initialData.tableCounts.length})
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {tableCategories.map(([category, tables]) => (
                <div
                  key={category}
                  className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3"
                >
                  <div className="mb-2 text-[11px] font-semibold text-ink">
                    {category}
                  </div>
                  <div className="space-y-1">
                    {tables.map((t) => (
                      <div
                        key={t.table}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-code truncate text-[11.5px] text-ink-secondary">
                          {t.table}
                        </span>
                        <span className="font-mono text-[11.5px] font-medium text-ink tabular-nums">
                          {t.rows !== null ? t.rows.toLocaleString() : "—"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Feedback */}
      {tab === "feedback" && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={fbSearch}
              onChange={(e) => setFbSearch(e.target.value)}
              placeholder="Search title, description, page, or email..."
              className="min-w-[220px] flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            <SelectDropdown
              ariaLabel="Filter feedback type"
              value={fbKind}
              onChange={setFbKind}
              className="w-36"
              options={[
                { value: "all", label: "All Types" },
                { value: "bug", label: "Bug Reports" },
                { value: "feature", label: "Features" },
              ]}
            />
            <SelectDropdown
              ariaLabel="Filter feedback status"
              value={fbStatus}
              onChange={setFbStatus}
              className="w-36"
              options={[
                { value: "all", label: "All Statuses" },
                { value: "open", label: "Open" },
                { value: "in_progress", label: "In Progress" },
                { value: "planned", label: "Planned" },
                { value: "resolved", label: "Resolved" },
                { value: "completed", label: "Completed" },
                { value: "closed", label: "Closed" },
                { value: "declined", label: "Declined" },
              ]}
            />
          </div>

          {filteredFeedback.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-8 text-center text-xs text-ink-muted">
              No feedback items match these filters.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredFeedback.map((item) => {
                const key = `${item.kind}:${item.id}`;
                const statusOpts =
                  item.kind === "bug"
                    ? BUG_STATUS_OPTIONS
                    : FEATURE_STATUS_OPTIONS;
                return (
                  <div
                    key={key}
                    className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                              item.kind === "bug"
                                ? "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                : "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                            }`}
                          >
                            {item.kind === "bug" ? "Bug" : "Feature"}
                          </span>
                          {item.pageArea && (
                            <span className="rounded-md bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-medium text-ink-secondary">
                              {item.pageArea}
                            </span>
                          )}
                          <span className="text-[11px] text-ink-muted">
                            {item.isAnonymous || !item.contactEmail
                              ? "Anonymous"
                              : item.contactEmail}{" "}
                            · {formatDateTime(item.createdAt)}
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-sm font-semibold text-ink">
                          {item.title}
                        </h3>
                        <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary">
                          {item.description}
                        </p>
                        {item.attachmentUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewImage({
                                url: item.attachmentUrl!,
                                name: item.attachmentName ?? "Screenshot",
                              })
                            }
                            className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-accent-ink hover:border-line-strong"
                          >
                            View Attachment (
                            {item.attachmentName ?? "screenshot"}) ↗
                          </button>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <SelectDropdown
                          ariaLabel="Feedback status"
                          value={item.status}
                          disabled={updatingFbKey === key}
                          onChange={(val) => void handleStatusChange(item, val)}
                          align="right"
                          className="w-32"
                          options={statusOpts}
                        />
                        <button
                          type="button"
                          disabled={updatingFbKey === key}
                          onClick={() => void handleDeleteFeedback(item)}
                          className="rounded-lg border border-danger-line bg-surface px-2.5 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Users & Usage */}
      {tab === "users" && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search by email, name, or degree program..."
              className="min-w-[220px] flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            <SelectDropdown
              ariaLabel="Sort users"
              value={userSort}
              onChange={setUserSort}
              className="w-44"
              options={[
                { value: "lastSignIn", label: "Sort: Last Sign-in" },
                { value: "courses", label: "Sort: Schedule Courses" },
                { value: "plans", label: "Sort: Degree Plans" },
                { value: "joined", label: "Sort: Joined Date" },
              ]}
            />
          </div>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-sm)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line-subtle bg-surface-subtle/60 text-[11px] font-semibold text-ink-muted">
                  <th className="px-3 py-2.5">User</th>
                  <th className="px-3 py-2.5">Year / Program</th>
                  <th className="px-3 py-2.5">Onboarding</th>
                  <th className="px-3 py-2.5 text-right">Plans</th>
                  <th className="px-3 py-2.5 text-right">Courses</th>
                  <th className="px-3 py-2.5">Last Sign-in</th>
                  <th className="px-3 py-2.5">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {filteredUsers.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => setSelectedUser(u)}
                    className="cursor-pointer transition-colors hover:bg-surface-subtle/70"
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium text-ink">
                        {u.fullName || "Unnamed"}
                      </div>
                      <div className="font-mono text-[11px] text-ink-muted">
                        {u.email}
                      </div>
                    </td>
                    <td className="max-w-[240px] px-3 py-2">
                      <div className="text-ink-secondary">
                        {u.yearOfStudy
                          ? u.yearOfStudy >= 4
                            ? "Year 4+"
                            : `Year ${u.yearOfStudy}`
                          : "—"}
                      </div>
                      <div className="truncate text-[11px] text-ink-muted">
                        {u.degreeProgramName || "No program"}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium capitalize ${
                          u.onboardingStatus === "completed"
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : u.onboardingStatus === "skipped"
                              ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                              : "bg-surface-subtle text-ink-muted"
                        }`}
                      >
                        {u.onboardingStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                      {u.degreePlansCount}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-ink">
                      {u.scheduleCoursesCount}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-ink-secondary">
                      {formatDateTime(u.lastSignInAt)}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-ink-muted">
                      {formatDate(u.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Catalog & Offerings */}
      {tab === "catalog" && (
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {initialData.termStats.map((t) => (
            <div
              key={t.term}
              className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-sm)]"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">
                  {TERM_LABELS[t.term] ?? t.term}
                </h2>
                <span className="font-mono text-[11px] text-ink-muted">
                  {t.term}
                </span>
              </div>
              <div className="mt-3 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Total Sections</span>
                  <span className="font-mono font-semibold text-ink tabular-nums">
                    {t.sections.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Open Sections</span>
                  <span className="font-mono font-medium text-emerald-700 tabular-nums dark:text-emerald-400">
                    {t.openSeats.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Full Sections</span>
                  <span className="font-mono font-medium text-rose-600 tabular-nums dark:text-rose-400">
                    {t.fullSections.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">
                    Sections w/ Waitlisted Students
                  </span>
                  <span className="font-mono font-medium text-amber-700 tabular-nums dark:text-amber-400">
                    {t.waitlistedSections} ({t.totalWaitCount} total)
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Individual User Inspector Modal */}
      {selectedUser && (
        <div
          {...userModalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-modal-title"
          className="fixed inset-0 z-[1300] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-5 text-ink shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-line-subtle pb-3">
              <div>
                <h2
                  id="admin-user-modal-title"
                  className="text-base font-semibold text-ink"
                >
                  {selectedUser.fullName || selectedUser.email}
                </h2>
                <p className="font-mono text-xs text-ink-muted">
                  {selectedUser.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                aria-label="Close user inspector"
                className="rounded-lg p-1 text-sm text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                &times;
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2.5">
                <div className="text-[10.5px] text-ink-muted">Year</div>
                <div className="mt-0.5 font-semibold text-ink">
                  {selectedUser.yearOfStudy ?? "—"}
                </div>
              </div>
              <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2.5">
                <div className="text-[10.5px] text-ink-muted">Last Sign-in</div>
                <div className="mt-0.5 font-semibold text-ink">
                  {formatDateTime(selectedUser.lastSignInAt)}
                </div>
              </div>
              <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2.5">
                <div className="text-[10.5px] text-ink-muted">Degree Plans</div>
                <div className="mt-0.5 font-mono font-semibold text-ink tabular-nums">
                  {selectedUser.degreePlansCount}
                </div>
              </div>
              <div className="rounded-xl border border-line-subtle bg-surface-subtle/60 p-2.5">
                <div className="text-[10.5px] text-ink-muted">
                  Saved Courses
                </div>
                <div className="mt-0.5 font-mono font-semibold text-ink tabular-nums">
                  {selectedUser.plannedCoursesCount} planned ·{" "}
                  {selectedUser.completedCoursesCount} done
                </div>
              </div>
            </div>

            {/* Saved Degree Plans */}
            <div className="mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Saved Degree Plans ({selectedUser.plans.length})
              </h3>
              {selectedUser.plans.length === 0 ? (
                <p className="mt-1.5 text-xs text-ink-muted">
                  No saved degree plans.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {selectedUser.plans.map((plan) => (
                    <div
                      key={plan.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-line-subtle bg-surface-subtle/50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink">
                          {plan.degreeName}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          Catalog {plan.catalogYear ?? "—"} · Start{" "}
                          {plan.startYear ?? "—"} · Updated{" "}
                          {formatDateTime(plan.updatedAt)}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-medium text-ink tabular-nums">
                        {plan.totalCourses} courses
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Saved Schedule Courses */}
            <div className="mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Schedule &amp; Completed Courses ({selectedUser.courses.length})
              </h3>
              {selectedUser.courses.length === 0 ? (
                <p className="mt-1.5 text-xs text-ink-muted">
                  No saved courses.
                </p>
              ) : (
                <div className="mt-2 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-line-subtle bg-surface-subtle/40 p-2.5">
                  {selectedUser.courses.map((c, idx) => (
                    <span
                      key={`${c.semester}-${c.courseCode}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-ink"
                    >
                      <strong>{c.courseCode}</strong>
                      <span className="text-[10px] text-ink-muted">
                        {c.semester} · {c.status}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Feedback Attachment Preview Modal */}
      {previewImage && (
        <div
          {...imageModalBackdrop}
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-4xl overflow-auto rounded-2xl border border-line bg-surface p-3 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="truncate text-xs font-medium text-ink">
                {previewImage.name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="rounded-lg px-2 py-0.5 text-sm text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                &times;
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewImage.url}
              alt={previewImage.name}
              className="max-h-[80vh] rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </main>
  );
}
