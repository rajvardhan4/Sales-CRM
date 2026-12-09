// Business-day helpers. "Today" means today in the company's timezone (default India),
// while every DATETIME in the database is UTC.
export const APP_TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

function tzOffsetMinutes(date, timeZone = APP_TZ) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** 'YYYY-MM-DD' in the app timezone for a given instant (default now). */
export function localDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** UTC start (inclusive) and end (exclusive) of a local calendar day. */
export function dayRange(ymd = localDate()) {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const start = new Date(guess.getTime() - tzOffsetMinutes(guess) * 60000);
  const end = new Date(start.getTime() + 86400000);
  return { start, end };
}

/** Range from local date A (inclusive) to local date B (inclusive). */
export function dateRange(fromYmd, toYmd) {
  const start = fromYmd ? dayRange(fromYmd).start : null;
  const end = toYmd ? dayRange(toYmd).end : null;
  return { start, end };
}

export function isYmd(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}
