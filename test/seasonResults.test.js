const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../utils/data');
const userMap = require('../utils/userMap');
const rankings = require('../utils/currentRankings');
const { invalidateSheetCache } = require('../utils/sheetCache');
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

test('shared opponents group every rematch once per side and exclude head-to-head games', () => {
  const next = getSeasonResults({ ...league, games: [...league.games, game(14, 1, 2, 21, 20)] });
  const shared = commonOpponents([next.get(0), next.get(1)]);
  assert.deepEqual(shared.map(g => [g.opponent.abbrev, ...g.meetings.map(games => games.length)]), [
    ['tOSU', 2, 2], ['BC', 1, 1],
  ]);
});

// Easy Display D:N. Poll, SOS and SOR have different ordering and ties.
const sheet = [
  'Teams,Average Rank,#1 Votes,Top 5 Votes,Top 10 Votes,W,L,Conference,Conference,SoS,SoR',
  'West Virginia,1.83,4,6,6,5,1,,B12,49,10',
  'Pitt,2.17,2,6,6,5,1,,ACC,10,12',
  'Ohio State,4.00,0,5,6,4,2,,B10,1,10',
  'BC,4.17,0,5,6,4,2,,ACC,10,2',
].join('\n');

function load(t, { loaded = league, linked = teams[0], current = poll, csv = sheet } = {}) {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  const fetchSheet = t.mock.method(globalThis, 'fetch', async () => new Response(csv));
  t.mock.method(data, 'getLatestLeagueData', async () => loaded);
  const coach = t.mock.method(userMap, 'getUserTeam', async () => linked);
  const fetchPoll = t.mock.method(rankings, 'fetchCurrentRankings', async () => current);
  const commands = {};
  for (const name of ['resume', 'commonopponents', 'teamleaderboards', 'compareteams']) {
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
  return { run, coach, fetchPoll, fetchSheet, commands };
}

test('résumé uses the linked team, current poll, full opponent records and the team buttons', async t => {
  const { run, coach } = load(t);
  const reply = await run('resume');
  assert.equal(coach.mock.callCount(), 1);
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.title, /#5 .*West Virginia/);
  assert.match(embed.description, /2-1-2.*1-0-1.*winning teams.*1-0-1.*Top 25/);
  assert.match(embed.footer.text, /Week 12/);
  assert.equal(embed.fields[0].value, '**#49** nationally');
  assert.equal(embed.fields[1].name, 'Strength of record');
  assert.equal(embed.fields[1].value, '**#10** nationally');
  assert.equal(embed.fields[2].value, '#2 tOSU');
  assert.equal(embed.fields[3].value, 'BC');
  assert.match(embed.fields[4].value, /L 17–21.*BC \(1-2\)/);
  assert.match(embed.fields[4].value, /CCG.*T 21–21.*#2 tOSU \(2-1-2\)/);
  const buttons = reply.components[0].toJSON().components;
  assert.equal(buttons.length, 5);
  assert.equal(buttons.find(b => b.disabled).custom_id, 'nzcfl:team:resume:WVU:coach');
  await run('resume', {}, { key: 'PITT', update: true });
  assert.equal(coach.mock.callCount(), 1);
});

test('SOS, SOR and résumé share one Easy Display lookup and preserve independent ranks and ties', async t => {
  const { run, commands, fetchSheet } = load(t);
  const { choices } = commands.teamleaderboards.data.toJSON().options[0];
  assert.equal(choices.length, 10);
  assert(choices.some(c => c.value === 'sos' && c.name.includes('SOS')));
  assert(choices.some(c => c.value === 'sor' && c.name.includes('SOR')));
  const [leaders, sor, resume] = await Promise.all([
    run('teamleaderboards', { stat: 'sos' }), run('teamleaderboards', { stat: 'sor' }),
    run('resume', { team: 'PITT' }),
  ]);
  assert.equal(fetchSheet.mock.callCount(), 1);
  const url = new URL(fetchSheet.mock.calls[0].arguments[0]);
  assert(url.pathname.includes(rankings.CURRENT_RANKINGS_SHEET_ID));
  assert.equal(url.searchParams.get('gid'), '1532092782');
  assert.equal(url.searchParams.get('range'), 'D1:N102');
  assert.equal(url.searchParams.get('headers'), '1');
  assert.equal(resume.embeds[0].toJSON().fields[0].value, '**#10** nationally');
  assert.equal(resume.embeds[0].toJSON().fields[1].value, '**#12** nationally');
  const lines = leaders.embeds[0].toJSON().description.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^` 1`.*Ohio State/);
  assert.match(lines[1], /^`10`.*Pittsburgh/);
  assert.match(lines[2], /^`10`.*Boston College/);
  const sorBoard = sor.embeds[0].toJSON();
  assert.match(sorBoard.title, /Strength of Record/);
  const sorLines = sorBoard.description.split('\n');
  assert.equal(sorLines.length, 3);
  assert.match(sorLines[0], /^` 2`.*Boston College/);
  assert.match(sorLines[1], /^`10`.*West Virginia/);
  assert.match(sorLines[2], /^`10`.*Ohio State/);
  fetchSheet.mock.mockImplementation(async () => new Response(sheet.replace('B12,49,10', 'B12,9,5')));
  invalidateSheetCache();
  const refreshed = await run('resume');
  assert.equal(refreshed.embeds[0].toJSON().fields[0].value, '**#9** nationally');
  assert.equal(refreshed.embeds[0].toJSON().fields[1].value, '**#5** nationally');
});

test('SOS skips invalid ranks, duplicate aliases, ambiguous schools and inactive teams', async t => {
  load(t, { csv: [
    'Teams,SoS', 'West Virginia,#N/A', 'BC,0', 'VT,', 'Ohio State,2.5',
    'Tigers,3', 'OLD,1', 'Pitt,100', 'Pittsburgh,100',
  ].join('\n') });
  assert.deepEqual(await rankings.fetchStrengthRankings(league),
    new Map([[1, { team: teams[1], sos: 100, sor: null }]]));
});

test('invalid SOR leaves SOS available and valid SOR rows survive missing SOS', async t => {
  const { run } = load(t, { csv: [
    'Teams,SoR,SoS', 'WVU,#N/A,4', 'Pitt,7,', 'Ohio State,0,2', 'BC,2.5,1', 'VT,,3',
  ].join('\n') });
  const embed = (await run('resume')).embeds[0].toJSON();
  assert.equal(embed.fields[0].value, '**#4** nationally');
  assert.match(embed.fields[1].value, /SOR.*unavailable/);
  const sor = await run('teamleaderboards', { stat: 'sor' });
  assert.equal(sor.embeds[0].toJSON().description, '` 7`  **Pittsburgh Panthers** (PITT)');
});

test('missing SOS cannot substitute a poll rank or a locally calculated rank', async t => {
  const { run, fetchSheet } = load(t, { csv: 'Teams,Average Rank,SoR\nWest Virginia,2,1' });
  const embed = (await run('resume')).embeds[0].toJSON();
  assert.match(embed.fields[0].value, /unavailable/);
  assert.equal(embed.fields[1].value, '**#1** nationally');
  assert.match(embed.title, /#5 .*West Virginia/);
  assert.equal(embed.fields[2].value, '#2 tOSU');
  invalidateSheetCache();
  fetchSheet.mock.mockImplementation(async () => new Response('', { status: 503 }));
  t.mock.method(console, 'warn', () => {});
  assert.match(await run('teamleaderboards', { stat: 'sos' }), /SOS.*unavailable/);
  assert.match(await run('teamleaderboards', { stat: 'sor' }), /SOR.*unavailable/);
  const fields = (await run('resume')).embeds[0].toJSON().fields;
  assert.match(fields[0].value, /SOS.*unavailable/);
  assert.match(fields[1].value, /SOR.*unavailable/);
});

const matchup = {
  ...league,
  teams: teams.slice(0, 2).map(team => ({
    ...team, seasons: [{ season: 2064, won: 1, lost: 0 }],
    stats: [{ season: 2064, gp: 1, pts: 24, oppPts: 10 }],
  })),
};

test('compareteams shares the résumé lookup and keeps the right ranks with each school', async t => {
  const { run, fetchSheet } = load(t, { loaded: matchup });
  const [comparison, resume] = await Promise.all([
    run('compareteams', { team1: 'PITT', team2: 'WVU' }),
    run('resume', { team: 'WVU' }),
  ]);
  assert.equal(fetchSheet.mock.callCount(), 1);
  const fields = comparison.embeds[0].toJSON().fields;
  assert.match(fields[0].name, /Pittsburgh/);
  assert.match(fields[0].value, /^SOS \*\*#10\*\*.*SOR \*\*#12\*\*/);
  assert.match(fields[1].name, /West Virginia/);
  assert.match(fields[1].value, /^SOS \*\*#49\*\*.*SOR \*\*#10\*\*/);
  assert.match(fields[1].value, /PPG.*24\.0/);
  assert.match(fields[2].name, /PITT playmakers/);
  assert.equal(resume.embeds[0].toJSON().fields[1].value, '**#10** nationally');
});

test('compareteams keeps both stat columns when ranks are partial or missing', async t => {
  const { run } = load(t, { loaded: matchup, csv: 'Teams,SoS,SoR\nPitt,,7' });
  const reply = await run('compareteams', { team1: 'WVU', team2: 'PITT' });
  const fields = reply.embeds[0].toJSON().fields;
  assert.match(fields[0].value, /^SOS —.*SOR —/);
  assert.match(fields[1].value, /^SOS —.*SOR \*\*#7\*\*/);
  assert(fields.slice(0, 2).every(field => field.value.includes('PPG')));
});

test('offense and defense leaderboards keep per-game values without requesting a sheet', async t => {
  const loaded = { ...league, teams: [{
    ...teams[0], seasons: [{ season: 2064 }],
    stats: [{ season: 2064, playoffs: false, gp: 2, pts: 51, oppPts: 23, pssYds: 400,
      rusYds: 200, oppPssYds: 300, oppRusYds: 100 }],
  }] };
  const { run, fetchSheet } = load(t, { loaded });
  for (const [stat, value] of Object.entries({
    passing_offense: 200, rushing_offense: 100, total_offense: 300, scoring_offense: 25.5,
    passing_defense: 150, rushing_defense: 50, total_defense: 200, scoring_defense: 11.5,
  })) {
    const reply = await run('teamleaderboards', { stat });
    assert(reply.embeds[0].toJSON().description.endsWith(`**${value.toFixed(1)}**`));
  }
  assert.equal(fetchSheet.mock.callCount(), 0);
});

test('missing poll leaves ranked results unknown and the rest of the résumé available', async t => {
  const { run } = load(t, { current: { label: '', entries: [] } });
  const embed = (await run('resume', { team: 'wvu' })).embeds[0].toJSON();
  assert.match(embed.description, /2-1-2.*Top 25 unavailable/);
  assert.equal(embed.fields[0].value, '**#49** nationally');
  assert.equal(embed.fields[1].value, '**#10** nationally');
  assert.match(embed.fields[2].value, /unavailable/);
  assert.equal(embed.fields[3].value, 'BC');
});

test('comparison uses per-game margins and either two explicit schools or a linked second school', async t => {
  const { run, coach, fetchPoll, fetchSheet, commands } = load(t);
  const options = commands.commonopponents.data.toJSON().options;
  assert.deepEqual(options.map(o => o.name), ['team1', 'team2', 'team3', 'team4', 'team5', 'team6']);
  assert.deepEqual(options.map(o => o.required), [true, false, false, false, false, false]);
  const reply = await run('commonopponents', { team1: 'west virginia', team2: 'pitt' });
  assert.equal(coach.mock.callCount(), 0);
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.description, /2.*shared opponents/);
  assert.match(embed.fields[0].value, /1-1-1.*\+3\.3/);
  assert.match(embed.fields[1].value, /1-1.*\+2\.0/);
  assert.match(embed.fields[2].value, /WVU.*W 24–10.*T 21–21.*PITT.*L 3–13/);
  const linked = await run('commonopponents', { team1: 'Pittsburgh' });
  assert.match(linked.embeds[0].toJSON().title, /PITT.*WVU/);
  assert.equal(fetchSheet.mock.callCount(), 0);
  assert.equal(coach.mock.callCount(), 1);
  assert.equal(fetchPoll.mock.callCount(), 0);
});

test('three schools must all have faced the opponent and every rematch counts once', async t => {
  const { run, coach } = load(t);
  const reply = await run('commonopponents', { team1: 'WVU', team2: 'PITT', team3: 'VT' });
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.title, /WVU.*PITT.*VT/);
  assert.match(embed.description, /1.*shared opponent/);
  assert.match(embed.fields[0].value, /1-0-1.*\+7\.0/);
  assert.match(embed.fields[1].value, /0-1.*-10\.0/);
  assert.match(embed.fields[2].value, /0-0-1.*0\.0/);
  assert.match(embed.fields[3].value, /Ohio State.*\nWVU.*W 24–10.*T 21–21.*\nPITT.*L 3–13.*\nVT.*T 0–0/);
  assert.doesNotMatch(embed.fields[3].value, /Boston College/);
  assert.equal(coach.mock.callCount(), 0);
  const none = await run('commonopponents', { team1: 'WVU, PITT, VT, Ohio State' });
  assert.match(none, /no common opponents/);
});

test('lists and separate fields yield the same first six distinct schools without overflow notices', async t => {
  const games = [0, 1, 2, 3, 4, 20].map((id, i) => game(i + 1, id, 21, 21 + i, 7));
  const { run, coach } = load(t, { loaded: { ...league, games } });
  const fields = await run('commonopponents', {
    team1: 'WVU', team2: 'PITT', team3: 'tOSU', team4: 'BC', team5: 'VT', team6: 'MIZ',
  });
  const list = await run('commonopponents', {
    team1: 'West Virginia, WVU, Pitt, Ohio State, BC, Virginia Tech, MIZ, LSU, invalid',
  });
  const mixed = await run('commonopponents', {
    team1: 'WVU, Pitt', team3: 'Ohio State', team4: 'BC, VT', team6: 'MIZ, LSU',
  });
  const embed = fields.embeds[0].toJSON();
  assert.deepEqual(list.embeds[0].toJSON(), embed);
  assert.deepEqual(mixed.embeds[0].toJSON(), embed);
  assert.equal(list.content, undefined);
  assert.equal(embed.fields.length, 7);
  assert.match(embed.title, /WVU.*PITT.*tOSU.*BC.*VT.*MIZ/);
  assert.match(embed.fields[6].value, /\*\*LSU\*\* \(0-6\)/);
  for (const [i, team] of teams.slice(0, 6).entries()) {
    assert.equal(embed.fields[i].name, team.region);
    assert(embed.fields[6].value.includes(`${team.abbrev}  **W ${21 + i}–7**`));
  }
  assert.equal(coach.mock.callCount(), 0);
});

test('six schools with a full shared schedule keep all 72 scores within Discord field limits', async t => {
  const selected = teams.slice(0, 6);
  const opponents = Array.from({ length: 12 }, (_, i) =>
    ({ tid: 30 + i, region: `School ${i}`, abbrev: `S${i}` }));
  const games = selected.flatMap((team, i) => opponents.map((opponent, j) =>
    game(1 + (i + j) % 12, team.tid, opponent.tid, 28, 17)));
  const { run } = load(t, { loaded: { ...league, games, teams: [...selected, ...opponents] } });
  const reply = await run('commonopponents', { team1: selected.map(t => t.abbrev).join(', ') });
  const card = reply.embeds[0];
  const { fields } = card.toJSON();
  assert(card.length <= 6000 && fields.length <= 25);
  assert(fields.every(field => field.value.length <= 1024));
  const lines = fields.slice(6).map(field => field.value).join('\n');
  assert.equal(lines.match(/W 28–17/g).length, 72);
  for (const opponent of opponents) assert(lines.includes(`**${opponent.region}**`));
});

test('unlinked users, ambiguous or inactive schools and empty results get actionable replies', async t => {
  const { run, fetchPoll } = load(t, { linked: null });
  assert.match(await run('resume'), /\/iam/);
  assert.match(await run('resume', { team: 'Tigers' }), /abbreviation/);
  assert.match(await run('resume', { team: 'OLD' }), /active team/);
  assert.match(await run('resume', { team: 'LSU' }), /no completed games/);
  assert.match(await run('commonopponents', { team1: 'BC' }), /\/iam/);
  assert.match(await run('commonopponents', { team1: 'BC', team2: 'Boston College' }), /different/);
  assert.match(await run('commonopponents', { team1: 'WVU', team2: 'LSU' }), /no common opponents/);
  assert.match(await run('commonopponents', { team1: 'WVU', team2: 'OLD' }), /team2/);
  assert.match(await run('commonopponents', { team1: 'WVU, PITT', team3: 'Tigers' }), /team3/);
  assert.equal(fetchPoll.mock.callCount(), 0);
});

test('commands handle a missing weekly export before coach or poll lookups', async t => {
  const { run, fetchPoll, coach } = load(t, { loaded: null });
  for (const name of ['resume', 'commonopponents', 'teamleaderboards']) assert.match(await run(name), /No league data/);
  assert.equal(fetchPoll.mock.callCount(), 0);
  assert.equal(coach.mock.callCount(), 0);
});
