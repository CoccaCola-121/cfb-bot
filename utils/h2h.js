// ============================================================
// utils/h2h.js
// Consolidated head-to-head module.
// Replaces (and absorbs) the old utils/h2hData.js + utils/h2hSubjects.js.
//
// Owns:
//   - loading H2H games from CSV (Stats tab) + league JSON + manual overrides
//   - team / coach name canonicalisation
//   - subject + opponent functions for streakEngine
//
// Stays separate (and reused, not duplicated):
//   - utils/streakEngine.js   → record / streaks math
//   - utils/coachTenures.js   → coach-by-team-by-year attribution
//   - utils/h2hOverrides.js   → manual override data only
//   - utils/data.js           → league JSON access
// ============================================================

const { fetchSheetCsvCached } = require('./sheetCache');
const {
  getCurrentSeason,
  getCurrentSeasonWeekMap,
  getGameWeek,
  getGamesForCurrentSeason,
  getLatestLeagueData,
  getTeamByTid,
  getTeamName,
} = require('./data');
const { getWeekLabel } = require('./weekLabels');
const { findMatchingTeam, shareActiveTeam } = require('./sheets');
const { loadCoachLookup, coachAliasesFor } = require('./coachTenures');
const overrides = require('./h2hOverrides');

// Sheet wiring — H2H lives in its own sheet, separate from the league Stats
// sheet that utils/data.js loads from STATS_SHEET_ID. Variables (H2H-only —
// we deliberately do NOT fall back to STATS_* because the host environment
// or process manager may have stale STATS_GID values that would hijack H2H):
//   H2H_SHEET_ID  → spreadsheet ID for head-to-head history
//   H2H_TAB       → tab name (default "Stats")
//   H2H_GID       → numeric tab gid (preferred — survives tab renames)
// Hardcoded final fallback points at the live H2H sheet so the H2H trio
// (/h2h, /streaks, /familytree) still works if .env ever gets reset.
const H2H_SHEET_ID_DEFAULT = '1bXibTnivjhlWZVbt2RpbALuxriFDWgdR8pscPf9zLhw';
const H2H_TAB_DEFAULT = 'Stats';
const H2H_GID_DEFAULT = '501304841';

const SHEET_ID =
  process.env.H2H_SHEET_ID ||
  process.env.NZCFL_H2H_SHEET_ID ||
  H2H_SHEET_ID_DEFAULT;
const STATS_TAB =
  process.env.H2H_TAB || process.env.NZCFL_H2H_TAB || H2H_TAB_DEFAULT;
const STATS_GID =
  process.env.H2H_GID || process.env.NZCFL_H2H_GID || H2H_GID_DEFAULT;

// ============================================================
// Name helpers
// ============================================================

function normKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

// Resolve a free-form team name string to its canonical "Region Name" form
// using the active league JSON. If we can't find a match (historical team,
// renamed school, etc.) just return the trimmed input.
function canonicalTeamName(name, leagueData) {
  if (!name) return null;
  const match = findMatchingTeam(leagueData, name);
  return match ? getTeamName(match) : String(name).trim();
}

function sameTeam(a, b, leagueData) {
  if (!a || !b) return false;
  return normKey(a) === normKey(b) || shareActiveTeam(leagueData, a, b);
}

function coachMatches(input, actual) {
  if (!input || !actual) return false;
  if (normKey(input) === normKey(actual)) return true;
  const aA = coachAliasesFor(input).map(normKey);
  const aB = coachAliasesFor(actual).map(normKey);
  for (const x of aA) if (x && aB.includes(x)) return true;
  return false;
}

// ============================================================
// Game records
// ============================================================

function makeGame({ year, week, weekLabel, teamA, teamB, scoreA, scoreB, source }) {
  const sa = Number(scoreA);
  const sb = Number(scoreB);
  const winner =
    Number.isFinite(sa) && Number.isFinite(sb)
      ? sa > sb ? teamA : sb > sa ? teamB : null
      : null;
  const loser =
    Number.isFinite(sa) && Number.isFinite(sb)
      ? sa > sb ? teamB : sb > sa ? teamA : null
      : null;

  return {
    year: Number(year),
    week: Number(week),
    weekLabel: weekLabel || (Number.isFinite(Number(week)) ? getWeekLabel(week) : null),
    teamA,
    teamB,
    scoreA: Number.isFinite(sa) ? sa : null,
    scoreB: Number.isFinite(sb) ? sb : null,
    winner,
    loser,
    source,
  };
}

function parseWeekCell(raw) {
  const v = String(raw || '').trim();
  if (!v) return { week: null, weekLabel: null };

  const numeric = Number(v);
  if (Number.isFinite(numeric)) {
    return { week: numeric, weekLabel: getWeekLabel(numeric) };
  }

  const lower = v.toLowerCase();

  // Regular season "Week 1", "Wk 5", "W12" etc. — most common case in this
  // sheet (which writes the literal string "Week N" rather than a bare
  // number). Has to come BEFORE the keyword tests below so "Week" doesn't
  // get eaten by anything else.
  const wkMatch = lower.match(/^(?:week|wk|w)\s*(\d{1,2})\b/);
  if (wkMatch) {
    const wk = Number(wkMatch[1]);
    if (Number.isFinite(wk)) {
      return { week: wk, weekLabel: getWeekLabel(wk) };
    }
  }

  // National championship FIRST — must say "national" or "natty" so it
  // doesn't swallow conference title games. Order matters here.
  if (/national\s*(champ|title)|natty\b/.test(lower)) {
    return { week: 17, weekLabel: 'National Championship' };
  }
  if (/semifinal|semis?\b/.test(lower)) {
    return { week: 16, weekLabel: 'Semifinals' };
  }
  if (/round of 16|quarterfinal|quarters?\b/.test(lower)) {
    return { week: 15, weekLabel: 'Quarterfinals' };
  }
  if (/bowl/.test(lower)) {
    return { week: 14, weekLabel: 'Bowl Week' };
  }
  // Conference championship — explicit ccg / conference title / "<conf>
  // title game" / "<conf> championship". Catches ACC/SEC/B1G/Big 12/Pac-12/
  // AAC/MWC/Sun Belt/etc. Runs LAST among the playoff/title patterns so
  // National Championship has already been peeled off above.
  if (/(^|\W)ccg(\W|$)|conference\s*(title|champ)|title\s*game|championship/.test(lower)) {
    return { week: 13, weekLabel: getWeekLabel(13) };
  }

  return { week: null, weekLabel: v };
}

function findHeaderIndex(header, candidates) {
  if (!Array.isArray(header) || !header.length) return -1;

  const normalized = header.map((cell) => normKey(cell));
  for (const candidate of candidates) {
    const idx = normalized.indexOf(normKey(candidate));
    if (idx !== -1) return idx;
  }
  return -1;
}

function gameParser(header = []) {
  const yearIdx = findHeaderIndex(header, ['Year']);
  const weekIdx = findHeaderIndex(header, ['Week']);
  const leftTeamIdx = findHeaderIndex(header, ['Left Team', 'Team 1']);
  const rightTeamIdx = findHeaderIndex(header, ['Right Team', 'Team 2']);
  const leftScoreIdx = findHeaderIndex(header, ['Left Score', 'W']);
  const rightScoreIdx = findHeaderIndex(header, ['Right Score', 'L']);

  if (
    yearIdx !== -1 &&
    weekIdx !== -1 &&
    leftTeamIdx !== -1 &&
    rightTeamIdx !== -1 &&
    leftScoreIdx !== -1 &&
    rightScoreIdx !== -1
  ) {
    return row => ({
      year: Number(row[yearIdx]),
      rawWeek: row[weekIdx],
      teamA: String(row[leftTeamIdx] || '').trim(),
      teamB: String(row[rightTeamIdx] || '').trim(),
      scoreA: Number(row[leftScoreIdx]),
      scoreB: Number(row[rightScoreIdx]),
    });
  }

  return row => ({
    year: Number(row[0]),
    rawWeek: row[1],
    teamA: String(row[4] || '').trim(),
    teamB: String(row[5] || '').trim(),
    scoreA: Number(row[6]),
    scoreB: Number(row[7]),
  });
}

// ============================================================
// Sources
// ============================================================

async function loadCsvGames() {
  if (!SHEET_ID) {
    console.warn('[h2h] H2H_SHEET_ID not configured; skipping CSV load');
    return [];
  }
  // Some workbooks have a stale tab or gid. Keep choosing the fuller
  // source (gid wins ties), but do not wait for one before starting the other.
  const attempts = [[STATS_GID, true], [STATS_TAB, false]].filter(([id]) => id);
  const results = await Promise.all(attempts.map(async ([id, byGid]) => {
    try {
      const rows = await fetchSheetCsvCached(SHEET_ID, id, byGid);
      if (rows.length < 2) return [];
      const parse = gameParser(rows[0]);
      const games = [];
      for (let i = 1; i < rows.length; i++) {
        const parsed = parse(rows[i]);
        const { week, weekLabel } = parseWeekCell(parsed.rawWeek);
        if (!Number.isFinite(parsed.year) || !Number.isFinite(week)) continue;
        if (!parsed.teamA || !parsed.teamB || parsed.teamA === '-' || parsed.teamB === '-') continue;
        games.push(makeGame({ ...parsed, week, weekLabel, source: 'csv' }));
      }
      return games;
    } catch (error) {
      console.warn('[h2h] Failed to read game history:', error.message);
      return [];
    }
  }));
  return results.reduce((best, games) => games.length > best.length ? games : best, []);
}

function loadJsonGames(data) {
  if (!data) return [];

  const currentSeason = getCurrentSeason(data);
  const weekMap = getCurrentSeasonWeekMap(data);
  const games = [];

  for (const g of getGamesForCurrentSeason(data) || []) {
    if (!g?.teams || g.teams.length < 2) continue;
    if (typeof g.teams[0]?.pts !== 'number' || typeof g.teams[1]?.pts !== 'number') continue;

    const a = getTeamName(getTeamByTid(data, g.teams[0].tid));
    const b = getTeamName(getTeamByTid(data, g.teams[1].tid));
    const week = getGameWeek(g, weekMap);

    if (!a || !b || !Number.isFinite(week)) continue;

    games.push(
      makeGame({
        year: g.season ?? currentSeason,
        week,
        weekLabel: getWeekLabel(week),
        teamA: a,
        teamB: b,
        scoreA: g.teams[0].pts,
        scoreB: g.teams[1].pts,
        source: 'json',
      })
    );
  }

  return games;
}

function loadOverrideGames() {
  const out = [];
  for (const g of overrides.addGames || []) {
    out.push(
      makeGame({
        year: g.year,
        week: g.week,
        weekLabel: g.weekLabel || getWeekLabel(g.week),
        teamA: g.leftTeam,
        teamB: g.rightTeam,
        scoreA: g.leftScore,
        scoreB: g.rightScore,
        source: 'override-add',
      })
    );
  }
  return out;
}

// ============================================================
// loadAllGames (cached)
// ============================================================

let histories = new WeakMap();
const noLeague = {};
const TTL_MS = 60_000;

async function loadAllGames({ force = false, league } = {}) {
  if (league === undefined) league = await getLatestLeagueData();
  const key = league || noLeague;
  const hit = histories.get(key);
  if (!force && hit && Date.now() < hit.until) return hit.promise;
  const entry = { until: Infinity };
  entry.promise = buildHistory(league).then(games => {
    entry.until = Date.now() + TTL_MS;
    return games;
  }, error => {
    if (histories.get(key) === entry) histories.delete(key);
    throw error;
  });
  histories.set(key, entry);
  return entry.promise;
}

async function buildHistory(ld) {
  const csv = await loadCsvGames();
  const json = loadJsonGames(ld);
  const ovr = loadOverrideGames();

  const all = [...csv, ...json, ...ovr];

  // Dedupe on (year, week, canonical-pair)
  const seen = new Set();
  const dedup = [];

  for (const g of all) {
    const ca = canonicalTeamName(g.teamA, ld);
    const cb = canonicalTeamName(g.teamB, ld);
    const pair = [normKey(ca), normKey(cb)].sort().join('|');
    const key = `${g.year}|${g.week}|${pair}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(g);
  }

  dedup.sort((a, b) => (a.year - b.year) || (a.week - b.week));

  return dedup;
}

function invalidateCache() {
  histories = new WeakMap();
}

// ============================================================
// Subjects + opponents (drives streakEngine)
// ============================================================

function teamSubjectFn(team, leagueData) {
  return (g) => {
    if (!sameTeam(g.teamA, team, leagueData) && !sameTeam(g.teamB, team, leagueData)) {
      return null;
    }
    if (!g.winner) return null;
    return sameTeam(g.winner, team, leagueData) ? 'win' : 'loss';
  };
}

function teamOpponentFn(team, leagueData) {
  return (g) => {
    if (sameTeam(g.teamA, team, leagueData)) return g.teamB;
    if (sameTeam(g.teamB, team, leagueData)) return g.teamA;
    return null;
  };
}

// Decide whether `coach` was on a side of `game`, honouring overrides.
function coachSideForGame(game, coach, lookup, league) {
  const exclude = (overrides.excludeForCoach || []).find(
    (o) =>
      coachMatches(coach, o.coach) &&
      (o.year === undefined || o.year === game.year) &&
      (o.week === undefined || o.week === game.week) &&
      (o.team === undefined ||
        sameTeam(o.team, game.teamA, league) ||
        sameTeam(o.team, game.teamB, league))
  );
  if (exclude) return null;

  const aCoach = lookup(game.teamA, game.year, game.week);
  const bCoach = lookup(game.teamB, game.year, game.week);

  if (coachMatches(coach, aCoach)) return game.teamA;
  if (coachMatches(coach, bCoach)) return game.teamB;
  return null;
}

// Take a flat games[] and tag each game with which side `coach` was on.
// Drops games where attribution is null. Returned games carry hidden fields:
//   __subjectTeam, __subjectCoach, __subjectResult ('win'|'loss'|null)
async function hydrateCoachPerspective(games, coach, league) {
  const lookup = await loadCoachLookup(league);
  const out = [];
  for (const game of games || []) {
    const side = coachSideForGame(game, coach, lookup, league);
    if (!side) continue;
    const opponent = side === game.teamA ? game.teamB : game.teamA;
    out.push({
      __opponentTeam: opponent,
      __opponentCoach: lookup(opponent, game.year, game.week),
      ...game,
      __subjectTeam: side,
      __subjectCoach: coach,
      __subjectResult: game.winner
        ? sameTeam(game.winner, side, league)
          ? 'win'
          : 'loss'
        : null,
    });
  }
  return out;
}

function coachSubjectFn() {
  return (g) => g.__subjectResult || null;
}

function coachOpponentTeamFn() {
  return (g) => {
    if (!g.__subjectTeam) return null;
    return g.__opponentTeam;
  };
}

// ============================================================
// Exports
// ============================================================

module.exports = {
  // loaders
  loadAllGames,
  invalidateCache,

  // helpers
  normKey,
  sameTeam,
  coachMatches,
  canonicalTeamName,
  parseWeekCell,
  makeGame,

  // subjects
  teamSubjectFn,
  teamOpponentFn,
  coachSideForGame,
  hydrateCoachPerspective,
  coachSubjectFn,
  coachOpponentTeamFn,
};
