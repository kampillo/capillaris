const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('ts-node').register({
  project: path.resolve(__dirname, '../../apps/api/tsconfig.json'),
  transpileOnly: true,
});
const { computeDispatchDate } = require('../../apps/api/src/modules/store/store-dispatch.util');

function hermosilloInstant(y, m, d, hour) {
  // America/Hermosillo is UTC-7 year-round.
  return new Date(Date.UTC(y, m - 1, d, hour + 7, 0, 0));
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

test('cutoff dispatch dates follow Hermosillo Mon–Sun table', () => {
  // Monday before 13:00 → same day
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 28, 10))), '2026-12-28');
  // Monday at/after 13:00 → Tuesday
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 28, 13))), '2026-12-29');
  // Friday before 13 → Friday
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 25, 12))), '2026-12-25');
  // Friday after 13 → Monday
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 25, 14))), '2026-12-28');
  // Saturday → Monday
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 26, 9))), '2026-12-28');
  // Sunday → Monday
  assert.equal(ymd(computeDispatchDate(hermosilloInstant(2026, 12, 27, 18))), '2026-12-28');
});

test('price loader normalizes names for Excel↔catalog matching', () => {
  const { normalize, stripPresentation, scoreMatch } = require('../store/price-match');
  assert.equal(normalize('Minoxidil Cápsulas 2.5 mg'), normalize('Minoxidil Capsulas 2.5 mg'));
  assert.ok(
    scoreMatch(
      { row: 1, name: 'Shampoo Climbazole', category: 'Shampoo Capilar', presentation: '250 ml', price: 500 },
      { name: 'Shampoo Climbazole 250 ml', presentation: '250 ml', kind: 'product' },
    ) >= 70,
  );
  assert.equal(scoreMatch(
    { row: 2, name: 'Kit Shampoo Climbazole, Shampoo Densité', category: 'Kit', presentation: '2 productos', price: 1000 },
    { name: 'Shampoo Climbazole 250 ml', presentation: '250 ml', kind: 'product' },
  ), 0);
  assert.equal(stripPresentation('Loción Capillaris Minoxidil 120 ml', '120 ml').includes('120'), false);
});
