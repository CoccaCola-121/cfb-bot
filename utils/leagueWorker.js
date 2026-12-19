// One short-lived worker per cold load or upload. Keep the full export on disk,
// but only send the data used by commands to the long-lived Discord client.
const { workerData, parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const zlib = require('node:zlib');

const { file, upload, staging } = workerData;
const bytes = upload ? Buffer.from(upload) : fs.readFileSync(file);
const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
const league = JSON.parse((gzipped ? zlib.gunzipSync(bytes) : bytes).toString('utf8'));

if (!Array.isArray(league?.teams) || !league.teams.length || league.teams.some(t => t?.tid == null)) {
  throw new Error('Expected a Football GM export with a nonempty teams list.');
}
if (staging) {
  // Discord attachments are usually already compressed. Keep their original
  // bytes. Plain JSON only needs one compression pass, off the gateway thread.
  fs.writeFileSync(staging, gzipped ? bytes : zlib.gzipSync(bytes), { flag: 'wx' });
}

const { gameAttributes, teams, games, schedule, players } = league;
if (Array.isArray(players)) {
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    // Retired players are only referenced by ID in historic box scores.
    if (p.tid < -2) {
      players[i] = { tid: p.tid, pid: p.pid, firstName: p.firstName, lastName: p.lastName };
    } else {
      // Preserve rating progression, transfers and injury history. Season
      // leaders and player cards only query the current season's stat lines.
      if (gameAttributes?.season != null && Array.isArray(p.stats)) {
        p.stats = p.stats.filter(row => row.season === gameAttributes.season);
      }
      delete p.face;
      delete p.contracts;
      delete p.awards;
    }
  }
}
const attributes = gameAttributes && {
  confs: gameAttributes.confs, season: gameAttributes.season, phase: gameAttributes.phase,
};
// JSON avoids a deep structured clone of millions of identical stat keys.
const json = JSON.stringify({ gameAttributes: attributes, teams, games, schedule, players });
parentPort.postMessage(json);
// Prepare a small reload copy after the command gets its result. Keeping
// this avoids inflating the full multi-decade archive again after idle.
const compact = zlib.gzipSync(json, { level: 1 });
parentPort.postMessage(compact, [compact.buffer]);
