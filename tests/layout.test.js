// 配置のテスト。期待値は docs/rules.md の作図ルールから決めている
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/layout.js');
const { sample } = require('../js/sample.js');

// 本人から gens 世代前までの全員の父母を登録したデータ。id は本人 's'、父は末尾に f、母は末尾に m
function pedigree(gens) {
  const d = { persons: [{ id: 's', name: '', sex: 'M', birth: '' }], unions: [], selfId: 's' };
  let row = ['s'];
  for (let g = 0; g < gens; g++) {
    const next = [];
    for (const c of row) {
      d.persons.push({ id: c + 'f', name: '', sex: 'M', birth: '' }, { id: c + 'm', name: '', sex: 'F', birth: '' });
      d.unions.push({ id: 'u' + c, partners: [c + 'f', c + 'm'], children: [c] });
      next.push(c + 'f', c + 'm');
    }
    row = next;
  }
  return d;
}
const idsOf = m => m.boxes.filter(b => b.id).map(b => b.id).sort();

// 夫婦の線の中央(親が 1 人なら、その枠の中央)が、子の並びの左端と右端の中央にあるか。セルの途中になる場合の半セルのずれは認める
function centered(m, couple, children) {
  const col = id => m.boxes.find(b => b.id === id).col;
  const cols = children.map(col);
  const off = (col(couple[0]) + col(couple[couple.length - 1])) / 2 - (Math.min(...cols) + Math.max(...cols)) / 2;
  assert.ok(Math.abs(off) <= 0.5, `${couple}: ${off} セルずれる`);
}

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

  test(`${name}: 親からの線は、子の並びの左端と右端の中央に下りる`, () => {
    for (const u of data.unions.filter(x => x.children.length)) centered(m, u.partners, u.children);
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

for (const gens of [2, 3, 4]) {
  test(`${gens} 世代前までの父母を全員登録しても、1 つの図に 1 回ずつ配置する`, () => {
    const d = pedigree(gens);
    const m = L.layout(d, { label: 'term', oldestRight: true });
    assert.deepStrictEqual(idsOf(m), d.persons.map(p => p.id).sort());
    const boxOf = new Map(m.boxes.filter(b => b.id).map(b => [b.id, b]));
    const all = [...boxOf.values()];
    for (const a of all) for (const b of all) {
      if (a !== b && a.row === b.row) assert.ok(Math.abs(a.col - b.col) >= 4, `${a.id} と ${b.id} の間隔`);
    }
    for (const u of d.unions) {
      const [f, mo, c] = [...u.partners, ...u.children].map(id => boxOf.get(id));
      assert.strictEqual((f.col + mo.col) / 2, c.col, `${c.id} は父母の中央の真下`);
      for (let k = f.col + 2; k < mo.col; k++) assert.ok(m.D.has(`${f.row},${k}`), '夫婦の線がつながる');
    }
  });
}

test('父母の兄弟姉妹と、配偶者の父母がいても、1 つの図に 1 回ずつ配置する', () => {
  const d = pedigree(2);
  for (const id of ['fb', 'mb', 'w', 'wf', 'wm']) d.persons.push({ id, name: '', sex: 'M', birth: '' });
  d.unions.find(u => u.id === 'usf').children.push('fb');
  d.unions.find(u => u.id === 'usm').children.push('mb');
  d.unions.push({ id: 'uw', partners: ['s', 'w'], children: [] }, { id: 'uwp', partners: ['wf', 'wm'], children: ['w'] });
  assert.deepStrictEqual(idsOf(L.layout(d, { label: 'term', oldestRight: true })), d.persons.map(p => p.id).sort());
});

test('父方・母方の表示では、もう一方の親の父母側を除き、続柄は変えない', () => {
  const d = pedigree(3);
  const full = L.layout(d, { label: 'term' });
  for (const [side, cut] of [['father', 'sm'], ['mother', 'sf']]) {
    const m = L.layout(d, { label: 'term', side });
    const want = d.persons.map(p => p.id).filter(id => id === cut || !id.startsWith(cut));
    assert.deepStrictEqual(idsOf(m), want.sort());
    for (const id of want) assert.deepStrictEqual(m.info.get(id), full.info.get(id));
  }
  assert.strictEqual(L.hiddenBySide(d, 'both').size, 0);
});

// 祖父母の子 5 人のうち、4 番目の母に子が 8 人いる家系。中央の子は、図の中央から大きく外れる
function wideFamily() {
  const d = { persons: [], unions: [], selfId: 'c5' };
  const add = ids => { for (const id of ids) d.persons.push({ id, name: '', sex: 'M', birth: '' }); return ids; };
  const kids = add(['k1', 'k2', 'k3', 'k4', 'k5']);
  d.unions.push({ id: 'top', partners: add(['gf', 'gm']), children: kids });
  d.unions.push({ id: 'u4', partners: ['k4', ...add(['h4'])], children: add(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']) });
  return d;
}

test('夫婦は、子の並びの左端と右端の中央に配置する', () => {
  const kids = ['k1', 'k2', 'k3', 'k4', 'k5'];
  for (const oldestRight of [true, false]) {
    const d = wideFamily();
    centered(L.layout(d, { label: 'term', oldestRight }), ['gf', 'gm'], kids);
    // 両家を並べる場合: k4 の配偶者にも父母と兄弟姉妹がいる
    for (const id of ['hf', 'hm', 'h1', 'h2']) d.persons.push({ id, name: '', sex: 'M', birth: '' });
    d.unions.push({ id: 'uh', partners: ['hf', 'hm'], children: ['h1', 'h2', 'h4'] });
    const m = L.layout(d, { label: 'term', oldestRight });
    assert.deepStrictEqual(idsOf(m), d.persons.map(p => p.id).sort());
    centered(m, ['gf', 'gm'], kids);
    centered(m, ['hf', 'hm'], ['h1', 'h2', 'h4']);
  }
});

// 祖父母 - 父と叔父 - 子 3 人。wide なら、1 人目の子に子が 4 人いて、3 人の間隔がそろわない
function threeKids(wide) {
  const d = { persons: [], unions: [], selfId: 'c1' };
  const add = ids => { for (const id of ids) d.persons.push({ id, name: '', sex: 'M', birth: '' }); return ids; };
  d.unions.push({ id: 'top', partners: add(['gf', 'gm']), children: add(['f', 'b']) });
  d.unions.push({ id: 'u', partners: ['f', ...add(['m'])], children: add(['c1', 'c2', 'c3']) });
  if (wide) d.unions.push({ id: 'uc', partners: ['c1', ...add(['w'])], children: add(['g1', 'g2', 'g3', 'g4']) });
  return d;
}

test('最上位でない夫婦も、子の間隔によらず、子の並びの中央に配置する', () => {
  for (const oldestRight of [true, false]) {
    const m = L.layout(threeKids(true), { label: 'term', oldestRight });
    const col = id => m.boxes.find(b => b.id === id).col;
    assert.notStrictEqual(col('c2') * 2, col('c1') + col('c3'), '3 人の間隔がそろわない');
    centered(m, ['f', 'm'], ['c1', 'c2', 'c3']);
    centered(m, ['gf', 'gm'], ['f', 'b']);
  }
});

test('等間隔に並ぶ 3 人の中央の子には、線がまっすぐ下りる', () => {
  const m = L.layout(threeKids(false), { label: 'term', oldestRight: true });
  const col = id => m.boxes.find(b => b.id === id).col;
  assert.strictEqual((col('f') + col('m')) / 2, col('c2'));
});

test('家名・備考は枠のすぐ上に表示し、人物や続柄には影響しない', () => {
  const d = threeKids(false);
  const before = L.layout(d, { label: 'term', oldestRight: true });
  const note = { gf: '山田家 断絶', gm: '佐藤家 断絶', c2: '本家を継ぐ' };
  d.persons.forEach(p => { p.note = note[p.id] || ''; });
  const m = L.layout(d, { label: 'term', oldestRight: true });
  assert.deepStrictEqual(m.boxes, before.boxes);
  assert.deepStrictEqual(m.info, before.info);
  assert.deepStrictEqual(m.captions.map(c => c.text).sort(), Object.values(note).sort());
  for (const [id, text] of Object.entries(note)) {
    const b = m.boxes.find(x => x.id === id), c = m.captions.find(x => x.text === text);
    assert.strictEqual(c.row, b.row - 1);
    assert.ok(c.col < b.col + b.w && b.col < c.col + c.w, `${text} は枠の真上`);
    for (let k = c.col + 1; k < c.col + c.w; k++) assert.ok(!m.V.has(`${c.row},${k}`), `${text} に線が重ならない`);
  }
});
