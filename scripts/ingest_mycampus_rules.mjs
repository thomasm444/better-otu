import fs from "node:fs";
import path from "node:path";

const TERMS = ["202509", "202601", "202605", "202609", "202701"];
const ROOT = path.join(process.cwd(), "local/mycampus");

const SUBJECT_FALLBACKS = {
  "Business Analytics and AI": "MBAA",
  "Community Dev & Policy Studies": "CDPS",
  "Energy Systems": "ENSY",
  "Energy Systems & Nuclear Scie": "ESNS",
  "Master of Financial Data Analy": "MFDA",
  "Masters of IT Security": "MITS",
  "Materials Science": "MTSC",
  "Adult Education & Digital Tech": "AEDT",
  "Academic Learning & Success": "ALSU",
  "Artificial Intelligence": "ARTE",
  "Integrated Math & Computer Sci": "IMCS",
  "Learning Engagement Acad. Prog": "LEAP",
  "Masters Social Practice &Innov": "MSPI",
};

const RESTRICTION_HEADING_MAP = {
  "Must be enrolled in one of the following Levels:": ["must", "levels"],
  "Cannot be enrolled in one of the following Levels:": ["cannot", "levels"],
  "Must be enrolled in one of the following Colleges:": ["must", "colleges"],
  "Cannot be enrolled in one of the following Colleges:": ["cannot", "colleges"],
  "Must be enrolled in one of the following Majors:": ["must", "majors"],
  "Cannot be enrolled in one of the following Majors:": ["cannot", "majors"],
  "Must be enrolled in one of the following Classes:": ["must", "classes"],
  "Cannot be enrolled in one of the following Classes:": ["cannot", "classes"],
  "Must be enrolled in one of the following Degrees:": ["must", "degrees"],
  "Cannot be enrolled in one of the following Degrees:": ["cannot", "degrees"],
  "Must be enrolled in one of the following Fields of Study (Major, Minor, Concentration or Field of Study):":
    ["must", "fields_of_study"],
  "Cannot be enrolled in one of the following Fields of Study (Major, Minor, Concentration or Field of Study):":
    ["cannot", "fields_of_study"],
  "Must be enrolled in one of the following Programs:": ["must", "programs"],
  "Cannot be enrolled in one of the following Programs:": ["cannot", "programs"],
  "Must be enrolled in one of the following Concentrations:": [
    "must",
    "concentrations",
  ],
  "Cannot be enrolled in one of the following Concentrations:": [
    "cannot",
    "concentrations",
  ],
  "Must be enrolled in one of the following Cohorts:": ["must", "cohorts"],
  "Cannot be enrolled in one of the following Cohorts:": ["cannot", "cohorts"],
};

const CATEGORY_LABELS = {
  levels: "Levels",
  colleges: "Colleges",
  majors: "Majors",
  classes: "Classes",
  degrees: "Degrees",
  fields_of_study: "Fields of study",
  programs: "Programs",
  concentrations: "Concentrations",
  cohorts: "Cohorts",
};

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) {
      process.env[m[1].trim()] = m[2]
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
}

function decodeHtml(str) {
  return String(str ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(str) {
  return decodeHtml(String(str ?? "").replace(/<[^>]+>/g, " "));
}

function normalizeSubjectKey(name) {
  return decodeHtml(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function formatCourseCode(subjectCode, number) {
  const cleanSubj = String(subjectCode || "")
    .trim()
    .toUpperCase();
  const cleanNum = String(number || "")
    .trim()
    .toUpperCase();
  if (!cleanSubj || !cleanNum) return null;
  return `${cleanSubj} ${cleanNum}`;
}

function compactToSpacedCode(compact) {
  const m = String(compact || "")
    .toUpperCase()
    .match(/^([A-Z]{2,6})(\d.*)$/);
  return m ? `${m[1]} ${m[2]}` : compact.toUpperCase();
}

async function buildSubjectLookup(supabaseUrl, anonKey) {
  const map = new Map();
  for (const [name, code] of Object.entries(SUBJECT_FALLBACKS)) {
    map.set(normalizeSubjectKey(name), code);
  }
  const res = await fetch(
    `${supabaseUrl}/rest/v1/degree_subjects?select=code,name`,
    {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch degree_subjects: ${res.status}`);
  }
  const rows = await res.json();
  for (const r of rows) {
    if (r.name && r.code) {
      map.set(normalizeSubjectKey(r.name), r.code.trim().toUpperCase());
    }
  }
  return map;
}

function resolveSubjectCode(rawName, subjectLookup, unmappedSubjects) {
  const key = normalizeSubjectKey(rawName);
  const found = subjectLookup.get(key);
  if (found) return found;
  unmappedSubjects.add(decodeHtml(rawName));
  return null;
}

// ─── Boolean token parser (AND binds tighter than OR) ────────────────────────
function parseBooleanTokens(tokens) {
  if (!tokens.length) return null;
  let pos = 0;

  const peek = () => tokens[pos] ?? null;
  const consume = () => tokens[pos++];

  function parseOr() {
    const items = [parseAnd()];
    while (peek()?.type === "op" && peek().value === "or") {
      consume();
      if (pos < tokens.length && peek()?.type !== "rparen") {
        items.push(parseAnd());
      }
    }
    const valid = items.filter(Boolean);
    if (!valid.length) return null;
    return valid.length === 1 ? valid[0] : { type: "or", items: valid };
  }

  function parseAnd() {
    const items = [parseAtom()];
    while (
      (peek()?.type === "op" && peek().value === "and") ||
      (peek() &&
        peek().type !== "op" &&
        peek().type !== "rparen")
    ) {
      if (peek()?.type === "op" && peek().value === "and") consume();
      const next = parseAtom();
      if (next) items.push(next);
      else break;
    }
    const valid = items.filter(Boolean);
    if (!valid.length) return null;
    return valid.length === 1 ? valid[0] : { type: "and", items: valid };
  }

  function parseAtom() {
    const t = peek();
    if (!t) return null;
    if (t.type === "lparen") {
      consume();
      const inner = parseOr();
      if (peek()?.type === "rparen") consume();
      return inner;
    }
    if (t.type === "node") {
      consume();
      return t.node;
    }
    if (t.type === "op") {
      // Unexpected leading operator: skip safely
      consume();
      return parseAtom();
    }
    return null;
  }

  return parseOr();
}

function collectAstCodes(node, out = new Set()) {
  if (!node) return out;
  if (node.type === "course" && node.code) out.add(node.code);
  if (node.items) {
    for (const child of node.items) collectAstCodes(child, out);
  }
  return out;
}

function renderAstText(node, parentType = null) {
  if (!node) return "";
  if (node.type === "course") return node.code;
  if (node.type === "condition") return node.text ?? "";
  if (node.type === "and" || node.type === "or") {
    const joiner = node.type === "and" ? " and " : " or ";
    const inner = node.items
      .map((item) => renderAstText(item, node.type))
      .filter(Boolean)
      .join(joiner);
    if (parentType && parentType !== node.type && node.items.length > 1) {
      return `(${inner})`;
    }
    return inner;
  }
  return "";
}

function parsePrerequisitesHtml(html, subjectLookup, unmappedSubjects) {
  if (!html || !html.trim()) return null;

  const tokens = [];

  if (html.includes("basePreqTable")) {
    const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
    if (!tbodyMatch) return null;
    for (const tr of tbodyMatch[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const tds = [...tr[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) =>
        stripTags(m[1]),
      );
      if (tds.length < 9) continue;
      const [andOr, lparen, test, score, subjectName, courseNum, , , rparen] =
        tds;

      const op = andOr.toLowerCase();
      if (op === "and" || op === "or") {
        tokens.push({ type: "op", value: op });
      }
      for (const ch of lparen) {
        if (ch === "(") tokens.push({ type: "lparen" });
      }

      if (subjectName && courseNum) {
        const subjCode = resolveSubjectCode(
          subjectName,
          subjectLookup,
          unmappedSubjects,
        );
        const code = subjCode ? formatCourseCode(subjCode, courseNum) : null;
        if (code) {
          tokens.push({ type: "node", node: { type: "course", code } });
        } else {
          tokens.push({
            type: "node",
            node: {
              type: "condition",
              kind: "other",
              text: `${subjectName} ${courseNum}`,
            },
          });
        }
      } else if (test) {
        const label = score ? `${test} (${score})` : test;
        tokens.push({
          type: "node",
          node: { type: "condition", kind: "test", text: label },
        });
      }

      for (const ch of rparen) {
        if (ch === ")") tokens.push({ type: "rparen" });
      }
    }
  } else if (html.includes("cappPreqTable")) {
    for (const preMatch of html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)) {
      const block = decodeHtml(preMatch[1]);
      if (
        /^Prerequisites:/i.test(block) ||
        /^General Requirements:/i.test(block)
      ) {
        continue;
      }
      // Scan sequentially through lines/clauses inside <pre>
      const tokenRe =
        /\(|\)|\b(?:and|or)\b|Course or Test:\s*([A-Za-z &.\-]+?)\s+(\d{4}[A-Z]?)/gi;
      let m;
      while ((m = tokenRe.exec(block))) {
        const raw = m[0];
        if (raw === "(") {
          tokens.push({ type: "lparen" });
        } else if (raw === ")") {
          tokens.push({ type: "rparen" });
        } else if (/^and$/i.test(raw)) {
          tokens.push({ type: "op", value: "and" });
        } else if (/^or$/i.test(raw)) {
          tokens.push({ type: "op", value: "or" });
        } else if (m[1] && m[2]) {
          const subjCode = resolveSubjectCode(
            m[1],
            subjectLookup,
            unmappedSubjects,
          );
          const code = subjCode ? formatCourseCode(subjCode, m[2]) : null;
          if (code) {
            tokens.push({ type: "node", node: { type: "course", code } });
          }
        }
      }
    }
  }

  if (!tokens.length) return null;
  const ast = parseBooleanTokens(tokens);
  if (!ast) return null;
  const codes = [...collectAstCodes(ast)];
  const text = renderAstText(ast);
  return { ast, codes, text };
}

function parseCourseTableHtml(html, subjectLookup, unmappedSubjects) {
  if (!html || !html.includes("basePreqTable")) return null;
  const tbodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
  if (!tbodyMatch) return null;
  const codes = [];
  const seen = new Set();
  for (const tr of tbodyMatch[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const tds = [...tr[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) =>
      stripTags(m[1]),
    );
    if (tds.length < 2) continue;
    const [subjectName, courseNum] = tds;
    if (!subjectName || !courseNum) continue;
    const subjCode = resolveSubjectCode(
      subjectName,
      subjectLookup,
      unmappedSubjects,
    );
    const code = subjCode ? formatCourseCode(subjCode, courseNum) : null;
    if (code && !seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  return codes.length ? codes : null;
}

function parseRestrictionsHtml(html) {
  if (!html || !html.trim()) return null;
  const blocks = html.split(/<span class="status-bold">/);
  const must = {};
  const cannot = {};
  const specialApprovals = new Set();

  for (let i = 1; i < blocks.length; i++) {
    const closeIdx = blocks[i].indexOf("</span>");
    if (closeIdx < 0) continue;
    const heading = decodeHtml(blocks[i].slice(0, closeIdx));
    if (heading === "Not all restrictions are applicable.") continue;
    const rest = blocks[i].slice(closeIdx + 7);
    const values = [
      ...rest.matchAll(/<span class="detail-popup-indentation">([\s\S]*?)<\/span>/g),
    ]
      .map((m) => decodeHtml(m[1]))
      .filter(Boolean);

    if (!values.length) continue;

    if (heading === "Special Approvals:") {
      for (const v of values) specialApprovals.add(v);
      continue;
    }

    const mapped = RESTRICTION_HEADING_MAP[heading];
    if (!mapped) continue;
    const [polarity, cat] = mapped;
    const target = polarity === "must" ? must : cannot;
    target[cat] = [...new Set([...(target[cat] ?? []), ...values])];
  }

  if (
    !Object.keys(must).length &&
    !Object.keys(cannot).length &&
    !specialApprovals.size
  ) {
    return null;
  }

  return {
    must,
    cannot,
    special_approvals: [...specialApprovals],
  };
}

/**
 * Merge restriction sets across all CRNs of the same course in one term:
 * - A `must` category only applies if EVERY CRN in that term enforces it,
 *   and its allowed values are the union across CRNs.
 * - A `cannot` value only applies if EVERY CRN enforces it (intersection).
 * - A `special_approval` only applies if EVERY CRN requires it (intersection).
 */
function mergeCrnRestrictions(crnList) {
  if (!crnList.length) return null;
  const parsed = crnList.map((r) => r ?? { must: {}, cannot: {}, special_approvals: [] });

  const must = {};
  const firstMustKeys = Object.keys(parsed[0].must ?? {});
  for (const cat of firstMustKeys) {
    if (parsed.every((r) => (r.must?.[cat]?.length ?? 0) > 0)) {
      const union = new Set();
      for (const r of parsed) {
        for (const v of r.must[cat]) union.add(v);
      }
      must[cat] = [...union];
    }
  }

  const cannot = {};
  const firstCannotKeys = Object.keys(parsed[0].cannot ?? {});
  for (const cat of firstCannotKeys) {
    if (parsed.every((r) => (r.cannot?.[cat]?.length ?? 0) > 0)) {
      const sets = parsed.map((r) => new Set(r.cannot[cat]));
      const inter = [...sets[0]].filter((v) => sets.every((s) => s.has(v)));
      if (inter.length) cannot[cat] = inter;
    }
  }

  const firstApprovals = new Set(parsed[0].special_approvals ?? []);
  const approvals = [...firstApprovals].filter((v) =>
    parsed.every((r) => (r.special_approvals ?? []).includes(v)),
  );

  const out = {};
  if (Object.keys(must).length) out.must = must;
  if (Object.keys(cannot).length) out.cannot = cannot;
  if (approvals.length) out.special_approvals = approvals;
  return Object.keys(out).length ? out : null;
}

function formatRestrictionsText(restrictions) {
  if (!restrictions) return null;
  const parts = [];
  if (restrictions.must && Object.keys(restrictions.must).length) {
    const items = [];
    for (const [cat, vals] of Object.entries(restrictions.must)) {
      if (!vals?.length) continue;
      items.push(`${CATEGORY_LABELS[cat] ?? cat}: ${vals.join(", ")}`);
    }
    if (items.length) parts.push(`Must be in: ${items.join(" · ")}`);
  }
  if (restrictions.cannot && Object.keys(restrictions.cannot).length) {
    const items = [];
    for (const [cat, vals] of Object.entries(restrictions.cannot)) {
      if (!vals?.length) continue;
      items.push(`${CATEGORY_LABELS[cat] ?? cat}: ${vals.join(", ")}`);
    }
    if (items.length) parts.push(`Cannot be in: ${items.join(" · ")}`);
  }
  if (restrictions.special_approvals?.length) {
    parts.push(`Approval: ${restrictions.special_approvals.join(", ")}`);
  }
  return parts.length ? parts.join(" | ") : null;
}

async function upsertBatch(supabaseUrl, serviceKey, rows) {
  const res = await fetch(`${supabaseUrl}/rest/v1/course_banner_rules`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Upsert failed (${res.status}): ${errText}`);
  }
}

async function main() {
  loadEnvLocal();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!supabaseUrl || !anonKey || !serviceKey) {
    throw new Error("Missing Supabase env vars in .env.local");
  }

  const subjectLookup = await buildSubjectLookup(supabaseUrl, anonKey);
  const unmappedSubjects = new Set();

  // Group files by subjectCourse -> term -> category
  const byCourse = new Map();
  const ensureTermEntry = (subjectCourse, term) => {
    let courseMap = byCourse.get(subjectCourse);
    if (!courseMap) {
      courseMap = new Map();
      byCourse.set(subjectCourse, courseMap);
    }
    let termEntry = courseMap.get(term);
    if (!termEntry) {
      termEntry = {
        prereqs: [],
        coreqs: [],
        exclusions: [],
        restrictions: [],
      };
      courseMap.set(term, termEntry);
    }
    return termEntry;
  };

  let fileCount = 0;
  for (const folder of [
    "prerequisites",
    "corequisites",
    "mutualExclusion",
    "restrictions",
  ]) {
    for (const term of TERMS) {
      const dir = path.join(ROOT, folder, term);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".html")) continue;
        fileCount++;
        const subjectCourse = file.split("_")[0].toUpperCase();
        const html = fs.readFileSync(path.join(dir, file), "utf8");
        const entry = ensureTermEntry(subjectCourse, term);

        if (folder === "prerequisites") {
          const parsed = parsePrerequisitesHtml(
            html,
            subjectLookup,
            unmappedSubjects,
          );
          if (parsed) entry.prereqs.push(parsed);
        } else if (folder === "corequisites") {
          const parsed = parseCourseTableHtml(
            html,
            subjectLookup,
            unmappedSubjects,
          );
          if (parsed) entry.coreqs.push(parsed);
        } else if (folder === "mutualExclusion") {
          const parsed = parseCourseTableHtml(
            html,
            subjectLookup,
            unmappedSubjects,
          );
          if (parsed) entry.exclusions.push(parsed);
        } else if (folder === "restrictions") {
          entry.restrictions.push(parseRestrictionsHtml(html));
        }
      }
    }
  }

  if (unmappedSubjects.size > 0) {
    console.warn("Unmapped subjects:", [...unmappedSubjects]);
  } else {
    console.log("All Banner subject names mapped cleanly (0 unmapped).");
  }

  const rowsToUpsert = [];
  const sortedTermsDesc = [...TERMS].reverse();

  for (const [subjectCourse, termMap] of byCourse.entries()) {
    let sourceTerm = sortedTermsDesc.find((t) => termMap.has(t)) ?? TERMS[TERMS.length - 1];

    // Pick latest term with non-empty data per rule type
    let prereq = null;
    for (const t of sortedTermsDesc) {
      const list = termMap.get(t)?.prereqs;
      if (list && list.length > 0) {
        // Prefer longest/richest AST among CRNs
        prereq = list.slice().sort((a, b) => b.codes.length - a.codes.length)[0];
        sourceTerm = t;
        break;
      }
    }

    let coreqCodes = [];
    for (const t of sortedTermsDesc) {
      const list = termMap.get(t)?.coreqs;
      if (list && list.length > 0) {
        const union = new Set();
        for (const arr of list) for (const c of arr) union.add(c);
        coreqCodes = [...union];
        break;
      }
    }

    let exclusionCodes = [];
    for (const t of sortedTermsDesc) {
      const list = termMap.get(t)?.exclusions;
      if (list && list.length > 0) {
        const union = new Set();
        for (const arr of list) for (const c of arr) union.add(c);
        exclusionCodes = [...union];
        break;
      }
    }

    let restrictions = null;
    for (const t of sortedTermsDesc) {
      const list = termMap.get(t)?.restrictions;
      if (list && list.length > 0) {
        restrictions = mergeCrnRestrictions(list);
        break;
      }
    }

    const restrictionsText = formatRestrictionsText(restrictions);
    rowsToUpsert.push({
      subject_course: subjectCourse,
      code: compactToSpacedCode(subjectCourse),
      source_term: sourceTerm,
      prerequisite_ast: prereq?.ast ?? null,
      prerequisite_codes: prereq?.codes ?? [],
      prerequisite_text: prereq?.text || null,
      corequisite_codes: coreqCodes,
      corequisite_text: coreqCodes.length ? coreqCodes.join(" and ") : null,
      mutual_exclusion_codes: exclusionCodes,
      mutual_exclusion_text: exclusionCodes.length
        ? exclusionCodes.join(", ")
        : null,
      restrictions,
      restrictions_text: restrictionsText,
      updated_at: new Date().toISOString(),
    });
  }

  const withPrereqs = rowsToUpsert.filter((r) => r.prerequisite_ast).length;
  const withCoreqs = rowsToUpsert.filter((r) => r.corequisite_codes.length > 0).length;
  const withExcl = rowsToUpsert.filter((r) => r.mutual_exclusion_codes.length > 0).length;
  const withRestr = rowsToUpsert.filter((r) => r.restrictions).length;
  console.log(
    `Parsed ${fileCount} files -> ${rowsToUpsert.length} courses ` +
      `(prereqs=${withPrereqs}, coreqs=${withCoreqs}, exclusions=${withExcl}, restrictions=${withRestr})`,
  );

  const BATCH_SIZE = 200;
  for (let i = 0; i < rowsToUpsert.length; i += BATCH_SIZE) {
    const batch = rowsToUpsert.slice(i, i + BATCH_SIZE);
    await upsertBatch(supabaseUrl, serviceKey, batch);
  }
  console.log(`Upserted ${rowsToUpsert.length} rows into public.course_banner_rules.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
