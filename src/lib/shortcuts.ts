"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import {
  fetchStudentProfile,
  invalidateStudentProfileCache,
} from "@/lib/student-courses";

export type ShortcutTabId = "schedule" | "map" | "planner";

export type ShortcutActionId =
  | "schedule.toggleEdit"
  | "schedule.undo"
  | "schedule.commitGrid"
  | "schedule.cancelGrid"
  | "map.focusSearch"
  | "map.toggleBookable"
  | "map.closeActive"
  | "planner.closeModal";

export type ShortcutMap = Record<ShortcutActionId, string>;

export interface ShortcutDefinition {
  id: ShortcutActionId;
  tab: ShortcutTabId;
  label: string;
  description: string;
  defaultBinding: string;
}

export interface MouseInteractionDoc {
  id: string;
  tab: ShortcutTabId;
  keys: string;
  label: string;
  description: string;
}

export const SHORTCUT_STORAGE_KEY = "better-otu:shortcuts:v1";
export const SHORTCUTS_CHANGE_EVENT = "better-otu:shortcuts-change";

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  "schedule.toggleEdit": "e",
  "schedule.undo": "mod+z",
  "schedule.commitGrid": "Enter",
  "schedule.cancelGrid": "Escape",
  "map.focusSearch": "/",
  "map.toggleBookable": "b",
  "map.closeActive": "Escape",
  "planner.closeModal": "Escape",
};

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  // Schedule
  {
    id: "schedule.toggleEdit",
    tab: "schedule",
    label: "Toggle Edit Mode",
    description:
      "Enter or exit Edit Mode. Exiting with unsaved changes automatically saves your schedule.",
    defaultBinding: "e",
  },
  {
    id: "schedule.undo",
    tab: "schedule",
    label: "Undo Last Change",
    description:
      "Reverts your last unsaved edit (adding/removing courses, switching sections, or editing blocked times).",
    defaultBinding: "mod+z",
  },
  {
    id: "schedule.commitGrid",
    tab: "schedule",
    label: "Confirm Grid Selection",
    description:
      "Commits all selected sections in Showing on Grid and closes the section picker.",
    defaultBinding: "Enter",
  },
  {
    id: "schedule.cancelGrid",
    tab: "schedule",
    label: "Cancel / Revert Grid Selection",
    description:
      "Closes active popups or reverts unconfirmed Showing on Grid selections back to their previous state.",
    defaultBinding: "Escape",
  },

  // Campus Map
  {
    id: "map.focusSearch",
    tab: "map",
    label: "Focus Room & Building Search",
    description:
      "Jumps directly to the room and building search bar to filter rooms by code or name.",
    defaultBinding: "/",
  },
  {
    id: "map.toggleBookable",
    tab: "map",
    label: "Toggle Bookable Study Rooms",
    description:
      "Opens or closes the bookable study rooms panel for library and group study spaces.",
    defaultBinding: "b",
  },
  {
    id: "map.closeActive",
    tab: "map",
    label: "Close Active Drawer or Panel",
    description:
      "Dismisses the room details drawer, search dropdown, or bookable rooms panel.",
    defaultBinding: "Escape",
  },

  // Degree Planner
  {
    id: "planner.closeModal",
    tab: "planner",
    label: "Close Modal or Confirmation",
    description:
      "Closes the course picker, course details modal, or removal confirmation dialog.",
    defaultBinding: "Escape",
  },
];

export const MOUSE_INTERACTIONS: MouseInteractionDoc[] = [
  // Schedule
  {
    id: "schedule.mouse.searchEnter",
    tab: "schedule",
    keys: "Enter (Lookup Search)",
    label: "Add Top Search Result",
    description:
      "In Edit Mode, pressing Enter in the Course Lookup search bar immediately adds the top matching course and shows multi-section options on the grid.",
  },
  {
    id: "schedule.mouse.completedArrows",
    tab: "schedule",
    keys: "↑ / ↓ (Completed Search)",
    label: "Navigate Completed Suggestions",
    description:
      "Moves through the completed-course autocomplete list; press Esc to clear the search input.",
  },
  {
    id: "schedule.mouse.edit",
    tab: "schedule",
    keys: "Ctrl/Cmd + Click (Grid)",
    label: "Enter Edit Mode",
    description:
      "Quickly switches from View Mode into Edit Mode when clicking anywhere on the timetable.",
  },
  {
    id: "schedule.mouse.showAll",
    tab: "schedule",
    keys: "Ctrl/Cmd + Click (Course)",
    label: "Show Component Sections on Grid",
    description:
      "In Edit Mode, opens all available sections for that exact Lecture, Lab, or Tutorial on the timetable.",
  },
  {
    id: "schedule.mouse.pickAndClose",
    tab: "schedule",
    keys: "Ctrl/Cmd + Click (Option)",
    label: "Select Section & Close Picker",
    description:
      "Selects that section and hides the remaining options for that component type.",
  },
  {
    id: "schedule.mouse.gridCommit",
    tab: "schedule",
    keys: "Click (Empty Grid)",
    label: "Confirm Grid Selections",
    description:
      "While Showing on Grid is open, clicking empty timetable space commits your selected sections.",
  },
  {
    id: "schedule.mouse.middleRemove",
    tab: "schedule",
    keys: "Middle-Click (Block)",
    label: "Remove Block Immediately",
    description:
      "In Edit Mode, removes a course block, custom block, or blocked time slot without a confirmation popup.",
  },
  {
    id: "schedule.mouse.editBlocked",
    tab: "schedule",
    keys: "Click / Drag (Blocked Time)",
    label: "Edit or Resize Blocked Time",
    description:
      "Tap a blocked time slot to edit its exact start/end times and label, or drag its edges to resize.",
  },
  {
    id: "schedule.mouse.courseInfo",
    tab: "schedule",
    keys: "Click (Course Block)",
    label: "View Course Details & Instructor",
    description:
      "Opens course description, prerequisites, Academic Calendar link, and clickable RMP/salary info (in Star mode).",
  },

  // Campus Map
  {
    id: "map.mouse.room",
    tab: "map",
    keys: "Click (Room / Building)",
    label: "Inspect Live Room Availability",
    description:
      "Opens the room details drawer showing current occupancy, upcoming classes, and daily schedule.",
  },
  {
    id: "map.mouse.scrubber",
    tab: "map",
    keys: "Drag (Time Scrubber)",
    label: "Preview Any Time of Day",
    description:
      "Scrub across the day or week to see which classrooms are free or occupied at a specific time.",
  },

  // Degree Planner
  {
    id: "planner.mouse.tabTerms",
    tab: "planner",
    keys: "Tab / Shift + Tab (Picker)",
    label: "Switch Between Semesters",
    description:
      "Inside the Course Picker modal, cycles forward or backward through your semesters and keeps focus in the search bar.",
  },
  {
    id: "planner.mouse.enterAdd",
    tab: "planner",
    keys: "Enter (Picker Search)",
    label: "Add Top Search Result",
    description:
      "Pressing Enter in the Course Picker (or Equivalent Course) search bar immediately adds the top matching course to the selected term.",
  },
  {
    id: "planner.mouse.course",
    tab: "planner",
    keys: "Click (Course Card)",
    label: "View Official Course Details",
    description:
      "Opens full course description, credit hours, prerequisites, requirement buckets, and Academic Calendar link.",
  },
  {
    id: "planner.mouse.drag",
    tab: "planner",
    keys: "Drag & Drop",
    label: "Move Courses Between Terms",
    description:
      "Drag planned courses across semesters to reorganize your multi-year degree plan.",
  },
];

export function mergeWithDefaultShortcuts(
  raw: Record<string, unknown> | null | undefined,
): ShortcutMap {
  const merged: ShortcutMap = { ...DEFAULT_SHORTCUTS };
  if (!raw || typeof raw !== "object") return merged;
  for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]) {
    const val = raw[key];
    if (typeof val === "string" && val.trim().length > 0) {
      merged[key] = val.trim();
    }
  }
  return merged;
}

export function getStoredShortcuts(): ShortcutMap {
  if (typeof window === "undefined") return { ...DEFAULT_SHORTCUTS };
  try {
    const raw = window.localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SHORTCUTS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return mergeWithDefaultShortcuts(parsed);
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function setStoredShortcuts(next: ShortcutMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(
    new CustomEvent<ShortcutMap>(SHORTCUTS_CHANGE_EVENT, { detail: next }),
  );
}

export async function loadShortcutsFromProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<ShortcutMap> {
  const profile = await fetchStudentProfile(supabase, userId);
  const merged = mergeWithDefaultShortcuts(
    (profile?.shortcuts as Record<string, unknown> | null) ?? null,
  );
  setStoredShortcuts(merged);
  return merged;
}

export async function saveShortcutsToProfile(
  supabase: SupabaseClient,
  userId: string,
  next: ShortcutMap,
): Promise<void> {
  setStoredShortcuts(next);
  const overrides: Partial<Record<ShortcutActionId, string>> = {};
  for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutActionId[]) {
    if (next[key] !== DEFAULT_SHORTCUTS[key]) {
      overrides[key] = next[key];
    }
  }
  const { error } = await supabase
    .from("profiles")
    .update({ shortcuts: overrides })
    .eq("id", userId);
  if (error) throw error;
  invalidateStudentProfileCache(userId);
}

export function captureShortcutFromEvent(e: KeyboardEvent): string | null {
  if (
    e.key === "Control" ||
    e.key === "Meta" ||
    e.key === "Alt" ||
    e.key === "Shift"
  ) {
    return null;
  }

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("mod");
  if (e.altKey) parts.push("alt");
  if (e.shiftKey && e.key.length > 1) parts.push("shift");

  const key =
    e.key === " "
      ? "Space"
      : e.key.length === 1
        ? e.key.toLowerCase()
        : e.key;
  parts.push(key);
  return parts.join("+");
}

export function matchesShortcutEvent(
  e: KeyboardEvent,
  binding: string,
): boolean {
  if (!binding) return false;
  const tokens = binding.split("+");
  const targetKey = tokens[tokens.length - 1];
  const needsMod = tokens.includes("mod");
  const needsAlt = tokens.includes("alt");
  const needsShift = tokens.includes("shift");

  const hasMod = e.ctrlKey || e.metaKey;
  if (hasMod !== needsMod) return false;
  if (e.altKey !== needsAlt) return false;
  if (needsShift && !e.shiftKey) return false;
  if (!needsShift && targetKey.length > 1 && e.shiftKey) return false;

  const eventKey =
    e.key === " "
      ? "Space"
      : e.key.length === 1
        ? e.key.toLowerCase()
        : e.key;

  return eventKey === targetKey;
}

export function formatShortcutDisplay(binding: string): string {
  if (!binding) return "—";
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

  return binding
    .split("+")
    .map((part) => {
      if (part === "mod") return isMac ? "⌘" : "Ctrl";
      if (part === "alt") return isMac ? "⌥" : "Alt";
      if (part === "shift") return "Shift";
      if (part === "Escape") return "Esc";
      if (part === " ") return "Space";
      if (part.length === 1) return part.toUpperCase();
      return part;
    })
    .join(isMac ? "" : "+");
}

export function useShortcuts(): ShortcutMap {
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() =>
    getStoredShortcuts(),
  );

  useEffect(() => {
    setShortcuts(getStoredShortcuts());

    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<ShortcutMap>).detail;
      if (detail) setShortcuts(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHORTCUT_STORAGE_KEY) {
        setShortcuts(getStoredShortcuts());
      }
    };

    window.addEventListener(SHORTCUTS_CHANGE_EVENT, onUpdate);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SHORTCUTS_CHANGE_EVENT, onUpdate);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return shortcuts;
}
