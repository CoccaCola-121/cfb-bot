const { fetchSheetCsvCached: fetchSheetCsv } = require('./sheetCache');
const { normalize, matchesTeam, findMatchingTeam, getActiveTeamIndex } = require('./sheets');
const { getTeamName } = require('./data');

const CROOT_RANKINGS_SHEET_ID =
  process.env.NZCFL_CROOT_RANKINGS_SHEET_ID ||
  '1YvfuUK3uuWNubUL7_KX6JB-fMMnC-iKhlHTPq56s2gg';
const CROOT_RANKINGS_GID =
  process.env.NZCFL_CROOT_RANKINGS_GID ||
  '1062826171';
const CROOT_RECRUITS_GID =
  process.env.NZCFL_CROOT_RECRUITS_GID ||
  '0';

const CROOT_VALUE_COLUMNS = [
  { key: 'location', label: 'Location' },
  { key: 'winning', label: 'Winning' },
  { key: 'playing time', label: 'Playing Time' },
  { key: 'coach', label: 'Coach' },
  { key: 'propotential', label: 'Pro Potential' },
  { key: 'prestige', label: 'Prestige' },
  { key: 'education', label: 'Education' },
  { key: 'campus', label: 'Campus' },
  { key: 'tradition', label: 'Tradition' },
];

function normalizePos(pos) {
  const p = String(pos || '').toUpperCase().trim().replace(/[\s\d/\\.,-]+$/, '');
  if (['OT', 'OG', 'OC', 'C', 'LT', 'RT', 'LG', 'RG'].includes(p)) return 'OL';
  if (['DE', 'DT', 'NT', 'NG'].includes(p)) return 'DL';
  if (['ILB', 'OLB', 'MLB'].includes(p)) return 'LB';
  if (['FS', 'SS', 'SAF'].includes(p)) return 'S';
  if (['DB'].includes(p)) return 'CB';
  if (['PK', 'KK'].includes(p)) return 'K';
  if (['HB', 'FB'].includes(p)) return 'RB';
  return p;
}

function cleanHeaderKey(value) {
  return String(value || '').toLowerCase().trim().replace(/[.:?!]+$/, '').trim();
}

const NON_SCHOOL_RANKING_HEADERS = new Set([
  'winning rank',
]);

function getSchoolColumns(headerRow, committedCol) {
  return headerRow
    .map((cell, index) => ({ school: String(cell || '').trim(), index }))
    .filter(({ school, index }) =>
      index > committedCol &&
      school &&
      !NON_SCHOOL_RANKING_HEADERS.has(cleanHeaderKey(school))
    );
}

function loadNumeric(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

// Keep derived fits only as long as the same sheet rows and export are live.
const rankingCache = new WeakMap();
const allSchools = {};
async function loadCrootRankings(leagueData) {
  const rows = await fetchSheetCsv(CROOT_RANKINGS_SHEET_ID, CROOT_RANKINGS_GID, true);
  if (!Array.isArray(rows) || !rows.length) return { recruits: [], schoolColumns: [] };
  if (!rankingCache.has(rows)) rankingCache.set(rows, new WeakMap());
  const cache = rankingCache.get(rows);
  const key = leagueData || allSchools;
  if (!cache.has(key)) cache.set(key, parseCrootRankings(rows, leagueData));
  return cache.get(key);
}

function parseCrootRankings(rows, leagueData) {
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 5); i += 1) {
    const cleaned = (rows[i] || []).map(cleanHeaderKey);
    if (cleaned.includes('name') && cleaned.includes('committed')) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return { recruits: [], schoolColumns: [] };
  }

  const header = rows[headerIdx];
  const colMap = new Map();
  header.forEach((cell, index) => colMap.set(cleanHeaderKey(cell), index));

  const rankCol = 0;
  const nameCol = colMap.get('name');
  const posCol = colMap.get('pos');
  const committedCol = colMap.get('committed');
  if (nameCol == null || posCol == null || committedCol == null) {
    return { recruits: [], schoolColumns: [] };
  }

  const active = leagueData?.teams ? getActiveTeamIndex(leagueData) : null;
  const schoolColumns = getSchoolColumns(header, committedCol)
    .filter(({ school }) => !active || active.has(normalize(school)));
  // Resolve an entire school's column once. /compatiblecroots can then
  // read it directly instead of sorting 100 schools for every prospect.
  const columnsByTeam = new WeakMap();
  function fitForTeam(row, team) {
    if (!columnsByTeam.has(team)) {
      columnsByTeam.set(team, schoolColumns.filter(col => matchesTeam(col.school, team)));
    }
    let best = null;
    for (const { school, index } of columnsByTeam.get(team)) {
      const fitRank = loadNumeric(row[index]);
      if (fitRank > 0 && (!best || fitRank < best.fitRank)) best = { school, fitRank };
    }
    return best;
  }

  const recruits = rows
    .slice(headerIdx + 1)
    .map((row) => {
      const name = String(row[nameCol] || '').trim();
      if (!name) return null;

      // Only an individual recruit's profile needs the full sorted list.
      let fits;
      return {
        rank: loadNumeric(row[rankCol]),
        name,
        pos: normalizePos(row[posCol]),
        committed: String(row[committedCol] || '').trim(),
        fitForTeam: team => fitForTeam(row, team),
        get fits() {
          return fits ??= schoolColumns
            .map(({ school, index }) => ({ school, fitRank: loadNumeric(row[index]) }))
            .filter(entry => entry.fitRank > 0)
            .sort((a, b) => a.fitRank - b.fitRank);
        },
      };
    })
    .filter(Boolean);

  return { recruits, schoolColumns };
}

const valueCache = new WeakMap();
async function loadCrootValues() {
  const rows = await fetchSheetCsv(CROOT_RANKINGS_SHEET_ID, CROOT_RECRUITS_GID, true);
  if (!Array.isArray(rows) || !rows.length) {
    return [];
  }

  if (!valueCache.has(rows)) valueCache.set(rows, parseValues(rows));
  return valueCache.get(rows);
}

function parseValues(rows) {
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 8); i += 1) {
    const cleaned = (rows[i] || []).map(cleanHeaderKey);
    if (cleaned.includes('name') && cleaned.some((cell) => cell === 'winning')) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return [];
  }

  const header = rows[headerIdx];
  const colMap = new Map();
  header.forEach((cell, index) => colMap.set(cleanHeaderKey(cell), index));

  const nameCol = colMap.get('name');
  if (nameCol == null) {
    return [];
  }

  return rows
    .slice(headerIdx + 1)
    .map((row) => {
      const name = String(row[nameCol] || '').trim();
      if (!name) return null;

      const values = CROOT_VALUE_COLUMNS
        .map(({ key, label }) => ({
          label,
          score: loadNumeric(row[colMap.get(key)]),
        }))
        .filter((entry) => entry.score !== null)
        .sort((a, b) => b.score - a.score);

      return { name, values };
    })
    .filter(Boolean);
}

const valueIndexes = new WeakMap();
function findCrootValuesByName(crootValues, query) {
  const needle = normalize(query);
  if (!needle) return null;

  if (!valueIndexes.has(crootValues)) {
    const index = new Map();
    for (const entry of crootValues) {
      const key = normalize(entry.name);
      if (!index.has(key)) index.set(key, entry);
    }
    valueIndexes.set(crootValues, index);
  }
  const exact = valueIndexes.get(crootValues).get(needle);
  if (exact) return exact;

  const startsWith = crootValues.find((entry) => normalize(entry.name).startsWith(needle));
  if (startsWith) return startsWith;

  return crootValues.find((entry) => normalize(entry.name).includes(needle)) || null;
}

function findRecruitByName(recruits, query) {
  const needle = normalize(query);
  if (!needle) return null;

  const exact = recruits.find((recruit) => normalize(recruit.name) === needle);
  if (exact) return exact;

  const startsWith = recruits
    .filter((recruit) => normalize(recruit.name).startsWith(needle))
    .sort((a, b) => (a.rank || Infinity) - (b.rank || Infinity));
  if (startsWith.length) return startsWith[0];

  const includes = recruits
    .filter((recruit) => normalize(recruit.name).includes(needle))
    .sort((a, b) => (a.rank || Infinity) - (b.rank || Infinity));
  return includes[0] || null;
}

function resolveRecruitingTeam(leagueData, query) {
  if (!query) return null;
  const direct = findMatchingTeam(leagueData, query);
  if (direct) return direct;

  const raw = normalize(query);
  return (leagueData?.teams || []).find((team) => {
    if (team.disabled) return false;
    const names = [
      team.abbrev,
      team.region,
      team.name,
      getTeamName(team),
    ].filter(Boolean);
    return names.some((name) => normalize(name) === raw);
  }) || null;
}

function getFitForTeam(recruit, team) {
  if (!recruit || !team) return null;
  if (recruit.fitForTeam) return recruit.fitForTeam(team);
  return recruit.fits.find((fit) => matchesTeam(fit.school, team)) || null;
}

function formatCommitStatus(committed) {
  return committed ? committed : 'Uncommitted';
}

module.exports = {
  CROOT_RANKINGS_GID,
  CROOT_RANKINGS_SHEET_ID,
  CROOT_RECRUITS_GID,
  CROOT_VALUE_COLUMNS,
  normalizePos,
  loadCrootRankings,
  loadCrootValues,
  findRecruitByName,
  findCrootValuesByName,
  resolveRecruitingTeam,
  getFitForTeam,
  formatCommitStatus,
};
