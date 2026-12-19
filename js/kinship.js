// 続柄と親等の計算
// data = { persons: [{id, name, sex: 'M'|'F', birth, dead}], unions: [{id, partners: [id...], children: [id...]}], selfId }
// unions[].children は年長順に並べる。
(function (root) {
  'use strict';

  function buildIndex(data) {
    const byId = new Map(data.persons.map(p => [p.id, p]));
    const unionsOf = new Map();
    const childUnion = new Map();
    for (const u of data.unions) {
      for (const p of u.partners) {
        if (!unionsOf.has(p)) unionsOf.set(p, []);
        unionsOf.get(p).push(u);
      }
      for (const c of u.children) childUnion.set(c, u);
    }
    return { byId, unionsOf, childUnion };
  }

  const parentsOf = (ix, id) => (ix.childUnion.get(id) || { partners: [] }).partners;
  const childrenOf = (ix, id) => (ix.unionsOf.get(id) || []).flatMap(u => u.children);
  const spousesOf = (ix, id) => (ix.unionsOf.get(id) || []).flatMap(u => u.partners.filter(x => x !== id));
  const sexIdx = p => (p && p.sex === 'F' ? 1 : 0);

  // id から祖先へたどる経路。値は [id, 親, 祖父母, ...] の並び
  function ancestors(ix, id) {
    const res = new Map([[id, [id]]]);
    let frontier = [id];
    while (frontier.length) {
      const next = [];
      for (const a of frontier) {
        for (const p of parentsOf(ix, a)) {
          if (!res.has(p)) { res.set(p, [...res.get(a), p]); next.push(p); }
        }
      }
      frontier = next;
    }
    return res;
  }

  function descendants(ix, id) {
    const res = new Map([[id, 0]]);
    let frontier = [id];
    while (frontier.length) {
      const next = [];
      for (const a of frontier) {
        for (const c of childrenOf(ix, a)) {
          if (!res.has(c)) { res.set(c, res.get(a) + 1); next.push(c); }
        }
      }
      frontier = next;
    }
    return res;
  }

  // 血族: 共通の祖先までの世代数 up と、そこから下る世代数 down。親等は up + down
  function bloodRelations(ix, egoId) {
    const out = new Map();
    for (const [a, path] of ancestors(ix, egoId)) {
      const up = path.length - 1;
      for (const [q, down] of descendants(ix, a)) {
        const cur = out.get(q);
        if (!cur || up + down < cur.up + cur.down || (up + down === cur.up + cur.down && up < cur.up)) {
          out.set(q, { up, down, upPath: path });
        }
      }
    }
    return out;
  }

  // 生年月日 "1950" "1950-04" "1950-04-01" を数にする。なければ null
  function birthKey(p) {
    const m = /^\s*(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/.exec((p && p.birth) || '');
    if (!m) return null;
    return Number(m[1]) * 10000 + Number(m[2] || 0) * 100 + Number(m[3] || 0);
  }

  // a が b より年上なら 1、年下なら -1、分からなければ null
  function compareAge(ix, a, b) {
    const ka = birthKey(ix.byId.get(a));
    const kb = birthKey(ix.byId.get(b));
    if (ka !== null && kb !== null && ka !== kb) return ka < kb ? 1 : -1;
    const ua = ix.childUnion.get(a);
    if (ua && ua === ix.childUnion.get(b)) {
      return ua.children.indexOf(a) < ua.children.indexOf(b) ? 1 : -1;
    }
    return null;
  }

  // [年上, 年下, 不明] × [男, 女]
  const BY_AGE = {
    '1,1': [['兄', '姉'], ['弟', '妹'], ['兄弟', '姉妹']],
    '2,1': [['伯父', '伯母'], ['叔父', '叔母'], ['伯叔父', '伯叔母']],
    '3,1': [['大伯父', '大伯母'], ['大叔父', '大叔母'], ['大伯叔父', '大伯叔母']],
    '2,2': [['従兄', '従姉'], ['従弟', '従妹'], ['従兄弟', '従姉妹']],
    '3,2': [['従伯父', '従伯母'], ['従叔父', '従叔母'], ['従伯叔父', '従伯叔母']],
    '3,3': [['再従兄', '再従姉'], ['再従弟', '再従妹'], ['再従兄弟', '再従姉妹']],
  };
  const FIXED = {
    '1,2': ['甥', '姪'],
    '1,3': ['大甥', '大姪'],
    '2,3': ['従甥', '従姪'],
    '3,4': ['再従甥', '再従姪'],
  };
  const ANCESTOR = [null, ['父', '母'], ['祖父', '祖母'], ['曽祖父', '曽祖母'], ['高祖父', '高祖母']];
  const DESCENDANT = [null, ['息子', '娘'], ['孫', '孫'], ['曽孫', '曽孫'], ['玄孫', '玄孫']];

  function bloodTerm(ix, q, rel) {
    const { up, down, upPath } = rel;
    const s = sexIdx(ix.byId.get(q));
    if (up === 0 && down === 0) return '本人';
    if (down === 0) return up < ANCESTOR.length ? ANCESTOR[up][s] : `${up}代前の${s ? '祖母' : '祖父'}`;
    if (up === 0) return down < DESCENDANT.length ? DESCENDANT[down][s] : `${down}代後の子孫`;
    const key = `${up},${down}`;
    if (BY_AGE[key]) {
      // 比べる相手は、本人の直系で q と同じ世代の人(兄弟なら本人、伯叔父なら親)
      const c = compareAge(ix, q, upPath[up - down]);
      return BY_AGE[key][c === null ? 2 : c > 0 ? 0 : 1][s];
    }
    if (FIXED[key]) return FIXED[key][s];
    return `傍系${up + down}親等`;
  }

  // 血族 r の配偶者の呼び方
  function spouseTerm(rTerm, rRel, qSex) {
    const special = { 兄: '兄嫁', 弟: '弟嫁', 姉: '義兄', 妹: '義弟', 息子: '嫁', 娘: '婿' };
    if (special[rTerm]) return special[rTerm];
    if (/[父母]$/.test(rTerm)) {
      const swapped = rTerm.replace(/[父母]$/, ch => (ch === '父' ? '母' : '父'));
      return rRel.down === 0 ? '継' + swapped : swapped;
    }
    return `${rTerm}の${qSex ? '妻' : '夫'}`;
  }

  // 配偶者から見た続柄を、本人から見た呼び方に直す
  function spouseSideTerm(t, rel) {
    if (rel.up === 1 && rel.down === 0) return '義' + t;
    if (rel.up === 1 && rel.down === 1 && t.length === 1) return '義' + t;
    return `配偶者の${t}`;
  }

  // ego の血族・配偶者・姻族の {term, degree, kind} を返す。名称のない人物は含めない
  function termsFrom(data, ix, ego) {
    const out = new Map();
    const blood = bloodRelations(ix, ego);
    for (const [q, rel] of blood) {
      out.set(q, { term: bloodTerm(ix, q, rel), degree: rel.up + rel.down, kind: q === ego ? 'self' : 'blood' });
    }
    // 血族の配偶者(姻族)。親等は配偶者の血族と同じ
    for (const p of data.persons) {
      if (out.has(p.id)) continue;
      let best = null;
      for (const r of spousesOf(ix, p.id)) {
        const b = out.get(r);
        if (!b || (b.kind !== 'blood' && b.kind !== 'self')) continue;
        if (r === ego) { best = { term: sexIdx(p) ? '妻' : '夫', degree: 0, kind: 'spouse' }; break; }
        const cand = { term: spouseTerm(b.term, blood.get(r), sexIdx(p)), degree: b.degree, kind: 'inlaw' };
        if (!best || cand.degree < best.degree) best = cand;
      }
      if (best) out.set(p.id, best);
    }
    // 配偶者の血族(姻族)
    for (const S of spousesOf(ix, ego)) {
      for (const [q, rel] of bloodRelations(ix, S)) {
        if (out.has(q) || q === S) continue;
        out.set(q, { term: spouseSideTerm(bloodTerm(ix, q, rel), rel), degree: rel.up + rel.down, kind: 'inlaw' });
      }
    }
    return out;
  }

  // 全員の {term, degree, kind} を返す。kind: self / blood / spouse / inlaw / none
  function computeAll(data) {
    const ix = buildIndex(data);
    const ego = data.selfId;
    const out = ego && ix.byId.has(ego) ? termsFrom(data, ix, ego) : new Map();
    // 血族の配偶者の家族など、名称のない人物は、近い姻族から順に「義弟の父」のように表す
    if (out.size && out.size < data.persons.length) {
      const bases = [...out].filter(([id, x]) => (x.kind === 'inlaw' || x.kind === 'spouse') && ix.childUnion.has(id));
      bases.sort((a, b) => a[1].degree - b[1].degree);
      for (const [id, base] of bases) {
        const prefix = base.kind === 'spouse' ? '配偶者' : base.term;
        for (const [q, x] of termsFrom(data, ix, id)) {
          if (!out.has(q)) out.set(q, { term: `${prefix}の${x.term}`, degree: null, kind: 'none' });
        }
      }
    }
    for (const p of data.persons) {
      if (!out.has(p.id)) out.set(p.id, { term: '', degree: null, kind: 'none' });
    }
    return out;
  }

  // 世代(本人を 0、親を -1、子を +1)。本人と親族関係のない人物は、別の人物を基準に数える
  function generations(data, ix) {
    ix = ix || buildIndex(data);
    const gen = new Map();
    const starts = [data.selfId, ...data.persons.map(p => p.id)].filter(id => id && ix.byId.has(id));
    for (const s of starts) {
      if (gen.has(s)) continue;
      gen.set(s, 0);
      const queue = [s];
      while (queue.length) {
        const a = queue.shift();
        const g = gen.get(a);
        const visit = (b, gb) => { if (!gen.has(b)) { gen.set(b, gb); queue.push(b); } };
        for (const p of parentsOf(ix, a)) visit(p, g - 1);
        for (const c of childrenOf(ix, a)) visit(c, g + 1);
        for (const sp of spousesOf(ix, a)) visit(sp, g);
      }
    }
    return gen;
  }

  const api = { buildIndex, bloodRelations, computeAll, generations, compareAge, birthKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Kinship = api;
})(this);
