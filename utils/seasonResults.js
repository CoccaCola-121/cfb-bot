const {
  getCurrentSeason, shouldIgnoreGame, buildGameDayWeekMap, getGameWeek,
  formatRecord,
} = require('./data');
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
    if (!team.disabled) rows.set(Number(team.tid), { team, games: [] });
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

  for (const row of rows.values()) {
    row.games.sort((a, b) => a.week - b.week);
    row.record = recordFor(row.games);
  }
  indexes.set(league, rows);
  return rows;
}

// Keep one list of meetings per school in input order. A rematch adds a
// score to that school's list and can't stand in for another school's game.
function commonOpponents(rows) {
  const groups = new Map();
  for (const [index, row] of rows.entries()) {
    for (const game of row.games) {
      const { opponent } = game;
      if (!groups.has(opponent.tid)) {
        if (index > 0) continue;
        groups.set(opponent.tid, { opponent, meetings: rows.map(() => []) });
      }
      groups.get(opponent.tid).meetings[index].push(game);
    }
  }
  return [...groups.values()].filter(group => group.meetings.every(games => games.length));
}

module.exports = { getSeasonResults, commonOpponents, recordFor, scoreLine, weekLabel };
