// ============================================================
//  utils/recruiting.js
// ============================================================

const { fetchSheetCsvCached } = require('./sheetCache');
const SCHOLARSHIP_SHEET_ID = '11-87AU--uFWHfHCB3S2IbkVOrSNP2X3x1j_M5s1dFys';
const SCHOLARSHIP_GID = '1039825625';

const RECRUITING_SHEET_ID = '1VWzSOnixaQlJBQOw6zAyKdfo_XFhPuTFKO_5noKQEq4';
const RECRUITING_GID = '1491438927';

function normalizeTeamName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

function getAliasMap() {
  return {
    bc: ['boston college'],
    bostoncollege: ['bc'],

    ucf: ['central florida'],
    centralflorida: ['ucf'],

    smu: ['southern methodist'],
    southernmethodist: ['smu'],

    byu: ['brigham young'],
    brighamyoung: ['byu'],

    tcu: ['texas christian'],
    texaschristian: ['tcu'],

    unc: ['north carolina'],
    northcarolina: ['unc'],

    usc: ['southern california'],
    southerncalifornia: ['usc'],

    uaa: ['alaska anchorage'],
    alaskaanchorage: ['uaa'],

    wsu: ['washington state'],
    washingtonstate: ['wsu'],

    osu: ['ohio state'],
    ohiostate: ['osu'],

    msu: ['michigan state'],
    michiganstate: ['msu'],

    psu: ['penn state'],
    pennstate: ['psu'],

    fsu: ['florida state'],
    floridastate: ['fsu'],

    gt: ['georgia tech'],
    georgiatech: ['gt'],

    vt: ['virginia tech'],
    virginiatech: ['vt'],

    nd: ['notre dame'],
    notredame: ['nd'],

    olemiss: ['mississippi'],
    mississippi: ['ole miss', 'olemiss'],

    lsu: ['louisiana state'],
    louisianastate: ['lsu'],

    ncsu: ['north carolina state', 'nc state'],
    northcarolinastate: ['ncsu', 'ncstate'],
    ncstate: ['ncsu', 'northcarolinastate'],

    uab: ['alabama birmingham', 'alabama-birmingham'],
    alabamabirmingham: ['uab'],

    ucla: ['california los angeles', 'ucla'],
    californialosangeles: ['ucla'],

    tosu: ['ohio state'],
  };
}

function buildVariants(...inputs) {
  const aliases = getAliasMap();
  const seen = new Set();

  for (const input of inputs) {
    const base = normalizeTeamName(input);
    if (!base) continue;

    if (!seen.has(base)) {
      seen.add(base);
    }

    const queue = [base];

    while (queue.length) {
      const current = queue.shift();
      const extra = aliases[current] || [];

      for (const item of extra) {
        const normalized = normalizeTeamName(item);
        if (normalized && !seen.has(normalized)) {
          seen.add(normalized);
          queue.push(normalized);
        }
      }
    }
  }

  return seen;
}

function parseNumber(value) {
  const cleaned = String(value ?? '').replace(/[^0-9.-]/g, '');
  if (cleaned === '') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isScholarshipHeaderRow(row) {
  const a = String(row[0] || '').toLowerCase();
  const b = String(row[1] || '').toLowerCase();
  return a === 'school' || b === 'conference';
}

function isRecruitingHeaderRow(row) {
  const a = normalizeTeamName(row[0]);
  const b = normalizeTeamName(row[1]);
  const c = normalizeTeamName(row[2]);
  const d = normalizeTeamName(row[3]);

  return (
    a === 'rank' ||
    b === 'school' ||
    c === 'score' ||
    d === 'ofrecrui' ||
    d === 'recruits' ||
    d === 'ofrecruits'
  );
}

function findScholarshipRow(rows, schoolName, abbrev) {
  const variants = buildVariants(schoolName, abbrev);

  for (const row of rows) {
    if (!row.length || isScholarshipHeaderRow(row)) continue;

    const rowTeam = row[0];
    if (!rowTeam) continue;

    if (variants.has(normalizeTeamName(rowTeam))) {
      return row;
    }
  }

  return null;
}

function findRecruitingRow(rows, schoolName, abbrev) {
  const variants = buildVariants(schoolName, abbrev);

  for (const row of rows) {
    if (!row.length || row.length < 4 || isRecruitingHeaderRow(row)) continue;

    const rowSchool = String(row[1] || '').trim();
    if (!rowSchool) continue;

    const normalizedRowSchool = normalizeTeamName(rowSchool);

    if (variants.has(normalizedRowSchool)) {
      return row;
    }

    // small fallback for cases like nc state vs north carolina state
    for (const variant of variants) {
      if (
        normalizedRowSchool.includes(variant) ||
        variant.includes(normalizedRowSchool)
      ) {
        return row;
      }
    }
  }

  return null;
}

async function getScholarshipInfo({ schoolName, abbrev }) {
  const rows = await fetchSheetCsvCached(SCHOLARSHIP_SHEET_ID, SCHOLARSHIP_GID, true, { exportCsv: true });
  const row = findScholarshipRow(rows, schoolName, abbrev);

  if (!row) return null;

  return {
    team: row[0] || schoolName,
    conference: row[1] || null,
    sos: parseNumber(row[2]),
    scholarshipsAvailable: parseNumber(row[3]),
    totalScholarshipsRemaining: parseNumber(row[4]),
    underclassmenScholarshipsUsed: parseNumber(row[5]),
    juniors: parseNumber(row[6]),
    sophomores: parseNumber(row[7]),
    freshmen: parseNumber(row[8]),
    incomingTransfers: parseNumber(row[9]),
    incomingFreshmen: parseNumber(row[10]),
    incomingFreshmen247: parseNumber(row[11]),
    sanctions: parseNumber(row[12]),
    notes: row[13] || null,
  };
}

async function getRecruitingInfo({ schoolName, abbrev }) {
  const rows = await fetchSheetCsvCached(RECRUITING_SHEET_ID, RECRUITING_GID, true, { exportCsv: true });
  const row = findRecruitingRow(rows, schoolName, abbrev);

  if (!row) {
    console.log('[getRecruitingInfo] no 247 row match for:', {
      schoolName,
      abbrev,
      variants: [...buildVariants(schoolName, abbrev)],
    });
    return null;
  }

  const recruitIds = row
    .slice(4)
    .map((x) => parseNumber(x))
    .filter((x) => x !== null);

  const bestRecruit = recruitIds.length ? Math.min(...recruitIds) : null;
  const averageRecruit = recruitIds.length
    ? recruitIds.reduce((sum, x) => sum + x, 0) / recruitIds.length
    : null;

  return {
    rank: parseNumber(row[0]),
    team: row[1] || schoolName,
    classScore: parseNumber(row[2]),
    recruitCount: parseNumber(row[3]),
    recruitIds,
    bestRecruit,
    averageRecruit,
  };
}

module.exports = {
  getScholarshipInfo,
  getRecruitingInfo,
};