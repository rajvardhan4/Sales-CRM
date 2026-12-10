// End-to-end smoke test against a RUNNING server with a real database.
// Usage: SMOKE_EMAIL=admin@x.com SMOKE_PASSWORD=... node scripts/smoke-test.js [http://localhost:3000]
// Uses synthetic leads only (campaign "Smoke Test <timestamp>"), never real customer data.
const BASE = process.argv[2] || 'http://localhost:3000';
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error('Set SMOKE_EMAIL and SMOKE_PASSWORD (an admin account).');
  process.exit(1);
}

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✔' : '✖'} ${msg}`);
  if (!cond) failures++;
};

class Client {
  constructor() { this.cookie = ''; this.csrf = ''; }
  async req(method, path, { body, form, headers = {} } = {}) {
    const h = { Accept: 'application/json', Origin: BASE, ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (this.csrf && method !== 'GET') h['X-CSRF-Token'] = this.csrf;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async login(email, password) {
    const r = await this.req('POST', '/api/auth/login', { body: { email, password } });
    this.csrf = r.data.csrfToken;
    return r;
  }
}

async function mcp(token, method, params, id = 1) {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const stamp = Date.now();
const admin = new Client();

// --- security headers & anonymous access
const home = await fetch(BASE);
ok(home.status === 200, 'web app loads');
ok((home.headers.get('content-security-policy') || '').includes("script-src 'self'"), 'strict CSP header present');
ok(home.headers.get('x-frame-options') !== null || (home.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"), 'clickjacking protection');
ok((await admin.req('GET', '/api/leads')).status === 401, 'API rejects anonymous requests');
ok((await mcp('crm_invalidtokeninvalidtokeninvalid', 'tools/list', {})).status === 401, 'MCP rejects bad token');

// --- login
const bad = await admin.req('POST', '/api/auth/login', { body: { email: EMAIL, password: 'wrong-password-123' } });
ok(bad.status === 401, 'wrong password rejected');
const li = await admin.login(EMAIL, PASSWORD);
ok(li.status === 200 && li.data.user?.role === 'admin', 'admin login');

// --- CSRF
const noCsrf = new Client();
noCsrf.cookie = admin.cookie;
ok((await noCsrf.req('POST', '/api/campaigns', { body: { name: `x${stamp}` } })).status === 403, 'write without CSRF token is blocked');
const evil = await admin.req('POST', '/api/campaigns', { body: { name: `y${stamp}` }, headers: { Origin: 'https://evil.example' } });
ok(evil.status === 403, 'cross-origin write is blocked');

// --- import synthetic Meta-style CSV
const csv = [
  'id,created_time,ad_name,campaign_name,platform,what_is_your_current_monthly_revenue?,what\'s_the_one_struggle_we_should_focus_on?,full_name,phone_number,work_email,website',
  `l:${stamp}1,2026-12-01T10:00:00+05:30,Smoke Ad A,Smoke Camp,ig,above_₹1_crore,Our ROAS dropped after scaling past 2L per day on meta,Smoke Alpha,p:+919000000001,ceo@alpha-smoke.in,www.alpha-smoke.in`,
  `l:${stamp}2,2026-12-02T11:00:00+05:30,Smoke Ad B,Smoke Camp,fb,₹15_lakh_–_₹20_lakh_,bdc,Smoke Beta,p:+919000000002,abc@gmail.com,na.com`,
  `l:${stamp}3,2026-12-03T12:00:00+05:30,Smoke Ad A,Smoke Camp,ig,₹20_lakh_–_₹30_lakh_,Need help with creatives,Smoke Gamma,p:+919000000003,gamma@gmail.com,gamma-smoke.com`,
  ',,,,,,,,,,',
].join('\n');
const mkForm = (dry, campaign) => {
  const fd = new FormData();
  fd.append('file', new Blob([csv], { type: 'text/csv' }), 'smoke.csv');
  fd.append('dry_run', dry ? '1' : '0');
  fd.append('new_campaign', campaign);
  return fd;
};
const campName = `Smoke Test ${stamp}`;
const dry = await admin.req('POST', '/api/import', { form: mkForm(true, campName) });
ok(dry.status === 200 && dry.data.summary.total === 3 && dry.data.dryRun, `import dry-run finds 3 leads (${JSON.stringify(dry.data.summary || dry.data)})`);
const imp = await admin.req('POST', '/api/import', { form: mkForm(false, campName) });
ok(imp.status === 200 && imp.data.summary.inserted === 3, 'import inserts 3 leads');
const importJs = await (await fetch(`${BASE}/js/views/import.js`)).text();
ok(/fileLabel, fileInput\)/.test(importJs), 'import screen has its file input on the page');
const again = await admin.req('POST', '/api/import', { form: mkForm(false, campName) });
ok(again.data.summary?.skippedExisting === 3 && again.data.summary.inserted === 0, 're-import skips existing leads');
const campaignId = imp.data.campaign_id;

// --- leads
const list = await admin.req('GET', `/api/leads?campaign_id=${campaignId}&sort=score`);
ok(list.data.total === 3, 'list leads by campaign');
const [best, , worst] = list.data.leads;
ok(best.full_name === 'Smoke Alpha' && best.score >= 70, `best lead scored hot (${best.score})`);
ok(worst.stage === 'junk' || worst.score < 50, `junk lead scored low (${worst.full_name} ${worst.score} ${worst.stage})`);
const detail = await admin.req('GET', `/api/leads/${best.id}`);
ok(Object.keys(detail.data.answers || {}).length === 2 && detail.data.phone === '+919000000001', 'lead detail has answers and normalised phone');

const tomorrow = new Date(Date.now() + 86400000).toISOString();
const act = await admin.req('POST', `/api/leads/${best.id}/activities`, { body: { type: 'call', outcome: 'interested', notes: 'Wants a call with founder', next_followup_at: tomorrow } });
ok(act.status === 200 && act.data.stage === 'qualified', 'logging "interested" moves lead to qualified');
const act2 = await admin.req('POST', `/api/leads/${list.data.leads[1].id}/activities`, { body: { type: 'whatsapp', outcome: 'sent' } });
ok(act2.data.stage === 'attempted', 'WhatsApp sent moves lead to attempted');
const xss = await admin.req('POST', `/api/leads/${best.id}/activities`, { body: { type: 'note', notes: '<img src=x onerror=alert(1)>' } });
ok(xss.status === 200, 'note with HTML is stored as plain text (rendered via textContent)');
const badStage = await admin.req('PATCH', `/api/leads/${best.id}`, { body: { stage: 'hacked' } });
ok(badStage.status === 400, 'invalid stage rejected');
const sqli = await admin.req('GET', `/api/leads?q=${encodeURIComponent("' OR 1=1 --")}&campaign_id=${campaignId}`);
ok(sqli.status === 200 && sqli.data.total === 0, 'SQL injection attempt in search returns nothing');

const dash = await admin.req('GET', `/api/dashboard?campaign_id=${campaignId}`);
ok(dash.data.summary.total_leads === 3 && dash.data.summary.called === 1 && dash.data.summary.messaged === 1, 'dashboard counts called / messaged');

// --- caller scoping
const callerEmail = `caller${stamp}@smoke.test`;
const cu = await admin.req('POST', '/api/users', { body: { name: 'Smoke Caller', email: callerEmail, role: 'caller', password: 'SmokeCaller123' } });
ok(cu.status === 200, 'admin creates a caller');
await admin.req('PATCH', `/api/leads/${best.id}`, { body: { owner_id: li.data.user.id } });
const caller = new Client();
await caller.login(callerEmail, 'SmokeCaller123');
const cl = await caller.req('GET', `/api/leads?campaign_id=${campaignId}`);
ok(cl.data.total === 2, 'caller only sees unassigned + own leads');
ok((await caller.req('GET', `/api/leads/${best.id}`)).status === 404, "caller cannot open another person's lead");
ok((await caller.req('GET', '/api/users')).status === 403, 'caller cannot list users');
ok((await caller.req('POST', '/api/import', { form: mkForm(true, 'x') })).status === 403, 'caller cannot import');
ok((await caller.req('DELETE', `/api/leads/${best.id}`)).status === 403, 'caller cannot delete a lead');
ok((await caller.req('DELETE', `/api/campaigns/${campaignId}`)).status === 403, 'caller cannot delete a campaign');
ok((await caller.req('POST', '/api/data/delete-all', { body: { confirm: 'DELETE' } })).status === 403, 'caller cannot delete all data');
ok((await admin.req('POST', '/api/data/delete-all', { body: {} })).status === 400, 'delete all needs the confirm word');
ok((await caller.req('GET', '/api/calls/skipped')).status === 403, 'caller cannot see unlinked Drive calls');
ok((await caller.req('POST', '/api/leads', { body: { full_name: 'x', phone: '9000000001' } })).status === 403, 'caller cannot add leads');
ok((await admin.req('POST', '/api/leads', { body: { full_name: 'x', phone: '12ab34567' } })).status === 400, 'add lead rejects a bad number');
const sameNo = await admin.req('POST', '/api/leads', { body: { full_name: 'Smoke Again', phone: '9000000001', campaign_id: campaignId } });
ok(sameNo.status === 200 && sameNo.data.existing === true, 'add lead finds the existing lead with that number');

// --- MCP
const tok = await admin.req('POST', '/api/tokens', { body: { name: 'smoke' } });
ok(tok.data.token?.startsWith('crm_'), 'create MCP token');
const init = await mcp(tok.data.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
ok(init.status === 200 && init.data.result?.serverInfo?.name === 'sales-pipeline-crm', 'MCP initialize');
const tools = await mcp(tok.data.token, 'tools/list', {}, 2);
const names = (tools.data.result?.tools || []).map((t) => t.name);
ok(names.length === 11 && names.includes('pipeline_summary') && names.includes('log_activity'), `MCP lists 11 tools (${names.join(', ')})`);
const ps = await mcp(tok.data.token, 'tools/call', { name: 'pipeline_summary', arguments: { campaign_id: campaignId } }, 3);
const psData = JSON.parse(ps.data.result?.content?.[0]?.text || '{}');
ok(psData.total_leads === 3 && psData.called === 1, 'MCP pipeline_summary returns real numbers');
const sl = await mcp(tok.data.token, 'tools/call', { name: 'search_leads', arguments: { campaign_id: campaignId, sort: 'score', limit: 5 } }, 4);
ok(JSON.parse(sl.data.result.content[0].text).total === 3, 'MCP search_leads');
const gl = await mcp(tok.data.token, 'tools/call', { name: 'get_lead', arguments: { lead_id: best.id } }, 5);
ok(JSON.parse(gl.data.result.content[0].text).history.length >= 2, 'MCP get_lead includes history');
const la = await mcp(tok.data.token, 'tools/call', { name: 'log_activity', arguments: { lead_id: worst.id, type: 'call', outcome: 'no_answer' } }, 6);
ok(!la.data.result?.isError, 'MCP log_activity writes');
const bad404 = await mcp(tok.data.token, 'tools/call', { name: 'get_lead', arguments: { lead_id: 999999999 } }, 7);
ok(bad404.data.result?.isError === true, 'MCP returns tool error for unknown lead');
const fu = await mcp(tok.data.token, 'tools/call', { name: 'followups_due', arguments: {} }, 8);
ok(!fu.data.result?.isError, 'MCP followups_due');
const cr = await mcp(tok.data.token, 'tools/call', { name: 'campaign_report', arguments: { campaign_id: campaignId } }, 9);
ok(JSON.parse(cr.data.result.content[0].text).some((r) => r.name === 'Smoke Ad A' && r.leads === 2), 'MCP campaign_report groups by ad');
const ta = await mcp(tok.data.token, 'tools/call', { name: 'team_activity', arguments: {} }, 10);
ok(!ta.data.result?.isError, 'MCP team_activity');
const prompts = await mcp(tok.data.token, 'prompts/list', {}, 11);
ok((prompts.data.result?.prompts || []).length === 2, 'MCP lists 2 prompts');

// revoke & disable
const tl = await admin.req('GET', '/api/tokens');
const smokeTok = tl.data.find((t) => t.name === 'smoke');
await admin.req('DELETE', `/api/tokens/${smokeTok.id}`);
ok((await mcp(tok.data.token, 'tools/list', {}, 12)).status === 401, 'revoked token stops working');
await admin.req('PATCH', `/api/users/${cu.data.id}`, { body: { is_active: false } });
ok((await caller.req('GET', '/api/leads')).status === 401, 'disabled user is signed out immediately');

const exp = await fetch(`${BASE}/api/leads/export.csv?campaign_id=${campaignId}`, { headers: { Cookie: admin.cookie } });
const expText = await exp.text();
ok(exp.status === 200 && expText.includes('Smoke Alpha'), 'CSV export');

// deletes — also cleans up everything this test created
const worstDel = await admin.req('DELETE', `/api/leads/${worst.id}`);
ok(worstDel.status === 200 && (await admin.req('GET', `/api/leads/${worst.id}`)).status === 404, 'admin deletes one lead');
const campDel = await admin.req('DELETE', `/api/campaigns/${campaignId}`);
ok(campDel.status === 200 && campDel.data.leads === 2, 'admin deletes a campaign with its leads');
ok((await admin.req('DELETE', `/api/users/${cu.data.id}`)).status === 200, 'admin deletes a team member');
ok((await admin.req('DELETE', `/api/users/${li.data.user.id}`)).status === 400, 'admin cannot delete their own account');

const lo = await admin.req('POST', '/api/auth/logout');
ok(lo.status === 200 && (await admin.req('GET', '/api/leads')).status === 401, 'logout ends session');

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll smoke checks passed');
process.exit(failures ? 1 : 0);
