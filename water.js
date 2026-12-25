// "Water temperature" on the recipe page: how warm the water should be for the
// dough to come out at the target. Room, flour and mixing values are remembered.
const WATER_MAX_F = 110; // hotter can harm the starter
const WATER_WARM_F = 100;
const WATER_MIN_F = 33;
const targets = {}; // target dough temperature per recipe, until the app closes

const targetFor = (r) => (r.id in targets ? targets[r.id] : r.steps.bulk.tempF);

function ingredientKind(name) {
  if (/starter|levain|leaven|poolish/i.test(name)) return 'starter';
  if (/\bwater\b/i.test(name)) return 'water';
  if (/flour|\b(rye|spelt|einkorn|emmer|kamut|semolina|whole wheat)\b/i.test(name)) return 'flour';
  return 'other';
}

// Anything that isn't water, flour or starter (salt, seeds) counts as dry, at room temperature.
function waterParts(r) {
  const { roomTemp, flourTemp } = state;
  let water = 0;
  const others = [];
  for (const { name, grams: g, tempF } of r.ingredients) {
    if (!g) continue;
    const kind = ingredientKind(name);
    if (kind === 'starter') others.push({ grams: g, heat: Ferment.HEAT_STARTER, tempF: tempF ?? roomTemp });
    else if (kind === 'water') water += g;
    else if (kind === 'flour') others.push({ grams: g, heat: Ferment.HEAT_DRY, tempF: flourTemp ?? tempF ?? roomTemp });
    else others.push({ grams: g, heat: Ferment.HEAT_DRY, tempF: tempF ?? roomTemp });
  }
  return { water, others };
}

// Returns { value, note }: the temperature to show, if there is one, and what to know about it.
function waterAnswer(r) {
  const { water, others } = waterParts(r);
  const target = targetFor(r);
  if (!water || !others.length) return { note: 'Add weights for the flour and water to this recipe first. The water needs "water" in its name.' };
  if (target === null) return { note: 'Enter the dough temperature you want.' };
  if (state.roomTemp === null) return { note: 'Enter your room temperature.' };

  const f = Ferment.waterTemp(target, state.mixRise ?? 0, water, others);
  if (f > WATER_MAX_F) return { note: `Water alone can't safely get the dough to ${tempText(target)}. It would need to be over ${tempText(WATER_MAX_F)}, which can harm the starter. Warm the flour, or aim lower and let bulk run longer.` };
  if (f < WATER_MIN_F) return { note: `Even ice-cold water won't get the dough down to ${tempText(target)}. Chill the flour, or swap some of the water for ice.` };

  const notes = [];
  if (f > WATER_WARM_F) notes.push('That\'s quite warm, so mix it with the flour before adding the starter.');
  const skipped = r.ingredients.filter((i) => i.name && !i.grams).map((i) => i.name);
  if (skipped.length) notes.push(`Left out because they have no weight: ${skipped.join(', ')}.`);
  if (r.steps.autolyse.on) notes.push('The dough drifts toward room temperature during the autolyse, so check it again after mixing.');
  const shown = state.unit === 'C' ? Ferment.toF(Math.round(Ferment.toC(f) * 2) / 2) : Math.round(f);
  return { value: tempText(shown), note: notes.join(' ') };
}

function waterCard(r) {
  const field = (key, label, value, placeholder = '') => `
    <div><label class="label" for="water-${key}">${label}</label><div class="control">
      <input id="water-${key}" data-water="${key}" inputmode="decimal" value="${value}" placeholder="${placeholder}"><span>°${state.unit}</span>
    </div></div>`;
  const rise = state.mixRise === null ? '' : Math.round((state.unit === 'C' ? state.mixRise / 1.8 : state.mixRise) * 10) / 10;
  return `
    <details id="waterCard" class="fold" ${$('waterCard')?.open || state.roomTemp === null ? 'open' : ''}>
      <summary><span>Water temperature</span><span id="waterValue" role="status"></span></summary>
      <div class="body">
        <p id="waterNote"></p>
        <div class="waterFields">
          ${field('target', 'Dough you want', tempValue(targetFor(r)))}
          ${field('roomTemp', 'Room', tempValue(state.roomTemp))}
          ${field('flourTemp', 'Flour', tempValue(state.flourTemp), 'Room')}
          ${field('mixRise', 'Mixing adds', rise)}
        </div>
        <p class="hint">Uses this recipe's weights. Mixing by hand adds about 0°; a stand mixer often adds ${state.unit === 'C' ? '3–6°C' : '5–10°F'}. If your dough comes out warmer than planned, raise that number.</p>
      </div>
    </details>`;
}

function showWater(r) {
  const { value, note } = waterAnswer(r);
  $('waterValue').textContent = value ?? 'Not set';
  $('waterValue').className = value ? 'answer' : 'muted';
  $('waterNote').textContent = note;
  $('waterNote').hidden = !note;
}

function readWater(input) {
  const r = findRecipe(route().id);
  const key = input.dataset.water;
  const n = number(input.value);
  let value = null;
  if (!Number.isNaN(n)) value = state.unit === 'F' ? n : key === 'mixRise' ? n * 1.8 : Ferment.toF(n);
  if (key === 'target') targets[r.id] = value;
  else state[key] = value;
  render(); // also remembers the values
  showWater(r);
  renderSteps(r); // the levain's time depends on the room
  showPlan(r);
}
