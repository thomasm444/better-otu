import { NextResponse } from "next/server";

import {
  deleteFeedbackItem,
  requireAdminUser,
  updateFeedbackStatus,
} from "@/lib/admin-server";

export async function PATCH(request: Request) {
  const adminUser = await requireAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { kind?: unknown; id?: unknown; status?: unknown };
  try {
    body = (await request.json()) as {
      kind?: unknown;
      id?: unknown;
      status?: unknown;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const kind = body.kind === "bug" || body.kind === "feature" ? body.kind : null;
  const id = typeof body.id === "number" ? body.id : Number(body.id);
  const status = typeof body.status === "string" ? body.status.trim() : "";

  if (!kind || !Number.isFinite(id) || id <= 0 || !status) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    await updateFeedbackStatus({ kind, id, status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Update failed" },
      { status: 400 },
    );
  }
}

export async function DELETE(request: Request) {
  const adminUser = await requireAdminUser();
  if (!adminUser) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { kind?: unknown; id?: unknown };
  try {
    body = (await request.json()) as { kind?: unknown; id?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const kind = body.kind === "bug" || body.kind === "feature" ? body.kind : null;
  const id = typeof body.id === "number" ? body.id : Number(body.id);

  if (!kind || !Number.isFinite(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    await deleteFeedbackItem({ kind, id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Delete failed" },
      { status: 400 },
    );
  }
}
