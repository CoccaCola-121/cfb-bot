const test = require('node:test');
const assert = require('node:assert/strict');
const data = require('../utils/data');
const userMap = require('../utils/userMap');
const { fetchSheetCsvCached, invalidateSheetCache } = require('../utils/sheetCache');

const team = { tid: 65, abbrev: 'WVU', region: 'West Virginia', name: 'Mountaineers' };
const league = { gameAttributes: { season: 2063 }, teams: [team] };
const header = ['', 'Name', 'Pos.', 'Age', 'Ovr', 'Pot', 'Committed?'];
// Values captured from the live 2063 recruiting sheet for the reported WVU class.
const recruits = [
  ['59', 'Brian Koger', 'WR', '18', '44', '72', 'West Virginia'],
  ['86', 'Larry Rivers', 'QB', '18', '40', '71', 'West Virginia'],
  ['87', 'Muhammad Carter', 'DL', '18', '40', '67', 'West Virginia'],
  ['90', 'Victor Williams', 'OL', '18', '39', '68', 'West Virginia'],
  ['115', 'Adam Pointer', 'DL', '18', '39', '67', 'West Virginia'],
  ['164', 'Moussa Malick Diallo', 'OL', '18', '37', '63', 'West Virginia'],
  ['530', 'Spencer Smith', 'OL', '18', '31', '54', 'West Virginia'],
  ['698', 'Andrew Adams', 'WR', '18', '32', '54', 'West Virginia'],
];
const rankings = [['Rank', 'School', 'Score', '# recruits'], ['27', 'West Virginia', '5.128', '8']];

function csv(rows) {
  return rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
}

function loadCommand(name, loaded = league) {
  const replacements = [
    ['../utils/data', { ...data, getLatestLeagueData: () => loaded }],
    ['../utils/userMap', { ...userMap, getUserTeam: async () => team }],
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
    return require(path);
  } finally {
    for (const [module, original] of originals) module.exports = original;
    if (originalCommand) require.cache[path] = originalCommand;
    else delete require.cache[path];
  }
}

function mockSheets(t, rows = [header, ...recruits]) {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    requests.push(url);
    let responseRows = rankings;
    if (url.searchParams.get('sheet') === '2063 Recruiting') {
      const isTable = url.searchParams.get('range') === 'A4:S' && url.searchParams.get('headers') === '1';
      // Reproduce gviz losing the numeric-column labels on a full-tab request.
      const droppedHeaders = rows[0].map((cell, index) => [3, 4, 5].includes(index) ? '' : cell);
      responseRows = isTable ? rows : [['Introductory notes'], droppedHeaders, ...rows.slice(1)];
    }
    return { ok: true, text: async () => csv(responseRows) };
  });
  return requests;
}

async function execute(command, abbrev = 'WVU') {
  let reply;
  await command.execute({
    user: { id: 'coach' },
    options: {
      getString: name => name === 'team' ? abbrev : null,
      getInteger: () => null,
    },
    deferReply: async () => {},
    editReply: async value => { reply = value; },
  });
  assert.equal(typeof reply, 'object');
  return reply.embeds[0].toJSON();
}

function lines(name, embed) {
  return name === 'recruitingclass' ? embed.fields.find(field => field.name === 'Commits').value : embed.description;
}

for (const name of ['recruitingclass', 'toprecruits']) {
  test(`${name}: requests the recruiting table and restores all eight ratings despite a cached full tab`, async (t) => {
    const requests = mockSheets(t);
    const infoSheet = process.env.NZCFL_INFO_SHEET_ID || process.env.GOOGLE_SHEET_ID || '1OwHRRfBWsZa_gk5YWXWNbb0ij1qHA8wrtbPr9nwHSdY';
    await fetchSheetCsvCached(infoSheet, '2063 Recruiting');
    const embed = await execute(loadCommand(name));
    const output = lines(name, embed).split('\n');
    assert.equal(output.length, 8);
    for (const recruit of recruits) {
      const line = output.find(line => line.includes(recruit[1]));
      assert(line, `missing ${recruit[1]}`);
      assert(line.includes(name === 'recruitingclass' ? `(${recruit[4]}/${recruit[5]})` : `OVR ${recruit[4]} | POT ${recruit[5]}`));
      assert(line.includes(`#${recruit[0]}`));
    }
    const recruitRequests = requests.filter(url => url.searchParams.get('sheet') === '2063 Recruiting');
    assert.equal(recruitRequests.length, 2);
    assert.equal(recruitRequests[1].searchParams.get('range'), 'A4:S');
    assert.equal(recruitRequests[1].searchParams.get('headers'), '1');
    for (const url of requests.filter(url => !recruitRequests.includes(url))) {
      assert.equal(url.searchParams.has('range'), false);
      assert.equal(url.searchParams.has('headers'), false);
    }
    if (name === 'recruitingclass') {
      assert.match(embed.fields[0].value, /Commits: \*\*8\*\*/);
      assert.match(embed.fields[0].value, /27th/);
      assert.match(embed.fields[0].value, /5\.128/);
    }
  });

  test(`${name}: blank and invalid ratings show ? while actual zeroes remain 0`, async (t) => {
    mockSheets(t, [header,
      ['1', 'Missing Ratings', 'WR', '18', ' ', '#N/A', 'West Virginia'],
      ['2', 'Zero Ratings', 'WR', '18', '0', '0', 'West Virginia'],
      ['3', 'Partial Ratings', 'WR', '18', '44', '', 'West Virginia'],
    ]);
    const output = lines(name, await execute(loadCommand(name))).split('\n');
    const expected = name === 'recruitingclass' ? ['(?/?)', '(0/0)', '(44/?)'] : ['OVR ? | POT ?', 'OVR 0 | POT 0', 'OVR 44 | POT ?'];
    expected.forEach((value, index) => assert(output[index].includes(value)));
  });

  test(`${name}: missing rating columns show ? without using ProPotential or overall rank`, async (t) => {
    mockSheets(t, [
      [...header.map(cell => ['Ovr', 'Pot'].includes(cell) ? '' : cell), 'ProPotential', 'Overall Rank'],
      [...recruits[0], '0.942', '59'],
    ]);
    const output = lines(name, await execute(loadCommand(name)));
    assert(output.includes(name === 'recruitingclass' ? '(?/?)' : 'OVR ? | POT ?'));
  });
}

const activeLeague = {
  gameAttributes: { season: 2064, confs: [{ cid: 2, name: 'Big Twelve Conference' }] },
  teams: [{
    tid: 72, cid: 2, abbrev: 'TCU', region: 'TCU', name: 'Horned Frogs',
    seasons: [{ season: 2064, wonConf: 1, lostConf: 1 }], stats: [{ season: 2064, gp: 3 }],
  }],
  players: [
    { tid: -2, firstName: 'Old', lastName: 'Label', draft: { year: 2064 } },
    { tid: -2, firstName: 'Next', lastName: 'Year', draft: { year: 2065 } },
  ],
};

function mockCurrentSheets(t, { namedRows, liveRows, ranks }) {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const params = new URL(input).searchParams;
    requests.push(params);
    let rows = ranks || [];
    if (params.get('sheet') === '2064 Recruiting') rows = namedRows;
    else if (params.get('range') === 'A1:S') rows = liveRows;
    return { ok: true, text: async () => csv(rows || []) };
  });
  return requests;
}

test('teamstats and recruitingclass use the live draft class when the named tab has next year’s players', async t => {
  const requests = mockCurrentSheets(t, {
    namedRows: [header, ['1', 'Next Year', 'DL', '18', '55', '80', '']],
    liveRows: [
      header,
      ['1', 'Old Label', 'QB', '18', '56', '91', 'TCU'],
      ['163', 'Another Player', 'DL', '18', '42', '70', 'Texas Christian (WO)'],
      ['200', 'Different School', 'QB', '18', '20', '50', 'Texas'],
    ],
    ranks: [rankings[0], ['1', 'Texas', '3.456', '1'], ['80', 'Texas Christian', '0', '0']],
  });
  const profile = await execute(loadCommand('teamstats', activeLeague), 'TCU');
  const summary = await execute(loadCommand('recruitingclass', activeLeague), 'TCU');
  assert.match(profile.fields.find(f => f.name.includes('Recruiting')).value, /Commits: \*\*2\*\*/);
  assert.doesNotMatch(JSON.stringify(profile), /division|Div:|80th/i);
  assert.match(summary.fields[0].value, /Commits: \*\*2\*\*/);
  assert.doesNotMatch(summary.fields[0].value, /80th|3\.456/);
  assert.match(summary.fields[1].value, /Old Label.*56\/91/);
  assert.match(summary.fields[1].value, /Another Player/);
  assert.doesNotMatch(summary.fields[1].value, /Next Year|Different School/);
  assert.equal(requests.filter(r => r.get('range') === 'A4:S').length, 1);
  assert.equal(requests.filter(r => r.get('range') === 'A1:S').length, 1);
});

test('a valid empty class reports zero on both commands and keeps its tied ranking', async t => {
  mockCurrentSheets(t, {
    namedRows: [header, ['1', 'Old Label', 'QB', '18', '56', '91', 'Texas']],
    ranks: [rankings[0], ['29', 'UCLA', '0', '0'], ['80', 'Texas Christian', '0', '0']],
  });
  for (const name of ['teamstats', 'recruitingclass']) {
    const embed = await execute(loadCommand(name, activeLeague), 'TCU');
    assert.match(JSON.stringify(embed), /Commits: \*\*0\*\*/);
    assert.match(JSON.stringify(embed), /T-29th/);
  }
});

test('a missing commitment column never silently counts as zero', async t => {
  mockCurrentSheets(t, {
    namedRows: [header.slice(0, -1), recruits[0]],
    liveRows: [header, ['1', 'Next Year', 'DL', '18', '55', '80', 'TCU']],
  });
  const { getTeamClass } = require('../utils/recruitingClass');
  await assert.rejects(getTeamClass(activeLeague, activeLeague.teams[0]), /No matching recruit list/);
});

test('recruit fits ignore retired and blank columns while keeping teams with high IDs', async t => {
  const { loadCrootRankings } = require('../utils/crootRankings');
  const league = { teams: [
    { tid: 31, region: 'Toledo', abbrev: 'TOL', disabled: true },
    { tid: 94, region: 'Northern Illinois', abbrev: 'NIU' },
    { tid: 105, region: 'Cal', name: 'Golden Bears', abbrev: 'CAL' },
    { tid: 113, region: 'BYU', name: 'Cougars', abbrev: 'BYU' },
  ] };
  mockCurrentSheets(t, { ranks: [
    ['', 'Name', 'Pos.', 'Committed?', 'Winning Rank', 'Toledo', 'Northern Illinois', 'California', 'Brigham Young'],
    ['1', 'New Player', 'QB', '', '3', '1', '2', '', '4'],
  ] });
  const { recruits, schoolColumns } = await loadCrootRankings(league);
  assert.equal(schoolColumns.length, 3);
  assert.deepEqual(recruits[0].fits.map(f => f.school), ['Northern Illinois', 'Brigham Young']);
});

test('exports without draft prospects check the live list before reporting a blank class', async t => {
  mockCurrentSheets(t, {
    namedRows: [header, ['1', 'Next Year', 'DL', '18', '55', '80', '']],
    liveRows: [header, ['1', 'Old Label', 'QB', '18', '56', '91', 'TCU']],
  });
  const { getTeamClass } = require('../utils/recruitingClass');
  const summary = await getTeamClass({ ...activeLeague, players: [] }, activeLeague.teams[0]);
  assert.equal(summary.recruitCount, 1);
  assert.equal(summary.commits[0].Name, 'Old Label');
});

test('compatibleteams uses active team count even if the export retains inactive schools', async () => {
  const loaded = {
    teams: Array.from({ length: 124 }, (_, tid) => ({ tid, disabled: tid < 24 })),
  };
  const command = loadCommand('compatibleteams', loaded);
  let result;
  await command.execute({
    options: { getString: name => name === 'teams' ? Array(101).fill('NIU').join(',') : 'New Player' },
    deferReply: async () => {},
    editReply: async value => { result = value; },
  });
  assert.match(result, /Max is \*\*100\*\*/);
});

test('teamstats starts independent lookups together and reuses every sheet on a second request', async t => {
  invalidateSheetCache();
  t.after(() => invalidateSheetCache());
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    const tab = url.searchParams.get('sheet') || url.searchParams.get('gid');
    calls.push(tab);
    await gate;
    const rows = {
      '2064 Recruiting': [header, ['1', 'Old Label', 'QB', '18', '56', '91', 'TCU']],
      'Previous': [['Week 6', 'Rank'], ['TCU', '3']],
      '1532092782': [['Teams', 'SoS', 'SoR'], ['Texas Christian', '42', '12']],
      '1039825625': [['School', 'Conference', 'SOS', 'Open'], ['TCU', 'B12', '9', '5']],
    };
    return new Response(csv(rows[tab] || [rankings[0], ['4', 'TCU', '5.300', '1']]));
  });
  const command = loadCommand('teamstats', activeLeague);
  const first = execute(command, 'TCU');
  await new Promise(resolve => setImmediate(resolve));
  const started = calls.length;
  release();
  const card = await first;
  assert.equal(started, 5);
  assert.match(card.title, /#3/);
  assert.match(card.description, /SOS \*\*#42\*\*.*SOR \*\*#12\*\*/);
  assert.match(card.fields.find(f => f.name === 'Recruiting').value, /Open scholarships: \*\*5\*\*/);
  assert.deepEqual(await execute(command, 'TCU'), card);
  assert.equal(calls.length, 5);
});
