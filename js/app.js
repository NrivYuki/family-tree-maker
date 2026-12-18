// 画面の操作
(function () {
  'use strict';
  const STORE_KEY = 'kakeizu-data';
  // 画面上の 1 セルの大きさ(px)。Excel の列幅 3.43・行の高さ 20.25pt と同じ縦横比
  const CELL_W = 22, CELL_H = 20;
  const $ = id => document.getElementById(id);

  let data = load() || blank();
  let selected = data.selfId;

  function blank() {
    return {
      version: 1,
      persons: [{ id: 'p1', name: '', sex: 'M', birth: '', dead: false }],
      unions: [], selfId: 'p1',
      settings: { label: 'term', oldestRight: true, side: 'both' },
    };
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return d && Array.isArray(d.persons) ? normalize(d) : null;
    } catch (e) { return null; }
  }
  function normalize(d) {
    d.version = 1;
    d.persons = d.persons.map(p => ({ id: String(p.id), name: p.name || '', sex: p.sex === 'F' ? 'F' : 'M', birth: p.birth || '', dead: !!p.dead }));
    const ids = new Set(d.persons.map(p => p.id));
    d.unions = (d.unions || []).map(u => ({
      id: String(u.id),
      partners: (u.partners || []).map(String).filter(x => ids.has(x)),
      children: (u.children || []).map(String).filter(x => ids.has(x)),
    })).filter(u => u.partners.length);
    if (!ids.has(d.selfId)) d.selfId = d.persons[0] ? d.persons[0].id : null;
    d.settings = Object.assign({ label: 'term', oldestRight: true, side: 'both' }, d.settings || {});
    return d;
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { /* 保存できなくても編集は続けられる */ }
  }

  let seq = Date.now();
  const newId = prefix => prefix + (seq++).toString(36);
  const person = id => data.persons.find(p => p.id === id);
  const parentUnion = id => data.unions.find(u => u.children.includes(id));
  const unionsOf = id => data.unions.filter(u => u.partners.includes(id));

  function addPerson(attrs) {
    const p = Object.assign({ id: newId('p'), name: '', sex: 'M', birth: '', dead: false }, attrs);
    data.persons.push(p);
    return p;
  }

  // ---------- 編集操作 ----------
  const ops = {
    addParents(id) {
      const u = parentUnion(id);
      if (!u) {
        const f = addPerson({ sex: 'M' }), m = addPerson({ sex: 'F' });
        data.unions.push({ id: newId('u'), partners: [f.id, m.id], children: [id] });
        return f.id;
      }
      if (u.partners.length < 2) {
        const has = person(u.partners[0]);
        const q = addPerson({ sex: has && has.sex === 'M' ? 'F' : 'M' });
        u.partners.push(q.id);
        return q.id;
      }
      return null;
    },
    addSpouse(id) {
      const p = person(id);
      const s = addPerson({ sex: p.sex === 'M' ? 'F' : 'M' });
      // 配偶者のいない親として子が登録されている場合は、その子を夫婦の子とする
      const solo = unionsOf(id).find(u => u.partners.length === 1);
      if (solo) solo.partners.push(s.id);
      else data.unions.push({ id: newId('u'), partners: [id, s.id], children: [] });
      return s.id;
    },
    addChild(id, unionId, sex) {
      let u = unionId ? data.unions.find(x => x.id === unionId) : null;
      if (!u) {
        u = unionsOf(id).find(x => x.partners.length === 1);
        if (!u) { u = { id: newId('u'), partners: [id], children: [] }; data.unions.push(u); }
      }
      const c = addPerson({ sex });
      u.children.push(c.id);
      return c.id;
    },
    addSibling(id, sex, older) {
      const u = parentUnion(id);
      if (!u) return null;
      const c = addPerson({ sex });
      const i = u.children.indexOf(id);
      u.children.splice(older ? i : i + 1, 0, c.id);
      return c.id;
    },
    move(id, dir) {
      const u = parentUnion(id);
      if (!u) return;
      const i = u.children.indexOf(id), j = i + dir;
      if (j < 0 || j >= u.children.length) return;
      [u.children[i], u.children[j]] = [u.children[j], u.children[i]];
    },
    remove(id) {
      data.persons = data.persons.filter(p => p.id !== id);
      for (const u of data.unions) {
        u.partners = u.partners.filter(x => x !== id);
        u.children = u.children.filter(x => x !== id);
      }
      data.unions = data.unions.filter(u => u.partners.length);
      if (data.selfId === id) data.selfId = data.persons[0] ? data.persons[0].id : null;
    },
  };

  function commit(nextSelected) {
    if (nextSelected !== undefined && nextSelected !== null) selected = nextSelected;
    if (!person(selected)) selected = data.selfId;
    // 隠している家系に人物を追加した場合は、両家の表示に戻す
    if (nextSelected && FamilyLayout.hiddenBySide(data, data.settings.side).has(selected)) data.settings.side = 'both';
    save();
    render();
  }

  // ---------- 描画 ----------
  let model = null;
  function render() {
    model = FamilyLayout.layout(data, data.settings);
    renderCanvas();
    renderList();
    renderEditor();
    $('opt-label').value = data.settings.label;
    $('opt-side').value = data.settings.side;
    $('opt-oldest-right').checked = !!data.settings.oldestRight;
  }

  const SVGNS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  // 枠を囲む範囲だけを表示する SVG を作る(線は枠どうしを結ぶため、この範囲に収まる)
  function svgFor(boxes, zoom) {
    if (!boxes.length) return el('svg', { width: 0, height: 0 });
    const x0 = Math.min(...boxes.map(b => b.col)), x1 = Math.max(...boxes.map(b => b.col + b.w));
    const y0 = Math.min(...boxes.map(b => b.row)), y1 = Math.max(...boxes.map(b => b.row + b.h));
    const pad = 3; // 端の線が切れないための余白(px)
    const W = (x1 - x0) * CELL_W + pad * 2, H = (y1 - y0) * CELL_H + pad * 2;
    return el('svg', {
      width: W * zoom, height: H * zoom,
      viewBox: `${x0 * CELL_W - pad} ${y0 * CELL_H - pad} ${W} ${H}`,
    });
  }

  // 凡例は左上、家系図は中央に表示するため、別々の SVG に描く
  function renderCanvas() {
    const zoom = Number($('opt-zoom').value) / 100;
    const legend = svgFor(model.boxes.filter(b => b.legend), zoom);
    legend.setAttribute('class', 'legend');
    const svg = svgFor(model.boxes.filter(b => !b.legend), zoom);
    svg.setAttribute('class', 'tree');
    const lines = el('g', { stroke: '#000', 'stroke-width': 3, 'stroke-linecap': 'square' }, svg);
    // 連続するセルの線は 1 本にまとめて描く(セルごとに描くと、縮小時に破線のように見える)
    const runs = (set, along) => {
      const segs = [...set].map(k => k.split(',').map(Number))
        .sort((a, b) => along ? (a[1] - b[1] || a[0] - b[0]) : (a[0] - b[0] || a[1] - b[1]));
      const out = [];
      for (const [r, c] of segs) {
        const last = out[out.length - 1];
        if (last && (along ? last.c === c && last.end === r : last.r === r && last.end === c)) last.end++;
        else out.push({ r, c, end: (along ? r : c) + 1 });
      }
      return out;
    };
    for (const s of runs(model.H, false)) {
      el('line', { x1: s.c * CELL_W, y1: (s.r + 1) * CELL_H, x2: s.end * CELL_W, y2: (s.r + 1) * CELL_H }, lines);
    }
    for (const s of runs(model.V, true)) {
      el('line', { x1: s.c * CELL_W, y1: s.r * CELL_H, x2: s.c * CELL_W, y2: s.end * CELL_H }, lines);
    }
    // 夫婦の二重線
    const dbl = el('g', { stroke: '#000', 'stroke-width': 1 }, svg);
    for (const s of runs(model.D, false)) {
      for (const dy of [-1.5, 1.5]) {
        el('line', { x1: s.c * CELL_W, y1: (s.r + 1) * CELL_H + dy, x2: s.end * CELL_W, y2: (s.r + 1) * CELL_H + dy }, dbl);
      }
    }
    for (const b of model.boxes) {
      const g = el('g', { class: 'box' + (b.id && b.id === selected ? ' selected' : ''), 'data-id': b.id || '' }, b.legend ? legend : svg);
      const x = b.col * CELL_W, y = b.row * CELL_H, w = b.w * CELL_W, h = b.h * CELL_H;
      el('rect', {
        class: 'frame', x, y, width: w, height: h, fill: '#' + b.fill, stroke: '#000',
        'stroke-width': b.dotted ? 1.5 : 2, 'stroke-dasharray': b.dotted ? '2 3' : 'none',
      }, g);
      const fs = b.legend ? 12 : 15;
      for (const part of b.parts) {
        const cx = (b.col + part.dc + part.w / 2) * CELL_W;
        const chars = [...part.text];
        const step = Math.min(fs + 2, (h - 6) / Math.max(chars.length, 1));
        // 凡例は上下中央、人物の枠は上揃え(Excel の配置と同じ)
        const y0 = b.legend ? y + (h - step * chars.length) / 2 : y + 4;
        chars.forEach((ch, i) => {
          const t = el('text', {
            x: cx, y: y0 + step * i + step * 0.8, 'text-anchor': 'middle',
            'font-size': Math.min(fs, step), 'font-weight': 'bold',
          }, g);
          t.textContent = ch;
        });
      }
      if (b.id) {
        el('title', {}, g).textContent = b.text;
        g.addEventListener('click', () => { selected = b.id; render(); });
      }
    }
    $('canvas').replaceChildren(legend, svg);
  }

  // 家系図が画面に収まらない場合に、本人が中央に来るようにスクロールする
  function scrollToSelf() {
    const box = [...document.querySelectorAll('#canvas .box')].find(g => g.dataset.id === data.selfId);
    if (box) box.querySelector('.frame').scrollIntoView({ block: 'center', inline: 'center' });
  }

  function renderList() {
    const ul = $('person-list');
    ul.replaceChildren();
    const gen = Kinship.generations(data);
    const list = data.persons.slice().sort((a, b) => (gen.get(a.id) || 0) - (gen.get(b.id) || 0));
    for (const p of list) {
      const inf = model.info.get(p.id) || {};
      const li = document.createElement('li');
      if (p.id === selected) li.className = 'selected';
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = '#' + FamilyLayout.colorFor(inf);
      if (p.dead) sw.style.borderStyle = 'dotted';
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = inf.term || '(続柄なし)';
      const n = document.createElement('span');
      n.textContent = p.name || '(名前なし)';
      li.append(sw, t, n);
      li.addEventListener('click', () => { selected = p.id; render(); });
      ul.appendChild(li);
    }
  }

  function button(label, onClick, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.addEventListener('click', onClick);
    return b;
  }
  function field(label, input) {
    const d = document.createElement('label');
    d.className = 'field';
    const s = document.createElement('span');
    s.textContent = label;
    d.append(s, input);
    return d;
  }

  function renderEditor() {
    const box = $('editor');
    box.replaceChildren();
    const p = person(selected);
    if (!p) {
      box.textContent = '人物を選択してください。';
      return;
    }
    const inf = model.info.get(p.id) || {};
    const h = document.createElement('h2');
    h.textContent = '選択中の人物';
    const term = document.createElement('div');
    term.className = 'term';
    term.textContent = inf.term || '(本人との親族関係なし)';
    if (inf.degree !== null && inf.degree !== undefined && inf.kind !== 'self' && inf.kind !== 'spouse') {
      const sm = document.createElement('small');
      sm.textContent = `${inf.degree}親等${inf.kind === 'inlaw' ? '(姻族)' : ''}`;
      term.appendChild(sm);
    }
    box.append(h, term);

    const name = document.createElement('input');
    name.type = 'text'; name.value = p.name; name.placeholder = '例: 山田 太郎';
    name.addEventListener('change', () => { p.name = name.value.trim(); commit(); });
    box.appendChild(field('名前', name));

    const sex = document.createElement('select');
    sex.innerHTML = '<option value="M">男</option><option value="F">女</option>';
    sex.value = p.sex;
    sex.addEventListener('change', () => { p.sex = sex.value; commit(); });
    box.appendChild(field('性別', sex));

    const birth = document.createElement('input');
    birth.type = 'text'; birth.value = p.birth; birth.placeholder = '例: 1950 または 1950-04-01';
    birth.addEventListener('change', () => { p.birth = birth.value.trim(); commit(); });
    box.appendChild(field('生年月日', birth));

    const dead = document.createElement('input');
    dead.type = 'checkbox'; dead.checked = p.dead;
    dead.addEventListener('change', () => { p.dead = dead.checked; commit(); });
    box.appendChild(field('故人', dead));

    const acts = document.createElement('div');
    acts.className = 'actions';
    const sec = t => { const e = document.createElement('h3'); e.textContent = t; acts.appendChild(e); };

    sec('家族を追加');
    const pu = parentUnion(p.id);
    const addParentsBtn = button(pu ? 'もう 1 人の親を追加' : '親を追加', () => commit(ops.addParents(p.id)));
    if (pu && pu.partners.length >= 2) addParentsBtn.disabled = true;
    acts.appendChild(addParentsBtn);
    acts.appendChild(button('配偶者を追加', () => commit(ops.addSpouse(p.id))));

    const myUnions = unionsOf(p.id);
    const withSpouse = myUnions.filter(u => u.partners.length > 1);
    if (withSpouse.length <= 1) {
      const uid = withSpouse[0] ? withSpouse[0].id : null;
      acts.appendChild(button('息子を追加', () => commit(ops.addChild(p.id, uid, 'M'))));
      acts.appendChild(button('娘を追加', () => commit(ops.addChild(p.id, uid, 'F'))));
    } else {
      for (const u of withSpouse) {
        const sp = person(u.partners.find(x => x !== p.id));
        const spName = sp.name || (model.info.get(sp.id) || {}).term || '配偶者';
        acts.appendChild(button(`${spName}との息子を追加`, () => commit(ops.addChild(p.id, u.id, 'M'))));
        acts.appendChild(button(`${spName}との娘を追加`, () => commit(ops.addChild(p.id, u.id, 'F'))));
      }
    }
    if (pu) {
      for (const [label, sx, older] of [['兄', 'M', true], ['姉', 'F', true], ['弟', 'M', false], ['妹', 'F', false]]) {
        acts.appendChild(button(`${label}を追加`, () => commit(ops.addSibling(p.id, sx, older))));
      }
    }

    sec('順序と設定');
    if (pu && pu.children.length > 1) {
      const i = pu.children.indexOf(p.id);
      const older = button('年長側へ移動', () => { ops.move(p.id, -1); commit(); });
      const younger = button('年少側へ移動', () => { ops.move(p.id, 1); commit(); });
      older.disabled = i === 0;
      younger.disabled = i === pu.children.length - 1;
      acts.append(older, younger);
    }
    const selfBtn = button('本人に設定', () => { data.selfId = p.id; commit(); });
    selfBtn.disabled = data.selfId === p.id;
    acts.appendChild(selfBtn);
    const del = button('削除', async () => {
      if (data.persons.length <= 1) return;
      if (!await ask(`「${p.name || inf.term || 'この人物'}」を削除しますか?`)) return;
      ops.remove(p.id);
      commit(data.selfId);
    }, 'danger');
    del.disabled = data.persons.length <= 1;
    acts.appendChild(del);
    box.appendChild(acts);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = '兄弟姉妹は年長順に登録します。生年月日を入力すると、いとこなど親の異なる人物の年長・年少も判定します。';
    box.appendChild(hint);
  }

  // ---------- ファイル ----------
  // 確認ダイアログ。OK なら true、キャンセルなら false を返す
  function ask(text) {
    const dlg = $('ask');
    $('ask-text').textContent = text;
    return new Promise(resolve => {
      const done = v => { dlg.close(); $('ask-yes').onclick = $('ask-no').onclick = dlg.oncancel = null; resolve(v); };
      $('ask-yes').onclick = () => done(true);
      $('ask-no').onclick = () => done(false);
      dlg.oncancel = ev => { ev.preventDefault(); done(false); };
      dlg.showModal();
      $('ask-no').focus();
    });
  }
  function stamp() {
    const d = new Date(), z = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
  }
  function message(text, isError) {
    const m = $('message');
    m.textContent = text;
    m.className = 'message' + (isError ? ' error' : '');
    m.hidden = !text;
    clearTimeout(message.t);
    if (text) message.t = setTimeout(() => { m.hidden = true; }, 6000);
  }

  $('btn-xlsx').addEventListener('click', async () => {
    try {
      const buf = Xlsx.buildXlsx(data, FamilyLayout.layout(data, data.settings));
      if (await FileSave.save(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `家系図_${stamp()}.xlsx`)) message('Excel ファイルを書き出しました。');
    } catch (e) { message('書き出しに失敗しました: ' + e.message, true); }
  });
  $('btn-save').addEventListener('click', async () => {
    try {
      if (await FileSave.save(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `家系図_${stamp()}.json`)) message('データを保存しました。');
    } catch (e) { message('保存に失敗しました: ' + e.message, true); }
  });
  $('file-open').addEventListener('change', async ev => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      const d = /\.xlsx$/i.test(f.name)
        ? await Xlsx.readXlsxData(await f.arrayBuffer())
        : JSON.parse(await f.text());
      if (!d || !Array.isArray(d.persons)) throw new Error('家系図のデータではありません');
      data = normalize(d);
      commit(data.selfId);
      scrollToSelf();
      message(`「${f.name}」を開きました。`);
    } catch (e) {
      message('ファイルを開けませんでした: ' + e.message, true);
    }
  });
  $('btn-new').addEventListener('click', async () => {
    if (!await ask('編集中の家系図を破棄して、新規作成しますか?')) return;
    data = blank();
    commit(data.selfId);
    scrollToSelf();
  });
  $('btn-sample').addEventListener('click', async () => {
    if (data.persons.length > 1 && !await ask('編集中の家系図を破棄して、サンプルを開きますか?')) return;
    data = normalize(FamilySample.sample());
    commit(data.selfId);
    scrollToSelf();
  });
  $('opt-label').addEventListener('change', e => { data.settings.label = e.target.value; commit(); });
  $('opt-side').addEventListener('change', e => {
    data.settings.side = e.target.value;
    if (FamilyLayout.hiddenBySide(data, data.settings.side).has(selected)) selected = data.selfId;
    commit();
    scrollToSelf();
  });
  $('opt-oldest-right').addEventListener('change', e => { data.settings.oldestRight = e.target.checked; commit(); });
  $('opt-zoom').addEventListener('input', renderCanvas);

  render();
  scrollToSelf();
})();
