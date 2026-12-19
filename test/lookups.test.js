const test = require('node:test');
const assert = require('node:assert/strict');
const { findPlayerByName, getTeamByTid } = require('../utils/data');
const { getScholarshipInfo } = require('../utils/recruiting');
const { invalidateSheetCache, fetchSheetCsvCached } = require('../utils/sheetCache');
const { loadAllGames, sameTeam, hydrateCoachPerspective } = require('../utils/h2h');
const { buildTeamRankMaps } = require('../utils/teamRanks');

test('player search preserves duplicate-name precedence, accents and typo support', () => {
  const names = { firstName: 'José', lastName: 'Santos' };
  const players = [
    { ...names, tid: -3 }, { ...names, tid: -1 }, { ...names, tid: -2 },
    { ...names, tid: 23 }, { ...names, tid: 105, stats: [{ season: 2064 }] },
  ];
  const league = { players, gameAttributes: { season: 2064 } };
  for (const query of ['Jose Santos', 'santos', 'Jose Santoz', 'Sántos']) {
    assert.equal(findPlayerByName(league, query), players[4]);
  }
  assert.equal(findPlayerByName(league, 'Jose', -2), players[2]);
  assert.equal(findPlayerByName(league, 'Santos', 23), players[3]);
  assert.equal(findPlayerByName(league, 'Other Name', 23), null);
  assert.equal(findPlayerByName({ players: players.slice(0, 3) }, 'Jose Santos'), players[2]);
  assert.equal(findPlayerByName({ players: [players[0]] }, 'Jose Santos'), null);
});

test('team indexes handle shared nicknames, retired schools and fresh exports', () => {
  const teams = [
    { tid: 100, region: 'Auburn', name: 'Tigers', abbrev: 'AUB', disabled: true },
    { tid: 104, region: 'Clemson', name: 'Tigers', abbrev: 'CLEM' },
    { tid: 111, region: 'LSU', name: 'Tigers', abbrev: 'LSU' },
  ];
  const league = { teams };
  assert(sameTeam('Tigers', 'CLEM', league));
  assert(sameTeam('Tigers', 'Louisiana State', league));
  assert(!sameTeam('LSU', 'Clemson', league));
  assert(!sameTeam('AUB', 'Auburn', league));
  assert.equal(getTeamByTid(league, '111'), teams[2]);
  const next = structuredClone(league);
  next.teams[0].disabled = false;
  assert(sameTeam('AUB', 'Auburn', next));
  assert.notEqual(getTeamByTid(next, 111), teams[2]);
});

test('team stats and comparisons share competition ranks for the same season only', () => {
  const league = { teams: [100, 100, 50].map((pts, tid) => ({
    tid, seasons: [{ season: 2064 }], stats: [{ season: 2064, gp: 2, pts, oppPts: pts }],
  })) };
  const maps = buildTeamRankMaps(league, 2064);
  assert.equal(buildTeamRankMaps(league, 2064), maps);
  assert.deepEqual([...maps.ppg.values()], [1, 1, 3]);
  assert.equal(maps.papg.get(2), 1);
  assert.equal(buildTeamRankMaps(league, 2065).ppg.size, 0);
});

test('a delayed old sheet response cannot replace a weekly refresh', async t => {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  const pending = [];
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => pending.push(resolve)));
  const old = fetchSheetCsvCached('test', 'Coach');
  invalidateSheetCache();
  const current = fetchSheetCsvCached('test', 'Coach');
  pending[1](new Response('Current'));
  await current;
  pending[0](new Response('Previous'));
  await old;
  assert.deepEqual(await fetchSheetCsvCached('test', 'Coach'), [['Current']]);
});

test('scholarship downloads coalesce and refresh on invalidation', async t => {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url, /export\?format=csv/);
    return new Response(`School,Conference,SOS,Open\nWest Virginia,MAC,2,${++calls}`);
  });
  const get = () => getScholarshipInfo({ schoolName: 'West Virginia', abbrev: 'WVU' });
  const results = await Promise.all([get(), get(), get()]);
  assert.deepEqual(results.map(r => r.scholarshipsAvailable), [1, 1, 1]);
  assert.equal((await get()).scholarshipsAvailable, 1);
  invalidateSheetCache();
  assert.equal((await get()).scholarshipsAvailable, 2);
});

test('history uses the fuller source, deduplicates aliases, and refreshes coach attribution', async t => {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  const league = {
    gameAttributes: { season: 2064 },
    teams: [{ tid: 20, region: 'West Virginia', abbrev: 'WVU' }, { tid: 40, region: 'Pittsburgh', abbrev: 'PITT' }],
    games: [{ season: 2064, day: 1, teams: [{ tid: 20, pts: 21 }, { tid: 40, pts: 17 }] }],
  };
  let coach = 'Coach A';
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (new URL(url).searchParams.get('gid') === '1607727992') {
      return new Response(`Coach,Total,2064,2064\n${coach},2-0,2-0,WVU\nCoach B,0-2,0-2,PITT`);
    }
    requests++;
    const extra = url.includes('sheet=') ? '\n2064,2,WVU,PITT,24,17' : '';
    return new Response('Year,Week,Left Team,Right Team,Left Score,Right Score\n2064,1,WVU,PITT,21,17' + extra);
  });
  const [a, b] = await Promise.all([loadAllGames({ league }), loadAllGames({ league })]);
  assert.equal(a, b);
  assert.equal(requests, 2);
  assert.equal(a.length, 2);
  const games = await hydrateCoachPerspective(a, coach, league);
  assert.equal(games.length, 2);
  assert.equal(games[0].__opponentCoach, 'Coach B');
  assert.equal(games[0].__subjectResult, 'win');
  coach = 'Coach C';
  invalidateSheetCache();
  assert.equal((await hydrateCoachPerspective(a, 'Coach A', league)).length, 0);
  assert.equal((await hydrateCoachPerspective(a, coach, league)).length, 2);
});
