const {
  getCurrentSeason, shouldIgnoreGame, buildGameDayWeekMap, getGameWeek,
  formatRecord, addCompetitionRanks,
} = require('./data');
const { recordPct } = require('./conferenceTiebreakers');
const { getWeekLabel } = require('./weekLabels');

// A new weekly export has its own index. Poll data can change independently.
const indexes = new WeakMap();

function recordFor(games) {
  let wins = 0, losses = 0, ties = 0;
  for (const game of games) {
    if (game.result === 'W') wins++;
    else if (game.result === 'L') losses++;
    else ties++;
  }
  return { wins, losses, ties, text: formatRecord(wins, losses, ties) };
}

function scoreLine(game) {
  return `${game.result} ${game.scored}–${game.allowed}`;
}

function weekLabel(game) {
  return game.week ? getWeekLabel(game.week).replace(/^Week /, 'W') : 'Week ?';
}

function getSeasonResults(league) {
  if (indexes.has(league)) return indexes.get(league);

  const rows = new Map();
  for (const team of league.teams) {
    if (!team.disabled) rows.set(Number(team.tid), { team, games: [], sos: null });
  }
  const season = getCurrentSeason(league);
  const finals = (league.games || []).filter(game => {
    if (season != null && game?.season != null && Number(game.season) !== Number(season)) return false;
    if (shouldIgnoreGame(game) || !Array.isArray(game?.teams) || game.teams.length !== 2) return false;
    return game.teams.every(side => side?.tid != null && rows.has(Number(side.tid)) && Number.isFinite(side.pts))
      && Number(game.teams[0].tid) !== Number(game.teams[1].tid);
  });
  const weeks = buildGameDayWeekMap(finals);
  for (const game of finals) {
    const week = getGameWeek(game, weeks);
    for (const [i, side] of game.teams.entries()) {
      const other = game.teams[1 - i];
      const opponent = rows.get(Number(other.tid)).team;
      const result = side.pts > other.pts ? 'W' : side.pts < other.pts ? 'L' : 'T';
      rows.get(Number(side.tid)).games.push({ week, opponent, result, scored: side.pts, allowed: other.pts });
    }
  }

  const schedules = [];
  for (const row of rows.values()) {
    row.games.sort((a, b) => a.week - b.week);
    row.record = recordFor(row.games);
    // Count each opponent once per meeting. Remove every head-to-head
    // result, including rematches, so a win can't weaken the team's SOS.
    const otherGames = row.games.flatMap(({ opponent }) =>
      rows.get(Number(opponent.tid)).games.filter(game => game.opponent !== row.team)
    );
    if (otherGames.length) {
      const record = recordFor(otherGames);
      schedules.push({ row, record, pct: recordPct(record.wins, record.losses, record.ties) });
    }
  }
  schedules.sort((a, b) => b.pct - a.pct);
  for (const { row, record, pct, rank } of addCompetitionRanks(schedules, s => s.pct)) {
    row.sos = { record, pct, rank };
  }
  indexes.set(league, rows);
  return rows;
}

// Group before comparing so repeat meetings never multiply each other.
function commonOpponents(a, b) {
  const groups = new Map();
  for (const game of a.games) {
    const key = game.opponent.tid;
    if (!groups.has(key)) groups.set(key, { opponent: game.opponent, first: [], second: [] });
    groups.get(key).first.push(game);
  }
  for (const game of b.games) groups.get(game.opponent.tid)?.second.push(game);
  return [...groups.values()].filter(group => group.second.length);
}

module.exports = { getSeasonResults, commonOpponents, recordFor, scoreLine, weekLabel };
