const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nzcfl-store-'));
process.env.DATA_DIR = dir;
const store = require('../utils/leagueStore');

test.after(() => {
  store.invalidateLeagueCache();
  fs.rmSync(dir, { recursive: true, force: true });
});

function sample(season) {
  return {
    gameAttributes: { season, phase: 1 },
    teams: [{ tid: 105, region: 'Cal' }],
    players: [
      { pid: 1, tid: 105, stats: [{ season: season - 1 }, { season }], ratings: [{ ovr: 50 }, { ovr: 56 }] },
      { pid: 2, tid: -2, draft: { year: season } },
      { pid: 3, tid: -3, firstName: 'Old', lastName: 'Player', ratings: [{ ovr: 56 }] },
    ],
    events: [{ text: 'Retained on disk' }],
  };
}

function bytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).buffer;
}

test('cold reads share a snapshot and uploads preserve full archives even with a reused label', async () => {
  fs.writeFileSync(path.join(dir, 'user_coaches.json'), '{}');
  fs.writeFileSync(path.join(dir, 'league_legacy.json'), JSON.stringify(sample(2062)));
  const first = store.getLatestLeagueData();
  assert.equal(store.getLatestLeagueData(), first);
  const initial = await first;
  assert.equal(initial.gameAttributes.season, 2062);
  assert.equal(initial.players[0].ratings.length, 2);
  assert.deepEqual(initial.players[0].stats, [{ season: 2062 }]);
  assert.equal(initial.players[1].draft.year, 2062);
  assert.equal(initial.players[2].lastName, 'Player');
  assert.equal(initial.players[2].ratings, undefined);

  const saved = await store.saveLeagueData(bytes(sample(2063)), 'Week 1');
  assert.equal(saved.filename, 'league_Week_1.json.gz');
  assert.equal(await store.getLatestLeagueData(), saved.league);
  const file = path.join(dir, saved.filename);
  assert.deepEqual(JSON.parse(zlib.gunzipSync(fs.readFileSync(file))), sample(2063));

  const compressed = zlib.gzipSync(bytes(sample(2064)), { level: 1 });
  const next = await store.saveLeagueData(Uint8Array.from(compressed).buffer, 'Week 1');
  assert.deepEqual(fs.readFileSync(file), compressed);
  assert.equal(await store.getLatestLeagueData(), next.league);
  assert.equal(next.league.gameAttributes.season, 2064);
  assert.equal(initial.gameAttributes.season, 2062);

  await assert.rejects(store.saveLeagueData(bytes({ teams: [] }), 'Week 1'), /teams/);
  await assert.rejects(store.saveLeagueData(new TextEncoder().encode('{').buffer, 'Week 1'), SyntaxError);
  assert.deepEqual(fs.readFileSync(file), compressed);
  assert.equal(await store.getLatestLeagueData(), next.league);
  assert(!fs.readdirSync(dir).some(name => name.endsWith('.tmp')));

  const latest = store.saveLeagueData(bytes(sample(2065)), 'Week 2');
  await assert.rejects(store.saveLeagueData(bytes(sample(2066)), 'Week 3'), /already loading/);
  await latest;
  assert.equal(store.listLeagueFiles().length, 2);
  assert(fs.existsSync(path.join(dir, 'user_coaches.json')));
  store.invalidateLeagueCache();
  assert.equal((await store.getLatestLeagueData()).gameAttributes.season, 2065);
});
