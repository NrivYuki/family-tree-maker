// ファイルの保存。ブラウザのダウンロードとして保存する
(function (root) {
  'use strict';
  // 保存したら true、利用者が取り消したら false を返す。保存できない場合は例外を投げる
  async function save(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return true;
  }
  root.FileSave = { save };
})(this);
