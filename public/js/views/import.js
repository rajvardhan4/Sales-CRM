import { api, state, loadMeta, isManager } from '../api.js';
import { h, icon, toast, fmtNum } from '../ui.js';
import { frame, section, list } from './frame.js';
import { navigate } from '../app.js';

export async function importView() {
  const f = frame({ title: 'Import Leads', back: { href: '#/settings', label: 'Settings' }, subtitle: 'Meta lead export, Google Sheet download or any CSV / Excel file' });
  if (!isManager()) {
    f.content.append(h('div', { class: 'card' }, 'Only managers and admins can import leads.'));
    return f.el;
  }
  await loadMeta();

  const fileInput = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv', class: 'sr-only', id: 'file' });
  const fileLabel = h('span', { class: 'row-detail' }, 'Choose…');
  const campSel = h('select', {}, h('option', { value: '__new' }, 'New campaign…'), state.meta.campaigns.map((c) => h('option', { value: c.id }, c.name)));
  if (state.meta.campaigns.length) campSel.value = String(state.meta.campaigns[0].id);
  const newName = h('input', { placeholder: 'e.g. D2C Growth Calls – Meta', maxlength: '160' });
  const newRow = h('div', { class: 'field-row' }, h('label', {}, 'Name'), newName);
  const result = h('div');
  const previewBtn = h('button', { class: 'btn tinted mt16', type: 'button' }, 'Check File');
  const importBtn = h('button', { class: 'btn mt8', type: 'button', disabled: true }, icon('upload'), 'Import');

  const syncNew = () => { newRow.hidden = campSel.value !== '__new'; importBtn.disabled = true; };
  syncNew();
  campSel.addEventListener('change', () => { syncNew(); if (fileInput.files[0]) send(true); });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileLabel.textContent = file?.name || 'Choose…';
    importBtn.disabled = true;
    result.replaceChildren();
    if (!file) return;
    if (!newName.value.trim()) newName.value = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 160);
    send(true); // check the file straight away, so only "Import" is left to press
  });

  async function send(dryRun) {
    const file = fileInput.files[0];
    if (!file) return toast('Choose a file first', 'error');
    if (file.size > 8 * 1024 * 1024) return toast('File is larger than 8 MB', 'error');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('dry_run', dryRun ? '1' : '0');
    if (campSel.value === '__new') {
      if (newName.value.trim().length < 2) return toast('Type a campaign name', 'error');
      fd.append('new_campaign', newName.value.trim());
    } else fd.append('campaign_id', campSel.value);
    previewBtn.disabled = true;
    importBtn.disabled = true;
    try {
      const r = await api('/import', { method: 'POST', form: fd });
      const s = r.summary;
      const rows = [
        ['Sheets read', r.sheets.join(', ')],
        ['Leads found', fmtNum(s.total)],
        [dryRun ? 'Will be added' : 'Added', fmtNum(dryRun ? s.total - s.skippedExisting : s.inserted)],
        ['Already in this campaign (skipped)', fmtNum(s.skippedExisting)],
        ['Same phone/email exists elsewhere', fmtNum(s.duplicates)],
        ['Hot on arrival', fmtNum(s.hot)],
        ['Looks like junk', fmtNum(s.junk)],
        ['Empty rows ignored', fmtNum(r.skippedEmptyRows)],
      ];
      const cols = r.columns.map((c) => `${c.name} → ${c.kind.startsWith('field:') ? c.kind.slice(6).replace(/_/g, ' ') : c.kind === 'meta' ? 'ad metadata' : 'form answer'}`);
      result.replaceChildren(
        section(dryRun ? 'Preview (nothing saved yet)' : 'Import complete', list(...rows.map(([k, v]) => h('div', { class: 'row' }, h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, k)), h('div', { class: 'row-detail wrap' }, v))))),
        section('Column mapping', h('div', { class: 'card footnote' }, cols.map((c) => h('div', {}, c))), { footer: 'Every column that is not a contact field is kept as a form answer, so new forms with new questions just work.' }),
      );
      if (dryRun) importBtn.disabled = false;
      else {
        toast(`${fmtNum(s.inserted)} leads imported`);
        await loadMeta();
        importBtn.replaceWith(h('a', { class: 'btn green mt8', href: '#/leads' }, 'View Leads'));
      }
    } catch (e) {
      toast(e.message, 'error');
      result.replaceChildren(h('div', { class: 'notice mt16' }, e.message));
    } finally {
      previewBtn.disabled = false;
    }
  }
  previewBtn.addEventListener('click', () => send(true));
  importBtn.addEventListener('click', () => send(false));

  f.content.append(
    section('File', list(h('label', { class: 'row', for: 'file' }, h('div', { class: 'row-icon bg-green' }, icon('tray')), h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, 'Spreadsheet')), fileLabel, fileInput)),
    { footer: 'Excel (.xlsx) with one or more tabs, or CSV. Max 8 MB. In Google Sheets use File → Download → Microsoft Excel to keep all tabs.' }),
    section('Campaign', list(h('div', { class: 'field-row' }, h('label', {}, 'Add to'), campSel), newRow),
      { footer: 'A campaign groups leads from one offer / lead form. Re-importing the same export is safe: leads already in the campaign are skipped.' }),
    previewBtn, importBtn, result,
    h('div', { class: 'notice blue mt24 footnote' }, 'Tip: after importing, open Leads → filter "Not contacted" and sort by score to start calling the best leads first.'),
  );
  return f.el;
}

export function goImport() {
  navigate('/import');
}
