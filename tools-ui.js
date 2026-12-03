// Shared by the tool dialogs of this group (XML Schema wizard, Export Image, Find and Replace Names, Reverse Engineer pages 2-5): a dialog built on first use, so index.html
// needs no markup for it, and a few styles. A page script loaded after app.js (it uses $ and esc from there).
function g4Dialog(id, title) {
  let d = document.getElementById(id);
  if (!d) {
    d = document.createElement('dialog'); d.id = id; d.className = 'wide g4'; d.innerHTML = '<h3></h3><div class="g4-body"></div><p class="chk-error" role="alert"></p><menu></menu>'; document.body.appendChild(d);
    if (!document.getElementById('g4-style')) {
      const s = document.createElement('style'); s.id = 'g4-style';
      s.textContent = 'dialog.g4 fieldset{margin:6px 0;border:1px solid #c9cdd6}dialog.g4 legend{font-weight:600;padding:0 4px}dialog.g4 .g4-body{max-height:68vh;overflow:auto}dialog.g4 label.chk{display:flex;gap:6px;align-items:center;margin:3px 0;font-weight:400}'
        + 'dialog.g4 .g4-row{display:flex;gap:14px;flex-wrap:wrap;align-items:center}dialog.g4 .g4-row label{display:flex;gap:6px;align-items:center;margin:3px 0}dialog.g4 .g4-two{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:start}'
        + 'dialog.g4 .g4-mid{display:flex;flex-direction:column;gap:6px;padding-top:20px}dialog.g4 select[multiple]{min-height:11em}dialog.g4 table{border-collapse:collapse;width:100%}dialog.g4 td,dialog.g4 th{border:1px solid #d5d9e0;padding:2px 6px;text-align:left}'
        + 'dialog.g4 textarea{width:100%;box-sizing:border-box;font-family:monospace}dialog.g4 .g4-res{max-height:30vh;overflow:auto;border:1px solid #d5d9e0}dialog.g4 menu{align-items:center}dialog.g4 .g4-grow{margin-right:auto}';
      document.head.appendChild(s);
    }
  }
  d.querySelector('h3').textContent = title; d.querySelector('p.chk-error').textContent = ''; return d;
}
