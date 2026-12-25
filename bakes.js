// Bakes in progress, the bake log, and tuning estimates from past bakes.
// A bake copies its recipe's steps, so later recipe edits don't change it.
// Clock times are milliseconds; Date.now() is used throughout so tests can set it.
const MINUTE = 60000;

function normalizeBake(raw) {
  return {
    id: /^[a-z0-9]+$/.test(str(raw?.id)) ? raw.id : newId(),
    updatedAt: num(raw?.updatedAt) ?? 0,
    recipeId: str(raw?.recipeId),
    name: str(raw?.name),
    startedAt: num(raw?.startedAt) ?? 0,
    ingredients: (Array.isArray(raw?.ingredients) ? raw.ingredients : [])
      .map((i) => ({ name: str(i?.name), grams: num(i?.grams) })),
    steps: (Array.isArray(raw?.steps) ? raw.steps : []).map((s) => ({
      key: str(s?.key), title: str(s?.title), minutes: num(s?.minutes), tempF: num(s?.tempF),
      warm: s?.warm === true, notes: str(s?.notes), doneAt: num(s?.doneAt),
    })),
    temps: (Array.isArray(raw?.temps) ? raw.temps : [])
      .map((t) => ({ at: num(t?.at), tempF: num(t?.tempF), levain: t?.levain === true }))
      .filter((t) => t.at !== null && t.tempF !== null),
    rating: ['under', 'right', 'over'].includes(raw?.rating) ? raw.rating : '',
    notes: str(raw?.notes),
  };
}

const loadBakes = () => loadList('bakes', normalizeBake);
const saveBakes = (list) => saveList('bakes', list);
const findBake = (id) => loadBakes().find((b) => b.id === id);

function updateBake(id, change) {
  const list = loadBakes();
  const bake = list.find((b) => b.id === id);
  if (!bake) return;
  change(bake);
  bake.updatedAt = Date.now();
  if (saveBakes(list)) applyCalibration();
}

// ---- Clock times ----

function when(ms) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date(Date.now()).toDateString()) return time;
  const near = Math.abs(ms - Date.now()) < 6 * 1440 * MINUTE;
  return `${d.toLocaleDateString([], near ? { weekday: 'short' } : { month: 'short', day: 'numeric' })} ${time}`;
}
// "Mon 9:00 AM – 9:10 AM": the day is only repeated when it changes.
function span(from, to) {
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
  const end = sameDay ? new Date(to).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : when(to);
  return `${when(from)} – ${end}`;
}
const about = (ms) => when(Math.round(ms / (5 * MINUTE)) * 5 * MINUTE);

// How long a step takes at the given dough temperature; null if the recipe has no time.
function stepMinutes(step, doughF) {
  if (!step.minutes || !step.warm || step.tempF === null || !Number.isFinite(doughF)) return step.minutes;
  return Ferment.convert(step.minutes, step.tempF, doughF).minutes ?? step.minutes;
}

// tempOf(step) gives the temperature to assume for a step.
function schedule(steps, start, tempOf) {
  let t = start;
  return steps.map((step) => {
    const from = t;
    t += (stepMinutes(step, tempOf(step)) ?? 0) * MINUTE;
    return { ...step, start: from, end: t };
  });
}

// ---- Working out where a bake is ----

const currentIndex = (b) => b.steps.findIndex((s) => s.doneAt === null);
const stepStart = (b, i) => (i > 0 ? b.steps[i - 1].doneAt : b.startedAt);
// Levain and dough are measured separately.
const readings = (b, step) => b.temps.filter((t) => t.levain === (step.key === 'levain'));
const latestTemp = (b, step) => readings(b, step).at(-1)?.tempF ?? NaN;

// Returns { eta, low, high, outside }; eta is null when there is no estimate.
function estimate(b, i) {
  const step = b.steps[i];
  const start = stepStart(b, i);
  const temps = readings(b, step);
  if (!step.minutes) return { eta: null };
  if (!step.warm || step.tempF === null || !temps.length) return { eta: start + step.minutes * MINUTE };
  const points = Ferment.points(start, temps, Date.now());
  if ([step, ...points].some((p) => p.tempF < Ferment.MIN_F || p.tempF > Ferment.MAX_F)) return { eta: null, outside: true };
  const at = (q) => Ferment.finish(step.minutes, step.tempF, points, q);
  const ends = [at(Ferment.Q_LOW), at(Ferment.Q_HIGH)];
  return { eta: at(Ferment.Q), low: Math.min(...ends), high: Math.max(...ends) };
}

// ---- Learning from past bakes ----

// Each bulk rated "just right" says how long the dough really took. Fits an overall
// speed (K) and temperature effect (Q), starting from the defaults so that a
// few bakes nudge the estimate rather than swing it.
function calibration(bakes) {
  const NOISE = 1 / 0.15 ** 2;
  let n = 0;
  let aa = 1 / 0.25 ** 2;
  let ab = 0;
  let bb = 1 / 0.2 ** 2;
  let ya = 0;
  let yb = Math.log(Ferment.DEFAULT_Q) * bb;
  for (const b of bakes) {
    const i = b.steps.findIndex((s) => s.key === 'bulk');
    const step = b.steps[i];
    if (b.rating !== 'right' || !step?.doneAt || !step.minutes || step.tempF === null || !readings(b, step).length) continue;
    const start = stepStart(b, i);
    const actual = (step.doneAt - start) / MINUTE;
    const y = Math.log(actual / step.minutes);
    const x = Ferment.offset(step.tempF, Ferment.points(start, readings(b, step), step.doneAt), step.doneAt);
    if (!(actual > 0) || !Number.isFinite(x) || Math.abs(y - x * Math.log(Ferment.DEFAULT_Q)) > Math.log(2.5)) continue;
    n++;
    aa += NOISE; ab += x * NOISE; bb += x * x * NOISE;
    ya += y * NOISE; yb += x * y * NOISE;
  }
  const det = aa * bb - ab * ab;
  return { n, K: Math.exp((ya * bb - yb * ab) / det), Q: Math.exp((yb * aa - ya * ab) / det) };
}

function applyCalibration() {
  const c = calibration(loadBakes());
  const use = state.useBakes !== false && c.n > 0;
  Ferment.K = use ? c.K : 1;
  Ferment.Q = use ? c.Q : Ferment.DEFAULT_Q;
  render();
}

function calibrationCard() {
  const c = calibration(loadBakes());
  const percent = Math.round(Math.abs(c.K - 1) * 100);
  const speed = percent < 3 ? 'about as fast as recipes say' : `about ${percent}% ${c.K > 1 ? 'slower' : 'faster'} than recipes say`;
  return `
    <section class="card">
      <h2>Your starter</h2>
      ${c.n ? `
        <p>From ${c.n} well-timed ${c.n === 1 ? 'bake' : 'bakes'}, your dough ferments ${speed}.</p>
        <label class="row"><span>Use this in estimates</span><input type="checkbox" data-act="useBakes" ${state.useBakes === false ? '' : 'checked'}></label>`
      : '<p class="muted">Finish a bake and rate its bulk "Just right". The app then tunes its estimates to your starter.</p>'}
    </section>`;
}

// ---- Bakes tab ----

function bakeListItem(b) {
  const i = currentIndex(b);
  let detail;
  if (i >= 0) {
    const { eta } = estimate(b, i);
    detail = `${esc(b.steps[i].title)}${eta ? `, done around ${about(eta)}` : ' in progress'}`;
  } else {
    const bulk = b.steps.findIndex((s) => s.key === 'bulk');
    detail = when(b.startedAt).replace(/ \d+:.*/, '');
    if (bulk >= 0) detail += `, bulk ${Ferment.exact(Math.round((b.steps[bulk].doneAt - stepStart(b, bulk)) / MINUTE))}`;
  }
  return `<li><a href="#bake/${b.id}"><strong>${esc(b.name)}</strong><span class="muted">${detail}</span></a></li>`;
}

function renderBakes() {
  const all = loadBakes().filter((b) => b.steps.length).sort((x, y) => y.startedAt - x.startedAt);
  const active = all.filter((b) => currentIndex(b) >= 0);
  const done = all.filter((b) => currentIndex(b) < 0);
  const section = (title, list) => (list.length ? `<h2>${title}</h2><ul class="list">${list.map(bakeListItem).join('')}</ul>` : '');
  $('title').textContent = 'Bakes';
  view.innerHTML = `
    ${all.length ? '' : '<p class="empty">No bakes yet. Open a recipe and tap Start bake.</p>'}
    ${section('In progress', active)}
    ${section('Finished', done)}
    ${calibrationCard()}`;
}

// ---- One bake ----

function liveHtml(b) {
  const i = currentIndex(b);
  const now = Date.now();
  let hero = '';
  let next = now;
  if (i >= 0) {
    const step = b.steps[i];
    const { eta, low, high, outside } = estimate(b, i);
    const left = eta === null ? 0 : Math.round((eta - now) / MINUTE);
    if (eta) next = Math.max(now, eta);
    const lines = [];
    if (eta) lines.push(left > 0 ? `${Ferment.exact(left)} left` : left === 0 ? 'Due now' : `Due ${Ferment.exact(-left)} ago. Check the dough.`);
    if (low && about(low) !== about(high)) lines.push(`Likely between ${about(low)} and ${about(high)}`);
    if (outside) lines.push(`No estimate: the dough or recipe is outside ${tempText(Ferment.MIN_F)}–${tempText(Ferment.MAX_F)}. Go by how the dough looks.`);
    hero = `
      <section class="hero">
        <p class="label">${esc(step.title)}${step.warm || step.tempF === null ? '' : ` at ${tempText(step.tempF)}`}</p>
        <p class="big">${eta ? about(eta) : 'In progress'}</p>
        ${lines.map((l) => `<p>${l}</p>`).join('')}
        ${step.notes ? `<p class="notes">${esc(step.notes)}</p>` : ''}
        <button type="button" data-act="stepDone">${i === b.steps.length - 1 ? 'Finish bake' : `Done, next: ${esc(b.steps[i + 1].title)}`}</button>
      </section>`;
  }
  const upcoming = i < 0 ? [] : schedule(b.steps.slice(i + 1), next, (s) => latestTemp(b, s));
  const rows = b.steps.map((s, n) => {
    const time = s.doneAt !== null ? span(stepStart(b, n), s.doneAt)
      : n === i ? 'Now' : `around ${about(upcoming[n - i - 1].start)}`;
    return `<li class="${s.doneAt !== null ? 'done' : n === i ? 'adjusted' : ''}"><div class="stepHead"><h3>${esc(s.title)}</h3><p class="main">${time}</p></div></li>`;
  }).join('');
  const end = upcoming.length ? upcoming[upcoming.length - 1].end : next;
  const missing = b.steps.some((s, n) => n > i && i >= 0 && !s.minutes);
  return `${hero}
    <ol id="steps" class="card">${rows}</ol>
    ${i >= 0 ? `<p class="hint after">Out of the oven around ${about(end)}.${missing ? ' Steps with no time in the recipe count as zero.' : ''} The app can't alert you while it's closed, so set an iPhone alarm for the next step.</p>` : ''}`;
}

let shownLive = '';
function refreshLive() {
  const b = findBake(route().id);
  if (!b || !$('live')) return;
  const html = liveHtml(b);
  // Only redraw when something changed, so a tap is never lost to a redraw.
  if (html !== shownLive) $('live').innerHTML = shownLive = html;
}

const clockValue = (ms) => {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
};

function renderBake(id) {
  const b = findBake(id);
  if (!b || !b.steps.length) { location.replace('#bakes'); return; }
  const i = currentIndex(b);
  const active = i >= 0;
  const needsTemp = active && b.steps.slice(i).some((s) => s.warm);
  const inBulk = active && b.steps[i].warm;
  const inLevain = active && b.steps[i].key === 'levain';
  const temps = readings(b, { key: inLevain ? 'levain' : '' });
  $('title').textContent = b.name;
  view.innerHTML = `
    <div id="live"></div>
    ${needsTemp ? `
      <section class="card">
        <div class="row">
          <label for="reading"><strong>${inLevain ? 'Levain' : 'Dough'} temperature</strong></label>
          <div class="control">
            <input id="reading" inputmode="decimal" value="${tempValue(temps.at(-1)?.tempF ?? null)}"><span>°${state.unit}</span>
            <button type="button" class="wideButton" data-act="addReading">Update</button>
          </div>
        </div>
        <p class="hint">${inBulk ? 'Measure now and then. The finish time counts what has already happened at each temperature.' : 'Measure after mixing, and update it if it drifts.'}</p>
      </section>` : ''}
    ${temps.length > 1 ? `<p class="hint after">Readings: ${temps.map((t) => `${tempText(t.tempF)} at ${when(t.at)}`).join(', ')}</p>` : ''}
    ${active ? `
      <section class="card">
        <div class="row">
          <label for="stepStart">${esc(b.steps[i].title)} started at</label>
          <div class="control"><input id="stepStart" type="time" value="${clockValue(stepStart(b, i))}"></div>
        </div>
        <p class="hint">Change this if you forgot to tap Done on time.</p>
      </section>` : `
      <section class="card">
        <h2>How was the bulk?</h2>
        <div class="units rating" role="group" aria-label="Bulk result">
          ${[['under', 'Too short'], ['right', 'Just right'], ['over', 'Too long']].map(([v, t]) =>
            `<button type="button" data-act="rate" data-rating="${v}" aria-pressed="${b.rating === v}">${t}</button>`).join('')}
        </div>
        <p class="hint">"Just right" bakes tune the app's estimates to your starter.</p>
      </section>`}
    <section class="card">
      <h2><label for="bakeNotes">Notes</label></h2>
      <textarea id="bakeNotes" rows="3" placeholder="Crumb, rise, flavor, what to change">${esc(b.notes)}</textarea>
    </section>
    ${b.ingredients.length ? `
      <details class="fold"><summary><span>Ingredients</span></summary><div class="body"><table>
        ${b.ingredients.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.grams === null ? '' : grams(x.grams)}</td></tr>`).join('')}
      </table></div></details>` : ''}
    <div class="buttons">
      ${b.steps[0].doneAt !== null ? '<button type="button" data-act="undoStep">Undo last step</button>' : ''}
      <button type="button" class="danger" data-act="deleteBake">Delete bake</button>
    </div>`;
  shownLive = '';
  refreshLive();
}

function changeBake(change) {
  const { id } = route();
  updateBake(id, change);
  renderBake(id);
  sync();
}

function startBake(recipe) {
  const now = Date.now();
  const factor = scaleOf(recipe);
  const bake = normalizeBake({
    updatedAt: now,
    recipeId: recipe.id,
    name: recipe.name,
    startedAt: now,
    ingredients: recipe.ingredients.map((i) => ({ name: i.name, grams: i.grams === null ? null : i.grams * factor })),
    steps: recipeSteps(recipe),
    temps: [
      { at: now, tempF: state.doughTemp },
      { at: now, tempF: warmTemp({ key: 'levain' }), levain: true },
    ],
  });
  if (!saveBakes([...loadBakes(), bake])) return;
  location.hash = `#bake/${bake.id}`;
  sync();
}

// The entered clock time, at its most recent occurrence.
function changeStepStart(text) {
  const [h, m] = text.split(':').map(Number);
  if (!text || Number.isNaN(m)) return;
  const d = new Date(Date.now());
  d.setHours(h, m, 0, 0);
  if (d.getTime() > Date.now()) d.setDate(d.getDate() - 1);
  const b = findBake(route().id);
  const i = currentIndex(b);
  if (i > 0 && d.getTime() < stepStart(b, i - 1)) {
    alert(`That's before the previous step started (${when(stepStart(b, i - 1))}).`);
    renderBake(b.id);
    return;
  }
  changeBake((x) => {
    if (i > 0) x.steps[i - 1].doneAt = d.getTime();
    else x.startedAt = d.getTime();
  });
}

const bakeActions = {
  startBake: (button) => startBake(findRecipe(button.dataset.id)),
  stepDone: () => {
    changeBake((b) => { b.steps[currentIndex(b)].doneAt = Date.now(); });
    scrollTo(0, 0);
  },
  undoStep: () => changeBake((b) => {
    const i = currentIndex(b);
    b.steps[(i < 0 ? b.steps.length : i) - 1].doneAt = null;
  }),
  addReading() {
    const n = number($('reading').value);
    const f = state.unit === 'C' ? Ferment.toF(n) : n;
    if (!(f >= 32 && f <= 120)) { alert('Enter a temperature first.'); return; }
    const b = findBake(route().id);
    const levain = b.steps[currentIndex(b)].key === 'levain';
    if (!levain) {
      state.doughTemp = f;
      showTemp('doughTemp');
    }
    changeBake((x) => x.temps.push({ at: Date.now(), tempF: f, levain }));
  },
  rate: (button) => changeBake((b) => {
    b.rating = b.rating === button.dataset.rating ? '' : button.dataset.rating;
  }),
  deleteBake() {
    const { id } = route();
    if (!confirm("Delete this bake? This can't be undone.")) return;
    if (!saveBakes(loadBakes().filter((b) => b.id !== id))) return;
    saveDeleted({ ...loadDeleted(), [id]: Date.now() });
    applyCalibration();
    location.replace('#bakes');
    sync();
  },
  useBakes(box) {
    state.useBakes = box.checked;
    applyCalibration();
  },
};

setInterval(() => { if (!document.hidden) refreshLive(); }, 20000);
