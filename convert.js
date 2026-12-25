// Fermentation maths. No page access here, so later features can reuse it.
// Temperatures are always °F and times are always minutes.
const Ferment = {
  // How many times faster fermentation runs per 18°F (10°C) of warming.
  Q: 2.5,
  Q_LOW: 2,
  Q_HIGH: 3,

  // Outside MIN..MAX we give no number; outside GOOD_MIN..GOOD_MAX we warn.
  MIN_F: 50,
  GOOD_MIN_F: 65,
  GOOD_MAX_F: 82,
  MAX_F: 90,

  toC: (f) => (f - 32) / 1.8,
  toF: (c) => c * 1.8 + 32,

  scale(minutes, fromF, toF, q) {
    return minutes * Math.pow(q, (fromF - toF) / 18);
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
