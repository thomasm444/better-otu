import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { AdminDashboardClient } from "./_components/admin-dashboard-client";
import { getAdminDashboardData, requireAdminUser } from "@/lib/admin-server";

export const metadata: Metadata = {
  title: "Admin Panel — Better OTU",
  robots: { index: false, follow: false },
};

async function AdminContent() {
  await connection();
  const adminUser = await requireAdminUser();
  if (!adminUser || !adminUser.email) {
    redirect("/");
  }

  const data = await getAdminDashboardData(adminUser.email);
  return <AdminDashboardClient initialData={data} />;
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-8 sm:px-6">
          <div className="h-7 w-40 animate-pulse rounded-lg bg-surface-subtle" />
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-2xl border border-line bg-surface-subtle"
              />
            ))}
          </div>
        </div>
      }
    >
      <AdminContent />
    </Suspense>
  );
}
