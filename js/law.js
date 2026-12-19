// 登録した婚姻・養子縁組と、民法の要件との照合
// 違反する届出は受理されない(民法 740 条・800 条)が、成立したものは取り消されるまで有効なため、登録は妨げず注意だけを返す
(function (root) {
  'use strict';
  const K = root.Kinship || require('./kinship.js');

  // 祖先 → 世代数。natural: 実の親子だけをたどる。false なら、終了したものも含めて養親子もたどる
  function upward(ix, id, natural) {
    const res = new Map([[id, 0]]);
    for (const [a, g] of res) {
      for (const u of ix.parentUnions.get(a) || []) {
        if (natural && K.linkOf(u, a)) continue;
        for (const p of u.partners) if (!res.has(p)) res.set(p, g + 1);
      }
    }
    return res;
  }

  // date の時点での満年齢。月日が分からず決められない場合は、ありうる最大の年齢
  function ageAt(birth, date) {
    const b = K.dateParts(birth), d = K.dateParts(date);
    if (!b || !d) return null;
    const passed = b.length < 2 || d.length < 2 || d[1] > b[1] ||
      (d[1] === b[1] && (b.length < 3 || d.length < 3 || d[2] >= b[2]));
    return d[0] - b[0] - (passed ? 0 : 1);
  }

  // 年齢の要件は、その時点の決まりで調べる
  // 1947 年までの婚姻と縁組は、旧法の効力が残るため対象にしない(昭和 22 年法律第 222 号 附則 4 条)
  const oldLaw = date => !!date && date < '1948';
  // 2022-04-01 の時点で 16 歳以上の女性は、16 歳から婚姻できる(平成 30 年法律第 59 号 附則 3 条)
  const marriageAge = p => (p.sex === 'F' && p.birth && p.birth <= '2006-04-01' ? 16 : 18);

  // [{ article, text, ids }]。ids は関係する人物
  function check(data) {
    const ix = K.buildIndex(data);
    const out = [];
    const person = id => ix.byId.get(id);
    const add = (article, text, ids) => out.push({ article, text, ids });
    const lineal = (a, b, natural) => upward(ix, a, natural).has(b) || upward(ix, b, natural).has(a);
    const wedded = u => K.statusOf(u) === 'marriage' || K.statusOf(u) === 'ended';

    // 先の婚姻と後の婚姻の両方に同じ注意を出さないよう、続いている婚姻から調べ、同じ 3 人の組み合わせは 1 回だけにする
    const past = u => (K.statusOf(u) !== 'marriage' || u.partners.some(id => person(id).dead) ? 1 : 0);
    const trios = new Set();
    for (const u of data.unions.slice().sort((a, b) => past(a) - past(b))) {
      if (!wedded(u) || u.partners.length < 2) continue;
      const [a, b] = u.partners;
      const young = u.partners.filter(id => { const n = ageAt(person(id).birth, u.date); return n !== null && n < marriageAge(person(id)); });
      if (young.length && !oldLaw(u.date)) add('731 条', '18 歳(2006 年 4 月 1 日以前に生まれた女性は 16 歳)にならなければ、婚姻をすることができません。', u.partners);

      if (lineal(a, b, true)) add('734 条', '直系血族の間では、婚姻をすることができません。', u.partners);
      else if (lineal(a, b, false)) add('736 条', '養子やその直系卑属と、養親やその直系尊属との間では、離縁したあとも婚姻をすることができません。', u.partners);
      else {
        const ua = upward(ix, a, true), ub = upward(ix, b, true);
        const degree = Math.min(...[...ua].filter(([id]) => ub.has(id)).map(([id, g]) => g + ub.get(id)));
        if (degree <= 3) add('734 条', `3 親等内の傍系血族の間では、婚姻をすることができません(${degree} 親等)。`, u.partners);
      }
      // ほかの婚姻の相手の直系血族(直系姻族)
      for (const [x, y] of [[a, b], [b, a]]) {
        for (const v of ix.unionsOf.get(x)) {
          if (v === u || !(wedded(v) || K.statusOf(v) === 'divorced')) continue;
          for (const z of v.partners) {
            const trio = [x, y, z].sort().join('|');
            if (z === x || z === y || trios.has(trio)) continue;
            if (lineal(z, y, false)) trios.add(trio);
            if (lineal(z, y, true)) add('735 条', '配偶者であった人の直系血族とは、離婚などで姻族関係が終了したあとも、婚姻をすることができません。', [x, y]);
            else if (lineal(z, y, false)) add('736 条', '養子の配偶者であった人と、養親やその直系尊属との間では、離縁したあとも婚姻をすることができません。', [x, y]);
          }
        }
      }
    }

    for (const p of data.persons) {
      const now = (ix.unionsOf.get(p.id) || []).filter(u => K.statusOf(u) === 'marriage' && u.partners.some(x => x !== p.id && !person(x).dead));
      if (now.length > 1) add('732 条', '配偶者のある人は、重ねて婚姻をすることができません。離婚した相手は、状態を「離婚・婚姻の取消し」にしてください。', [p.id, ...now.flatMap(u => u.partners.filter(x => x !== p.id))]);
    }

    for (const u of data.unions) for (const c of u.children) {
      const link = K.linkOf(u, c);
      if (!link || link.ended) continue;
      const natural = new Set((ix.parentUnions.get(c) || []).filter(v => !K.linkOf(v, c)).flatMap(v => v.partners));
      const adopters = u.partners.filter(id => !natural.has(id));
      const ages = adopters.map(id => ageAt(person(id).birth, link.date));
      const age = ageAt(person(c).birth, link.date);
      for (const id of adopters) {
        const ids = [id, c];
        const ka = K.dateParts(person(id).birth), kc = K.dateParts(person(c).birth);
        const i = ka && kc ? ka.findIndex((n, j) => j < kc.length && n !== kc[j]) : -1;
        // 養親から見て、共通の祖先までの世代数の方が多ければ、養子は養親の尊属
        const ua = upward(ix, id, true), uc = upward(ix, c, true);
        const elder = [...ua].some(([x, g]) => uc.has(x) && g > uc.get(x));
        if (i >= 0 && ka[i] > kc[i]) add('793 条', '年長者を養子にすることはできません。', ids);
        else if (elder) add('793 条', '尊属(父母・祖父母・おじ・おばなど)を養子にすることはできません。', ids);
      }
      if (link.kind === 'special') {
        if (u.partners.length < 2) add('817 条の 3', '特別養子縁組の養親は、夫婦でなければなりません。', [...u.partners, c]);
        if (ages.some(n => n !== null && n < 20) || (ages.length && ages.every(n => n !== null && n < 25))) {
          add('817 条の 4', '特別養子縁組の養親は、夫婦の一方が 25 歳以上、もう一方が 20 歳以上でなければなりません。', [...adopters, c]);
        }
        if (age !== null && age >= 18) add('817 条の 5', '18 歳に達した人は、特別養子になることができません。', [...adopters, c]);
      } else {
        // 2022-03-31 までは、婚姻した未成年者も成年に達したものとみなされ、養親になることができた(旧 753 条)
        const young = adopters.some((id, i) => ages[i] !== null && ages[i] < 20 &&
          !(link.date < '2022-04-01' && (ix.unionsOf.get(id) || []).some(v => wedded(v) && v.partners.length > 1)));
        if (young && !oldLaw(link.date)) add('792 条', '20 歳に達しなければ、養子をすることができません。', [...adopters, c]);
        const alone = u.partners.length === 1 && (ix.unionsOf.get(u.partners[0]) || []).find(v =>
          K.statusOf(v) === 'marriage' && v.partners.length > 1 && !v.partners.some(x => person(x).dead || natural.has(x)));
        if (alone && age !== null && age < 18 && !oldLaw(link.date)) add('795 条', '配偶者のある人が未成年者を養子にするには、配偶者とともにしなければなりません。', [u.partners[0], c]);
      }
    }
    const seen = new Set();
    return out.filter(x => { const k = x.article + x.text + x.ids.slice().sort(); return !seen.has(k) && seen.add(k); });
  }

  const api = { check, ageAt, upward };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FamilyLaw = api;
})(this);
