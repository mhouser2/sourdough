// Fermentation maths. No page access here, so later features can reuse it.
// Temperatures are always °F and times are always minutes.
const Ferment = {
  // How many times faster fermentation runs per 18°F (10°C) of warming.
  // Past bakes can adjust this and K, the dough's overall time against the recipe's.
  DEFAULT_Q: 2.5,
  Q: 2.5,
  K: 1,
  get Q_LOW() { return this.Q * 0.8; },
  get Q_HIGH() { return this.Q * 1.2; },

  // Outside MIN..MAX we give no number; outside GOOD_MIN..GOOD_MAX we warn.
  MIN_F: 50,
  GOOD_MIN_F: 65,
  GOOD_MAX_F: 82,
  MAX_F: 90,

  toC: (f) => (f - 32) / 1.8,
  toF: (c) => c * 1.8 + 32,

  scale(minutes, fromF, toF, q) {
    return minutes * this.K * Math.pow(q, (fromF - toF) / 18);
  },

  // Temperatures that apply to a step: the one at its start, then each later reading.
  points(start, readings, until) {
    const sorted = [...readings].sort((a, b) => a.at - b.at);
    const before = sorted.filter((r) => r.at <= start).pop() ?? sorted[0];
    return [{ at: start, tempF: before.tempF }, ...sorted.filter((r) => r.at > start && r.at <= until)];
  },

  // Clock time (ms) a step finishes. Between two readings the dough is taken to
  // drift evenly; after the last one it stays put.
  finish(minutes, fromF, points, q) {
    let done = 0;
    for (let i = 1; i < points.length; i++) {
      const mean = (points[i].tempF + points[i - 1].tempF) / 2;
      done += (points[i].at - points[i - 1].at) / 60000 / this.scale(minutes, fromF, mean, q);
    }
    const last = points[points.length - 1];
    return last.at + (1 - done) * this.scale(minutes, fromF, last.tempF, q) * 60000;
  },

  // How far below the recipe's temperature the dough was on average, in units of 18°F.
  offset(fromF, points, end) {
    const all = [...points, { at: end, tempF: points[points.length - 1].tempF }];
    let speed = 0;
    for (let i = 1; i < all.length; i++) {
      const mean = (all[i].tempF + all[i - 1].tempF) / 2;
      speed += (all[i].at - all[i - 1].at) * Math.pow(this.DEFAULT_Q, (mean - fromF) / 18);
    }
    return -Math.log(speed / (end - points[0].at)) / Math.log(this.DEFAULT_Q);
  },

  // Returns { status: 'ok' | 'caution' | 'cold' | 'hot', minutes, low, high }.
  convert(minutes, fromF, toF) {
    const coldest = Math.min(fromF, toF);
    const hottest = Math.max(fromF, toF);
    if (coldest < this.MIN_F) return { status: 'cold' };
    if (hottest > this.MAX_F) return { status: 'hot' };
    const a = this.scale(minutes, fromF, toF, this.Q_LOW);
    const b = this.scale(minutes, fromF, toF, this.Q_HIGH);
    const good = coldest >= this.GOOD_MIN_F && hottest <= this.GOOD_MAX_F;
    return {
      status: good ? 'ok' : 'caution',
      minutes: this.scale(minutes, fromF, toF, this.Q),
      low: Math.min(a, b),
      high: Math.max(a, b),
    };
  },

  // Heat held per gram, compared with water. Starter assumes equal flour and water.
  HEAT_DRY: 0.4,
  HEAT_STARTER: 0.7,

  // Water temperature that brings the mixed dough to target. Mixing itself adds
  // `rise` degrees. others: [{ grams, heat, tempF }] for everything but the water.
  waterTemp(target, rise, waterGrams, others) {
    const mixed = target - rise;
    const needed = others.reduce((sum, o) => sum + o.grams * o.heat * (mixed - o.tempF), 0);
    return mixed + needed / waterGrams;
  },

  // Nearest 5 minutes: anything finer would be false precision.
  round: (minutes) => Math.max(5, Math.round(minutes / 5) * 5),

  // Rounded, for estimates.
  format(minutes) {
    return this.exact(this.round(minutes));
  },

  // As written, for times that come straight from a recipe.
  exact(m) {
    const h = Math.floor(m / 60);
    const rest = m % 60;
    if (!h) return `${rest} min`;
    return rest ? `${h} h ${rest} min` : `${h} h`;
  },
};
