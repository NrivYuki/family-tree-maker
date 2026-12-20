// 婚姻・離婚・養子縁組などのケースごとのテスト
// 期待値は民法の条文(親族の範囲 725-729 条、婚姻の要件 731-736 条、養子縁組 792-817 条の 11)から決めている
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const K = require('../js/kinship.js');
const L = require('../js/layout.js');
const { check, ageAt } = require('../js/law.js');

// people: 'id:性別:生年月日:dead' を空白で区切る。unions: [親, 子, 追加の項目]
function family(people, unions, selfId = 'self') {
  return {
    selfId,
    persons: people.split(' ').map(x => { const [id, sex, birth = '', dead] = x.split(':'); return { id, name: '', sex, birth, dead: !!dead }; }),
    unions: unions.map(([p, c, more], i) => Object.assign({ id: 'u' + i, partners: p.split(' '), children: c ? c.split(' ') : [] }, more)),
  };
}
const adopt = (id, more) => ({ adopted: { [id]: Object.assign({ kind: 'normal', ended: false, date: '' }, more) } });
const terms = (d, ids) => { const i = K.computeAll(d); return ids.split(' ').map(id => i.get(id).term); };
const degrees = (d, ids) => { const i = K.computeAll(d); return ids.split(' ').map(id => i.get(id).degree); };
const articles = d => check(d).map(x => x.article);

// 子の並びの線が、組ごとに分かれて正しい子だけにつながっているか
function connected(d) {
  const m = L.layout(d, { label: 'term', oldestRight: true });
  const next = new Map();
  const edge = (a, b) => { for (const [x, y] of [[a, b], [b, a]]) next.set(x, (next.get(x) || []).concat(y)); };
  for (const k of m.H) { const [r, c] = k.split(',').map(Number); edge(`${r + 1},${c}`, `${r + 1},${c + 1}`); }
  for (const k of m.V) { const [r, c] = k.split(',').map(Number); edge(`${r},${c}`, `${r + 1},${c}`); }
  const seen = new Set(), groups = [];
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const part = new Set([start]);
    for (const a of part) for (const b of next.get(a)) part.add(b);
    part.forEach(x => seen.add(x));
    groups.push(m.boxes.filter(b => b.id && part.has(`${b.row},${b.col + 1}`)).map(b => b.id).sort().join(' '));
  }
  return groups.sort();
}
const countOf = (d, id) => L.layout(d, { label: 'term', oldestRight: true }).boxes.filter(b => b.id === id).length;

// ---------- 婚姻の解消 ----------
test('離婚した相手とその血族は姻族でなくなり、子は父母の血族のまま(728 条 1 項)', () => {
  const d = family('self:M w:F wf:M wm:F kid:M', [['self w', 'kid', { status: 'divorced' }], ['wf wm', 'w']]);
  assert.deepStrictEqual(terms(d, 'w wf kid'), ['元妻', '元妻の父', '息子']);
  assert.deepStrictEqual(degrees(d, 'w wf kid'), [null, null, 1]);
  assert.deepStrictEqual(terms({ ...d, selfId: 'kid' }, 'self w wf'), ['父', '母', '祖父']);
});

test('兄弟姉妹やおじの離婚した相手は、姻族に含めない(728 条 1 項)', () => {
  const d = family('gf:M gm:F fa:M un:M:1950 self:M bro:M ex:F exun:F',
    [['gf gm', 'un fa'], ['fa', 'bro self'], ['bro ex', '', { status: 'divorced' }], ['un exun', '', { status: 'divorced' }]]);
  assert.deepStrictEqual(terms(d, 'ex exun'), ['兄の元妻', '伯父の元妻']);
  assert.deepStrictEqual(degrees(d, 'ex exun'), [null, null]);
});

test('配偶者の死亡だけでは姻族関係は終了せず、終了の意思を表示すると終了する(728 条 2 項)', () => {
  const d = family('self:F h:M::dead hf:M', [['self h', ''], ['hf', 'h']]);
  assert.deepStrictEqual([terms(d, 'h hf'), degrees(d, 'h hf')], [['夫', '義父'], [0, 1]]);
  d.unions[0].status = 'ended';
  assert.deepStrictEqual([terms(d, 'h hf'), degrees(d, 'h hf')], [['夫', '配偶者の父'], [0, null]]);
});

// ---------- 再婚 ----------
test('父母の再婚: 継父母、異母・異父の兄弟姉妹、連れ子', () => {
  const d = family('fa:M mo:F st:F stf:M sis:F self:M half:M halfm:F step:M stex:M',
    [['fa mo', 'sis self', { status: 'divorced' }], ['fa st', 'half'], ['mo stf', 'halfm'], ['st stex', 'step', { status: 'divorced' }]]);
  assert.deepStrictEqual(terms(d, 'st stf sis half halfm step stex'), ['継母', '継父', '姉', '異母兄弟', '異父姉妹', '継母の息子', '継母の元夫']);
  assert.deepStrictEqual(degrees(d, 'st stf half halfm step'), [1, 1, 2, 2, null]);
  assert.deepStrictEqual(connected(d), ['half', 'halfm', 'self sis', 'step']);
  assert.deepStrictEqual(articles(d), []);
});

test('再婚した人に配偶者のいる子がいても、前後の婚姻の子の線はつながらない', () => {
  const d = family('fa:M mo:F st:F sis:F self:M half:M w:F k1:M k2:F k3:M', [['fa mo', 'sis self'], ['fa st', 'half'], ['self w', 'k1 k2 k3']]);
  assert.deepStrictEqual(connected(d), ['half', 'k1 k2 k3', 'self sis']);
});

test('4 回の婚姻: それぞれの子の線と夫婦の線が分かれ、全員を 1 回ずつ配置する', () => {
  const d = family('self:M a:F b:F c:F e:F a1:M a2:F b1:M c1:M c2:M e1:F',
    [['self a', 'a1 a2', { status: 'divorced' }], ['self b', 'b1', { status: 'divorced' }], ['self c', 'c1 c2', { status: 'divorced' }], ['self e', 'e1']]);
  assert.deepStrictEqual(connected(d), ['a1 a2', 'b1', 'c1 c2', 'e1']);
  for (const p of d.persons) assert.strictEqual(countOf(d, p.id), 1, p.id);
  assert.deepStrictEqual(articles(d), []);
});

test('死別後の再婚: 亡くなった配偶者の血族は姻族のまま(728 条)で、重婚にならない(732 条)', () => {
  const d = family('self:M w1:F::dead w2:F f1:M f2:M', [['self w1', ''], ['self w2', ''], ['f1', 'w1'], ['f2', 'w2']]);
  assert.deepStrictEqual(terms(d, 'w1 w2 f1 f2'), ['先妻', '妻', '義父', '義父']);
  assert.deepStrictEqual(articles(d), []);
});

test('連れ子どうしの婚姻はできる(734-736 条に当たらない)', () => {
  const d = family('fa:M mo:F self:M w:F', [['fa', 'self'], ['mo', 'w'], ['fa mo', ''], ['self w', '']]);
  assert.deepStrictEqual(articles(d), []);
});

// ---------- 婚姻していない父母 ----------
test('事実婚の相手と、婚姻していない父母: 姻族関係はなく、子は双方の血族', () => {
  const d = family('self:M p:F pf:M kid:F', [['self p', 'kid', { status: 'partner' }], ['pf', 'p']]);
  assert.deepStrictEqual([terms(d, 'p pf kid'), degrees(d, 'p pf kid')], [['内縁の妻', '内縁の妻の父', '娘'], [null, null, 1]]);
  d.unions[0].status = 'unmarried';
  assert.deepStrictEqual(terms(d, 'p'), ['子の母']);
  assert.deepStrictEqual(terms({ ...d, selfId: 'kid' }, 'self p pf'), ['父', '母', '祖父']);
});

test('父だけ・母だけを登録した子も、その親の血族', () => {
  const d = family('self:M mo:F gm:F', [['mo', 'self'], ['gm', 'mo']]);
  assert.deepStrictEqual(degrees(d, 'mo gm'), [1, 2]);
});

// ---------- 重婚と婚姻適齢 ----------
test('重婚(732 条)と婚姻適齢(731 条)', () => {
  const d = family('self:M:2000-05-10 a:F:2000 b:F:2000', [['self a', '', { date: '2018-05-09' }], ['self b', '']]);
  assert.deepStrictEqual(articles(d).sort(), ['731 条', '732 条']);
  d.unions[0].date = '2018-05-10';
  d.unions[1].status = 'divorced';
  assert.deepStrictEqual(articles(d), []);
  assert.strictEqual(ageAt('2000-05-10', '2018'), 18, '月日が分からない場合は、違反と決めつけない');
});

test('婚姻適齢は、婚姻した時期の決まりで判定する(平成 30 年法律 59 号 附則 3 条、昭和 22 年法律 222 号 附則 4 条)', () => {
  const at = (h, w, date) => articles(family(`self:M:${h} w:F:${w}`, [['self w', '', { date }]]));
  assert.deepStrictEqual(at('1950', '1952-06-01', '1968-06-01'), [], '改正前は、女性は 16 歳から婚姻できた');
  assert.deepStrictEqual(at('1950', '1952-06-01', '1968-05-31'), ['731 条']);
  assert.deepStrictEqual(at('1990', '2006-04-01', '2022-04-01'), [], '施行の際に 16 歳以上の女性は、施行後も婚姻できる');
  assert.deepStrictEqual(at('1990', '2006-04-02', '2023-04-02'), ['731 条'], '施行の際に 16 歳未満の女性は、18 歳から');
  assert.deepStrictEqual(at('1950-06-01', '1945', '1968-05-31'), ['731 条'], '男性は改正前も 18 歳から');
  assert.deepStrictEqual(at('1920', '1924', '1939'), [], '1947 年までの婚姻は対象にしない');
});

// ---------- 近親婚 ----------
const kin = 'gf:M gm:F fa:M un:M au:F self:M cou:F sis:F half:F mo:F st:F neph:M';
const kinUnions = [['gf gm', 'un fa au'], ['fa mo', 'self sis'], ['fa st', 'half', { status: 'divorced' }], ['un', 'cou'], ['sis', 'neph']];
for (const [a, b, want, why] of [
  ['self', 'sis', ['734 条'], '兄弟姉妹(2 親等)'],
  ['self', 'half', ['734 条'], '異母の兄弟姉妹(2 親等)'],
  ['self', 'au', ['734 条'], 'おば(3 親等)'],
  ['self', 'cou', [], 'いとこ(4 親等)'],
  ['self', 'gm', ['734 条'], '祖母(直系血族)'],
]) {
  test(`近親者間の婚姻: ${why}`, () => {
    const d = family(kin, kinUnions);
    // gm との組では、祖父との婚姻を離婚済みにして重婚と区別する
    d.unions[0].status = 'divorced';
    d.unions.push({ id: 'x', partners: [a, b], children: [] });
    assert.deepStrictEqual([...new Set(articles(d))].filter(x => x === '734 条'), want);
  });
}

test('いとこ婚: 配偶者として表示し、両方の家系に 1 回ずつ線がつながる', () => {
  const d = family('gf:M gm:F fa:M un:M self:M cou:F kid:M', [['gf gm', 'fa un'], ['fa', 'self'], ['un', 'cou'], ['self cou', 'kid']]);
  assert.deepStrictEqual([terms(d, 'cou kid un'), degrees(d, 'cou kid un')], [['妻', '息子', '叔父'], [0, 1, 3]]);
  assert.deepStrictEqual(articles(d), []);
  assert.deepStrictEqual(connected(d), ['cou', 'fa un', 'kid', 'self']);
});

test('直系姻族との婚姻は、離婚や死別のあともできない(735 条)。亡兄の妻(傍系姻族)とはできる', () => {
  const ex = family('self:M w:F wm:F', [['wm', 'w'], ['self w', '', { status: 'divorced' }], ['self wm', '']]);
  assert.deepStrictEqual(articles(ex), ['735 条']);
  const step = family('fa:M::dead st:F self:M', [['fa', 'self'], ['fa st', '', { status: 'ended' }], ['self st', '']]);
  assert.deepStrictEqual(articles(step), ['735 条']);
  const widow = family('fa:M bro:M::dead self:M w:F', [['fa', 'bro self'], ['bro w', ''], ['self w', '']]);
  assert.deepStrictEqual(articles(widow), []);
  assert.deepStrictEqual(terms(widow, 'w'), ['妻']);
});

// ---------- 普通養子縁組 ----------
test('普通養子: 養親とその血族の血族になり、実方の親族関係も続く(727 条)', () => {
  const d = family('af:M am:F agf:M as:F bf:M bm:F bgf:M bs:F self:M',
    [['af am', 'as self', adopt('self')], ['agf', 'af'], ['bf bm', 'bs self'], ['bgf', 'bf']]);
  assert.deepStrictEqual(terms(d, 'af am agf as bf bm bgf bs'), ['養父', '養母', '養祖父', '姉', '実父', '実母', '祖父', '姉']);
  assert.deepStrictEqual(degrees(d, 'af am agf as bf bm bgf bs'), [1, 1, 2, 2, 1, 1, 2, 2]);
  assert.deepStrictEqual([terms({ ...d, selfId: 'af' }, 'self bf'), degrees({ ...d, selfId: 'af' }, 'self bf')], [['養子', '養子の実父'], [1, null]]);
  assert.deepStrictEqual(connected(d), ['af', 'as self', 'bf', 'bs self']);
  const m = L.layout(d, { label: 'term' });
  const marks = m.boxes.filter(b => b.id === 'self').map(b => b.parts.find(p => p.mark).text);
  assert.deepStrictEqual(marks, ['※1', '※1'], '2 つの枠に同じ番号を付ける');
  assert.ok([...m.styleV.values()].includes('adopt'), '養子への線は二重線');
});

test('縁組より前に生まれた養子の子は、養親の親族にならない(727 条「縁組の日から」)', () => {
  const d = family('af:M self:M k1:M:1990 k2:M:2005', [['af', 'self', adopt('self', { date: '2000-01-01' })], ['self', 'k1 k2']], 'af');
  assert.deepStrictEqual(degrees(d, 'self k1 k2'), [1, null, 2]);
  assert.strictEqual(K.computeAll({ ...d, selfId: 'k1' }).get('af').degree, null);
  assert.strictEqual(K.computeAll({ ...d, selfId: 'k2' }).get('af').degree, 2);
});

test('離縁すると、養親とその血族との親族関係は終了する(729 条)', () => {
  const d = family('af:M agf:M bf:M self:M', [['af', 'self', adopt('self', { ended: true })], ['agf', 'af'], ['bf', 'self']]);
  assert.deepStrictEqual([terms(d, 'af agf bf'), degrees(d, 'af agf bf')], [['元養父', '元養父の父', '父'], [null, null, 1]]);
  assert.deepStrictEqual(terms({ ...d, selfId: 'af' }, 'self'), ['元養子']);
});

test('連れ子養子: 養父と実母は両親になり、実父との関係も続く', () => {
  const d = family('bf:M mo:F sf:M self:M half:M', [['bf mo', 'self', { status: 'divorced' }], ['mo sf', 'self half', adopt('self')]]);
  assert.deepStrictEqual([terms(d, 'bf mo sf half'), degrees(d, 'bf mo sf half')], [['実父', '母', '養父', '弟'], [1, 1, 1, 2]]);
  assert.deepStrictEqual(articles(d), []);
});

test('婿養子: 配偶者の隣に 1 回だけ表示し、養親から見て 1 親等の血族', () => {
  const d = family('gf:M gm:F w:F self:M kid:M', [['gf gm', 'w self', adopt('self')], ['w self', 'kid']]);
  assert.deepStrictEqual([terms(d, 'w gf kid'), degrees(d, 'w gf kid')], [['妻', '養父', '息子'], [0, 1, 1]]);
  assert.deepStrictEqual([terms({ ...d, selfId: 'gf' }, 'self kid'), degrees({ ...d, selfId: 'gf' }, 'self kid')], [['婿養子', '孫'], [1, 2]]);
  assert.strictEqual(countOf(d, 'self'), 1);
  assert.deepStrictEqual(L.layout(d, {}).labels.map(x => x.text), ['養子縁組']);
  assert.deepStrictEqual(articles(d), [], '養子と養方の傍系血族は婚姻できる(734 条 1 項ただし書)');
});

test('孫養子: 祖父母は養父母になり、父は実父のまま', () => {
  const d = family('gf:M gm:F fa:M mo:F self:M', [['gf gm', 'fa self', adopt('self')], ['fa mo', 'self']]);
  assert.deepStrictEqual([terms(d, 'gf gm fa mo'), degrees(d, 'gf gm fa mo')], [['養父', '養母', '実父', '実母'], [1, 1, 1, 1]]);
  assert.deepStrictEqual(connected(d), ['fa self', 'self']);
});

// ---------- 特別養子縁組 ----------
test('特別養子: 実方との親族関係は終了する(817 条の 9)', () => {
  const d = family('af:M am:F bf:M bm:F bs:F self:M', [['af am', 'self', adopt('self', { kind: 'special' })], ['bf bm', 'bs self']]);
  assert.deepStrictEqual([terms(d, 'af am bf bm bs'), degrees(d, 'af am bf bm bs')], [['養父', '養母', '実父', '実母', '実父の娘'], [1, 1, null, null, null]]);
  assert.deepStrictEqual(degrees({ ...d, selfId: 'bf' }, 'self'), [null]);
});

test('配偶者の子を特別養子にした場合、配偶者である実親との関係は残る(817 条の 9 ただし書)', () => {
  const d = family('bf:M mo:F mgf:M sf:M self:M', [['bf mo', 'self', { status: 'divorced' }], ['mo sf', 'self', adopt('self', { kind: 'special' })], ['mgf', 'mo']]);
  assert.deepStrictEqual(degrees(d, 'mo mgf sf bf'), [1, 2, 1, null]);
});

test('特別養子の離縁で、実方との親族関係が回復する(817 条の 11)', () => {
  const d = family('af:M am:F bf:M bm:F self:M', [['af am', 'self', adopt('self', { kind: 'special', ended: true })], ['bf bm', 'self']]);
  assert.deepStrictEqual([terms(d, 'bf bm af'), degrees(d, 'bf bm af')], [['父', '母', '元養父'], [1, 1, null]]);
});

test('特別養子になったあとも、実方の近親者とは婚姻できない(734 条 2 項)', () => {
  const d = family('af:M am:F bf:M bm:F bs:F self:M', [['af am', 'self', adopt('self', { kind: 'special' })], ['bf bm', 'bs self'], ['self bs', '']]);
  assert.deepStrictEqual(articles(d), ['734 条']);
});

test('養親と養子、養親と養子の元の配偶者は、離縁したあとも婚姻できない(736 条)', () => {
  const a = family('af:M self:F', [['af', 'self', adopt('self', { ended: true })], ['af self', '']], 'self');
  assert.deepStrictEqual(articles(a), ['736 条']);
  assert.strictEqual(countOf(a, 'self'), 1);
  const b = family('af:M self:M w:F', [['af', 'self', adopt('self', { ended: true })], ['self w', '', { status: 'divorced' }], ['af w', '']]);
  assert.deepStrictEqual(articles(b), ['736 条']);
});

// ---------- 縁組の要件 ----------
test('養子縁組の要件: 養親の年齢(792 条)、尊属・年長者(793 条)、夫婦共同(795 条)', () => {
  const at = (people, date, unions = []) => articles(family(people, [['p', 'c', adopt('c', { date })], ...unions], 'p'));
  assert.deepStrictEqual(at('p:M:2000 c:M:2015', '2019'), ['792 条']);
  assert.deepStrictEqual(at('p:M:2000 c:M:2015', '2020'), []);
  assert.deepStrictEqual(at('p:M:1990 c:M:1985', ''), ['793 条']);
  assert.deepStrictEqual(at('p:M:1981 w:F:1981 c:M:2000', '2000', [['p w', ''], ['w', 'c']]), [], '2022 年 3 月までは、婚姻した未成年者も養親になれた(旧 753 条)');
  assert.deepStrictEqual(at('p:M:1990 c:M:2015 w:F', '2020', [['p w', '']]), ['795 条']);
  assert.deepStrictEqual(at('p:M:1990 c:M:2000 w:F', '2020', [['p w', '']]), [], '成年者なら単独でもよい');
  assert.deepStrictEqual(at('p:M:1990 c:M:2015 w:F', '2020', [['p w', ''], ['w', 'c']]), [], '配偶者の子なら単独でもよい');
  const uncle = family('gf:M fa:M un:M self:M', [['gf', 'fa un'], ['fa', 'self'], ['self', 'un', adopt('un')]]);
  assert.deepStrictEqual(articles(uncle), ['793 条']);
  const brother = family('fa:M bro:M self:M', [['fa', 'bro self'], ['bro', 'self', adopt('self')]]);
  assert.deepStrictEqual(articles(brother), [], '弟は尊属ではないため、養子にできる');
});

test('特別養子縁組の要件: 夫婦(817 条の 3)、養親の年齢(817 条の 4)、養子の年齢(817 条の 5)', () => {
  const at = (p, people, date) => articles(family(people, [[p, 'c', adopt('c', { kind: 'special', date })]], 'a'));
  assert.deepStrictEqual(at('a', 'a:M:1980 c:M:2015', '2020'), ['817 条の 3']);
  assert.deepStrictEqual(at('a b', 'a:M:1996 b:F:1996 c:M:2018', '2020'), ['817 条の 4']);
  assert.deepStrictEqual(at('a b', 'a:M:1995 b:F:2000 c:M:2018', '2020'), []);
  assert.deepStrictEqual(at('a b', 'a:M:1970 b:F:1970 c:M:2002', '2020'), ['817 条の 5']);
});

// ---------- 年月日 ----------
test('年月日: 西暦と和暦を受け付け、存在しない日付は受け付けない', () => {
  for (const [text, want] of [['1985', '1985'], ['1985/4/1', '1985-04-01'], ['昭和60年', '1985'], ['昭和60年4月1日', '1985-04-01'], ['令和元年', '2019'],
    ['1985-13-40', null], ['2023-02-29', null], ['2024-02-29', '2024-02-29'], ['19901955', null]]) {
    assert.strictEqual(K.normalizeDate(text), want, text);
  }
});

test('夫婦を同じ世代にすると親子の上下と両立しない場合も、世代の間隔が広がらない', () => {
  // 本人の元妻が、本人の再婚相手の子の養子になった場合
  const d = family('self:M ex:F w:F wk:M', [['self ex', '', { status: 'divorced' }], ['self w', ''], ['w', 'wk'], ['wk', 'ex', adopt('ex')]]);
  const gen = K.generations(d);
  assert.deepStrictEqual(['self', 'w', 'wk', 'ex'].map(id => gen.get(id)), [0, 0, 1, 2]);
});
