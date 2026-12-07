import { NextResponse, connection } from "next/server";

import {
  SCHEDULE_TERMS,
  getDefaultScheduleTerm,
  getTermScheduleCatalog,
} from "@/lib/schedule-queries";

const VALID_TERMS = new Set(SCHEDULE_TERMS.map((t) => t.code));
const MAX_CRNS = 30;

const WEEKDAY_INDEX: Record<string, 1 | 2 | 3 | 4 | 5> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
};

export interface MiniMeetingSlot {
  dayIndex: 1 | 2 | 3 | 4 | 5;
  startMinutes: number;
  endMinutes: number;
}

export async function GET(request: Request) {
  await connection();

  try {
    const { searchParams } = new URL(request.url);
    const requestedTerm = searchParams.get("term")?.trim();
    const term =
      requestedTerm && VALID_TERMS.has(requestedTerm)
        ? requestedTerm
        : getDefaultScheduleTerm();

    const crnsRaw = searchParams.get("crns")?.trim() ?? "";
    if (!crnsRaw) {
      return NextResponse.json(
        { meetingsByCrn: {} },
        {
          headers: {
            "Cache-Control":
              "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
          },
        },
      );
    }

    const crnSet = new Set<string>();
    for (const part of crnsRaw.split(",")) {
      if (crnSet.size >= MAX_CRNS) break;
      const clean = part.trim();
      if (/^\d+$/.test(clean)) crnSet.add(clean);
    }

    if (crnSet.size === 0) {
      return NextResponse.json(
        { meetingsByCrn: {} },
        {
          headers: {
            "Cache-Control":
              "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
          },
        },
      );
    }

    const catalog = await getTermScheduleCatalog(term);
    const meetingsByCrn: Record<string, MiniMeetingSlot[]> = {};

    for (const course of catalog.courses) {
      for (const sec of course.sections) {
        if (!crnSet.has(sec.crn)) continue;
        const slots: MiniMeetingSlot[] = [];
        for (const m of sec.meetings) {
          const dayIndex = WEEKDAY_INDEX[m.day];
          if (!dayIndex || m.endMinutes <= m.startMinutes) continue;
          slots.push({
            dayIndex,
            startMinutes: m.startMinutes,
            endMinutes: m.endMinutes,
          });
        }
        if (slots.length > 0) {
          meetingsByCrn[sec.crn] = slots;
        }
      }
    }

    return NextResponse.json(
      { meetingsByCrn },
      {
        headers: {
          "Cache-Control":
            "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
        },
      },
    );
  } catch (error) {
    console.error("Failed to fetch section meetings:", error);
    return NextResponse.json(
      { error: "Failed to load section meetings" },
      { status: 500 },
    );
  }
}
