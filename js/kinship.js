// 続柄と親等の計算
// data = { persons: [{id, name, sex: 'M'|'F', birth, dead}], unions: [...], selfId }
// unions[]: { id, partners: [id...], children: [id...], status, date, adopted }
//   children は年長順に並べる
//   status: 夫婦の状態。STATUS のキー。省略時は 'marriage'
//   date: 婚姻の年月日
//   adopted: { 子の id: { kind: 'normal'|'special', ended, date } } 養子の場合だけ登録する
// 養子は、実の父母と養父母の両方の children に含めることができる
(function (root) {
  'use strict';

  const STATUS = {
    marriage: '婚姻中・死別',
    divorced: '離婚・婚姻の取消し',
    ended: '死別後に姻族関係を終了',
    partner: '事実婚',
    unmarried: '婚姻なし',
  };
  const statusOf = u => (STATUS[u.status] ? u.status : 'marriage');
  const linkOf = (u, child) => (u.adopted && u.adopted[child]) || null;

  function buildIndex(data) {
    const byId = new Map(data.persons.map(p => [p.id, p]));
    const unionsOf = new Map();
    const parentUnions = new Map(); // 子 → 実の父母と養父母の組
    const put = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
    for (const u of data.unions) {
      for (const p of u.partners) put(unionsOf, p, u);
      for (const c of u.children) put(parentUnions, c, u);
    }
    const childUnion = new Map(); // 子 → 図で親として表示する組
    const parents = new Map();    // 子 → 法律上の親 [{id, adopted, date}]
    const kids = new Map();       // 親 → 法律上の子 [{id, adopted, date}]
    const lost = new Map();       // 子 → 法律上の親でなくなった人 [{id, adopted}]
    for (const [c, unions] of parentUnions) {
      const birth = unions.filter(u => !linkOf(u, c));
      const active = unions.filter(u => linkOf(u, c) && !linkOf(u, c).ended);
      const special = active.filter(u => linkOf(u, c).kind === 'special').pop();
      childUnion.set(c, special || active[active.length - 1] || birth[0] || unions[unions.length - 1]);
      const now = new Map();
      // 特別養子縁組で実方との親族関係は終了する。養親の配偶者である実親だけは残る(民法 817 条の 9)
      for (const u of birth) for (const id of u.partners) {
        if (!special || special.partners.includes(id)) now.set(id, { id, adopted: false });
      }
      for (const u of special ? [special] : active) for (const id of u.partners) {
        if (!now.has(id)) now.set(id, { id, adopted: true, date: linkOf(u, c).date });
      }
      parents.set(c, [...now.values()]);
      for (const x of now.values()) put(kids, x.id, { id: c, adopted: x.adopted, date: x.date });
      for (const u of unions) for (const id of u.partners) {
        if (!now.has(id)) put(lost, c, { id, adopted: !!linkOf(u, c) });
      }
    }
    return { byId, unionsOf, parentUnions, childUnion, parents, kids, lost };
  }

  const parentsOf = (ix, id) => ix.parents.get(id) || [];
  const sexIdx = p => (p && p.sex === 'F' ? 1 : 0);

  // 縁組より前に生まれた養子の子は、養親の親族にならない(民法 727 条)
  function bornBefore(ix, id, date) {
    const a = dateParts((ix.byId.get(id) || {}).birth), b = dateParts(date);
    if (!a || !b) return false;
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
  }

  // id から祖先へたどる経路。値は [id, 親, 祖父母, ...] の並び
  function ancestors(ix, id) {
    const res = new Map([[id, [id]]]);
    let frontier = [id];
    while (frontier.length) {
      const next = [];
      for (const a of frontier) {
        const path = res.get(a);
        for (const p of parentsOf(ix, a)) {
          if (res.has(p.id) || (p.adopted && path.length > 1 && bornBefore(ix, path[path.length - 2], p.date))) continue;
          res.set(p.id, [...path, p.id]);
          next.push(p.id);
        }
      }
      frontier = next;
    }
    return res;
  }

  function descendants(ix, id) {
    const res = new Map([[id, 0]]);
    let frontier = [{ id }];
    while (frontier.length) {
      const next = [];
      for (const a of frontier) {
        for (const c of ix.kids.get(a.id) || []) {
          if (res.has(c.id) || (a.adopted && bornBefore(ix, c.id, a.date))) continue;
          res.set(c.id, res.get(a.id) + 1);
          next.push(c);
        }
      }
      frontier = next;
    }
    return res;
  }

  // 血族: 共通の祖先までの世代数 up と、そこから下る世代数 down。親等は up + down
  // 養子縁組による法定血族も含む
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

  const ERAS = { 明治: 1868, 大正: 1912, 昭和: 1926, 平成: 1989, 令和: 2019 };
  // 年月日を [年, 月, 日] にする(月・日は省略できる)。和暦も受け付ける。日付として正しくなければ null
  function dateParts(text) {
    const t = String(text || '').trim().replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/元年/, '1年');
    const rest = '(?:\\s*[-/.年]\\s*(\\d{1,2})(?:\\s*[-/.月]\\s*(\\d{1,2})\\s*日?|\\s*月)?|\\s*年)?$';
    let m = new RegExp('^(明治|大正|昭和|平成|令和)\\s*(\\d{1,2})' + rest).exec(t);
    let y = m && Number(m[2]) ? ERAS[m[1]] + Number(m[2]) - 1 : 0;
    if (!m) { m = new RegExp('^()(\\d{4})' + rest).exec(t); y = m ? Number(m[2]) : 0; }
    if (!y) return null;
    const out = [y];
    if (m[3] !== undefined) out.push(Number(m[3]));
    if (m[4] !== undefined) out.push(Number(m[4]));
    if (out.length > 1 && (out[1] < 1 || out[1] > 12)) return null;
    if (out.length > 2 && (out[2] < 1 || out[2] > new Date(Date.UTC(y, out[1], 0)).getUTCDate())) return null;
    return out;
  }
  // "1950" "1950-04" "1950-04-01" の形にそろえる。日付として正しくなければ null
  function normalizeDate(text) {
    const p = dateParts(text);
    return p && p.map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-');
  }
  // 生年月日を、大小を比べられる数にする。なければ null
  function birthKey(p) {
    const d = dateParts(p && p.birth);
    return d && d[0] * 10000 + (d[1] || 0) * 100 + (d[2] || 0);
  }

  // a が b より年上なら 1、年下なら -1、分からなければ null
  function compareAge(ix, a, b) {
    const ka = birthKey(ix.byId.get(a));
    const kb = birthKey(ix.byId.get(b));
    if (ka !== null && kb !== null && ka !== kb) return ka < kb ? 1 : -1;
    const u = (ix.parentUnions.get(a) || []).find(x => x.children.includes(b));
    return u ? (u.children.indexOf(a) < u.children.indexOf(b) ? 1 : -1) : null;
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

  // 父または母の一方だけが同じ兄弟姉妹なら '異母' か '異父'。もう一方の親が分からない場合は区別しない
  function halfPrefix(ix, a, b) {
    const pa = parentsOf(ix, a).map(x => x.id), pb = parentsOf(ix, b).map(x => x.id);
    const common = pa.filter(x => pb.includes(x));
    if (common.length !== 1) return '';
    const s = sexIdx(ix.byId.get(common[0]));
    const another = list => list.some(x => x !== common[0] && sexIdx(ix.byId.get(x)) !== s);
    return another(pa) && another(pb) ? (s ? '異父' : '異母') : '';
  }

  const isAdopted = (ix, child, parent) => parentsOf(ix, child).some(x => x.id === parent && x.adopted);
  const married = (ix, a, b) => (ix.unionsOf.get(a) || []).some(u => u.partners.includes(b) && statusOf(u) === 'marriage');

  function bloodTerm(ix, q, rel) {
    const { up, down, upPath } = rel;
    const s = sexIdx(ix.byId.get(q));
    if (up === 0 && down === 0) return '本人';
    if (down === 0 && up === 1) {
      if (isAdopted(ix, upPath[0], q)) return '養' + ANCESTOR[1][s];
      const replaced = parentsOf(ix, upPath[0]).some(x => x.adopted && sexIdx(ix.byId.get(x.id)) === s);
      return (replaced ? '実' : '') + ANCESTOR[1][s];
    }
    if (down === 0 && up === 2 && upPath.slice(1).some((x, i) => isAdopted(ix, upPath[i], x))) return '養' + ANCESTOR[2][s];
    if (down === 0) return up < ANCESTOR.length ? ANCESTOR[up][s] : `${up}代前の${s ? '祖母' : '祖父'}`;
    if (up === 0 && down === 1 && isAdopted(ix, q, upPath[0])) {
      const toChild = (ix.kids.get(upPath[0]) || []).some(x => x.id !== q && married(ix, x.id, q));
      return s ? '養女' : toChild ? '婿養子' : '養子';
    }
    if (up === 0) return down < DESCENDANT.length ? DESCENDANT[down][s] : `${down}代後の子孫`;
    const key = `${up},${down}`;
    if (BY_AGE[key]) {
      // 比べる相手は、本人の直系で q と同じ世代の人(兄弟なら本人、伯叔父なら親)
      const c = compareAge(ix, q, upPath[up - down]);
      return (key === '1,1' ? halfPrefix(ix, upPath[0], q) : '') + BY_AGE[key][c === null ? 2 : c > 0 ? 0 : 1][s];
    }
    if (FIXED[key]) return FIXED[key][s];
    return `傍系${up + down}親等`;
  }

  // 血族 r の配偶者の呼び方
  function spouseTerm(rTerm, rRel, qSex) {
    const special = { 兄: '兄嫁', 弟: '弟嫁', 姉: '義兄', 妹: '義弟', 息子: '嫁', 娘: '婿' };
    const sibling = rTerm.replace(/^異[父母]/, '');
    if (special[sibling]) return special[sibling];
    if (/^[養実]/.test(rTerm)) return `${rTerm}の${qSex ? '妻' : '夫'}`;
    if (/[父母]$/.test(rTerm)) {
      const swapped = rTerm.replace(/[父母]$/, ch => (ch === '父' ? '母' : '父'));
      return rRel.down === 0 ? '継' + swapped : swapped;
    }
    return `${rTerm}の${qSex ? '妻' : '夫'}`;
  }

  // 配偶者から見た続柄を、本人から見た呼び方に直す
  function spouseSideTerm(t, rel) {
    if (rel.up === 1 && rel.down <= 1 && t.length === 1) return '義' + t;
    return `配偶者の${t}`;
  }

  // 姻族でない相手の呼び方。人物 of に対する呼び方で、of が本人なら '' を渡す
  function partnerTerm(u, qSex, of) {
    const who = ['夫', '妻'][qSex], st = statusOf(u);
    const t = st === 'divorced' ? '元' + who
      : st === 'partner' ? '内縁の' + who
      : st === 'unmarried' ? (u.children.length ? ['子の父', '子の母'][qSex] : '相手')
      : who;
    return of ? `${of}の${t}` : t;
  }

  // ego の血族・配偶者・姻族などの {term, degree, kind} を返す。名称のない人物は含めない
  function termsFrom(data, ix, ego) {
    const out = new Map();
    const none = (id, term) => { if (!out.has(id)) out.set(id, { term, degree: null, kind: 'none' }); };
    const sexOf = id => sexIdx(ix.byId.get(id));
    const blood = bloodRelations(ix, ego);
    for (const [q, rel] of blood) {
      out.set(q, { term: bloodTerm(ix, q, rel), degree: rel.up + rel.down, kind: q === ego ? 'self' : 'blood' });
    }
    // 配偶者。いとこや婿養子など、血族でもある場合も配偶者とする
    const myUnions = ix.unionsOf.get(ego) || [];
    const wed = u => statusOf(u) === 'marriage' || statusOf(u) === 'ended';
    for (const u of myUnions) for (const q of u.partners) {
      if (q === ego) continue;
      if (!wed(u)) { none(q, partnerTerm(u, sexOf(q), '')); continue; }
      const before = ix.byId.get(q).dead && myUnions.some(v => v !== u && wed(v) && v.partners.some(x => x !== ego && !ix.byId.get(x).dead));
      out.set(q, { term: (before ? '先' : '') + ['夫', '妻'][sexOf(q)], degree: 0, kind: 'spouse' });
    }
    // 血族の配偶者(姻族)。親等は配偶者の血族と同じ
    // 離婚や姻族関係の終了により姻族でない人と、婚姻していない相手には、親等を付けない(民法 728 条)
    for (const p of data.persons) {
      if (out.has(p.id)) continue;
      let best = null, other = null;
      for (const u of ix.unionsOf.get(p.id) || []) for (const r of u.partners) {
        const b = r !== p.id && out.get(r);
        if (!b || !blood.has(r) || r === ego || b.kind === 'spouse') continue;
        if (statusOf(u) === 'marriage') {
          const cand = { term: spouseTerm(b.term, blood.get(r), sexIdx(p)), degree: b.degree, kind: 'inlaw' };
          if (!best || cand.degree < best.degree) best = cand;
        } else if (!other || b.degree < other.of) {
          other = { term: partnerTerm(u, sexIdx(p), b.term), degree: null, kind: 'none', of: b.degree };
        }
      }
      if (best) out.set(p.id, best);
      else if (other) none(p.id, other.term);
    }
    // 配偶者の血族(姻族)
    for (const u of myUnions) {
      if (statusOf(u) !== 'marriage') continue;
      for (const S of u.partners) {
        if (S === ego) continue;
        for (const [q, rel] of bloodRelations(ix, S)) {
          if (q === S || (out.has(q) && out.get(q).kind !== 'none')) continue;
          out.set(q, { term: spouseSideTerm(bloodTerm(ix, q, rel), rel), degree: rel.up + rel.down, kind: 'inlaw' });
        }
      }
    }
    // 特別養子縁組や離縁により、法律上の親子でなくなった人
    for (const x of ix.lost.get(ego) || []) none(x.id, (x.adopted ? '元養' : '実') + ['父', '母'][sexOf(x.id)]);
    for (const [c, list] of ix.lost) for (const x of list) {
      if (x.id === ego) none(c, x.adopted ? ['元養子', '元養女'][sexOf(c)] : ['実の息子', '実の娘'][sexOf(c)]);
    }
    return out;
  }

  // 全員の {term, degree, kind} を返す。kind: self / blood / spouse / inlaw / none
  function computeAll(data) {
    const ix = buildIndex(data);
    const ego = data.selfId;
    const out = ego && ix.byId.has(ego) ? termsFrom(data, ix, ego) : new Map();
    // 血族の配偶者の家族など、名称のない人物は、近い人から順に「義弟の父」「弟の養父」のように表す
    const rank = x => (x.kind === 'blood' ? 1000 : 0) + (x.degree === null ? 100 : x.degree);
    const bases = [...out].filter(([, x]) => x.kind !== 'self').sort((a, b) => rank(a[1]) - rank(b[1]));
    for (const [id, base] of bases) {
      if (out.size >= data.persons.length) break;
      const prefix = base.kind === 'spouse' && !base.term.startsWith('先') ? '配偶者' : base.term;
      for (const [q, x] of termsFrom(data, ix, id)) {
        if (!out.has(q)) out.set(q, { term: `${prefix}の${x.term}`, degree: null, kind: 'none' });
      }
    }
    for (const p of data.persons) {
      if (!out.has(p.id)) out.set(p.id, { term: '', degree: null, kind: 'none' });
    }
    return out;
  }

  // 2 人を同じ世代にできる組。再婚相手の子の養子になった元配偶者のように、
  // 一方がもう一方より下の世代であることが、ほかの親子と夫婦の関係から決まる組は含めない
  function sameLevel(data) {
    const boss = new Map();
    const top = id => { while (boss.has(id)) id = boss.get(id); return id; };
    const isAbove = (a, b) => { // a の組から子へたどって b に着くか
      const below = new Map();
      for (const u of data.unions) for (const p of u.partners) {
        if (!below.has(top(p))) below.set(top(p), []);
        below.get(top(p)).push(...u.children.map(top));
      }
      const seen = new Set([a]);
      for (const x of seen) for (const y of below.get(x) || []) { if (y === b) return true; seen.add(y); }
      return false;
    };
    const level = new Set();
    // 両立しない場合は、婚姻中の組を優先する
    const couples = data.unions.filter(u => u.partners.length > 1);
    for (const u of [...couples.filter(x => statusOf(x) === 'marriage'), ...couples.filter(x => statusOf(x) !== 'marriage')]) {
      const [a, b] = u.partners.map(top);
      if (a !== b) {
        if (isAbove(a, b) || isAbove(b, a)) continue;
        boss.set(b, a);
      }
      level.add(u);
    }
    return level;
  }

  // 世代(本人を 0、親を -1、子を +1)。本人とつながりのない人物は、別の人物を基準に数える
  // same: 同じ世代にする人物の組 [[id, id]...]
  function generations(data, same) {
    const ix = buildIndex(data);
    const twin = new Map();
    for (const [a, b] of same || []) for (const [x, y] of [[a, b], [b, a]]) twin.set(x, (twin.get(x) || []).concat(y));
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
        for (const u of ix.parentUnions.get(a) || []) u.partners.forEach(p => visit(p, g - 1));
        for (const u of ix.unionsOf.get(a) || []) u.children.forEach(c => visit(c, g + 1));
        for (const u of ix.unionsOf.get(a) || []) u.partners.forEach(p => visit(p, g));
        for (const b of twin.get(a) || []) visit(b, g);
      }
    }
    // 世代の異なる人どうしの婚姻などでも、夫婦は同じ世代、子は親より下の世代にする
    const level = sameLevel(data);
    const n = data.persons.length;
    for (let pass = 0, changed = true; changed && pass < n * 2 + 4; pass++) {
      changed = false;
      const raise = (id, g) => { if (gen.get(id) < g) { gen.set(id, g); changed = true; } };
      for (const u of data.unions) {
        const g = Math.max(...u.partners.map(p => gen.get(p)));
        if (level.has(u)) u.partners.forEach(p => raise(p, g));
        u.children.forEach(c => raise(c, g + 1));
      }
    }
    return gen;
  }

  const api = { STATUS, statusOf, linkOf, buildIndex, bloodRelations, computeAll, generations, compareAge, birthKey, dateParts, normalizeDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Kinship = api;
})(this);
