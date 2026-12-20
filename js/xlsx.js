// .xlsx の書き出しと読み込み(外部ライブラリなし)
// 書き出し: 家系図(名前)・続柄・一覧と、編集用データの隠しシート
(function (root) {
  'use strict';

  // ---------- zip ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  const enc = new TextEncoder();

  // files: [{name, data: string|Uint8Array}] → Uint8Array(無圧縮の zip)
  function zip(files) {
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // ファイル名は UTF-8
      lh.setUint16(8, 0, true);
      lh.setUint16(10, 0, true);
      lh.setUint16(12, 0x21, true); // 1980-01-01
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, 0, true);
      ch.setUint16(14, 0x21, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
    let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  // zip を読む。Excel などで再保存された圧縮形式にも対応する
  async function unzip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('zip 形式ではありません');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const files = new Map();
    for (let i = 0; i < count; i++) {
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lo = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
      const raw = u8.subarray(start, start + csize);
      files.set(name, { method, raw });
      p += 46 + nlen + elen + clen;
    }
    async function read(name) {
      const f = files.get(name);
      if (!f) return null;
      let data = f.raw;
      if (f.method === 8) {
        const stream = new Blob([f.raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        data = new Uint8Array(await new Response(stream).arrayBuffer());
      } else if (f.method !== 0) throw new Error('対応していない圧縮方式です: ' + f.method);
      return dec.decode(data);
    }
    return { names: [...files.keys()], read };
  }

  // ---------- xlsx 書き出し ----------
  const xmlEsc = s => String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function colName(c) { // 0 始まり → A, B, ...
    let s = '';
    c += 1;
    while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
    return s;
  }
  const ref = (r, c) => colName(c) + (r + 1);

  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

  // 書式の組み合わせを集めて styles.xml を作る
  function StyleBook() {
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    const fillIdx = new Map();
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    const borderIdx = new Map([['////', 0]]);
    const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    const xfIdx = new Map([['0|0|0|', 0]]);
    // 0: 本文、1: 枠の文字、2: 一覧の見出し、3: 夫婦の線に添える文字。4 以降は、長い文字を枠に収めるために小さくした枠の文字
    const fontXml = (bold, sz, name) => `<font>${bold ? '<b/>' : ''}<sz val="${sz}"/><name val="${name}"/><family val="3"/><charset val="128"/></font>`;
    const fonts = [fontXml(false, 10, '游ゴシック'), fontXml(true, BOX_FONT, 'Meiryo'), fontXml(true, 10, '游ゴシック'), fontXml(true, 9, 'Meiryo')];
    function boxFont(size) {
      const f = fontXml(true, size, 'Meiryo');
      if (!fonts.includes(f)) fonts.push(f);
      return fonts.indexOf(f);
    }
    function fill(rgb) {
      if (!rgb) return 0;
      if (!fillIdx.has(rgb)) {
        fillIdx.set(rgb, fills.length);
        fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`);
      }
      return fillIdx.get(rgb);
    }
    function border(b) {
      const k = [b.left, b.right, b.top, b.bottom].map(x => x || '').join('/');
      if (!borderIdx.has(k)) {
        borderIdx.set(k, borders.length);
        const side = (tag, st) => st ? `<${tag} style="${st}"><color rgb="FF000000"/></${tag}>` : `<${tag}/>`;
        borders.push(`<border>${side('left', b.left)}${side('right', b.right)}${side('top', b.top)}${side('bottom', b.bottom)}<diagonal/></border>`);
      }
      return borderIdx.get(k);
    }
    // align: '' | 'vbox'(縦書き・枠用) | 'header'
    function xf(st) {
      const fi = fill(st.fill), bi = border(st.border || {}), font = st.font || 0, al = st.align || '';
      const k = `${fi}|${bi}|${font}|${al}`;
      if (!xfIdx.has(k)) {
        xfIdx.set(k, xfs.length);
        let inner = '';
        if (al === 'vbox') inner = '<alignment horizontal="center" vertical="top" textRotation="255"/>';
        if (al === 'vlegend') inner = '<alignment horizontal="center" vertical="center" textRotation="255"/>';
        if (al === 'center') inner = '<alignment horizontal="center" vertical="center" shrinkToFit="1"/>';
        xfs.push(`<xf numFmtId="0" fontId="${font}" fillId="${fi}" borderId="${bi}" xfId="0"` +
          (fi ? ' applyFill="1"' : '') + (bi ? ' applyBorder="1"' : '') + (font ? ' applyFont="1"' : '') +
          (inner ? ` applyAlignment="1">${inner}</xf>` : '/>'));
      }
      return xfIdx.get(k);
    }
    function xml() {
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${NS}">` +
        `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
        `<fills count="${fills.length}">${fills.join('')}</fills>` +
        `<borders count="${borders.length}">${borders.join('')}</borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
        `</styleSheet>`;
    }
    return { xf, xml, boxFont };
  }

  function sheetXml(cells, opts) {
    // cells: Map "r,c" → {s, text}
    const rows = new Map();
    for (const [k, v] of cells) {
      const [r, c] = k.split(',').map(Number);
      if (!rows.has(r)) rows.set(r, []);
      rows.get(r).push([c, v]);
    }
    const rowXml = [...rows.keys()].sort((a, b) => a - b).map(r => {
      const cs = rows.get(r).sort((a, b) => a[0] - b[0]).map(([c, v]) => {
        const s = v.s ? ` s="${v.s}"` : '';
        if (v.text === undefined || v.text === null || v.text === '') return `<c r="${ref(r, c)}"${s}/>`;
        if (typeof v.text === 'number') return `<c r="${ref(r, c)}"${s}><v>${v.text}</v></c>`;
        return `<c r="${ref(r, c)}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v.text)}</t></is></c>`;
      }).join('');
      const ht = opts.rowHeight ? ` ht="${opts.rowHeight}" customHeight="1"` : '';
      return `<row r="${r + 1}"${ht}>${cs}</row>`;
    }).join('');
    const cols = opts.cols ? `<cols>${opts.cols}</cols>` : '';
    const merges = opts.merges && opts.merges.length
      ? `<mergeCells count="${opts.merges.length}">${opts.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const page = opts.landscape
      ? '<pageMargins left="0.25" right="0.25" top="0.25" bottom="0.25" header="0" footer="0"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
      : '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
      (opts.landscape ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '') +
      `<sheetViews><sheetView workbookViewId="0"${opts.tabSelected ? ' tabSelected="1"' : ''}/></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="${opts.rowHeight || 15}"${opts.rowHeight ? ' customHeight="1"' : ''}/>` +
      cols + `<sheetData>${rowXml}</sheetData>` + merges + page + `</worksheet>`;
  }

  // 線の種類: 枠は中太、故人の枠は点線、親子の線は太線、夫婦の線は二重線
  const BOX_LINE = 'medium', DEAD_LINE = 'dotted', LINE = 'thick', COUPLE_LINE = 'double';
  // 離婚・離縁は破線、婚姻していない相手とは一重線、養子への線は二重線
  const STYLE = { divorced: 'mediumDashed', single: 'thin', adopt: 'double', ended: 'mediumDashed' };
  const ROW_HEIGHT = 20.25;
  // 枠の文字の大きさ(pt)。縦書きの 1 文字には、文字の大きさの約 1.5 倍の高さが要る。余裕を見て 1.6 倍で計算する
  const BOX_FONT = 14;
  const fontSizeFor = (text, rows) => Math.max(4, Math.min(BOX_FONT, Math.floor(rows * ROW_HEIGHT / ([...text].length * 1.6) * 2) / 2));

  // model: FamilyLayout.layout の結果
  function treeSheet(model, sb, tabSelected) {
    const cells = new Map();
    const get = (r, c) => {
      const k = r + ',' + c;
      if (!cells.has(k)) cells.set(k, { border: {} });
      return cells.get(k);
    };
    const merges = [];
    for (const b of model.boxes) {
      const st = b.dotted ? DEAD_LINE : BOX_LINE;
      for (let r = b.row; r < b.row + b.h; r++) {
        for (let c = b.col; c < b.col + b.w; c++) {
          const cell = get(r, c);
          cell.fill = b.fill;
          cell.font = 1;
          cell.align = b.legend ? 'vlegend' : 'vbox';
          if (c === b.col) cell.border.left = st;
          if (c === b.col + b.w - 1) cell.border.right = st;
          if (r === b.row) cell.border.top = st;
          if (r === b.row + b.h - 1) cell.border.bottom = st;
        }
      }
      for (const part of b.parts) {
        const c0 = b.col + part.dc, r0 = b.row + (part.dr || 0), h = part.h || b.h;
        get(r0, c0).text = part.text;
        if (part.text && !b.legend && !part.mark) get(r0, c0).font = sb.boxFont(fontSizeFor(part.text, h));
        merges.push(`${ref(r0, c0)}:${ref(r0 + h - 1, c0 + part.w - 1)}`);
        if (part.mark) for (let c = c0; c < c0 + part.w; c++) Object.assign(get(r0, c), { font: 3, align: 'center' });
      }
    }
    for (const k of model.H) { const [r, c] = k.split(',').map(Number); get(r, c).border.bottom = LINE; }
    for (const k of model.V) { const [r, c] = k.split(',').map(Number); get(r, c).border.left = STYLE[model.styleV.get(k)] || LINE; }
    for (const k of model.D) { const [r, c] = k.split(',').map(Number); get(r, c).border.bottom = STYLE[model.styleD.get(k)] || COUPLE_LINE; }
    for (const l of [...model.labels, ...model.captions]) {
      for (let c = l.col; c < l.col + l.w; c++) Object.assign(get(l.row, c), { font: 3, align: 'center' });
      get(l.row, l.col).text = l.text;
      if (l.w > 1) merges.push(`${ref(l.row, l.col)}:${ref(l.row, l.col + l.w - 1)}`);
    }
    model.notes.forEach((text, i) => { get(1 + i, 8).text = text; });
    const out = new Map();
    for (const [k, v] of cells) out.set(k, { s: sb.xf(v), text: v.text });
    return sheetXml(out, {
      merges, landscape: true, rowHeight: ROW_HEIGHT, tabSelected,
      cols: `<col min="1" max="${model.cols}" width="3.43" customWidth="1"/>`,
    });
  }

  function listSheet(data, info, sb) {
    const K = root.Kinship || require('./kinship.js');
    const ix = K.buildIndex(data);
    const head = ['名前', '性別', '生年月日', '続柄', '親等', '故人', '父', '母', '養父母', '配偶者・相手', '家名・備考'];
    const hs = sb.xf({ font: 2, fill: 'D9D9D9', border: { bottom: 'thin' } });
    const cells = new Map();
    head.forEach((h, c) => cells.set('0,' + c, { s: hs, text: h }));
    const nameOf = id => { const p = ix.byId.get(id); return p ? (p.name || (info.get(id) || {}).term || '') : ''; };
    data.persons.forEach((p, i) => {
      const inf = info.get(p.id) || {};
      const unions = ix.parentUnions.get(p.id) || [];
      const parents = unions.filter(u => !K.linkOf(u, p.id)).flatMap(u => u.partners).map(id => ix.byId.get(id));
      const father = parents.find(x => x.sex !== 'F');
      const mother = parents.find(x => x !== father);
      const adoptive = unions.filter(u => K.linkOf(u, p.id)).map(u => {
        const l = K.linkOf(u, p.id);
        return u.partners.filter(id => !parents.some(x => x.id === id)).map(nameOf).join('・') + (l.ended ? '(離縁)' : l.kind === 'special' ? '(特別養子)' : '');
      });
      const spouses = (ix.unionsOf.get(p.id) || []).flatMap(u => u.partners.filter(x => x !== p.id)
        .map(x => nameOf(x) + (K.statusOf(u) === 'marriage' ? '' : `(${K.STATUS[K.statusOf(u)]})`)));
      const row = [p.name || '', p.sex === 'F' ? '女' : '男', p.birth || '', inf.term || '',
        inf.degree === null || inf.degree === undefined ? '' : inf.degree, p.dead ? '故人' : '',
        father ? nameOf(father.id) : '', mother ? nameOf(mother.id) : '', adoptive.join('、'), spouses.join('、'), p.note || ''];
      row.forEach((v, c) => cells.set(`${i + 1},${c}`, { s: 0, text: v }));
    });
    return sheetXml(cells, { cols: '<col min="1" max="11" width="14" customWidth="1"/>' });
  }

  const DATA_MARK = 'kakeizu-data-v1';
  function dataSheet(data) {
    const json = JSON.stringify(data);
    const cells = new Map([['0,0', { s: 0, text: DATA_MARK }]]);
    for (let i = 0, r = 1; i < json.length; r++) {
      let end = i + 30000;
      if (/[\uD800-\uDBFF]/.test(json.charAt(end - 1))) end--; // 2 単位で表す文字(𠮷 など)の途中で分けない
      cells.set(r + ',0', { s: 0, text: json.slice(i, end) });
      i = end;
    }
    return sheetXml(cells, {});
  }

  // opts: FamilyLayout.layout の設定。名前の図と続柄の図は別のシートにする(label は使わない)
  function buildXlsx(data, opts) {
    const { layout } = root.FamilyLayout || require('./layout.js');
    const sb = StyleBook();
    const model = label => layout(data, Object.assign({}, opts, { label }));
    const term = model('term');
    // 名前を 1 人も入力していない場合、名前の図は続柄の図と同じになるため省く
    const named = data.persons.some(p => (p.name || '').trim());
    const sheets = [
      ...(named ? [{ name: '家系図', xml: treeSheet(model('name'), sb, true) }] : []),
      { name: '続柄', xml: treeSheet(term, sb, !named) },
      { name: '一覧', xml: listSheet(data, term.info, sb) },
      { name: '_data', xml: dataSheet(data), hidden: true },
    ];
    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '</Types>' },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${NS}" xmlns:r="${NS_R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
          sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
      { name: 'xl/styles.xml', data: sb.xml() },
    ];
    return zip(files);
  }

  // ---------- 読み込み(このツールで書き出したファイル) ----------
  async function readXlsxData(buf) {
    const z = await unzip(buf);
    const parse = s => new DOMParser().parseFromString(s, 'application/xml');
    const wb = parse(await z.read('xl/workbook.xml'));
    const sheet = [...wb.getElementsByTagNameNS(NS, 'sheet')].find(s => s.getAttribute('name') === '_data');
    if (!sheet) throw new Error('編集用データがありません。このツールで書き出した Excel ファイルを選択してください');
    const rid = sheet.getAttributeNS(NS_R, 'id') || sheet.getAttribute('r:id');
    const rels = parse(await z.read('xl/_rels/workbook.xml.rels'));
    const rel = [...rels.getElementsByTagName('Relationship')].find(r => r.getAttribute('Id') === rid);
    let target = rel.getAttribute('Target');
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const shared = [];
    const ssText = await z.read('xl/sharedStrings.xml');
    if (ssText) {
      for (const si of parse(ssText).getElementsByTagNameNS(NS, 'si')) {
        shared.push([...si.getElementsByTagNameNS(NS, 't')].map(t => t.textContent).join(''));
      }
    }
    const ws = parse(await z.read(target));
    const values = [];
    for (const c of ws.getElementsByTagNameNS(NS, 'c')) {
      const r = c.getAttribute('r');
      const m = /^A(\d+)$/.exec(r);
      if (!m) continue;
      const t = c.getAttribute('t');
      let v = '';
      if (t === 'inlineStr') v = [...c.getElementsByTagNameNS(NS, 't')].map(x => x.textContent).join('');
      else {
        const ve = c.getElementsByTagNameNS(NS, 'v')[0];
        v = ve ? ve.textContent : '';
        if (t === 's') v = shared[Number(v)] || '';
      }
      values[Number(m[1]) - 1] = v;
    }
    if (values[0] !== DATA_MARK) throw new Error('編集用データを読み込めませんでした');
    return JSON.parse(values.slice(1).join(''));
  }

  const api = { buildXlsx, readXlsxData, zip, unzip, crc32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Xlsx = api;
})(this);
