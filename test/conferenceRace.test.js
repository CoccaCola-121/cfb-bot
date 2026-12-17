const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/mac-east-week10.json');
const { getConferenceStandings } = require('../utils/data');
const { buildRace, applyOutcome, canQualify, hasClinched } = require('../utils/conferenceRace');
const { buildConferenceH2H, rankConferenceTeams, berthStatus } = require('../utils/conferenceTiebreakers');

function macRace() {
  return buildRace(fixture, getConferenceStandings(fixture, 'MAC'));
}

test('legacy MAC export is ranked as one conference and Pitt can still finish second', () => {
  const { state, h2h, games } = macRace();
  const alive = [...state.values()].filter(t => canQualify(state, h2h, games, t.tid));
  assert.deepEqual(alive.map(t => t.abbrev).sort(), ['BC', 'BUFF', 'CUSE', 'PITT', 'WVU']);
  for (const tid of state.keys()) assert(!hasClinched(state, h2h, games, tid));
});

test('group head-to-head narrows a four-way 5–3 tie to three for two spots', () => {
  let { state, h2h, games } = macRace();
  const winners = new Set(['11:BUFF', '11:WVU', '11:PITT', '12:WVU', '12:BC', '12:OHIO', '12:NIU']);
  for (const g of games) {
    const winner = [g.homeTid, g.awayTid].find(tid => winners.has(`${g.day}:${state.get(tid).abbrev}`));
    ({ state, h2h } = applyOutcome(state, h2h, g, winner));
  }
  const expected = { BC: 1, BUFF: 1, WVU: 1, CUSE: 4, NIU: 5, PITT: 6, OHIO: 7, RUT: 8 };
  for (const teams of [[...state.values()], [...state.values()].reverse()]) {
    assert.deepEqual(Object.fromEntries(rankConferenceTeams(teams, h2h).map(t => [t.abbrev, t.rank])), expected);
  }
  for (const [tid, t] of state) {
    assert.equal(canQualify(state, h2h, [], tid), expected[t.abbrev] === 1);
    assert.equal(hasClinched(state, h2h, [], tid), false);
  }
});

test('a Syracuse win eliminates WVU without mutating the base records', () => {
  const { state, h2h, games } = macRace();
  const game = games.find(g => g.homeTid === 65 && g.awayTid === 5);
  const next = applyOutcome(state, h2h, game, 5);
  assert.equal(canQualify(next.state, next.h2h, games.filter(g => g !== game), 65), false);
  assert.equal(state.get(5).confWins, 5);
  assert.equal(h2h.has('5-65'), false);
});

function team(tid, confWins = 5, confLosses = 3) {
  return { tid, name: `Team ${tid}`, confWins, confLosses, confTies: 0 };
}

function game(winner, loser, extra = {}) {
  return { season: 2063, day: 1, teams: [{ tid: winner, pts: 21 }, { tid: loser, pts: 7 }], ...extra };
}

function stateOf(...teams) {
  return new Map(teams.map(t => [t.tid, t]));
}

test('a circular three-way tie stays open despite different old division records', () => {
  const state = stateOf(...[1, 2, 3].map(tid => ({ ...team(tid), divWins: tid, divLosses: 5 - tid })));
  const h2h = buildConferenceH2H({ games: [game(1, 2), game(2, 3), game(3, 1)] }, state.keys(), 2063);
  for (const tid of state.keys()) assert.equal(berthStatus(state, h2h, tid), 'tied');
});

test('two teams sharing first are both in, two sharing second are still alive', () => {
  const state = stateOf(team(1), team(2), team(3, 4, 4));
  const qualified = () => [...state.keys()].map(tid => berthStatus(state, new Map(), tid));
  assert.deepEqual(qualified(), ['in', 'in', 'out']);
  state.set(1, team(1, 6, 2));
  state.set(3, team(3));
  assert.deepEqual(qualified(), ['in', 'tied', 'tied']);
  const h2h = buildConferenceH2H({ games: [game(3, 2)] }, state.keys(), 2063);
  assert.deepEqual([...state.keys()].map(tid => berthStatus(state, h2h, tid)), ['in', 'out', 'in']);
});

test('head-to-head counts ties but excludes old seasons, postseason and unplayed games', () => {
  const h2h = buildConferenceH2H({ games: [
    game(1, 2),
    game(2, 1, { season: 2062 }),
    game(2, 1, { day: 13 }),
    game(2, 1, { playoffs: true }),
    game(2, 1, { teams: [{ tid: 2 }, { tid: 1 }] }),
    game(1, 2, { teams: [{ tid: 1, pts: 14 }, { tid: 2, pts: 14 }] }),
  ] }, [1, 2], 2063);
  assert.deepEqual(h2h.get('1-2'), { lowTid: 1, highTid: 2, lowWins: 1, highWins: 0, ties: 1 });
});

test('schedule ignores disabled schools, other conferences and non-regular-season games', () => {
  const league = structuredClone(fixture);
  league.teams.find(t => t.tid === 114).disabled = true;
  league.teams.find(t => t.tid === 20).cid = 1;
  league.schedule.push(
    { homeTid: 0, awayTid: 94, day: 13 },
    { homeTid: 0, awayTid: 94, day: 4, season: 2062 },
    { homeTid: 0, awayTid: 94, day: 5, playoffs: true },
  );
  const { state, games, nextDay } = buildRace(league, getConferenceStandings(league, 'MAC'));
  assert(!state.has(114) && !state.has(20));
  assert.equal(nextDay, 11);
  assert.equal(games.length, 4);
  assert(games.every(g => state.has(g.homeTid) && state.has(g.awayTid)));
});

test('qualification bounds agree with exhaustive full-schedule rankings', () => {
  const { state, h2h, games } = macRace();
  const possible = new Set();
  const certain = new Set(state.keys());
  for (let mask = 0; mask < 2 ** games.length; mask++) {
    let scenario = { state, h2h };
    for (const [i, g] of games.entries()) {
      scenario = applyOutcome(scenario.state, scenario.h2h, g, (mask >> i) & 1 ? g.homeTid : g.awayTid);
    }
    const ranked = rankConferenceTeams([...scenario.state.values()], scenario.h2h);
    for (const t of ranked) {
      if (t.rank <= 2) possible.add(t.tid);
      if (ranked.filter(r => r.rank <= t.rank).length > 2) certain.delete(t.tid);
    }
  }
  for (const tid of state.keys()) {
    assert.equal(canQualify(state, h2h, games, tid), possible.has(tid));
    assert.equal(hasClinched(state, h2h, games, tid), certain.has(tid));
  }
});
