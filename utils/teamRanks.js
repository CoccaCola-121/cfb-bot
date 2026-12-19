const { safeNumber, getLatestTeamStats, getLatestTeamSeason } = require('./data');

function ordinal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '?';

  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1: return `${num}st`;
    case 2: return `${num}nd`;
    case 3: return `${num}rd`;
    default: return `${num}th`;
  }
}

function addCompetitionRanks(items, key, ascending = false) {
  const sorted = [...items].sort((a, b) => {
    if (ascending) {
      if (a[key] !== b[key]) return a[key] - b[key];
    } else {
      if (b[key] !== a[key]) return b[key] - a[key];
    }
    return a.tid - b.tid;
  });

  let rank = 1;
  return sorted.map((item, index) => {
    if (index > 0 && item[key] !== sorted[index - 1][key]) {
      rank = index + 1;
    }
    return { ...item, rank };
  });
}

const cachedRanks = new WeakMap();

function buildTeamRankMaps(leagueData, currentSeason) {
  const previous = cachedRanks.get(leagueData);
  if (previous && previous.season === currentSeason) return previous.maps;
  const rows = (leagueData.teams || [])
    .filter((team) => !team.disabled)
    .map((team) => {
      const stats = getLatestTeamStats(team, currentSeason, false);
      const season = getLatestTeamSeason(team, currentSeason);
      if (!stats || !season) return null;

      const gp = safeNumber(
        stats.gp,
        safeNumber(season.won) + safeNumber(season.lost) + safeNumber(season.tied)
      );
      if (gp <= 0) return null;

      return {
        tid: team.tid,
        ppg: safeNumber(stats.pts) / gp,
        papg: safeNumber(stats.oppPts) / gp,
        pssYds: safeNumber(stats.pssYds),
        rusYds: safeNumber(stats.rusYds),
        passYdsAllowed: safeNumber(stats.oppPssYds),
        rushYdsAllowed: safeNumber(stats.oppRusYds),
        sacks: safeNumber(stats.defSk),
        takeaways: safeNumber(stats.defInt) + safeNumber(stats.defFmbRec),
      };
    })
    .filter(Boolean);

  function toRankMap(key, ascending = false) {
    const ranked = addCompetitionRanks(rows, key, ascending);
    const map = new Map();
    for (const row of ranked) {
      map.set(row.tid, row.rank);
    }
    return map;
  }

  const maps = {
    ppg: toRankMap('ppg', false),
    papg: toRankMap('papg', true),
    pssYds: toRankMap('pssYds', false),
    rusYds: toRankMap('rusYds', false),
    passYdsAllowed: toRankMap('passYdsAllowed', true),
    rushYdsAllowed: toRankMap('rushYdsAllowed', true),
    sacks: toRankMap('sacks', false),
    takeaways: toRankMap('takeaways', false),
  };
  cachedRanks.set(leagueData, { season: currentSeason, maps });
  return maps;
}

module.exports = { ordinal, buildTeamRankMaps };
