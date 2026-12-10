import { api, state, isManager, loadMeta, stageLabel } from '../api.js';
import { h, icon, emptyState, openSheet, spinner, fmtNum, toast } from '../ui.js';
import { frame, list, section } from './frame.js';
import { leadRow, dueTitle } from './components.js';
import { navigate, replaceHash } from '../app.js';

const PAGE = 40;
const loaded = new Map(); // list address → how many rows were open, so "back" shows the same ones

export async function leadsView({ mode, q, back = false }) {
  const isToday = mode === 'today';
  const filters = {
    q: q.q || '',
    view: isToday ? (['untouched', 'hot'].includes(q.view) ? q.view : 'due') : q.view || '',
    stage: q.stage || '',
    campaign_id: q.campaign_id || '',
    owner: q.owner || '',
    score_label: q.score_label || '',
    sort: q.sort || '',
  };

  const filterBtn = h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Filters' }, icon('filter'));
  const exportBtn = isManager() && !isToday ? h('button', { class: 'nav-btn', type: 'button', 'aria-label': 'Export CSV' }, icon('download')) : null;
  const f = frame({
    title: isToday ? 'Today' : 'Leads',
    subtitle: isToday ? 'Follow-ups due, and leads not connected yet' : null,
    right: h('div', { class: 'hstack' }, exportBtn, isToday ? null : filterBtn),
    wide: true,
  });

  const searchInput = h('input', { type: 'search', placeholder: 'Name, phone, email, website', value: filters.q, 'aria-label': 'Search leads', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'search' });
  const countEl = h('div', { class: 'footnote secondary' });
  const listWrap = h('div', { class: 'mt12' });
  const more = h('button', { class: 'btn small gray load-more', type: 'button', hidden: true }, 'Load more');

  const quick = isToday
    ? [['due', 'Due now'], ['untouched', 'Never contacted'], ['hot', 'Hot']]
    : [['', 'All'], ['untouched', 'Not contacted'], ['followups', 'Follow-ups'], ['hot', 'Hot']];
  const pills = h('div', { class: 'pills' });
  function drawPills() {
    pills.replaceChildren(...quick.map(([k, label]) => h('button', { type: 'button', class: `pill ${filters.view === k ? 'on' : ''}`, onClick: () => {
      filters.view = k;
      drawPills();
      load(true);
    } }, label)));
    const active = [];
    if (filters.stage) active.push(stageLabel(filters.stage === 'open' ? 'Open' : filters.stage));
    if (filters.campaign_id) active.push(state.meta.campaigns.find((c) => String(c.id) === String(filters.campaign_id))?.name || 'Campaign');
    if (filters.owner) active.push(filters.owner === 'me' ? 'Mine' : filters.owner === 'unassigned' ? 'Unassigned' : state.meta.users.find((u) => String(u.id) === filters.owner)?.name || 'Owner');
    if (filters.score_label) active.push(filters.score_label);
    if (active.length) {
      pills.append(h('button', { type: 'button', class: 'pill on', onClick: () => {
        filters.stage = ''; filters.campaign_id = ''; filters.owner = ''; filters.score_label = '';
        drawPills();
        load(true);
      } }, `${active.join(' · ')}  ✕`));
    }
  }
  drawPills();

  f.content.append(
    h('div', { class: 'search' }, icon('search'), searchInput),
    h('div', { class: 'mt12' }, pills),
    h('div', { class: 'hstack between mt12' }, countEl),
    listWrap,
    more,
  );

  let offset = 0;
  let total = 0;
  let seq = 0;
  let rowsList = null;
  let group = null;
  let address = location.hash;

  async function load(reset, first = PAGE) {
    const my = ++seq;
    if (reset) {
      offset = 0;
      listWrap.classList.add('stale'); // keep the old rows, dimmed, until the new ones are here
      if (!listWrap.firstChild) listWrap.replaceChildren(spinner());
      const qs = new URLSearchParams(Object.entries(filters).filter(([k, v]) => v && !(isToday && k === 'view' && v === 'due')));
      address = `#/${isToday ? 'today' : 'leads'}${qs.toString() ? `?${qs}` : ''}`;
      replaceHash(address.slice(1));
    }
    try {
      const r = await api('/leads', { query: { ...filters, limit: reset ? first : PAGE, offset } });
      if (my !== seq) return;
      listWrap.classList.remove('stale');
      total = r.total;
      countEl.textContent = filters.view === 'due' && total
        ? `${fmtNum(r.due_total)} follow-up${r.due_total === 1 ? '' : 's'} due · ${fmtNum(total - r.due_total)} not connected`
        : `${fmtNum(total)} lead${total === 1 ? '' : 's'}`;
      if (reset) {
        if (!r.leads.length) {
          listWrap.replaceChildren(isToday && filters.view === 'due'
            ? emptyState('checkCircle', 'All caught up', 'No follow-ups due and nobody left to try again. Pick "Never contacted" to start fresh calls.')
            : emptyState('search', 'No leads', 'Try a different search or filter.'));
          more.hidden = true;
          return;
        }
        rowsList = list();
        group = null;
        listWrap.replaceChildren(rowsList);
      }
      for (const l of r.leads) {
        if (l.due_group && l.due_group !== group) { // "Due now" has two parts, each with its own title
          const part = list();
          const box = section(dueTitle(l.due_group, l.due_group === 'followup' ? r.due_total : total - r.due_total), part);
          if (group) listWrap.append(box);
          else listWrap.replaceChildren(box);
          group = l.due_group;
          rowsList = part;
        }
        rowsList.append(leadRow(l, { showFollowup: ['followups', 'due'].includes(filters.view) }));
      }
      offset += r.leads.length;
      loaded.set(address, offset);
      more.hidden = offset >= total;
    } catch (e) {
      listWrap.classList.remove('stale');
      if (my === seq) listWrap.replaceChildren(emptyState('xCircle', 'Could not load leads', e.message));
    }
  }

  let t;
  searchInput.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      filters.q = searchInput.value.trim();
      load(true);
    }, 300);
  });
  more.addEventListener('click', () => load(false));

  filterBtn.addEventListener('click', () => {
    const sel = (name, options, value) => h('select', { name }, options.map(([v, label]) => {
      const o = h('option', { value: v }, label);
      if (String(v) === String(value)) o.selected = true;
      return o;
    }));
    const stageSel = sel('stage', [['', 'Any'], ['open', 'Open (not closed)'], ...state.meta.stages.map((s) => [s.key, s.label])], filters.stage);
    const campSel = sel('campaign_id', [['', 'All campaigns'], ...state.meta.campaigns.map((c) => [c.id, c.name])], filters.campaign_id);
    const ownerSel = sel('owner', [['', 'Anyone'], ['me', 'Me'], ['unassigned', 'Unassigned'], ...(isManager() ? state.meta.users.map((u) => [String(u.id), u.name]) : [])], filters.owner);
    const lv = state.meta.scoreLevels;
    const scoreSel = sel('score_label', [['', 'Any'], ['hot', `Hot (${lv.hot}+)`], ['warm', `Warm (${lv.warm}–${lv.hot - 1})`], ['cold', `Cold (under ${lv.warm})`]], filters.score_label);
    const sortSel = sel('sort', [['', 'Newest first'], ['oldest', 'Oldest first'], ['score', 'Highest score'], ['followup', 'Follow-up time'], ['contacted', 'Recently contacted']], filters.sort);
    const row = (label, el) => h('div', { class: 'field-row' }, h('label', {}, label), el);
    openSheet({
      title: 'Filters',
      doneLabel: 'Apply',
      content: h('div', { class: 'list mt8' },
        row('Stage', stageSel), row('Campaign', campSel), row('Owner', ownerSel), row('Score', scoreSel), row('Sort', sortSel)),
      onDone: () => {
        filters.stage = stageSel.value;
        filters.campaign_id = campSel.value;
        filters.owner = ownerSel.value;
        filters.score_label = scoreSel.value;
        filters.sort = sortSel.value;
        drawPills();
        load(true);
      },
    });
  });

  exportBtn?.addEventListener('click', () => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
    const a = h('a', { href: `/api/leads/export.csv?${qs}`, download: '' });
    document.body.append(a);
    a.click();
    a.remove();
    toast('Exporting…');
  });

  if (!isToday && isManager()) {
    f.el.append(h('button', { class: 'fab', type: 'button', 'aria-label': 'Add lead', onClick: addLeadSheet }, icon('plus')));
  }

  await load(true, back ? Math.min(Math.max(loaded.get(location.hash) || 0, PAGE), 200) : PAGE);
  return f.el;
}

/** "+" on Leads: add one lead by hand, or go to the sheet import. */
function addLeadSheet() {
  const name = h('input', { id: 'al-name', placeholder: 'Customer name', maxlength: '200', autocomplete: 'off' });
  const phone = h('input', { id: 'al-phone', type: 'tel', placeholder: '98xxxxxxxx', maxlength: '30', autocomplete: 'off' });
  const camp = h('select', { id: 'al-camp' }, h('option', { value: '' }, 'Added by hand'), state.meta.campaigns.filter((c) => c.name !== 'Added by hand').map((c) => h('option', { value: c.id }, c.name)));
  const sheet = openSheet({
    title: 'Add Lead',
    doneLabel: 'Add',
    content: h('div', {},
      h('div', { class: 'list mt8' },
        h('div', { class: 'field-row' }, h('label', { for: 'al-name' }, 'Name'), name),
        h('div', { class: 'field-row' }, h('label', { for: 'al-phone' }, 'Number'), phone),
        h('div', { class: 'field-row' }, h('label', { for: 'al-camp' }, 'Campaign'), camp)),
      h('button', { class: 'btn tinted mt16', type: 'button', onClick: () => { sheet.close(); navigate('/import'); } }, icon('upload'), 'Import Excel / CSV Instead')),
    onDone: async () => {
      if (!name.value.trim()) { toast('Type the customer name', 'error'); return false; }
      if (phone.value.replace(/\D/g, '').length < 8) { toast('Type the full phone number', 'error'); return false; }
      try {
        const r = await api('/leads', { method: 'POST', body: { full_name: name.value.trim(), phone: phone.value.trim(), ...(camp.value ? { campaign_id: Number(camp.value) } : {}) } });
        toast(r.existing ? 'This number is already a lead' : 'Lead added');
        await loadMeta();
        navigate(`/lead/${r.id}`);
      } catch (e) { toast(e.message, 'error'); return false; }
    },
  });
}
