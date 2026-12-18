// 配置のテスト。期待値は docs/rules.md の作図ルールから決めている
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/layout.js');
const { sample } = require('../js/sample.js');

const data = sample();
for (const oldestRight of [true, false]) {
  const name = oldestRight ? '年長者が右' : '年長者が左';
  const m = L.layout(data, { label: 'term', oldestRight });
  const boxes = m.boxes.filter(b => b.id);
  const boxOf = new Map(boxes.map(b => [b.id, b]));

  test(`${name}: 全員を 1 回ずつ配置し、枠が重ならない`, () => {
    assert.deepStrictEqual(boxes.map(b => b.id).sort(), data.persons.map(p => p.id).sort());
    const used = new Map();
    for (const b of m.boxes) {
      for (let r = b.row; r < b.row + b.h; r++) {
        for (let c = b.col; c < b.col + b.w; c++) {
          const k = `${r},${c}`;
          assert.ok(!used.has(k), `${b.id} と ${used.get(k)} が ${k} で重なる`);
          used.set(k, b.id);
        }
      }
    }
    for (const k of m.V) {
      const [r, c] = k.split(',').map(Number);
      const inside = used.has(k) && used.get(k) === used.get(`${r},${c - 1}`);
      assert.ok(!inside, `縦線が ${used.get(k)} の枠内を通る`);
    }
  });

  test(`${name}: 子が奇数人の場合、親からの線は中央の子へまっすぐ下りる`, () => {
    for (const u of data.unions.filter(x => x.children.length % 2 === 1)) {
      const kids = u.children.map(c => boxOf.get(c)).sort((a, b) => a.col - b.col);
      const mid = kids[(kids.length - 1) / 2];
      const center = mid.col + 1, barRow = mid.row - 2;
      assert.ok(m.V.has(`${barRow},${center}`) && m.V.has(`${barRow + 1},${center}`), u.id);
      const hasBar = kids.length > 1;
      assert.strictEqual(m.H.has(`${barRow},${center}`), hasBar, u.id);
      assert.strictEqual(m.H.has(`${barRow},${center - 1}`), hasBar, u.id);
    }
  });

  test(`${name}: 夫婦の両方に親がいる場合、両家を左右に並べる`, () => {
    const fa = boxOf.get('fa'), mo = boxOf.get('mo');
    assert.strictEqual(mo.row, fa.row);
    assert.strictEqual(mo.col, fa.col + 4, '母は父の右隣');
    assert.ok(m.V.has(`${mo.row - 1},${mo.col + 1}`), '母方の祖父母からの線が母の枠に届く');
    assert.ok(boxOf.get('mgf').col > boxOf.get('gm').col, '母方の祖父母は父方の祖父母の右');
  });
}

test('故人の枠は点線、色は親等で決まる', () => {
  const m = L.layout(data, { label: 'term', oldestRight: true });
  const box = id => m.boxes.find(b => b.id === id);
  assert.deepStrictEqual([box('gf').dotted, box('gm').dotted], [true, false]);
  assert.deepStrictEqual(['self', 'fa', 'gf', 'r1'].map(id => box(id).fill), ['FFFFFF', 'EA9999', '9FC5E8', 'FFFFFF']);
});
