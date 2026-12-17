const { REG_SEASON_WEEKS } = require('./weekLabels');
const { pairKey, recordPct, berthStatus } = require('./conferenceTiebreakers');

function buildRace(league, standings) {
  const state = new Map(standings.teams.map(team => [team.tid, team]));
  const active = new Set(league.teams.filter(team => !team.disabled).map(team => team.tid));
  const season = league.gameAttributes.season;
  const schedule = league.schedule?.length ? league.schedule : league.games || [];
  const games = [];
  let nextDay = null;
  for (const game of schedule) {
    const day = Number(game.day);
    if (game.season != null && Number(game.season) !== Number(season)) continue;
    if (game.playoffs || !Number.isInteger(day) || day < 1 || day > REG_SEASON_WEEKS) continue;
    const [home, away] = game.teams || [];
    if (typeof home?.pts === 'number' && typeof away?.pts === 'number') continue;
    const homeTid = game.homeTid ?? game.home?.tid ?? home?.tid;
    const awayTid = game.awayTid ?? game.away?.tid ?? away?.tid;
    if (!active.has(homeTid) || !active.has(awayTid) || homeTid === awayTid) continue;
    if (nextDay == null || day < nextDay) nextDay = day;
    if (state.has(homeTid) && state.has(awayTid)) games.push({ homeTid, awayTid, day });
  }
  return { state, h2h: standings.h2h, games, nextDay };
}

// Only copy the two records and one head-to-head result changed by this game.
function applyOutcome(state, h2h, game, winnerTid) {
  const loserTid = winnerTid === game.homeTid ? game.awayTid : game.homeTid;
  const winner = state.get(winnerTid);
  const loser = state.get(loserTid);
  const next = new Map(state);
  next.set(winnerTid, { ...winner, confWins: winner.confWins + 1 });
  next.set(loserTid, { ...loser, confLosses: loser.confLosses + 1 });

  const key = pairKey(winnerTid, loserTid);
  const pair = h2h.get(key) || {
    lowTid: Math.min(winnerTid, loserTid), highTid: Math.max(winnerTid, loserTid),
    lowWins: 0, highWins: 0, ties: 0,
  };
  const wins = pair.lowTid === winnerTid ? 'lowWins' : 'highWins';
  const nextH2H = new Map(h2h);
  nextH2H.set(key, { ...pair, [wins]: pair[wins] + 1 });
  return { state: next, h2h: nextH2H };
}

// To test elimination let the target win out. To prove a clinch let it
// lose out. Flipping a loss to a win strictly improves its conference
// percentage and cannot improve any opponent's percentage.
function checkBerth(state, h2h, games, target, requireClinch) {
  const others = [];
  const remaining = new Map([...state.keys()].map(tid => [tid, 0]));
  for (const game of games) {
    const { homeTid, awayTid } = game;
    if (homeTid === target || awayTid === target) {
      const opponent = homeTid === target ? awayTid : homeTid;
      ({ state, h2h } = applyOutcome(state, h2h, game, requireClinch ? opponent : target));
    } else {
      others.push(game);
      remaining.set(homeTid, remaining.get(homeTid) + 1);
      remaining.set(awayTid, remaining.get(awayTid) + 1);
    }
  }

  const team = state.get(target);
  const pct = recordPct(team.confWins, team.confLosses, team.confTies);
  function search(records, results, i) {
    // Bound each opponent's final record. This avoids enumerating up to
    // 2^45 schedules, especially before the first few conference games.
    let above = 0;
    let contenders = 0;
    for (const [tid, t] of records) {
      if (tid === target) continue;
      const left = remaining.get(tid);
      if (recordPct(t.confWins, t.confLosses + left, t.confTies) > pct) above++;
      if (recordPct(t.confWins + left, t.confLosses, t.confTies) >= pct) contenders++;
    }
    if (above >= 2) return false;
    if (contenders < 2) return true;
    if (i === others.length) {
      const status = berthStatus(records, results, target);
      return requireClinch ? status === 'in' : status !== 'out';
    }

    const game = others[i];
    const tids = [game.homeTid, game.awayTid];
    for (const tid of tids) remaining.set(tid, remaining.get(tid) - 1);
    // A clinch must hold for both outcomes. One path suffices to stay alive.
    const qualifies = winner => {
      const next = applyOutcome(records, results, game, winner);
      return search(next.state, next.h2h, i + 1);
    };
    const result = requireClinch ? tids.every(qualifies) : tids.some(qualifies);
    for (const tid of tids) remaining.set(tid, remaining.get(tid) + 1);
    return result;
  }
  return search(state, h2h, 0);
}

function canQualify(state, h2h, games, tid) {
  return checkBerth(state, h2h, games, tid, false);
}

function hasClinched(state, h2h, games, tid) {
  return checkBerth(state, h2h, games, tid, true);
}

module.exports = { buildRace, applyOutcome, canQualify, hasClinched };
