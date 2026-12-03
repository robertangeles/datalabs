// Hide Relationship(s) (page only): exists only in a submodel. The question names the relationship and has two check boxes: Delete from Model (unticked) and
// Make Foreign Keys Native (grey until Delete from Model is ticked). Yes without them hides the line in THIS submodel only: the relationship stays in the model and the child's foreign key
// column stays drawn in the child. Show Hidden Relationships draws the line again. A page script loaded before shell.js: it shares M, curDg, commit, snap, validate ...
document.body.insertAdjacentHTML('beforeend', `<dialog id="hr"><h3>Hide Relationship</h3><p id="hr-q" class="rd-q"></p>
  <label class="chk"><input type="checkbox" id="hr-del"> Delete from Model</label><label class="chk"><input type="checkbox" id="hr-nat" disabled> Make Foreign Keys Native</label>
  <menu><button type="button" id="hr-yes">Yes</button><button type="button" id="hr-no">No</button></menu></dialog>`);
let hrId = null;
function hideRelationship(id) {
  const r = M.r.find(x => x.id === id); if (!r || !curDg) return;
  const pe = ent(M, r.p), ce = ent(M, r.c); hrId = id;
  $('hr-q').textContent = `Are you sure you want to hide the relationship , parent: ${pe ? pe.n : '?'} -> child: ${ce ? ce.n : '?'}, from the sub-model?`; // (the wording, with its odd space)
  $('hr-del').checked = false; $('hr-nat').checked = false; $('hr-nat').disabled = true; $('hr').showModal(); $('hr-no').focus();
}
$('hr-del').addEventListener('change', () => { $('hr-nat').disabled = !$('hr-del').checked; if (!$('hr-del').checked) $('hr-nat').checked = false; });
$('hr-no').addEventListener('click', () => $('hr').close());
$('hr-yes').addEventListener('click', () => {
  const r = M.r.find(x => x.id === hrId); $('hr').close(); if (!r) return;
  if ($('hr-del').checked) (($('hr-nat').checked && r.card !== 'N:M') ? detachRel : delRel)(M, r.id); // Delete from Model: the relationship is gone everywhere (Make Foreign Keys Native keeps the columns)
  else r.hid = [...new Set([...(r.hid || []), curDg])];
  if (sel === hrId) sel = null; commit(); panel(); draw();
});
$('hr').addEventListener('cancel', () => { hrId = null; });
