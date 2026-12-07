#!/usr/bin/env node
/**
 * Optimizes `public/data/campus-map.json` (rounds polygon coordinates to 6 decimal
 * places, strips null/false defaults, and attaches `campusBuildings`) and emits
 * `public/data/campus-map-scheduled.json` containing only scheduled/bookable/container
 * features (~108 KB raw / ~19.5 KB gzipped vs 5.5 MB full floorplan).
 *
 * Usage:
 *   node scripts/optimize-campus-map-static.mjs
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAIN_NORTH_BUILDINGS = ["SCI", "ENG", "SIR", "SHA", "ERC", "BIT", "LIB"];
const MAIN_DOWNTOWN_BUILDINGS = ["REG", "CHA"];
const MAIN_NORTH_SET = new Set(MAIN_NORTH_BUILDINGS);
const MAIN_DOWNTOWN_SET = new Set(MAIN_DOWNTOWN_BUILDINGS);

function extractFirstLngLat(coords) {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  if (typeof coords[0] === "number" && typeof coords[1] === "number") {
    return [coords[0], coords[1]];
  }
  for (const item of coords) {
    const found = extractFirstLngLat(item);
    if (found) return found;
  }
  return null;
}

function getFeatureCampus(feature) {
  const venueRaw = String(feature.properties?.venue ?? "").trim().toUpperCase();
  if (venueRaw.includes("DOWNTOWN")) return "downtown";
  if (venueRaw.includes("WHITBY")) return "whitby";

  const bldg = String(feature.properties?.building ?? "").trim().toUpperCase();
  if (MAIN_DOWNTOWN_SET.has(bldg)) return "downtown";
  if (MAIN_NORTH_SET.has(bldg)) return "north";

  const lngLat = feature.geometry
    ? extractFirstLngLat(feature.geometry.coordinates)
    : null;
  if (lngLat) {
    const [lng, lat] = lngLat;
    if (lat >= 43.92) return "north";
    if (lat >= 43.885 && lng > -78.885) return "downtown";
    if (lat < 43.885) return "whitby";
  }

  return "north";
}

function roundCoords(coords, digits = 6) {
  if (!Array.isArray(coords) || coords.length === 0) return coords;
  if (typeof coords[0] === "number" && typeof coords[1] === "number") {
    return [Number(coords[0].toFixed(digits)), Number(coords[1].toFixed(digits))];
  }
  return coords.map((child) => roundCoords(child, digits));
}

function stripEmptyProps(props) {
  const out = {};
  for (const [key, val] of Object.entries(props ?? {})) {
    if (val === null || val === undefined || val === false) continue;
    if (key === "roomsData" && val && typeof val === "object") {
      const compactRooms = {};
      for (const [rid, meta] of Object.entries(val)) {
        const cleanMeta = {};
        for (const [mk, mv] of Object.entries(meta ?? {})) {
          if (mv === null || mv === undefined || mv === false) continue;
          cleanMeta[mk] = mv;
        }
        compactRooms[rid] = cleanMeta;
      }
      out[key] = compactRooms;
      continue;
    }
    out[key] = val;
  }
  return out;
}

export function buildOptimizedCampusMapOutputs(rawData) {
  const northSet = new Set(MAIN_NORTH_BUILDINGS);
  const downtownSet = new Set(MAIN_DOWNTOWN_BUILDINGS);

  const optimizedFeatures = [];
  const scheduledFeatures = [];

  for (const feat of rawData.features ?? []) {
    const campus = getFeatureCampus(feat);
    const bldg = String(feat.properties?.building ?? "").trim().toUpperCase();
    if (bldg) {
      if (campus === "north") northSet.add(bldg);
      else if (campus === "downtown") downtownSet.add(bldg);
    }

    const optimizedFeature = {
      ...feat,
      geometry: feat.geometry
        ? {
            ...feat.geometry,
            coordinates: roundCoords(feat.geometry.coordinates, 6),
          }
        : feat.geometry,
      properties: stripEmptyProps(feat.properties),
    };

    optimizedFeatures.push(optimizedFeature);

    const p = optimizedFeature.properties;
    if (
      p.hasSchedule ||
      p.isBuildingContainer ||
      p.isLibraryRoom ||
      p.isBookable
    ) {
      scheduledFeatures.push(optimizedFeature);
    }
  }

  const campusBuildings = {
    north: Array.from(northSet).sort((a, b) => a.localeCompare(b, "en")),
    downtown: Array.from(downtownSet).sort((a, b) => a.localeCompare(b, "en")),
  };

  const fullOutput = {
    type: "FeatureCollection",
    features: optimizedFeatures,
    unmappedDetailedRes: rawData.unmappedDetailedRes ?? [],
    buildingNames: rawData.buildingNames ?? {},
    campusBuildings,
  };

  const scheduledOutput = {
    type: "FeatureCollection",
    features: scheduledFeatures,
    unmappedDetailedRes: rawData.unmappedDetailedRes ?? [],
    buildingNames: rawData.buildingNames ?? {},
    campusBuildings,
    isPartialScheduledOnly: true,
  };

  return { fullOutput, scheduledOutput };
}

async function main() {
  const dataDir = path.join(process.cwd(), "public", "data");
  const fullPath = path.join(dataDir, "campus-map.json");
  const scheduledPath = path.join(dataDir, "campus-map-scheduled.json");

  const rawText = await fs.readFile(fullPath, "utf8");
  const rawData = JSON.parse(rawText);

  const { fullOutput, scheduledOutput } = buildOptimizedCampusMapOutputs(rawData);

  const fullJson = JSON.stringify(fullOutput);
  const scheduledJson = JSON.stringify(scheduledOutput);

  await fs.writeFile(fullPath, fullJson, "utf8");
  await fs.writeFile(scheduledPath, scheduledJson, "utf8");

  console.log(
    `Optimized campus-map.json: ${fullOutput.features.length} features (${(Buffer.byteLength(fullJson) / (1024 * 1024)).toFixed(2)} MB)`,
  );
  console.log(
    `Generated campus-map-scheduled.json: ${scheduledOutput.features.length} features (${(Buffer.byteLength(scheduledJson) / 1024).toFixed(1)} KB)`,
  );
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  main().catch((err) => {
    console.error("Failed to optimize campus map files:", err);
    process.exit(1);
  });
}
