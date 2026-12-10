import { api, state, isManager } from '../api.js';
import { h, icon, fmtNum, emptyState } from '../ui.js';
import { frame, section, list } from './frame.js';
import { leadRow, dueTitle } from './components.js';

function greeting() {
  const hr = Number(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }));
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

function stat(label, value, color, iconName, href) {
  return h('a', { class: 'card stat', href },
    h('div', { class: 'stat-top' }, h('div', { class: `stat-icon ${color}` }, icon(iconName)), h('span', { class: 'chev-wrap tertiary' })),
    h('div', { class: 'stat-value' }, fmtNum(value)),
    h('div', { class: 'stat-label' }, label));
}

export async function homeView() {
  const first = (state.user.name || '').split(' ')[0];
  const f = frame({ title: 'Home', subtitle: `${greeting()}, ${first}`, wide: true,
    right: isManager() ? h('a', { class: 'nav-btn', href: '#/import', 'aria-label': 'Import leads' }, icon('plus')) : null });
  const d = await api('/dashboard');
  const s = d.summary;

  if (!s.total_leads) {
    f.content.append(emptyState('tray', 'No leads yet', isManager() ? 'Import your Meta lead export to get started.' : 'Your manager has not added leads yet.'));
    if (isManager()) f.content.append(h('div', { class: 'page' }, h('a', { class: 'btn', href: '#/import' }, icon('upload'), 'Import Leads')));
    return f.el;
  }

  f.content.append(h('div', { class: 'grid stats mt8' },
    stat('Due now', d.followupsTotal, 'bg-red', 'clock', '#/today'),
    stat('Not contacted', s.untouched, 'bg-orange', 'tray', '#/leads?view=untouched'),
    stat('Hot leads', s.hot_open, 'bg-pink', 'flame', '#/leads?view=hot'),
    stat('Total leads', s.total_leads, 'bg-blue', 'people', '#/leads'),
  ));

  // pipeline
  const totalStage = s.by_stage.reduce((a, b) => a + b.count, 0) || 1;
  const bar = h('div', { class: 'pipeline', role: 'img', 'aria-label': 'Pipeline by stage' });
  for (const st of s.by_stage) {
    if (!st.count) continue;
    const seg = h('span', { class: `dot-st-${st.stage}`, title: `${st.label}: ${st.count}` });
    seg.style.width = `${(st.count / totalStage) * 100}%`;
    bar.append(seg);
  }
  const pipelineCard = h('div', { class: 'card' },
    h('div', { class: 'hstack between' }, h('div', { class: 'headline' }, 'Pipeline'),
      h('div', { class: 'footnote secondary' }, `${fmtNum(s.called)} called · ${fmtNum(s.messaged)} messaged · ${s.conversion_rate_pct}% won`)),
    bar,
    h('div', { class: 'legend' }, s.by_stage.map((st) => h('a', { class: 'legend-item', href: `#/leads?stage=${st.stage}` },
      h('span', { class: `dot dot-st-${st.stage}` }), h('span', { class: 'secondary' }, st.label), h('span', { class: 'n' }, fmtNum(st.count))))));

  // leads per day
  const max = Math.max(1, ...d.perDay.map((x) => x.leads));
  const bars = h('div', { class: 'bars', role: 'img', 'aria-label': 'New leads per day, last 30 days' });
  for (const day of d.perDay) {
    const b = h('span', { class: day.leads ? '' : 'zero', title: `${day.date}: ${day.leads}` });
    b.style.height = `${Math.max(2, (day.leads / max) * 100)}%`;
    bars.append(b);
  }
  const last7 = d.perDay.slice(-7).reduce((a, b) => a + b.leads, 0);
  const trendCard = h('div', { class: 'card' },
    h('div', { class: 'hstack between' }, h('div', { class: 'headline' }, 'New leads'), h('div', { class: 'footnote secondary' }, `${last7} in last 7 days`)),
    bars,
    h('div', { class: 'bars-axis caption tertiary' }, h('span', {}, '30 days ago'), h('span', {}, 'Today')));

  f.content.append(h('div', { class: 'grid two mt16' }, pipelineCard, trendCard));

  const left = h('div');
  const right = h('div');

  const due = ['followup', 'not_connected'].map((g) => [g, d.followups.filter((l) => l.due_group === g)]).filter(([, rows]) => rows.length);
  const dueOf = { followup: d.dueTotal, not_connected: d.followupsTotal - d.dueTotal };
  const seeAll = d.followupsTotal > d.followups.length ? h('a', { href: '#/today' }, 'See all') : null;
  left.append(...due.map(([g, rows], i) => section(dueTitle(g, dueOf[g]), list(...rows.map((l) => leadRow(l, { showFollowup: true }))), { action: i ? null : seeAll })));
  if (!due.length) left.append(section('Due now', h('div', { class: 'card subhead secondary' }, 'Nothing due. Nice work! 🎉')));

  if (d.hot.length) {
    left.append(section('Hottest open leads', list(...d.hot.map((l) => leadRow(l))), { action: h('a', { href: '#/leads?view=hot' }, 'See all') }));
  }

  right.append(section(isManager() ? 'Team today' : 'My day', d.today.length
    ? list(...d.today.map((t) => h('div', { class: 'row' },
      h('div', { class: 'row-body' }, h('div', { class: 'row-title' }, t.name),
        h('div', { class: 'row-sub' }, `${t.calls} calls · ${t.messages} messages · ${t.connects} connects · ${t.meetings} meetings`)),
      h('div', { class: 'row-detail num' }, String(t.leads_touched)))))
    : h('div', { class: 'card subhead secondary' }, 'No calls or messages logged today yet.'),
  { footer: d.today.length ? 'Number on the right = leads touched today.' : null }));

  const topAds = d.ads.slice(0, 5);
  if (topAds.length) {
    const maxLeads = Math.max(...topAds.map((a) => a.leads), 1);
    right.append(section('Leads by ad', list(...topAds.map((a) => {
      const m = h('span');
      m.style.width = `${(a.leads / maxLeads) * 100}%`;
      return h('div', { class: 'row' }, h('div', { class: 'row-body' },
        h('div', { class: 'hstack between' }, h('div', { class: 'row-title grow' }, a.name), h('div', { class: 'secondary num' }, String(a.leads))),
        h('div', { class: 'row-sub' }, `Avg score ${a.avg_score} · ${a.hot} hot · ${a.qualified} qualified · ${a.won} won`),
        h('div', { class: 'meter' }, m)));
    })), { action: h('a', { href: '#/reports' }, 'Reports') }));
  }

  f.content.append(h('div', { class: 'grid two' }, left, right));
  return f.el;
}
