// Rule-based lead quality score (0-100) with human-readable reasons.
// Why rules and not only the form's revenue answer: in the first 188 leads, 81% picked the same
// revenue option ("₹15–20 lakh", probably the form default), so that field alone is unreliable.
// The score blends data-quality signals (real website, business email, meaningful answers) with
// engagement (what happened on calls). Claude, through the MCP tools, reads the free-text answers
// on top of this to explain or re-rank.

const PERSONAL_EMAIL = /@(gmail|yahoo|hotmail|outlook|live|icloud|rediffmail|ymail|aol|proton(mail)?)\./i;
const JUNK_SITE = /^(n\/?a|na|none|nil|abc|test|google|facebook|instagram|-+|\.+|x+|no|not ?available|donthavefornow)(\.(com|in))?$/i;
const JUNK_TEXT = /^(n\/?a|na|none|nil|no|-+|\.+|other|others|ok|bx|bdc|test|xyz|abc|radhe radhe|everything|all|all of it|sales|sale)$/i;

export function domainOf(value) {
  if (!value) return null;
  let v = String(value).trim().toLowerCase();
  v = v.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0];
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) return null;
  return v;
}

export function isJunkWebsite(website) {
  if (!website) return true;
  const raw = String(website).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
  if (JUNK_SITE.test(raw)) return true;
  const d = domainOf(website);
  if (!d) return true;
  const base = d.split('.')[0];
  return JUNK_SITE.test(base) || /^-+$/.test(base);
}

function isJunkText(t) {
  if (t == null) return true;
  const s = String(t).trim();
  if (s.length < 3) return true;
  return JUNK_TEXT.test(s.replace(/[.!]+$/, ''));
}

function revenuePoints(answer) {
  if (!answer) return [0, null];
  const a = String(answer).toLowerCase().replace(/[_\s]+/g, ' ');
  if (/above.*(1|one).*cr|above ₹5cr|crore\+/.test(a)) return [15, 'Revenue band above ₹1 Cr'];
  if (/50 ?l.*1 ?cr|50 lakh.*1 crore/.test(a)) return [12, 'Revenue band ₹50 L – ₹1 Cr'];
  if (/30 lakh.*50 lakh/.test(a)) return [8, 'Revenue band ₹30–50 L'];
  if (/20 lakh.*30 lakh/.test(a)) return [5, 'Revenue band ₹20–30 L'];
  return [0, null];
}

const ENGAGEMENT = {
  meeting_booked: [25, 'Meeting booked'],
  interested: [15, 'Showed interest on call'],
  replied: [8, 'Replied to message'],
  connected: [5, 'Picked up the call'],
  callback: [5, 'Asked for a call back'],
  not_interested: [-30, 'Said not interested'],
  not_qualified: [-30, 'Not a fit'],
  wrong_number: [-40, 'Wrong number'],
};

/**
 * @param lead  { website, email, answers: {question: value}, last_outcome, call_count, stage }
 * @returns { score, reasons: [{ points, text }], isJunk }
 */
export function scoreLead(lead) {
  const reasons = [];
  let score = 45;
  const add = (points, text) => {
    if (!points) return;
    score += points;
    reasons.push({ points, text });
  };

  const site = domainOf(lead.website);
  const junkSite = isJunkWebsite(lead.website);
  if (junkSite) add(-15, 'No real website given');
  else add(10, 'Has a real website');

  const email = String(lead.email || '').toLowerCase();
  const emailDomain = email.includes('@') ? email.split('@')[1] : '';
  if (!email || !email.includes('@')) add(-10, 'No valid email');
  else if (/^(abc|test|xyz|na|demo)@/.test(email) || /\.(con|cmo)$/.test(email)) add(-10, 'Email looks fake or mistyped');
  else if (!PERSONAL_EMAIL.test(email)) {
    if (site && (emailDomain === site || site.endsWith(`.${emailDomain}`) || emailDomain.endsWith(site))) add(12, 'Business email matches website');
    else add(6, 'Uses a business email');
  }

  const answers = lead.answers || {};
  const entries = Object.entries(answers);
  const find = (re) => entries.find(([k]) => re.test(k))?.[1];

  const [revPts, revText] = revenuePoints(find(/current.*revenue|monthly revenue/i));
  add(revPts, revText);

  const struggle = find(/struggle|challenge|problem|focus on/i);
  if (struggle !== undefined) {
    if (isJunkText(struggle)) add(-8, 'Did not describe a real problem');
    else if (String(struggle).trim().length >= 25) add(8, 'Described their problem in detail');
    else add(3, 'Named a specific problem');
  }
  const goal = find(/goal/i);
  if (goal !== undefined && isJunkText(goal)) add(-5, 'Goal answer is empty or junk');

  if (lead.last_outcome && ENGAGEMENT[lead.last_outcome]) {
    const [p, t] = ENGAGEMENT[lead.last_outcome];
    add(p, t);
  }
  if (lead.stage === 'won') add(40, 'Converted');

  score = Math.max(0, Math.min(100, Math.round(score)));
  const isJunk = junkSite && (!email || /^(abc|test)@/.test(email)) && isJunkText(struggle);
  return { score, reasons, isJunk };
}
