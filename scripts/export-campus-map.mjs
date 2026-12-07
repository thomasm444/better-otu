#!/usr/bin/env node
/**
 * Exports the static campus map GeoJSON FeatureCollection from Supabase into
 * `public/data/campus-map.json` so `/campus-map` serves it directly from
 * Vercel's static CDN with zero runtime PostgREST egress.
 *
 * Usage:
 *   node --env-file=.env.local scripts/export-campus-map.mjs
 */

import fs from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { buildOptimizedCampusMapOutputs } from "./optimize-campus-map-static.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY. Run with: node --env-file=.env.local scripts/export-campus-map.mjs",
  );
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PAGE_SIZE = 1000;
const U5_EXTRA_SUB_ROOMS = [
  "U5-39",
  "U5-40",
  "U5-53",
  "U5-69A",
  "U5-69B",
  "U5-70A",
  "U5-70B",
];
const UP_EXTRA_SUB_ROOMS = ["PAV1501", "PAV1502"];

const SPACE_PATCHES = {
  "4d49d7bc6d0a4ebb85b961f8": {
    externalId: "CHA126",
    name: "Alger Family Lobby",
    roomType: "Atrium",
  },
  "714f885bcd4142a6a8831ecd": {
    externalId: "SHA_ATR",
    name: "Tribute Communities Lobby",
    roomType: "Atrium",
  },
  "959b61bfde3a4b19ba7ac90a": {
    externalId: "REG100",
    name: "Regent Theatre — Main Hall",
    roomType: "Lecture Hall",
  },
};

const SPACE_DISPLAY_OVERRIDES = {
  BIT1000: { name: "Vanhaverbeke Family Atrium", roomType: "Atrium" },
  BIT2075: { name: "BIT Mezzanine", roomType: "Mezzanine" },
  CHA205: { name: "DTA 2nd Floor Atrium", roomType: "Atrium" },
  ERC1000: { name: "ERC Atrium", roomType: "Atrium" },
  SCI1200: { name: "Founding Deans Atrium", roomType: "Atrium" },
  SHA009: { name: "Mitch Frazer Foyer", roomType: "Open Space" },
};

const ROOM_CODE_ALIASES = {
  BIT_ATR: "BIT1000",
  BIT_MEZ: "BIT2075",
  ERC_ATR: "ERC1000",
  SCI_W_ATR: "SCI1200",
  CHA_2_ATR: "CHA205",
  CHA_L: "CHA126",
  SHA_ATR: "SHA_ATR",
  SHA_CCL: "SHA009",
  1020: "SIR1020",
  1303: "SIR1303",
  1311: "SIR1311",
  SIR2020A: "SIR2020",
  SIR2020B: "SIR2020",
  CC2402: "CCB2402WS",
  CC2403: "CCB2403WS",
  CC2404: "CCB2404WS",
  CC2405: "CCB2405WS",
  CC2406: "CCB2406WS",
  CC2407: "CCB2407WS",
  EENG304: "ENG3040",
};

const VIRTUAL_ROOM_CODES = new Set([
  "SYN",
  "OFFSITE",
  "ASYNCHRONOUS",
  "SYNCHRONOUS ONLINE",
]);

const ROOM_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function compareText(a, b) {
  return a.localeCompare(b, "en");
}

function getEffectiveExternalId(id, externalId) {
  return SPACE_PATCHES[id]?.externalId ?? externalId;
}

function normalizeBookingUuid(candidate) {
  return typeof candidate === "string" && ROOM_UUID_RE.test(candidate.trim())
    ? candidate.trim()
    : null;
}

function getContainerSubRooms(externalId, dbSubRooms) {
  const merged = new Set(dbSubRooms ?? []);
  if (externalId === "U5") {
    for (const r of U5_EXTRA_SUB_ROOMS) merged.add(r);
  } else if (externalId === "UP") {
    for (const r of UP_EXTRA_SUB_ROOMS) merged.add(r);
  }
  return Array.from(merged).sort(compareText);
}

function resolveRoomTarget(rawRoom, extSet, rbdBuildingMap, subRoomSet) {
  const room = (rawRoom ?? "").trim();
  if (!room) return { kind: "virtual" };
  const upper = room.toUpperCase();
  if (VIRTUAL_ROOM_CODES.has(upper)) return { kind: "virtual" };

  if (upper === "SIR2010") {
    const ids = ["SIR2010A", "SIR2010B"].filter((id) => extSet.has(id));
    if (ids.length > 0) return { kind: "spaces", ids };
  }
  if (upper === "GYM 1/2" && extSet.has("G101")) {
    return { kind: "spaces", ids: ["G101"] };
  }
  if (upper === "GYM 3/4/5" && extSet.has("G1001")) {
    return { kind: "spaces", ids: ["G1001"] };
  }

  const aliased = ROOM_CODE_ALIASES[upper];
  if (aliased) {
    if (subRoomSet.has(aliased)) return { kind: "subroom", ids: [aliased] };
    if (extSet.has(aliased)) return { kind: "spaces", ids: [aliased] };
  }

  if (subRoomSet.has(room)) return { kind: "subroom", ids: [room] };
  if (extSet.has(room)) return { kind: "spaces", ids: [room] };

  const compact = room.replace(/\s+/g, "");
  if (compact !== room) {
    if (subRoomSet.has(compact)) return { kind: "subroom", ids: [compact] };
    if (extSet.has(compact)) return { kind: "spaces", ids: [compact] };
  }
  if (room.startsWith("CC") && !room.startsWith("CCB")) {
    const candidate = `CCB${room.slice(2)}`;
    if (extSet.has(candidate)) return { kind: "spaces", ids: [candidate] };
  }
  const rbdBldg = rbdBuildingMap[room];
  if (rbdBldg) {
    const candidate = `${rbdBldg}${room}`;
    if (extSet.has(candidate)) return { kind: "spaces", ids: [candidate] };
  }
  return { kind: "unmapped", ids: [room] };
}

async function collectPages(fetchPage) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const res = await fetchPage(from, from + PAGE_SIZE - 1);
    if (res.error) throw new Error(res.error.message);
    const page = res.data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function collectPagesById(fetchPage, pageSize = PAGE_SIZE) {
  const rows = [];
  let lastId = null;
  for (;;) {
    const res = await fetchPage(lastId, pageSize);
    if (res.error) throw new Error(res.error.message);
    const page = res.data ?? [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
    lastId = page[page.length - 1].id;
  }
}

async function main() {
  console.log("Fetching static campus map data from Supabase...");

  const [spaceRows, rbdRows, unmappedRes, libRes] = await Promise.all([
    collectPagesById((lastId, limit) => {
      let query = supabase
        .from("campus_spaces")
        .select(
          "id, name, external_id, building, floor, floor_name, venue, room_type, capacity, min_capacity, capacity_source, config_type, is_building_container, has_schedule, is_library_room, geometry, sub_rooms",
        )
        .order("id", { ascending: true })
        .limit(limit);
      if (lastId !== null) query = query.gt("id", lastId);
      return query;
    }, 300),
    collectPages((from, to) =>
      supabase
        .from("room_booking_details")
        .select("room, building, room_type, capacity, booking_uuid:raw_data->>rowId")
        .order("room", { ascending: true })
        .range(from, to),
    ),
    supabase
      .from("campus_unmapped_spaces")
      .select("room_id, building, room_type, capacity, description")
      .order("room_id", { ascending: true }),
    supabase
      .from("library_study_rooms")
      .select("room_id, min_capacity, max_capacity"),
  ]);

  if (unmappedRes.error) throw new Error(unmappedRes.error.message);
  if (libRes.error) throw new Error(libRes.error.message);

  const rbdMap = new Map();
  const rbdBuildingMap = {};
  for (const r of rbdRows) {
    rbdMap.set(r.room, r);
    const aliased = ROOM_CODE_ALIASES[r.room.toUpperCase()];
    if (aliased && !rbdMap.has(aliased)) rbdMap.set(aliased, r);
    if (r.building) rbdBuildingMap[r.room] = r.building;
  }

  const libMap = new Map();
  for (const l of libRes.data ?? []) {
    libMap.set(l.room_id, l);
  }

  const extSet = new Set();
  const subRoomSet = new Set([...U5_EXTRA_SUB_ROOMS, ...UP_EXTRA_SUB_ROOMS]);
  for (const row of spaceRows) {
    const eid = getEffectiveExternalId(row.id, row.external_id);
    if (eid) extSet.add(eid);
    if (row.is_building_container && row.sub_rooms) {
      for (const sr of row.sub_rooms) subRoomSet.add(sr);
    }
  }

  const extraScheduledTargets = new Set([
    "SIR2010A",
    "SIR2010B",
    "SIR2020",
    "REG100",
  ]);
  for (const room of rbdMap.keys()) {
    const resolved = resolveRoomTarget(room, extSet, rbdBuildingMap, subRoomSet);
    if (resolved.kind === "spaces") {
      for (const id of resolved.ids) extraScheduledTargets.add(id);
    }
  }

  const features = [];
  for (const row of spaceRows) {
    if (!row.geometry) continue;
    const patch = SPACE_PATCHES[row.id];
    const eid = patch?.externalId ?? row.external_id;
    const displayOverride = eid ? SPACE_DISPLAY_OVERRIDES[eid] : undefined;
    const libInfo = eid ? libMap.get(eid) : undefined;
    const rbdCandidate = eid
      ? (rbdMap.get(eid) ??
        (eid.startsWith("CCB") ? rbdMap.get(`CC${eid.slice(3)}`) : undefined))
      : undefined;
    const rbdInfo =
      rbdCandidate &&
      (!rbdCandidate.building || !row.building || rbdCandidate.building === row.building)
        ? rbdCandidate
        : undefined;

    const isLibraryRoom = Boolean(row.is_library_room || libInfo);
    const hasSchedule = Boolean(
      row.has_schedule ||
        isLibraryRoom ||
        (eid && extraScheduledTargets.has(eid)),
    );

    const capacity =
      libInfo?.max_capacity ?? row.capacity ?? rbdInfo?.capacity ?? null;
    const minCapacity = libInfo?.min_capacity ?? row.min_capacity ?? null;
    const capacitySource = libInfo
      ? "Library Study Rooms"
      : (row.capacity_source ??
        (rbdInfo?.capacity != null ? "Room Booking System" : null));

    let rooms;
    let roomsData;
    if (row.is_building_container) {
      rooms = getContainerSubRooms(eid, row.sub_rooms);
      roomsData = {};
      for (const rid of rooms) {
        const subRbd = rbdMap.get(rid);
        roomsData[rid] = {
          roomId: rid,
          capacity: subRbd?.capacity ?? null,
          capacitySource:
            subRbd?.capacity != null ? "Room Booking System" : null,
          type: subRbd?.room_type || row.room_type || "Classroom",
          isBookable: Boolean(subRbd),
          bookingUuid: normalizeBookingUuid(subRbd?.booking_uuid),
        };
      }
    }

    features.push({
      type: "Feature",
      id: row.id,
      geometry: row.geometry,
      properties: {
        name: patch?.name ?? displayOverride?.name ?? row.name,
        externalId: eid,
        floor: row.floor,
        floorName: row.floor_name,
        building: row.building,
        venue: row.venue,
        type: patch?.roomType ?? displayOverride?.roomType ?? row.room_type,
        capacity,
        minCapacity,
        capacitySource,
        configType: row.config_type,
        isBuildingContainer: row.is_building_container,
        hasSchedule,
        isLibraryRoom,
        isBookable: Boolean(rbdInfo),
        bookingUuid: normalizeBookingUuid(rbdInfo?.booking_uuid),
        ...(rooms ? { rooms } : {}),
        ...(roomsData ? { roomsData } : {}),
      },
    });
  }

  const unmappedDetailedRes = (unmappedRes.data ?? [])
    .filter(
      (u) =>
        resolveRoomTarget(u.room_id, extSet, rbdBuildingMap, subRoomSet).kind ===
        "unmapped",
    )
    .map((u) => ({
      roomId: u.room_id,
      building: u.building ?? "",
      roomType: u.room_type ?? "",
      capacity: u.capacity ?? "",
      description: u.description ?? "",
    }));

  const buildingNames = {};
  const stripTrailingCode = (name, code) => {
    const suffix = ` (${code})`;
    return name.toUpperCase().endsWith(suffix)
      ? name.slice(0, -suffix.length).trim()
      : name.trim();
  };

  for (const feat of features) {
    const props = feat.properties;
    if (!props.isBuildingContainer) continue;
    const code = props.building?.trim().toUpperCase();
    const rawName = props.name?.trim();
    if (!code || !rawName) continue;
    const cleaned = stripTrailingCode(rawName, code);
    if (cleaned && cleaned.toUpperCase() !== code && !buildingNames[code]) {
      buildingNames[code] = cleaned;
    }
  }

  const output = {
    type: "FeatureCollection",
    features,
    unmappedDetailedRes,
    buildingNames,
  };

  const { fullOutput, scheduledOutput } = buildOptimizedCampusMapOutputs(output);

  const outDir = path.join(process.cwd(), "public", "data");
  const outPath = path.join(outDir, "campus-map.json");
  const scheduledPath = path.join(outDir, "campus-map-scheduled.json");
  await fs.mkdir(outDir, { recursive: true });
  const json = JSON.stringify(fullOutput);
  const scheduledJson = JSON.stringify(scheduledOutput);
  await Promise.all([
    fs.writeFile(outPath, json, "utf8"),
    fs.writeFile(scheduledPath, scheduledJson, "utf8"),
  ]);

  console.log(
    `Wrote ${fullOutput.features.length} features (${(Buffer.byteLength(json) / (1024 * 1024)).toFixed(2)} MB) to ${outPath}`,
  );
  console.log(
    `Wrote ${scheduledOutput.features.length} scheduled features (${(Buffer.byteLength(scheduledJson) / 1024).toFixed(1)} KB) to ${scheduledPath}`,
  );
}

main().catch((err) => {
  console.error("Failed to export campus map:", err);
  process.exit(1);
});
