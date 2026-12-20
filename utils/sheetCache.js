// Share identical table requests for up to SHEET_CACHE_TTL_MS. A successful
// /loadweek invalidates all variants, including any outstanding requests.
const { fetchSheetCsv, parseCsv } = require('./sheets');

const DEFAULT_TTL_MS = Number(process.env.SHEET_CACHE_TTL_MS) || 5 * 60 * 1000;

// Map<cacheKey, { rows, expiresAt, inflight }>
const _cache = new Map();

function cacheKey(sheetId, tabIdentifier, byGid, { range, headers, exportCsv }) {
  return `${sheetId}::${byGid ? 'gid' : 'tab'}::${tabIdentifier}::${JSON.stringify([range || '', headers ?? null, !!exportCsv])}`;
}

async function fetchSheetCsvCached(sheetId, tabIdentifier, byGid = false, options = {}) {
  // Keep existing callers that pass a numeric TTL working alongside query options.
  const { ttlMs = DEFAULT_TTL_MS, force = false, range, headers, exportCsv = false } =
    typeof options === 'number' ? { ttlMs: options } : (options || {});
  const queryOptions = { range, headers, exportCsv };
  const key = cacheKey(sheetId, tabIdentifier, byGid, queryOptions);
  const now = Date.now();
  const hit = _cache.get(key);

  if (!force && hit && hit.rows && hit.expiresAt > now) {
    return hit.rows;
  }

  // Coalesce concurrent requests so we don't hit the sheet N times in
  // parallel for the same key.
  if (hit && hit.inflight) return hit.inflight;

  const entry = { rows: hit?.rows, expiresAt: hit?.expiresAt || 0 };
  const inflight = (exportCsv
    ? fetchExportCsv(sheetId, tabIdentifier)
    : fetchSheetCsv(sheetId, tabIdentifier, byGid, queryOptions)
  ).then(rows => {
    // An invalidated request can finish after /loadweek. Only update the
    // object that started it, never repopulate the map with stale rows.
    Object.assign(entry, { rows, expiresAt: Date.now() + ttlMs, inflight: null });
    return rows;
  }, error => {
    if (_cache.get(key) === entry) _cache.delete(key);
    throw error;
  });
  entry.inflight = inflight;
  _cache.set(key, entry);
  return inflight;
}

// The scholarship workbook needs raw export columns, not gviz's inferred headers.
async function fetchExportCsv(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${encodeURIComponent(gid)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Sheet export failed (${response.status})`);
  return parseCsv(await response.text());
}

function invalidateSheetCache(sheetId = null, tabIdentifier = null, byGid = false) {
  if (sheetId === null) {
    _cache.clear();
    return;
  }
  if (tabIdentifier === null) {
    // Invalidate every tab on this sheet.
    for (const k of [..._cache.keys()]) {
      if (k.startsWith(`${sheetId}::`)) _cache.delete(k);
    }
    return;
  }
  // Invalidate every range/header variant of this tab.
  const prefix = `${sheetId}::${byGid ? 'gid' : 'tab'}::${tabIdentifier}::`;
  for (const k of [..._cache.keys()]) {
    if (k.startsWith(prefix)) _cache.delete(k);
  }
}

// Limit how long a card waits for optional data. A late result can still
// warm the shared sheet cache for the next request.
async function optionalSheet(promise) {
  let timeout;
  try {
    return await Promise.race([
      promise,
      new Promise(resolve => { timeout = setTimeout(() => resolve(null), 4500); }),
    ]);
  } catch (error) {
    console.warn('Optional sheet unavailable:', error.message);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function sheetCacheStats() {
  const now = Date.now();
  return [..._cache.entries()].map(([key, v]) => ({
    key,
    cached: !!v.rows,
    rows: v.rows ? v.rows.length : 0,
    expiresInMs: v.expiresAt > now ? v.expiresAt - now : 0,
    inflight: !!v.inflight,
  }));
}

module.exports = {
  fetchSheetCsvCached,
  optionalSheet,
  invalidateSheetCache,
  sheetCacheStats,
  DEFAULT_TTL_MS,
};
