// Scaling, baker's percentages and planning backward, on the recipe page.
const scaleOf = (r) => num(state.scales?.[r.id]) || 1;
const doughWeight = (r) => r.ingredients.reduce((sum, i) => sum + (i.grams ?? 0), 0);
const tidy = (n) => String(Math.round(n * 100) / 100);

function ingredientTable(r) {
  const factor = scaleOf(r);
  const sum = (kind) => r.ingredients.reduce((t, i) => t + (ingredientKind(i.name) === kind ? i.grams ?? 0 : 0), 0);
  const flour = sum('flour');
  const starter = sum('starter');
  const hydration = flour ? Math.round((100 * (sum('water') + starter / 2)) / (flour + starter / 2)) : 0;
  if (!r.ingredients.length) return '<p class="muted">None added.</p>';
  return `
    <table>${r.ingredients.map((i) => `
      <tr><td>${esc(i.name)}${i.tempF === null ? '' : ` <span class="muted">at ${tempText(i.tempF)}</span>`}</td>
      <td class="muted">${flour && i.grams !== null ? `${Math.round((1000 * i.grams) / flour) / 10}%` : ''}</td>
      <td>${i.grams === null ? '' : grams(i.grams * factor)}</td></tr>`).join('')}</table>
    ${hydration ? `<p class="hint">Hydration ${hydration}%, counting starter as half flour, half water.</p>` : ''}`;
}

function scaleControls(r) {
  const total = doughWeight(r);
  if (!total) return '';
  const factor = scaleOf(r);
  return `
    <div class="row scale">
      <label for="scaleLoaves">Loaves</label>
      <div class="control">
        <button type="button" data-act="fewerLoaves" aria-label="Fewer loaves">−</button>
        <input id="scaleLoaves" data-scale="loaves" inputmode="decimal" value="${tidy(r.loaves * factor)}">
        <button type="button" data-act="moreLoaves" aria-label="More loaves">+</button>
      </div>
    </div>
    <div class="row">
      <label for="scaleWeight">Total dough</label>
      <div class="control"><input id="scaleWeight" class="weight" data-scale="weight" inputmode="decimal" value="${Math.round(total * factor)}"><span>g</span></div>
    </div>`;
}

function setScale(r, factor, typedIn) {
  if (!(factor > 0) || !Number.isFinite(factor)) return;
  state.scales = { ...state.scales, [r.id]: factor };
  render(); // also remembers it
  $('ingredientTable').innerHTML = ingredientTable(r);
  renderSteps(r); // the levain amounts scale too
  if (typedIn !== 'loaves') $('scaleLoaves').value = tidy(r.loaves * factor);
  if (typedIn !== 'weight') $('scaleWeight').value = String(Math.round(doughWeight(r) * factor));
}

function readScale(input) {
  const r = findRecipe(route().id);
  const kind = input.dataset.scale;
  setScale(r, number(input.value) / (kind === 'loaves' ? r.loaves : doughWeight(r)), kind);
}

function changeLoaves(by) {
  const r = findRecipe(route().id);
  setScale(r, Math.max(1, Math.round(r.loaves * scaleOf(r)) + by) / r.loaves);
}

// ---- Planning backward ----

function planCard() {
  const past = !(new Date(state.readyBy).getTime() > Date.now());
  return `
    <details id="planCard" class="fold" ${$('planCard')?.open ? 'open' : ''}>
      <summary><span>Plan backward</span></summary>
      <div class="body">
        <label class="label" for="readyBy">Bread out of the oven by</label>
        <input id="readyBy" class="wide" type="datetime-local" value="${past ? '' : esc(state.readyBy)}">
        <div id="plan"></div>
      </div>
    </details>`;
}

function showPlan(r) {
  const end = new Date($('readyBy').value).getTime();
  if (Number.isNaN(end)) { $('plan').innerHTML = ''; return; }
  const steps = recipeSteps(r);
  const length = schedule(steps, 0, warmTemp).at(-1).end;
  const start = end - length;
  const missing = steps.filter((s) => !s.minutes).map((s) => s.title.toLowerCase());
  $('plan').innerHTML = `
    ${start < Date.now()
      ? `<p class="planNote"><strong>Not enough time.</strong> Starting now, it would be out around ${about(Date.now() + length)}.</p>`
      : `<p class="planNote"><strong>Start ${about(start)}</strong></p>
        <table>${schedule(steps, start, warmTemp).map((s) => `<tr><td>${s.title}</td><td>${about(s.start)}</td></tr>`).join('')}
        <tr><td>Out of the oven</td><td>${about(end)}</td></tr></table>`}
    ${missing.length ? `<p class="hint">Not counted, because the recipe gives no time: ${missing.join(', ')}.</p>` : ''}
    <p class="hint">Uses the temperatures you set above. Allow extra for preheating and cooling.</p>`;
}
