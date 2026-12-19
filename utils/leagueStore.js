const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const gunzip = require('node:util').promisify(require('node:zlib').gunzip);
const { Worker } = require('node:worker_threads');

const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const MAX_SAVED_FILES = 2;
const IDLE_MS = Number(process.env.LEAGUE_CACHE_IDLE_MS) || 10 * 60 * 1000;
fs.mkdirSync(DATA_DIR, { recursive: true });

function describeFile(name) {
  const file = path.join(DATA_DIR, name);
  const { mtimeMs, size } = fs.statSync(file);
  return { name, path: file, time: mtimeMs, size };
}

function listLeagueFiles() {
  return fs.readdirSync(DATA_DIR)
    .filter(name => /^league_.*\.json(\.gz)?$/i.test(name))
    .map(describeFile)
    .sort((a, b) => b.time - a.time);
}

function readSnapshot(data, entry) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(require.resolve('./leagueWorker'), {
      workerData: data,
      transferList: data.upload ? [data.upload] : [],
    });
    worker.once('message', json => {
      worker.once('message', compact => { entry.compact = compact; });
      try { resolve(JSON.parse(json)); }
      catch (error) { reject(error); }
    });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code !== 0) reject(new Error(`League reader exited with code ${code}`));
    });
  });
}

let current;
let eviction;
let saving = false;

function invalidateLeagueCache() {
  clearTimeout(eviction);
  eviction = undefined;
  current = undefined;
}

function touch() {
  if (eviction) return eviction.refresh();
  eviction = setTimeout(() => {
    if (current) current.promise = null;
    eviction = undefined;
  }, IDLE_MS).unref();
}

function getLatestLeagueData() {
  const file = listLeagueFiles()[0];
  if (!file) {
    invalidateLeagueCache();
    return Promise.resolve(null);
  }
  if (current?.path !== file.path || current.time !== file.time || current.size !== file.size) {
    current = file;
  }
  touch();
  if (current.promise) return current.promise;

  // Keep both the promise and the compressed copy scoped to their source.
  // A late read cannot overwrite a newer /loadweek snapshot.
  const entry = current;
  const pending = entry.compact
    ? gunzip(entry.compact).then(bytes => JSON.parse(bytes.toString('utf8')))
    : readSnapshot({ file: file.path }, entry);
  entry.promise = pending.catch(error => {
    if (current === entry) invalidateLeagueCache();
    console.error('Could not read league file:', file.name, error.message);
    return null;
  });
  return entry.promise;
}

async function saveLeagueData(upload, label) {
  if (saving) throw new Error('A weekly export is already loading. Try again when it finishes.');
  const safeLabel = String(label || Date.now()).replace(/[^\w-]+/g, '_').slice(0, 180);
  const filename = `league_${safeLabel}.json.gz`;
  const staging = path.join(DATA_DIR, `.${randomUUID()}.tmp`);
  saving = true;
  try {
    const entry = {};
    const league = await readSnapshot({ upload, staging }, entry);
    // Publish only after validation and a complete write, even for reused labels.
    fs.renameSync(staging, path.join(DATA_DIR, filename));
    current = Object.assign(entry, describeFile(filename), { promise: Promise.resolve(league) });
    touch();
    for (const file of listLeagueFiles().slice(MAX_SAVED_FILES)) {
      try { fs.unlinkSync(file.path); }
      catch (error) { console.warn('Could not prune league file:', error.message); }
    }
    return { filename, league };
  } finally {
    saving = false;
    fs.rmSync(staging, { force: true });
  }
}

module.exports = { DATA_DIR, MAX_SAVED_FILES, getLatestLeagueData, invalidateLeagueCache, listLeagueFiles, saveLeagueData };
