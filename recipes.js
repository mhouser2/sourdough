// Recipe list, editor and recipe page. Uses state, number and $ from app.js.
// Recipes live in localStorage; temperatures are °F, times are minutes, null means blank.
const view = $('recipesView');
const FRIDGE_F = 38;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const get = (obj, path) => path.split('.').reduce((o, k) => o[k], obj);
function set(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = value;
}

// ---- Data ----

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Puts anything recipe-like (saved data, drafts, backup files) into the full shape.
function normalize(raw) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const str = (v) => (typeof v === 'string' ? v : '');
  const part = (p) => ({ minutes: num(p?.minutes), tempF: num(p?.tempF) });
  const step = (p) => ({ ...part(p), notes: str(p?.notes) });
  const s = raw?.steps ?? {};
  return {
    id: /^[a-z0-9]+$/.test(str(raw?.id)) ? raw.id : newId(),
    updatedAt: num(raw?.updatedAt) ?? 0,
    name: str(raw?.name),
    ingredients: (Array.isArray(raw?.ingredients) ? raw.ingredients : [])
      .map((i) => ({ name: str(i?.name), grams: num(i?.grams), tempF: num(i?.tempF) })),
    steps: {
      autolyse: { on: s.autolyse?.on === true, ...step(s.autolyse) },
      mix: step(s.mix),
      bulk: step(s.bulk),
      coldBulk: { on: s.coldBulk?.on === true, ...step(s.coldBulk) },
      shape: step(s.shape),
      proof: {
        mode: s.proof?.mode === 'cold' ? 'cold' : 'warm',
        warm: part(s.proof?.warm),
        cold: part(s.proof?.cold),
        notes: str(s.proof?.notes),
      },
      bake: step(s.bake),
    },
  };
}

const blankRecipe = () => normalize({
  ingredients: ['Bread flour', 'Water', 'Starter', 'Salt'].map((name) => ({ name })),
  steps: { coldBulk: { tempF: FRIDGE_F }, proof: { cold: { tempF: FRIDGE_F } } },
});

function loadRecipes() {
  let text = null;
  try {
    text = localStorage.getItem('recipes');
    return text ? JSON.parse(text).map(normalize) : [];
  } catch {
    // Unreadable data: set it aside so the next save can't destroy it.
    try { if (text) localStorage.setItem('recipes-unreadable', text); } catch { /* storage off */ }
    return [];
  }
}

function saveRecipes(list) {
  try {
    localStorage.setItem('recipes', JSON.stringify(list));
    navigator.storage?.persist?.().catch(() => {});
    return true;
  } catch {
    alert("Couldn't save. Your browser's storage is full or turned off.");
    return false;
  }
}

// Deletions are remembered as { id: time } so syncing can't bring a recipe back.
const cleanDeleted = (raw) => Object.fromEntries(Object.entries(raw ?? {})
  .filter(([id, time]) => /^[a-z0-9]+$/.test(id) && Number.isFinite(time)));
function loadDeleted() {
  try { return cleanDeleted(JSON.parse(localStorage.getItem('deleted'))); } catch { return {}; }
}
function saveDeleted(deleted) {
  try { localStorage.setItem('deleted', JSON.stringify(deleted)); return true; } catch { return false; }
}

const findRecipe = (id) => loadRecipes().find((r) => r.id === id);

// Unsaved edits are kept, because iOS can close the app when you switch away.
const draftKey = (id) => `draft-${id || 'new'}`;
function loadDraft(id) {
  try { return JSON.parse(localStorage.getItem(draftKey(id))); } catch { return null; }
}
function storeDraft() {
  try { localStorage.setItem(draftKey(editingId), JSON.stringify(draft)); } catch { /* not essential */ }
}
function dropDraft() {
  try { localStorage.removeItem(draftKey(editingId)); } catch { /* not essential */ }
}

// ---- Display helpers ----

const tempValue = (f) => {
  if (f === null || !Number.isFinite(f)) return '';
  return String(Math.round((state.unit === 'C' ? Ferment.toC(f) : f) * 10) / 10);
};
const tempText = (f) => `${tempValue(f)}°${state.unit}`;
const grams = (g) => `${Math.round(g * 10) / 10} g`;

// "4 h at 76°F", leaving out whatever is blank.
function timeAndTemp({ minutes, tempF }) {
  return [minutes === null ? '' : Ferment.exact(minutes), tempF === null ? '' : `at ${tempText(tempF)}`]
    .filter(Boolean).join(' ').replace(/^at /, '');
}

// ---- List ----

function listItem(r) {
  const bulk = converted(r.steps.bulk).main;
  return `<li><a href="#recipe/${r.id}"><strong>${esc(r.name)}</strong>${bulk ? `<span class="muted">Bulk ${bulk}</span>` : ''}</a></li>`;
}

function renderList() {
  const list = loadRecipes().sort((a, b) => a.name.localeCompare(b.name));
  const wasOpen = $('storage')?.open;
  $('title').textContent = 'Recipes';
  view.innerHTML = `
    ${list.length
      ? `<ul class="list">${list.map(listItem).join('')}</ul>`
      : '<p class="empty">No recipes yet. Add one to see its times at your dough temperature.</p>'}
    <a class="button primary" href="#new">New recipe</a>
    <details id="storage" class="fold" ${wasOpen ? 'open' : ''}>
      <summary><span>Sync and backup</span><span id="syncStatus" class="muted" role="status">${esc(syncMessage || (syncKey() ? '' : 'Off'))}</span></summary>
      <div class="body">
        ${syncSection()}
        <section>
          <h2>Backup</h2>
          <p>${syncKey() ? 'Optional while syncing: saves a copy as a file.' : 'Without sync, recipes are stored only on this device. Save a backup now and then.'}</p>
          <div class="buttons">
            <button type="button" data-act="backup" ${list.length ? '' : 'disabled'}>Save backup</button>
            <button type="button" data-act="restore">Restore backup</button>
          </div>
          <input id="restoreFile" type="file" accept=".json,application/json" hidden>
        </section>
      </div>
    </details>`;
}

async function backup() {
  const name = `sourdough-recipes-${new Date().toLocaleDateString('en-CA')}.json`;
  const file = new File([JSON.stringify({ recipes: loadRecipes() }, null, 2)], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function restore(file) {
  let incoming;
  try {
    incoming = JSON.parse(await file.text()).recipes.map(normalize).filter((r) => r.name)
      .map((r) => ({ ...r, updatedAt: Date.now() }));
  } catch {
    alert("That file isn't a recipe backup.");
    return;
  }
  const current = loadRecipes();
  const ids = new Set(incoming.map((r) => r.id));
  const replaced = current.filter((r) => ids.has(r.id)).length;
  if (replaced && !confirm(`${replaced} of your saved recipes will be replaced by the backup's version. Continue?`)) return;
  if (saveRecipes([...current.filter((r) => !ids.has(r.id)), ...incoming])) {
    renderList();
    sync();
  }
}

// ---- Recipe page ----

// A step that ferments warm, converted to the current dough temperature.
function converted(part) {
  const asWritten = timeAndTemp(part);
  const { minutes, tempF } = part;
  if (!minutes) return { main: asWritten };
  if (tempF === null) return { main: asWritten, sub: 'Add a temperature to this step to convert the time.' };
  const yours = state.doughTemp;
  if (!Number.isFinite(yours) || yours === tempF) return { main: asWritten };
  const r = Ferment.convert(minutes, tempF, yours);
  if (!r.minutes) return { main: asWritten, sub: `Not converted: no reliable estimate from ${tempText(tempF)} to ${tempText(yours)}.` };
  const low = Ferment.format(r.low);
  const high = Ferment.format(r.high);
  return {
    adjusted: true,
    main: `${Ferment.format(r.minutes)} at ${tempText(yours)}`,
    sub: `Recipe: ${asWritten}.${low === high ? '' : ` Likely between ${low} and ${high}.`}${r.status === 'caution' ? ' Rough estimate, so watch the dough closely.' : ''}`,
  };
}

function stepList({ steps: s }) {
  const plain = (p) => ({ main: timeAndTemp(p) });
  return [
    s.autolyse.on && ['Autolyse', plain(s.autolyse), s.autolyse.notes],
    ['Mixing', plain(s.mix), s.mix.notes],
    ['Bulk fermentation', converted(s.bulk), s.bulk.notes],
    s.coldBulk.on && ['Cold bulk fermentation', plain(s.coldBulk), s.coldBulk.notes],
    ['Shape', plain(s.shape), s.shape.notes],
    s.proof.mode === 'warm'
      ? ['Warm proof', converted(s.proof.warm), s.proof.notes]
      : ['Cold proof', plain(s.proof.cold), s.proof.notes],
    ['Bake', plain(s.bake), s.bake.notes],
  ].filter(Boolean);
}

function renderSteps(recipe) {
  $('steps').innerHTML = stepList(recipe).map(([title, { main, sub, adjusted }, notes]) => `
    <li${adjusted ? ' class="adjusted"' : ''}>
      <div class="stepHead"><h3>${title}</h3>${main ? `<p class="main">${main}</p>` : ''}</div>
      ${sub ? `<p class="hint">${sub}</p>` : ''}
      ${notes ? `<p class="notes">${esc(notes)}</p>` : ''}
    </li>`).join('');
}

function renderRecipe(id) {
  const r = findRecipe(id);
  if (!r) { location.replace('#recipes'); return; }
  $('title').textContent = r.name;
  $('editLink').href = `#edit/${r.id}`;
  view.innerHTML = `
    <section class="card">
      <h2>Ingredients</h2>
      ${r.ingredients.length ? `<table>${r.ingredients.map((i) => `
        <tr><td>${esc(i.name)}${i.tempF === null ? '' : ` <span class="muted">at ${tempText(i.tempF)}</span>`}</td>
        <td>${i.grams === null ? '' : grams(i.grams)}</td></tr>`).join('')}</table>` : '<p class="muted">None added.</p>'}
    </section>
    ${waterCard(r)}
    <section class="card">
      <div class="row">
        <label for="myTemp"><strong>Your dough</strong></label>
        <div class="control">
          <button type="button" data-act="cooler" aria-label="Lower dough temperature">−</button>
          <input id="myTemp" inputmode="decimal" value="${tempValue(state.doughTemp)}">
          <button type="button" data-act="warmer" aria-label="Raise dough temperature">+</button>
        </div>
      </div>
      <p class="hint">Bulk and warm proof times adjust to this. Other steps stay as written.</p>
    </section>
    <ol id="steps" class="card"></ol>
    <button type="button" class="danger" data-act="delete" data-id="${r.id}">Delete recipe</button>`;
  showWater(r);
  renderSteps(r);
}

// The dough temperature is shared with the Convert tab.
function setDoughTemp() {
  const n = number($('myTemp').value);
  state.doughTemp = state.unit === 'C' ? Ferment.toF(n) : n;
  showTemp('doughTemp');
  render();
  renderSteps(findRecipe(route().id));
}

// ---- Editor ----

let draft = null;
let editingId = null; // null while adding a new recipe
let openSteps = []; // steps unfolded in the editor

const tempInput = (path, label) =>
  `<input data-temp="${path}" inputmode="decimal" aria-label="${label}" value="${tempValue(get(draft, path))}">`;

function timeField(path, title) {
  const m = get(draft, path).minutes;
  return `<div><span class="label">Time</span><div class="control" data-time="${path}">
    <input data-part="h" inputmode="decimal" aria-label="${title} hours" value="${m === null ? '' : Math.floor(m / 60)}"><span>h</span>
    <input data-part="m" inputmode="numeric" aria-label="${title} minutes" value="${m === null ? '' : m % 60}"><span>min</span>
  </div></div>`;
}

// The time, optional temperature and instructions for one step.
function stepFields(path, title, tempLabel, notesPath = path) {
  return `
    <div class="fields">
      ${timeField(path, title)}
      ${tempLabel ? `<div><span class="label">${tempLabel}</span><div class="control">${tempInput(`${path}.tempF`, `${title} temperature`)}<span>°${state.unit}</span></div></div>` : ''}
    </div>
    <textarea data-text="${notesPath}.notes" rows="2" placeholder="Instructions" aria-label="${title} instructions">${esc(get(draft, notesPath).notes)}</textarea>`;
}

// What a folded step shows, such as "4 h at 76°F".
function stepSummary(key) {
  const s = draft.steps[key];
  if (key === 'autolyse' && !s.on) return 'Off';
  if (key === 'proof') return `${s.mode === 'warm' ? 'Warm' : 'Cold'} ${timeAndTemp({ ...s[s.mode], tempF: s[s.mode].minutes === null ? null : s[s.mode].tempF })}`.trim();
  return (key === 'coldBulk' && s.minutes === null ? '' : timeAndTemp(s)) || 'Not set';
}

const stepCard = (key, title, body) => `
  <details class="fold" data-step-key="${key}" ${openSteps.includes(key) ? 'open' : ''}>
    <summary><span>${title}</span><span class="muted" data-summary="${key}">${stepSummary(key)}</span></summary>
    <div class="body">${body}</div>
  </details>`;

function renderEditor() {
  const s = draft.steps;
  $('title').textContent = editingId ? 'Edit recipe' : 'New recipe';
  view.innerHTML = `
    <form id="editor" autocomplete="off">
      <fieldset>
        <legend><label for="recipeName">Recipe name</label></legend>
        <input id="recipeName" class="wide" data-text="name" value="${esc(draft.name)}">
      </fieldset>

      <fieldset>
        <legend>Ingredients</legend>
        <div class="ingredient label"><span>Name</span><span>Grams</span><span>°${state.unit}</span><span></span></div>
        ${draft.ingredients.map((i, n) => `
          <div class="ingredient">
            <input data-text="ingredients.${n}.name" aria-label="Ingredient ${n + 1} name" value="${esc(i.name)}">
            <input data-num="ingredients.${n}.grams" inputmode="decimal" aria-label="Ingredient ${n + 1} grams" value="${i.grams ?? ''}">
            ${tempInput(`ingredients.${n}.tempF`, `Ingredient ${n + 1} temperature`)}
            <button type="button" class="quiet" data-act="removeIngredient" data-n="${n}" aria-label="Remove ingredient ${n + 1}">×</button>
          </div>`).join('')}
        <button type="button" class="quiet add" data-act="addIngredient">+ Add ingredient</button>
        <p class="hint">Temperature is optional, for things like water.</p>
      </fieldset>

      <h2>Steps</h2>
      ${stepCard('autolyse', 'Autolyse', `
        <label class="row"><span>Include an autolyse</span><input type="checkbox" data-act="autolyse" ${s.autolyse.on ? 'checked' : ''}></label>
        ${s.autolyse.on ? stepFields('steps.autolyse', 'Autolyse', 'Temperature') : ''}`)}
      ${stepCard('mix', 'Mixing', stepFields('steps.mix', 'Mixing'))}
      ${stepCard('bulk', 'Bulk fermentation', stepFields('steps.bulk', 'Bulk', 'Dough temp'))}
      ${s.coldBulk.on
        ? stepCard('coldBulk', 'Cold bulk', `${stepFields('steps.coldBulk', 'Cold bulk', 'Fridge temp')}
          <button type="button" class="quiet add" data-act="removeColdBulk">Remove cold bulk</button>`)
        : '<button type="button" class="quiet add between" data-act="addColdBulk">+ Add cold bulk fermentation</button>'}
      ${stepCard('shape', 'Shape', stepFields('steps.shape', 'Shaping'))}
      ${stepCard('proof', 'Proof', `
        <div class="units proof" role="group" aria-label="Proof type">
          ${['warm', 'cold'].map((m) => `<button type="button" data-act="proof" data-mode="${m}" aria-pressed="${s.proof.mode === m}">${m === 'warm' ? 'Warm' : 'Cold'}</button>`).join('')}
        </div>
        ${stepFields(`steps.proof.${s.proof.mode}`, 'Proof', s.proof.mode === 'warm' ? 'Dough temp' : 'Fridge temp', 'steps.proof')}`)}
      ${stepCard('bake', 'Bake', stepFields('steps.bake', 'Bake', 'Oven temp'))}

      <div class="saveBar">
        <p id="editError" role="alert" hidden></p>
        <div class="buttons">
          <button type="button" data-act="cancel">Cancel</button>
          <button type="submit" class="primary">Save recipe</button>
        </div>
      </div>
    </form>`;
}

// Blank gives null, anything that isn't a positive number or zero gives NaN.
function numericValue(input) {
  if (input.value.trim() === '') return null;
  const n = number(input.value);
  return n >= 0 ? n : NaN;
}

function readField(input) {
  const { text, num, temp } = input.dataset;
  const time = input.closest('[data-time]');
  if (text) set(draft, text, input.value);
  else if (time) {
    const [h, m] = [...time.querySelectorAll('input')].map(numericValue);
    const total = Math.round((h ?? 0) * 60 + (m ?? 0));
    get(draft, time.dataset.time).minutes = (h === null && m === null) || Number.isNaN(total) ? null : total;
  } else if (num || temp) {
    const n = numericValue(input);
    const value = n === null || Number.isNaN(n) ? null : temp && state.unit === 'C' ? Ferment.toF(n) : n;
    set(draft, num || temp, value);
  } else return;
  const key = input.closest('[data-step-key]')?.dataset.stepKey;
  if (key) view.querySelector(`[data-summary=${key}]`).textContent = stepSummary(key);
  storeDraft();
}

function saveDraft() {
  const fail = (input, message) => {
    input.setAttribute('aria-invalid', 'true');
    $('editError').textContent = message;
    $('editError').hidden = false;
    if (input.closest('details')) input.closest('details').open = true;
    input.focus();
  };
  view.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  $('editError').hidden = true;
  if (!draft.name.trim()) return fail($('recipeName'), 'Give the recipe a name.');
  const bad = [...view.querySelectorAll('input[inputmode]')].find((i) => Number.isNaN(numericValue(i)));
  if (bad) return fail(bad, `"${bad.value}" isn't a number the app can use (${bad.getAttribute('aria-label')}).`);

  const recipe = normalize({
    ...draft,
    updatedAt: Date.now(),
    name: draft.name.trim(),
    ingredients: draft.ingredients.filter((i) => i.name.trim() || i.grams !== null || i.tempF !== null),
  });
  if (!saveRecipes([...loadRecipes().filter((r) => r.id !== recipe.id), recipe])) return;
  dropDraft();
  location.replace(`#recipe/${recipe.id}`);
  sync();
}

// Redraws the editor after its layout changes, keeping the scroll position.
function redrawEditor(focus, unfold) {
  const y = scrollY;
  openSteps = [...view.querySelectorAll('details[open]')].map((x) => x.dataset.stepKey).concat(unfold);
  storeDraft();
  renderEditor();
  scrollTo(0, y);
  view.querySelector(focus)?.focus({ preventScroll: true });
}

// ---- Events ----

const actions = {
  backup,
  connect: connectSync,
  disconnect: disconnectSync,
  syncNow: sync,
  restore: () => $('restoreFile').click(),
  cooler: () => nudge(-1),
  warmer: () => nudge(1),
  delete(b) {
    const r = findRecipe(b.dataset.id);
    if (!r || !confirm(`Delete "${r.name}"? This can't be undone.`)) return;
    if (!saveRecipes(loadRecipes().filter((x) => x.id !== r.id))) return;
    saveDeleted({ ...loadDeleted(), [r.id]: Date.now() });
    location.replace('#recipes');
    sync();
  },
  addIngredient() {
    draft.ingredients.push({ name: '', grams: null, tempF: null });
    redrawEditor(`[data-text="ingredients.${draft.ingredients.length - 1}.name"]`);
  },
  removeIngredient(b) {
    draft.ingredients.splice(Number(b.dataset.n), 1);
    redrawEditor('[data-act=addIngredient]');
  },
  autolyse(b) { draft.steps.autolyse.on = b.checked; redrawEditor('[data-act=autolyse]'); },
  addColdBulk() { draft.steps.coldBulk.on = true; redrawEditor('[data-time="steps.coldBulk"] input', 'coldBulk'); },
  removeColdBulk() { draft.steps.coldBulk.on = false; redrawEditor('[data-act=addColdBulk]'); },
  proof(b) { draft.steps.proof.mode = b.dataset.mode; redrawEditor(`[data-mode=${b.dataset.mode}]`); },
  cancel() {
    if (loadDraft(editingId) && !confirm('Discard your changes?')) return;
    dropDraft();
    location.replace(editingId ? `#recipe/${editingId}` : '#recipes');
  },
};

function nudge(direction) {
  const n = number($('myTemp').value);
  if (Number.isNaN(n)) return;
  $('myTemp').value = String(Math.round((n + direction * (state.unit === 'C' ? 0.5 : 1)) * 10) / 10);
  setDoughTemp();
}

view.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) actions[b.dataset.act](b);
});
view.addEventListener('input', (e) => {
  if (e.target.id === 'myTemp') setDoughTemp();
  else if (e.target.dataset.water) readWater(e.target);
  else if (e.target.closest('#editor')) readField(e.target);
});
view.addEventListener('change', (e) => {
  if (e.target.id === 'restoreFile' && e.target.files[0]) {
    restore(e.target.files[0]);
    e.target.value = '';
  }
});
view.addEventListener('submit', (e) => { e.preventDefault(); saveDraft(); });

// ---- Navigation ----

function route() {
  const [page, id] = location.hash.slice(1).split('/');
  return { page: page || 'convert', id };
}

function showRoute() {
  const { page, id } = route();
  const onRecipes = ['recipes', 'recipe', 'new', 'edit'].includes(page);
  $('convertView').hidden = onRecipes;
  view.hidden = !onRecipes;
  $('crumbs').hidden = page !== 'recipe';
  document.body.classList.toggle('editing', page === 'new' || page === 'edit');
  document.querySelectorAll('[data-tab]').forEach((a) => {
    if ((a.dataset.tab === 'recipes') === onRecipes) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  if (!onRecipes) {
    $('title').textContent = 'Fermentation time';
    view.innerHTML = '';
  } else if (page === 'recipe') renderRecipe(id);
  else if (page === 'recipes') renderList();
  else {
    const saved = page === 'edit' ? findRecipe(id) : null;
    if (page === 'edit' && !saved) { location.replace('#recipes'); return; }
    editingId = saved ? saved.id : null;
    const unsaved = loadDraft(editingId);
    openSteps = saved ? [] : ['bulk'];
    draft = unsaved ? normalize(unsaved) : saved || blankRecipe();
    renderEditor();
  }
}

// Shows recipes that arrived from another device, without disturbing typing.
function refreshAfterSync() {
  const { page, id } = route();
  if (page === 'recipes') renderList();
  if (page === 'recipe' && !document.activeElement?.matches('input')) renderRecipe(id);
}

addEventListener('hashchange', () => { showRoute(); scrollTo(0, 0); });
document.addEventListener('unitchange', () => {
  const { page, id } = route();
  if (page === 'recipe') renderRecipe(id);
  if (page === 'new' || page === 'edit') redrawEditor();
});
showRoute();

sync();
addEventListener('online', sync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
