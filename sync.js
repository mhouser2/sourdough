// Keeps recipes in step with recipes.json in a private GitHub repository.
// The phone's copy is always saved first; this only runs once a key is entered.
const SYNC_URL = 'https://api.github.com/repos/mhouser2/sourdough-recipes/contents/recipes.json';
let syncMessage = '';
let syncing = false;
let syncAgain = false;

const syncKey = () => {
  try { return localStorage.getItem('github-key') || ''; } catch { return ''; }
};

class AccessError extends Error {}

// Combines two copies: for each recipe or bake the latest edit or
// deletion wins. On a tie b wins, so pass this device's copy as b.
function merge(a, b) {
  const deleted = { ...a.deleted };
  for (const [id, time] of Object.entries(b.deleted)) deleted[id] = Math.max(time, deleted[id] ?? 0);
  const combine = (key) => {
    const newest = new Map();
    for (const item of [...a[key], ...b[key]]) {
      const other = newest.get(item.id);
      if (!other || item.updatedAt >= other.updatedAt) newest.set(item.id, item);
    }
    const kept = [...newest.values()]
      .filter((item) => !(deleted[item.id] >= item.updatedAt))
      .sort((x, y) => (x.id < y.id ? -1 : 1));
    for (const item of kept) delete deleted[item.id];
    return kept;
  };
  const recipes = combine('recipes');
  const bakes = combine('bakes');
  return { recipes, bakes, deleted: Object.fromEntries(Object.entries(deleted).sort()) };
}

const pack = (data) => JSON.stringify(data, null, 2);
const toBase64 = (text) =>
  btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''));
const fromBase64 = (b64) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

async function github(key, options = {}) {
  let res;
  try {
    res = await fetch(SYNC_URL, {
      ...options,
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json' },
    });
  } catch {
    throw new Error("Couldn't reach GitHub. Recipes are saved here and will sync later.");
  }
  if (res.status === 401) throw new AccessError('GitHub rejected the key. It may be mistyped or expired.');
  if (res.status === 403 || res.status === 404) {
    throw new AccessError("The key can't use the sourdough-recipes repository. It needs Contents: Read and write.");
  }
  return res;
}

// Returns true if this device's recipes changed.
async function syncOnce(key) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await github(key);
    if (!res.ok) throw new Error(`GitHub had a problem (${res.status}). Recipes are saved here and will sync later.`);
    const { content, sha } = await res.json();
    let remote;
    try {
      const raw = JSON.parse(fromBase64(content));
      remote = { recipes: raw.recipes.map(normalize), bakes: (raw.bakes ?? []).map(normalizeBake), deleted: cleanDeleted(raw.deleted) };
    } catch {
      throw new Error("The synced file on GitHub isn't readable, so nothing was changed.");
    }

    const local = { recipes: loadRecipes(), bakes: loadBakes(), deleted: loadDeleted() };
    const merged = merge(remote, local);
    const changed = pack(merged) !== pack(merge(local, local));
    if (changed && !(saveDeleted(merged.deleted) && saveBakes(merged.bakes) && saveRecipes(merged.recipes))) {
      throw new Error("Couldn't save synced data on this device.");
    }
    if (pack(merged) === pack(remote)) return changed;

    const put = await github(key, {
      method: 'PUT',
      body: JSON.stringify({ message: 'Update recipes', content: toBase64(pack(merged)), sha }),
    });
    if (changed) refreshAfterSync();
    if (put.ok) return false;
    // 409 means another device saved in between: read again and retry.
    if (put.status !== 409) throw new Error(`GitHub had a problem (${put.status}). Recipes are saved here and will sync later.`);
  }
  throw new Error("Another device keeps saving at the same time. Will try again later.");
}

function showSyncMessage(message) {
  syncMessage = message;
  if ($('syncStatus')) $('syncStatus').textContent = message;
}

// Resolves to the error, or null when synced.
async function sync() {
  const key = syncKey();
  if (!key) return null;
  if (syncing) { syncAgain = true; return null; }
  syncing = true;
  showSyncMessage('Syncing…');
  let error = null;
  try {
    do {
      syncAgain = false;
      if (await syncOnce(key)) refreshAfterSync();
    } while (syncAgain);
    showSyncMessage(`Synced at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`);
  } catch (e) {
    error = e;
    showSyncMessage(`Not synced. ${e.message}`);
  }
  syncing = false;
  return error;
}

async function connectSync() {
  const key = $('syncKey').value.trim();
  if (!key) return;
  try { localStorage.setItem('github-key', key); } catch {
    showSyncMessage("Couldn't save the key on this device.");
    return;
  }
  const error = await sync();
  if (error instanceof AccessError) localStorage.removeItem('github-key');
  if (route().page === 'recipes') renderList();
}

function disconnectSync() {
  if (!confirm('Stop syncing on this device? Recipes stay here and on GitHub.')) return;
  localStorage.removeItem('github-key');
  syncMessage = '';
  renderList();
}

function syncSection() {
  return `
    <section>
      <h2>Sync</h2>
      ${syncKey() ? `
        <div class="buttons">
          <button type="button" data-act="syncNow">Sync now</button>
          <button type="button" data-act="disconnect">Disconnect</button>
        </div>` : `
        <p>Keep a private copy on GitHub. Paste your access key once on each device.</p>
        <input id="syncKey" class="wide" type="password" autocomplete="off" aria-label="GitHub access key" placeholder="github_pat_…">
        <div class="buttons"><button type="button" data-act="connect">Connect</button></div>`}
    </section>`;
}
