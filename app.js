const $ = (id) => document.getElementById(id);
const STORE = 'converter';

// Temperatures are kept in °F so switching units back and forth never drifts.
const state = { unit: 'F', hours: '4', mins: '0', recipeTemp: 76, doughTemp: 70,
  roomTemp: null, flourTemp: null, mixRise: 0 };
try {
  Object.assign(state, JSON.parse(localStorage.getItem(STORE)) || {});
} catch { /* storage unavailable or corrupt: use the defaults */ }

// Blank or invalid text becomes NaN. Commas are accepted as decimal points.
function number(text) {
  const t = String(text).trim().replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

function showTemp(id) {
  const f = state[id];
  const value = state.unit === 'C' ? Ferment.toC(f) : f;
  $(id).value = Number.isFinite(f) ? String(Math.round(value * 10) / 10) : '';
}

function readTemp(id) {
  const n = number($(id).value);
  state[id] = state.unit === 'C' ? Ferment.toF(n) : n;
}

function recipeMinutes() {
  const h = state.hours.trim() === '' ? 0 : number(state.hours);
  const m = state.mins.trim() === '' ? 0 : number(state.mins);
  return h >= 0 && m >= 0 ? h * 60 + m : NaN;
}

function clock(startMinutes, elapsed) {
  const total = startMinutes + Ferment.round(elapsed);
  const text = new Date(2000, 0, 1, 0, total)
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.floor(total / 1440);
  return text + (days === 0 ? '' : days === 1 ? ' the next day' : ` (${days} days later)`);
}

const degrees = (f) =>
  state.unit === 'C' ? `${Math.round(Ferment.toC(f))}°C` : `${f}°F`;

function render() {
  const out = { time: '', range: '', ready: '', note: '' };
  const minutes = recipeMinutes();
  const { recipeTemp, doughTemp } = state;

  if (!(minutes > 0) || !Number.isFinite(recipeTemp) || !Number.isFinite(doughTemp)) {
    out.note = 'Enter a time and both temperatures.';
  } else {
    const r = Ferment.convert(minutes, recipeTemp, doughTemp);
    if (r.status === 'cold') {
      out.note = `No estimate below ${degrees(Ferment.MIN_F)}. Yeast nearly stops at fridge temperatures, so this formula doesn't hold. For a cold proof, follow the recipe's fridge time.`;
    } else if (r.status === 'hot') {
      out.note = `No estimate above ${degrees(Ferment.MAX_F)}. Fermentation gets unpredictable when it's that warm. Check the temperature, or cool the dough down.`;
    } else {
      const low = Ferment.format(r.low);
      const high = Ferment.format(r.high);
      out.time = Ferment.format(r.minutes);
      out.range = low === high ? 'About the same as the recipe' : `Likely between ${low} and ${high}`;
      const [h, m] = $('start').value.split(':').map(Number);
      if ($('start').value) out.ready = `Ready around ${clock(h * 60 + m, r.minutes)}`;
      if (r.status === 'caution') {
        out.note = `Rough estimate: the formula works best between ${degrees(Ferment.GOOD_MIN_F)} and ${degrees(Ferment.GOOD_MAX_F)}. Watch the dough closely.`;
      }
    }
  }

  for (const id in out) {
    $(id).textContent = out[id];
    $(id).hidden = !out[id];
  }
  document.querySelectorAll('[data-unit]').forEach((b) =>
    b.setAttribute('aria-pressed', b.dataset.unit === state.unit));
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* not essential */ }
}

$('form').addEventListener('submit', (e) => e.preventDefault());
$('form').addEventListener('input', (e) => {
  const id = e.target.id;
  if (id === 'hours' || id === 'mins') state[id] = e.target.value;
  if (id === 'recipeTemp' || id === 'doughTemp') readTemp(id);
  render();
});

document.querySelectorAll('[data-step]').forEach((b) =>
  b.addEventListener('click', () => {
    const input = $(b.dataset.for);
    const n = number(input.value);
    if (Number.isNaN(n)) return;
    const step = Number(b.dataset.step) * (state.unit === 'C' ? 0.5 : 1);
    input.value = String(Math.round((n + step) * 10) / 10);
    readTemp(input.id);
    render();
  }));

document.querySelectorAll('[data-unit]').forEach((b) =>
  b.addEventListener('click', () => {
    state.unit = b.dataset.unit;
    showTemp('recipeTemp');
    showTemp('doughTemp');
    render();
    document.dispatchEvent(new Event('unitchange'));
  }));

// Select the old value on tap so typing replaces it.
document.querySelectorAll('input[inputmode]').forEach((i) =>
  i.addEventListener('focus', () => i.select()));

const now = new Date();
$('start').value = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
$('hours').value = state.hours;
$('mins').value = state.mins;
showTemp('recipeTemp');
showTemp('doughTemp');
render();

// Offline support. Only available over https or localhost.
if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
