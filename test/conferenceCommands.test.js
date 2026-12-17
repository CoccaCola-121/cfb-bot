const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/mac-east-week10.json');
const data = require('../utils/data');
const userMap = require('../utils/userMap');
const sheetCache = require('../utils/sheetCache');

// Load a command with local league/coach data so these checks never contact
// Discord or Google Sheets, or require a user's saved coach association.
function loadCommand(name, { league = fixture, linkedTeam = fixture.teams.find(t => t.abbrev === 'WVU') } = {}) {
  let lookupCount = 0;
  const replacements = [
    ['../utils/data', { ...data, getLatestLeagueData: () => league }],
    ['../utils/userMap', { ...userMap, getUserTeam: async (receivedLeague, userId) => {
      assert.equal(receivedLeague, league);
      assert.equal(userId, 'test-coach');
      lookupCount += 1;
      return linkedTeam;
    } }],
    ['../utils/sheetCache', { ...sheetCache, fetchSheetCsvCached: async () => [] }],
  ];
  const originals = replacements.map(([path, exports]) => {
    const module = require.cache[require.resolve(path)];
    const original = module.exports;
    module.exports = exports;
    return [module, original];
  });
  const path = require.resolve(`../commands/${name}`);
  const originalCommand = require.cache[path];
  delete require.cache[path];
  try {
    return { command: require(path), lookups: () => lookupCount };
  } finally {
    for (const [module, original] of originals) module.exports = original;
    if (originalCommand) require.cache[path] = originalCommand;
    else delete require.cache[path];
  }
}

async function execute(command, conference = null) {
  let reply;
  let deferred = false;
  await command.execute({
    user: { id: 'test-coach' },
    options: { getString: (name) => {
      assert.equal(name, 'conference', 'conference commands must not read a team option');
      return conference;
    } },
    deferReply: async () => { deferred = true; },
    editReply: async (value) => { assert(deferred); reply = value; },
  });
  return reply;
}

for (const name of ['confoverview', 'clinchscenarios']) {
  test(`${name}: conference is optional and is the only slash-command option`, () => {
    const { command } = loadCommand(name);
    const options = command.data.toJSON().options;
    assert.deepEqual(options.map(o => o.name), ['conference']);
    assert.equal(options[0].required, false);
  });

  test(`${name}: omitted conference uses the linked coach's current conference`, async () => {
    const { command, lookups } = loadCommand(name);
    const reply = await execute(command);
    assert.equal(lookups(), 1);
    if (typeof reply === 'string') assert.match(reply, /MAC/);
    else assert.match(reply.embeds[0].data.title, /MAC/);
  });

  test(`${name}: explicit conference works without a linked coach`, async () => {
    const { command, lookups } = loadCommand(name, { linkedTeam: null });
    const reply = await execute(command, 'MAC');
    assert.equal(lookups(), 0);
    if (typeof reply === 'string') assert.match(reply, /MAC/);
    else assert.match(reply.embeds[0].data.title, /MAC/);
  });

  test(`${name}: missing coach gives instructions for choosing a conference or linking`, async () => {
    const { command } = loadCommand(name, { linkedTeam: null });
    const reply = await execute(command);
    assert.match(reply, /Pass a conference/);
    assert.match(reply, /\/iam coach:/);
  });

  test(`${name}: missing league data is handled before coach lookup`, async () => {
    const { command, lookups } = loadCommand(name, { league: null });
    assert.match(await execute(command), /No league data loaded/);
    assert.equal(lookups(), 0);
  });
}

test('one standings table includes both old groups and uses the top-two cutoff', async () => {
  const { command } = loadCommand('standings');
  const reply = await execute(command, 'MAC');
  assert.equal(reply.embeds.length, 1);
  const embed = reply.embeds[0].toJSON();
  assert.doesNotMatch(JSON.stringify(embed), /division|East|West\b(?! Virginia)|Div:/i);
  const sections = embed.description.split('\n\n');
  assert.equal(sections.length, fixture.teams.length);
  assert.match(sections.find(s => s.includes('(WVU)')), /⭐/);
  assert.doesNotMatch(sections.find(s => s.includes('(WVU)')), /Eliminated/);
  assert.doesNotMatch(sections.find(s => s.includes('(PITT)')), /Eliminated/);
  assert.match(sections.find(s => s.includes('(RUT)')), /Eliminated/);
  assert.match(embed.description, /Northern Illinois/);
});

test('an already clinched berth does not obscure scenarios for the other spot', async () => {
  const league = structuredClone(fixture);
  league.teams = league.teams.filter(t => ['WVU', 'NIU', 'BC', 'RUT'].includes(t.abbrev));
  for (const t of league.teams) {
    const wins = { WVU: 8, NIU: 5, BC: 5, RUT: 1 }[t.abbrev];
    Object.assign(t.seasons[0], { wonConf: wins, lostConf: 8 - wins });
  }
  league.schedule = [{ day: 12, homeTid: 0, awayTid: 94 }];
  const { command } = loadCommand('clinchscenarios', { league });
  const reply = await execute(command, 'MAC');
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.description, /WVU\*\* has clinched/);
  assert.match(embed.description, /NIU\*\* clinches with NIU over BC/);
  assert.match(embed.description, /BC\*\* clinches with BC over NIU/);
  assert.doesNotMatch(JSON.stringify(embed), /division/i);
});

test('current conference choices are consistent and legacy abbreviations resolve', () => {
  const current = ['ACC','B1G','B12','PAC','SEC','MWC','MAC','C-USA','AAC','SBC'];
  for (const name of ['clinchscenarios', 'standings', 'confoverview', 'valueboard', 'openpositions']) {
    const { command } = loadCommand(name);
    const opt = command.data.toJSON().options.find(o => o.name === 'conference');
    assert.deepEqual(opt.choices.map(c => c.value), current);
  }
  for (const [alias, expected] of [['P12','PAC'], ['Pac-12','PAC'], ['MW','MWC'], ['SUN','SBC'], ['CUSA','C-USA']]) {
    const league = { gameAttributes: { confs: [{ cid: 55, name: alias }] } };
    assert.equal(data.getConferenceAbbrev(league, 55), expected);
    assert.equal(data.findConferenceByAbbrev(league, expected).cid, 55);
    assert.equal(data.getConferenceColor(league, alias), data.getConferenceColor(league, expected));
    assert(data.getConferenceLogoUrl(league, expected));
  }
});

test('two teams from the same former group can clinch the two championship berths', async () => {
  const league = structuredClone(fixture);
  league.schedule = [];
  for (const team of league.teams) {
    const wins = { BC: 9, WVU: 8 }[team.abbrev] ?? 3;
    Object.assign(team.seasons[0], { wonConf: wins, lostConf: 9 - wins });
  }
  const { command } = loadCommand('clinchscenarios', { league });
  const reply = await execute(command, 'MAC');
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.description, /BC\*\* has clinched/);
  assert.match(embed.description, /WVU\*\* has clinched/);
  assert.equal(embed.description.match(/has clinched/g).length, 2);
});

test('championship history reports the actual winner of the conference title game', async () => {
  const league = structuredClone(fixture);
  league.games.push({ day: 13, season: 2063, teams: [{ tid: 65, pts: 21 }, { tid: 5, pts: 17 }] });
  const { command } = loadCommand('championships', { league });
  let result;
  await command.execute({
    options: { getString: () => null, getInteger: () => 2063 },
    deferReply: async () => {},
    editReply: async value => { result = value; },
  });
  const fields = result.embeds[0].toJSON().fields;
  assert.equal(fields.length, 1);
  assert.match(fields[0].value, /Mid-American Conference.*West Virginia/);
});
