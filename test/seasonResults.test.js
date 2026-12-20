const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../utils/data');
const userMap = require('../utils/userMap');
const rankings = require('../utils/currentRankings');
const { getSeasonResults, commonOpponents, weekLabel } = require('../utils/seasonResults');

const teams = [
  { tid: 0, abbrev: 'WVU', region: 'West Virginia', name: 'Mountaineers' },
  { tid: 1, abbrev: 'PITT', region: 'Pittsburgh', name: 'Panthers' },
  { tid: 2, abbrev: 'tOSU', region: 'Ohio State', name: 'Buckeyes' },
  { tid: 3, abbrev: 'BC', region: 'Boston College', name: 'Eagles' },
  { tid: 4, abbrev: 'VT', region: 'Virginia Tech', name: 'Hokies' },
  { tid: 20, abbrev: 'MIZ', region: 'Missouri', name: 'Tigers' },
  { tid: 21, abbrev: 'LSU', region: 'LSU', name: 'Tigers' },
  { tid: 22, abbrev: 'OLD', region: 'Former', disabled: true },
];
const game = (day, a, b, x, y) => ({ day, season: 2064, teams: [{ tid: a, pts: x }, { tid: b, pts: y }] });
const league = {
  gameAttributes: { season: 2064 },
  teams,
  games: [
    game(13, 2, 0, 21, 21),
    game(1, 0, 2, 24, 10), game(1, 1, 3, 21, 7),
    game(2, 3, 0, 21, 17), game(2, 2, 1, 13, 3),
    game(3, 0, 4, 14, 14), game(3, 3, 2, 20, 30),
    game(4, 0, 1, 10, 7), game(4, 4, 2, 0, 0),
    // None of these should affect either report.
    game(17, 0, 1, 10, 20), { ...game(5, 0, 1, 7, 3), season: 2063 },
    game(5, 1, 4, 10, null), game(6, 1, 4), game(7, 0, 22, 0, 14),
    game(8, 0, 99, 7, 14), game(9, 0, 0, 7, 10),
  ],
  schedule: [game(10, 1, 4, 0, 0)],
};
const poll = { label: 'Week 12', entries: [{ rank: 2, name: 'Ohio State' }, { rank: 5, name: 'West Virginia' }] };

test('season index counts current finals, sorts by week and follows export replacement', () => {
  const index = getSeasonResults(league);
  assert.equal(index, getSeasonResults(league));
  assert.equal(index.has(22), false);
  assert.deepEqual(index.get(0).games.map(weekLabel), ['W1', 'W2', 'W3', 'W4', 'CCG']);
  assert.equal(index.get(0).record.text, '2-1-2');
  assert.equal(index.get(2).record.text, '2-1-2');
  assert.equal(index.get(4).record.text, '0-0-2');
  const next = getSeasonResults({ ...league, games: [...league.games, game(18, 0, 2, 7, 10)] });
  assert.equal(next.get(0).record.text, '2-2-2');
  assert.equal(weekLabel(next.get(0).games.at(-1)), 'National Championship');
});

test('SOS weights each meeting, excludes all head-to-head scores and gives half credit for ties', () => {
  const row = getSeasonResults(league).get(0);
  assert.equal(row.sos.record.text, '5-3-3');
  assert.equal(row.sos.owp, 6.5 / 11);
  // Ohio State (.500) counts twice, BC and Pitt are .500, and VT is 1.000.
  assert.equal(row.sos.oowp, 0.6);
  assert.equal(row.sos.pct, (2 * (6.5 / 11) + 0.6) / 3);

  const reversed = league.games.map(g => g.teams.some(side => side.tid === 0)
    ? { ...g, teams: g.teams.map((side, i) => ({ ...side, pts: g.teams[1 - i].pts })) }
    : g);
  const { owp, oowp } = getSeasonResults({ ...league, games: reversed }).get(0).sos;
  assert.equal(owp, row.sos.owp);
  assert.equal(oowp, row.sos.oowp);
});

test('opponents’ opponents break an OWP tie and can reverse the national order', () => {
  const games = [
    game(1, 0, 1, 10, 0), game(1, 2, 3, 10, 0),
    game(2, 1, 4, 10, 0), game(2, 3, 20, 10, 0),
  ];
  // Only the result between the two second-level opponents changes.
  for (const [winner, loser, tougher, easier] of [[4, 20, 0, 2], [20, 4, 2, 0]]) {
    const rows = getSeasonResults({ ...league, games: [...games, game(3, winner, loser, 7, 0)] });
    const high = rows.get(tougher).sos;
    const low = rows.get(easier).sos;
    assert.equal(high.owp, 1);
    assert.equal(low.owp, 1);
    assert.equal(high.oowp, 1);
    assert.equal(low.oowp, 0);
    assert.equal(high.pct, 1);
    assert.equal(low.pct, 2 / 3);
    assert(high.rank < low.rank);
  }
});

test('early SOS waits for OWP and ranks by OWP alone when OOWP is unavailable', () => {
  const early = getSeasonResults({ ...league, games: [game(1, 0, 1, 7, 0)] });
  assert.equal(early.get(0).sos, null);
  const tied = getSeasonResults({ ...league, games: [
    game(1, 0, 1, 10, 0), game(2, 2, 1, 7, 3), game(3, 3, 1, 14, 17),
  ] });
  assert.equal(tied.get(0).sos.oowp, null);
  assert.equal(tied.get(0).sos.pct, 0.5);
  assert.equal(tied.get(0).sos.rank, 1);
  assert.equal(tied.get(2).sos.rank, 1);
  assert.equal(tied.get(3).sos.rank, 3);
});

test('shared opponents group every rematch once per side and exclude head-to-head games', () => {
  const next = getSeasonResults({ ...league, games: [...league.games, game(14, 1, 2, 21, 20)] });
  const shared = commonOpponents(next.get(0), next.get(1));
  assert.deepEqual(shared.map(g => [g.opponent.abbrev, g.first.length, g.second.length]), [
    ['tOSU', 2, 2], ['BC', 1, 1],
  ]);
});

function load(t, { loaded = league, linked = teams[0], current = poll } = {}) {
  t.mock.method(data, 'getLatestLeagueData', async () => loaded);
  const coach = t.mock.method(userMap, 'getUserTeam', async () => linked);
  const fetchPoll = t.mock.method(rankings, 'fetchCurrentRankings', async () => current);
  const commands = {};
  for (const name of ['resume', 'commonopponents']) {
    const path = require.resolve(`../commands/${name}`);
    delete require.cache[path];
    commands[name] = require(path);
    t.after(() => { delete require.cache[path]; });
  }
  async function run(name, options = {}, navigation) {
    let deferred;
    const reply = await commands[name].execute({
      user: { id: 'coach' },
      options: { getString: key => options[key] ?? null },
      deferReply() { deferred = 'reply'; },
      deferUpdate() { deferred = 'update'; },
      editReply(value) { return value; },
    }, navigation);
    assert.equal(deferred, navigation?.update ? 'update' : 'reply');
    return reply;
  }
  return { run, coach, fetchPoll, commands };
}

test('résumé uses the linked team, current poll, full opponent records and the team buttons', async t => {
  const { run, coach } = load(t);
  const reply = await run('resume');
  assert.equal(coach.mock.callCount(), 1);
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.title, /#5 .*West Virginia/);
  assert.match(embed.description, /2-1-2.*1-0-1.*winning teams.*1-0-1.*Top 25/);
  assert.match(embed.footer.text, /Week 12/);
  assert.match(embed.fields[0].value, /nationally.*0\.594/);
  assert.match(embed.fields[0].value, /⅔.*Opponents.*0\.591.*5-3-3/);
  assert.match(embed.fields[0].value, /⅓.*Opponents’ opponents.*0\.600/);
  assert.equal(embed.fields[1].value, '#2 tOSU');
  assert.equal(embed.fields[2].value, 'BC');
  assert.match(embed.fields[3].value, /L 17–21.*BC \(1-2\)/);
  assert.match(embed.fields[3].value, /CCG.*T 21–21.*#2 tOSU \(2-1-2\)/);
  const buttons = reply.components[0].toJSON().components;
  assert.equal(buttons.length, 5);
  assert.equal(buttons.find(b => b.disabled).custom_id, 'nzcfl:team:resume:WVU:coach');
  await run('resume', {}, { key: 'PITT', update: true });
  assert.equal(coach.mock.callCount(), 1);
});

test('résumé labels provisional SOS when a second-level sample is missing', async t => {
  const loaded = { ...league, games: [game(1, 0, 1, 7, 0), game(2, 1, 2, 3, 10)] };
  const { run } = load(t, { loaded });
  const embed = (await run('resume')).embeds[0].toJSON();
  assert.match(embed.fields[0].value, /Opponents only.*0\.000/);
  assert.match(embed.fields[0].value, /Opponents’ opponents.*Pending/);
});

test('missing poll leaves ranked results unknown and the rest of the résumé available', async t => {
  const { run } = load(t, { current: { label: '', entries: [] } });
  const embed = (await run('resume', { team: 'wvu' })).embeds[0].toJSON();
  assert.match(embed.description, /2-1-2.*Top 25 unavailable/);
  assert.match(embed.fields[1].value, /unavailable/);
  assert.equal(embed.fields[2].value, 'BC');
});

test('comparison uses per-game margins and either two explicit schools or a linked second school', async t => {
  const { run, coach, fetchPoll, commands } = load(t);
  const options = commands.commonopponents.data.toJSON().options;
  assert.deepEqual(options.map(o => [o.name, o.required]), [['team1', true], ['team2', false]]);
  const reply = await run('commonopponents', { team1: 'west virginia', team2: 'pitt' });
  assert.equal(coach.mock.callCount(), 0);
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.description, /2.*shared opponents/);
  assert.match(embed.fields[0].value, /1-1-1.*\+3\.3/);
  assert.match(embed.fields[1].value, /1-1.*\+2\.0/);
  assert.match(embed.fields[2].value, /WVU.*W 24–10.*T 21–21.*PITT.*L 3–13/);
  const linked = await run('commonopponents', { team1: 'Pittsburgh' });
  assert.match(linked.embeds[0].toJSON().title, /PITT.*WVU/);
  assert.equal(coach.mock.callCount(), 1);
  assert.equal(fetchPoll.mock.callCount(), 0);
});

test('unlinked users, ambiguous or inactive schools and empty results get actionable replies', async t => {
  const { run, fetchPoll } = load(t, { linked: null });
  assert.match(await run('resume'), /\/iam/);
  assert.match(await run('resume', { team: 'Tigers' }), /abbreviation/);
  assert.match(await run('resume', { team: 'OLD' }), /active team/);
  assert.match(await run('resume', { team: 'LSU' }), /no completed games/);
  assert.match(await run('commonopponents', { team1: 'BC' }), /\/iam/);
  assert.match(await run('commonopponents', { team1: 'BC', team2: 'Boston College' }), /different/);
  assert.match(await run('commonopponents', { team1: 'WVU', team2: 'LSU' }), /no completed games/);
  assert.match(await run('commonopponents', { team1: 'WVU', team2: 'OLD' }), /team2/);
  assert.equal(fetchPoll.mock.callCount(), 0);
});

test('both commands handle a missing weekly export before coach or poll lookups', async t => {
  const { run, fetchPoll, coach } = load(t, { loaded: null });
  for (const name of ['resume', 'commonopponents']) assert.match(await run(name), /loadweek/);
  assert.equal(fetchPoll.mock.callCount(), 0);
  assert.equal(coach.mock.callCount(), 0);
});
