// utils/coachTenures.js

const { fetchSheetCsvCached } = require('./sheetCache');
const { normalize, findMatchingTeam, canonicalTeamAlias } = require('./sheets');
const { getTeamName } = require('./data');
const overrides = require('./h2hOverrides');

// Resume sheet — same defaults as the rest of the bot
// (coachstats / coachleaderboard / dynastytracker / teamhistory / trashtalk
// all hard-code these). Env vars allow overrides but are not required.
const SHEET_ID =
  process.env.NZCFL_RESUME_SHEET_ID ||
  process.env.RESUME_SHEET_ID ||
  '1S3EcS3V6fxfN5qxF6R-MSb763AL6W11W-QqytehCUkU';
const RESUME_GID =
  process.env.NZCFL_RESUME_GID ||
  process.env.RESUME_GID ||
  '1607727992';
// Tab name fallback only used if no GID and no env override of name.
const RESUME_TAB = process.env.NZCFL_RESUME_TAB || 'Resume';

const parsedResumes = new WeakMap();

// ---------- helpers ----------

function parseRecord(str) {
  if (!str) return null;
  const m = String(str).match(/^(\d+)[-–](\d+)/);
  if (!m) return null;
  return { wins: +m[1], losses: +m[2] };
}

function isYear(val) {
  return /^\d{4}$/.test(String(val).trim());
}

function findResumeHeaderRow(rows) {
  for (let i = 0; i < rows.length; i++) {
    const normalized = (rows[i] || []).map((cell) => String(cell || '').trim().toLowerCase());
    if (normalized.includes('coach') && normalized.includes('total')) {
      return i;
    }
  }
  return -1;
}

// ---------- load + parse ----------

async function loadResume() {
  // Prefer GID-based fetch (matches other commands' usage of the same sheet).
  // Falls back to tab-name fetch if no GID is configured.
  const useGid = !!RESUME_GID;
  const tabId = useGid ? RESUME_GID : RESUME_TAB;
  let rows;
  try {
    rows = await fetchSheetCsvCached(SHEET_ID, tabId, useGid);
  } catch (err) {
    console.warn(
      `[coachTenures] Resume fetch failed (sheet=${SHEET_ID}, ${useGid ? 'gid' : 'tab'}=${tabId}): ${err.message}`,
    );
    return [];
  }
  if (!rows || rows.length < 2) return [];

  if (parsedResumes.has(rows)) return parsedResumes.get(rows);
  const headerRowIdx = findResumeHeaderRow(rows);
  if (headerRowIdx === -1) return [];

  const header = rows[headerRowIdx].map((cell) => String(cell || '').trim());
  const yearCols = header
    .map((value, index) => (isYear(value) ? { year: Number(value), col: index } : null))
    .filter(Boolean);

  const seenYears = new Set();
  let splitAt = -1;
  for (let i = 0; i < yearCols.length; i++) {
    if (seenYears.has(yearCols[i].year)) {
      splitAt = i;
      break;
    }
    seenYears.add(yearCols[i].year);
  }

  const recordYearCols = splitAt >= 0 ? yearCols.slice(0, splitAt) : yearCols;
  const teamYearCols = splitAt >= 0 ? yearCols.slice(splitAt) : [];
  const teamColByYear = new Map(teamYearCols.map(({ year, col }) => [year, col]));

  const result = [];

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    const coach = String(row[0] || '').trim();
    if (!coach) continue;

    for (const { year, col } of recordYearCols) {
      const record = parseRecord(row[col]);
      const teamCol = teamColByYear.get(year);
      const team = teamCol !== undefined && row[teamCol]
        ? String(row[teamCol]).trim()
        : null;

      if (!record && !team) continue;

      result.push({
        coach,
        year,
        team,
      });
    }
  }

  parsedResumes.set(rows, result);
  return result;
}

// ---------- public ----------

function coachAliasesFor(name) {
  if (!name) return [];
  const base = String(name).toLowerCase().trim();
  return [base, base.replace('@', '')];
}

// One lookup table per command, so a long history scan never mixes two
// versions of the resume sheet or performs file I/O inside the game loop.
async function loadCoachLookup(league) {
  const rows = await loadResume();
  const keys = new Map();
  function teamKey(value) {
    const raw = String(value || '').trim();
    if (!keys.has(raw)) {
      const aliased = canonicalTeamAlias(raw);
      const matched = aliased === raw && findMatchingTeam(league, raw);
      keys.set(raw, normalize(matched ? getTeamName(matched) : aliased));
    }
    return keys.get(raw);
  }

  const coaches = new Map();
  for (const row of rows) {
    if (!row.team || !Number.isFinite(row.year)) continue;
    const key = `${row.year}|${teamKey(row.team)}`;
    if (!coaches.has(key)) coaches.set(key, row.coach);
  }
  return (team, year, week) => {
    const override = overrides.attributeCoach.find(o =>
      o.team === team && o.year === year && o.week === week);
    if (override) return override.coach;
    return coaches.get(`${Number(year)}|${teamKey(team)}`) || null;
  };
}

module.exports = {
  loadCoachLookup,
  coachAliasesFor,
};
