import { api, state } from '../api.js';
import { h, fmtNum, emptyState } from '../ui.js';
import { frame, section, list } from './frame.js';

const GROUPS = [['ad_name', 'Ad'], ['adset_name', 'Ad set'], ['source_campaign', 'Ad campaign'], ['platform', 'Platform'], ['campaign', 'CRM campaign']];
const RANGES = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['all', 'All time']];

function ymd(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export async function reportsView(q) {
  const f = frame({ title: 'Reports', subtitle: 'Which ads bring leads that convert, and who is calling', wide: true });
  const st = { group_by: q.group_by || 'ad_name', campaign_id: q.campaign_id || '', range: q.range || '7' };

  const groupSeg = h('div', { class: 'segmented' });
  const rangeSeg = h('div', { class: 'segmented' });
  const campSel = h('select', { class: 'input', 'aria-label': 'Campaign' },
    h('option', { value: '' }, 'All campaigns'), state.meta.campaigns.map((c) => h('option', { value: c.id }, c.name)));
  campSel.value = st.campaign_id;
  const out = h('div');

  function seg(el, items, key) {
    el.replaceChildren(...items.map(([k, label]) => h('button', { type: 'button', class: st[key] === k ? 'on' : '', onClick: () => { st[key] = k; seg(el, items, key); load(); } }, label)));
  }
  seg(groupSeg, GROUPS, 'group_by');
  seg(rangeSeg, RANGES, 'range');
  campSel.addEventListener('change', () => { st.campaign_id = campSel.value; load(); });

  f.content.append(h('div', { class: 'vstack mt8' }, campSel, groupSeg), out);

  async function load() {
    history.replaceState(null, '', `#/reports?${new URLSearchParams(Object.entries(st).filter(([, v]) => v))}`);
    const now = new Date();
    let from;
    if (st.range === 'today') from = ymd(now);
    else if (st.range !== 'all') from = ymd(new Date(now.getTime() - (Number(st.range) - 1) * 86400000));
    const r = await api('/reports', { query: { group_by: st.group_by, campaign_id: st.campaign_id, from, to: from ? ymd(now) : undefined } });

    const table = r.rows.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 't' },
        h('thead', {}, h('tr', {}, ['Name', 'Leads', 'Avg score', 'Hot', 'Contacted', 'Qualified', 'Meetings', 'Won', 'Junk'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, r.rows.map((x) => h('tr', {},
          h('td', { title: x.name }, x.name), h('td', {}, fmtNum(x.leads)), h('td', {}, String(x.avg_score)), h('td', {}, fmtNum(x.hot)),
          h('td', {}, `${fmtNum(x.contacted)} (${x.leads ? Math.round((x.contacted / x.leads) * 100) : 0}%)`),
          h('td', {}, fmtNum(x.qualified)), h('td', {}, fmtNum(x.meetings)), h('td', {}, fmtNum(x.won)), h('td', {}, fmtNum(x.junk)))))))
      : emptyState('chart', 'No data', 'Import leads to see reports.');

    const team = r.team.length
      ? list(...r.team.map((t) => h('div', { class: 'row' }, h('div', { class: 'row-body' },
        h('div', { class: 'row-title' }, t.name),
        h('div', { class: 'row-sub' }, `${t.calls} calls · ${t.messages} msgs · ${t.connects} connects · ${t.interested} interested · ${t.meetings} meetings`)),
      h('div', { class: 'row-detail num' }, fmtNum(t.leads_touched)))))
      : h('div', { class: 'card subhead secondary' }, 'No calls or messages logged in this period.');

    out.replaceChildren(
      section(`Lead quality by ${(GROUPS.find((g) => g[0] === st.group_by)?.[1] || '').toLowerCase()}`, table, { footer: 'Leads, quality and conversion for every source. Scroll sideways on phones.' }),
      section('Team activity', h('div', {}, rangeSeg, h('div', { class: 'mt12' }, team)), { footer: 'Number on the right = distinct leads touched.' }),
    );
  }
  await load();
  return f.el;
}
