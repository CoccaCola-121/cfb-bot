const { fetchSheetCsvCached } = require('./sheetCache');
const { normalize, optionalNum, getTeamAliases } = require('./sheets');
const { CROOT_RANKINGS_SHEET_ID, CROOT_RECRUITS_GID } = require('./crootRankings');

const INFO_SHEET_ID = process.env.NZCFL_INFO_SHEET_ID || process.env.GOOGLE_SHEET_ID ||
  '1OwHRRfBWsZa_gk5YWXWNbb0ij1qHA8wrtbPr9nwHSdY';
const RANKS_SHEET_ID = process.env.NZCFL_RECRUITING_RANKS_SHEET_ID ||
  '1VWzSOnixaQlJBQOw6zAyKdfo_XFhPuTFKO_5noKQEq4';
const RANKS_SHEET_NAME = process.env.NZCFL_RECRUITING_RANKS_SHEET_NAME || 'Recruiting Rankings';
const RANKS_SHEET_GID = process.env.NZCFL_RECRUITING_RANKS_SHEET_GID;

const recruitLists = new WeakMap();
function parseRecruits(rows) {
  if (!recruitLists.has(rows)) recruitLists.set(rows, readRecruitRows(rows));
  return recruitLists.get(rows);
}

function readRecruitRows(rows) {
  const start = rows.slice(0, 10).findIndex(row => row.some(cell => normalize(cell) === 'name'));
  if (start < 0) return [];
  const headers = rows[start].map(normalize);
  const col = (...labels) => labels.map(label => headers.indexOf(label)).find(index => index >= 0);
  const name = col('name');
  const pos = col('pos', 'position');
  const ovr = col('ovr', 'overall', 'rtg', 'ovrrating', 'overallrating');
  const pot = col('pot', 'potential', 'potrating', 'potentialrating');
  const commit = col('committed', 'committedto', 'commit', 'commitment', 'team', 'school', 'destination', 'pledge');
  if (commit == null) return [];

  const recruits = [];
  for (const row of rows.slice(start + 1)) {
    const player = String(row[name] || '').trim();
    if (!player) continue;
    recruits.push({
      recruitId: String(row[0] || '').trim(),
      Name: player,
      Pos: row[pos] || '?',
      Ovr: optionalNum(row[ovr]),
      Pot: optionalNum(row[pot]),
      commit: String(row[commit] || '').trim(),
    });
  }
  return recruits;
}

// The year in an Info tab's title can lag behind its players' draft years.
// Compare names across draft classes, ignoring renamed and unmatched players.
const draftMatches = new WeakMap();
function matchesDraftYear(recruits, league, year) {
  if (!draftMatches.has(recruits)) draftMatches.set(recruits, new WeakMap());
  const cache = draftMatches.get(recruits);
  if (!cache.has(league)) cache.set(league, countDraftMatches(recruits, league));
  const matches = cache.get(league);
  if (!matches.size) return null;
  return matches.get(year) === Math.max(...matches.values());
}

function countDraftMatches(recruits, league) {
  const names = new Set(recruits.map(r => normalize(r.Name)));
  const matches = new Map();
  for (const p of league.players || []) {
    if (p.tid !== -2 || !p.draft?.year || !names.has(normalize(`${p.firstName} ${p.lastName}`))) continue;
    const draft = Number(p.draft.year);
    matches.set(draft, (matches.get(draft) || 0) + 1);
  }
  return matches;
}

async function loadRecruits(league, year = Number(league.gameAttributes.season)) {
  const current = year === Number(league.gameAttributes.season);
  const tab = `${year} Recruiting`;
  try {
    const rows = await fetchSheetCsvCached(INFO_SHEET_ID, tab, false, { range: 'A4:S', headers: 1 });
    const recruits = parseRecruits(rows);
    if (recruits.length) {
      if (!current) return recruits;
      const matches = matchesDraftYear(recruits, league, year);
      // Some exports omit prospects. Check the live list before trusting a
      // blank commitment column in a class we cannot identify.
      if (matches || (matches == null && recruits.some(r => r.commit))) return recruits;
    }
  } catch (err) {
    if (!current) throw err;
  }

  // The live Recruits tab also supplies /crootpage. Never substitute the
  // current class for an explicit historical or future year.
  if (current) {
    const rows = await fetchSheetCsvCached(CROOT_RANKINGS_SHEET_ID, CROOT_RECRUITS_GID, true,
      { range: 'A1:S', headers: 1 });
    const recruits = parseRecruits(rows);
    if (recruits.length && matchesDraftYear(recruits, league, year) !== false) return recruits;
  }
  throw new Error(`No matching recruit list found for ${year}.`);
}

async function loadClassRankings() {
  const tabs = new Set([RANKS_SHEET_NAME, 'Recruiting Rankings', '247', 'Rankings']);
  const sources = [...tabs].map(tab => [tab, false]);
  if (RANKS_SHEET_GID) sources.unshift([RANKS_SHEET_GID, true]);
  for (const [tab, byGid] of sources) {
    try {
      const rows = await fetchSheetCsvCached(RANKS_SHEET_ID, tab, byGid);
      const classes = rows.map(row => ({
        school: normalize(row[1]),
        rank: optionalNum(row[0]),
        classScore: optionalNum(row[2]),
        count: optionalNum(row[3]),
      })).filter(entry => entry.rank > 0 && entry.school);
      if (classes.length) return classes;
    } catch { /* Rankings are optional. Try the next tab. */ }
  }
  return [];
}

async function getTeamClass(league, team) {
  const [allRecruits, rankings] = await Promise.all([loadRecruits(league), loadClassRankings()]);
  const aliases = getTeamAliases(team);
  const commits = allRecruits.filter(r => aliases.has(normalize(r.commit.replace(/\s*\(WO\)$/i, ''))));
  const entry = rankings.find(row => aliases.has(row.school));
  // A delayed ranking update (e.g. TCU vs Texas Christian) should never
  // replace a player's commitment or show a zero-commit rank for a full class.
  const ranked = entry && (entry.count == null || entry.count === commits.length);
  const tied = Boolean(ranked && entry.count === 0);
  const rank = tied ? Math.min(...rankings.filter(r => r.count === 0).map(r => r.rank)) : entry?.rank;
  return {
    allRecruits, commits, recruitCount: commits.length,
    rank: ranked ? rank : null,
    classScore: ranked ? entry.classScore : null,
    tied,
  };
}

module.exports = { getTeamClass, loadRecruits, RANKS_SHEET_NAME };
