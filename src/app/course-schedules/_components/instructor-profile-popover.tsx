"use client";

import React from "react";
import { createPortal } from "react-dom";

import { useBackdropClose } from "@/hooks/use-backdrop-close";
import type { ProfessorSalaryRecord, SectionRmpInfo } from "../types";
import { SalaryLineChart } from "./salary-line-chart";

export interface InstructorProfileState {
  name: string;
  courseCode: string;
  rmp: SectionRmpInfo | null;
  salaries: ProfessorSalaryRecord[];
  anchor: { left: number; top?: number; bottom?: number };
}

export function buildProfProfileAnchor(rect: DOMRect): {
  left: number;
  top?: number;
  bottom?: number;
} {
  const estimatedHeight = 430;
  const spaceBelow = window.innerHeight - rect.bottom;
  const spaceAbove = rect.top;
  const placeBelow = spaceBelow >= estimatedHeight || spaceBelow >= spaceAbove;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - 372));
  return placeBelow
    ? {
        left,
        top: Math.max(
          12,
          Math.min(rect.bottom + 6, window.innerHeight - estimatedHeight - 12),
        ),
      }
    : {
        left,
        bottom: Math.max(
          12,
          Math.min(
            window.innerHeight - rect.top + 6,
            window.innerHeight - estimatedHeight - 12,
          ),
        ),
      };
}

export function InstructorProfilePopover({
  profile,
  onClose,
}: {
  profile: InstructorProfileState | null;
  onClose: () => void;
}) {
  const backdropProps = useBackdropClose(onClose);

  if (!profile || typeof document === "undefined") return null;

  const rating = profile.rmp?.avgRating ?? null;
  const popoutTone =
    rating == null
      ? "border-slate-200/90 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      : rating >= 4.5
        ? "border-yellow-300 bg-yellow-50 text-yellow-950 dark:border-yellow-700/80 dark:bg-yellow-950/95 dark:text-yellow-50"
        : "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800/80 dark:bg-emerald-950/95 dark:text-emerald-50";

  const latestWithNames = [...profile.salaries]
    .reverse()
    .find((s) => s.firstName && s.lastName);
  const toSlug = (v: string) => v.trim().toLowerCase().replace(/\s+/g, "-");
  const sunshineUrl =
    latestWithNames?.firstName && latestWithNames?.lastName
      ? `https://www.ontariosunshinelist.com/people/${toSlug(latestWithNames.firstName)}-${toSlug(latestWithNames.lastName)}/ontario-tech-university`
      : null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[60]" {...backdropProps} />
      <div
        style={{
          left: profile.anchor.left,
          top: profile.anchor.top,
          bottom: profile.anchor.bottom,
        }}
        className={`fixed z-[70] max-h-[calc(100vh-24px)] w-[360px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border p-4 shadow-2xl backdrop-blur-sm ${popoutTone}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider opacity-75">
              Instructor Profile · {profile.courseCode}
            </div>
            <h3 className="mt-0.5 truncate text-sm font-semibold">
              {profile.name}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close professor profile"
            className="rounded-lg px-1.5 py-0.5 text-sm opacity-60 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
          >
            &times;
          </button>
        </div>

        <div className="mt-3 space-y-2.5">
          <div className="rounded-xl border border-black/10 bg-white/75 p-2.5 dark:border-white/10 dark:bg-black/25">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider opacity-70">
                RateMyProfessors Rating
              </div>
              {profile.rmp?.legacyId && (
                <a
                  href={`https://www.ratemyprofessors.com/professor/${profile.rmp.legacyId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10.5px] font-medium text-sky-700 hover:underline dark:text-sky-400"
                >
                  View on RMP ↗
                </a>
              )}
            </div>
            {profile.rmp && profile.rmp.avgRating !== null ? (
              <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg bg-white/90 p-1.5 shadow-2xs dark:bg-zinc-900/80">
                  <div className="text-sm font-bold">
                    {profile.rmp.avgRating.toFixed(1)}
                  </div>
                  <div className="text-[9.5px] opacity-70">Quality</div>
                </div>
                <div className="rounded-lg bg-white/90 p-1.5 shadow-2xs dark:bg-zinc-900/80">
                  <div className="text-sm font-bold">
                    {profile.rmp.avgDifficulty !== null
                      ? profile.rmp.avgDifficulty.toFixed(1)
                      : "—"}
                  </div>
                  <div className="text-[9.5px] opacity-70">Difficulty</div>
                </div>
                <div className="rounded-lg bg-white/90 p-1.5 shadow-2xs dark:bg-zinc-900/80">
                  <div className="text-sm font-bold">
                    {profile.rmp.wouldTakeAgainPercent !== null
                      ? `${Math.round(profile.rmp.wouldTakeAgainPercent)}%`
                      : "—"}
                  </div>
                  <div className="text-[9.5px] opacity-70">Take Again</div>
                </div>
                <div className="col-span-3 text-[10.5px] opacity-75">
                  Based on {profile.rmp.numRatings} rating
                  {profile.rmp.numRatings === 1 ? "" : "s"}
                </div>
              </div>
            ) : (
              <p className="mt-1 text-xs opacity-75">
                No RateMyProfessors rating available.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-black/10 bg-white/75 p-2.5 dark:border-white/10 dark:bg-black/25">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider opacity-70">
                Salary (Ontario Sunshine List)
              </div>
              {sunshineUrl && (
                <a
                  href={sunshineUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10.5px] font-medium text-sky-700 hover:underline dark:text-sky-400"
                >
                  View on Sunshine List ↗
                </a>
              )}
            </div>
            <SalaryLineChart salaries={profile.salaries} />
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
