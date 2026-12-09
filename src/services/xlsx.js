// Minimal, dependency-light .xlsx reader (in memory, nothing is written to disk).
// Reads every worksheet's cell values (shared strings, inline strings, numbers, booleans).
// We avoid full spreadsheet libraries because the popular ones currently ship vulnerable
// dependencies; fflate is a small, audited zip implementation.
import { unzipSync, strFromU8 } from 'fflate';

const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024; // zip-bomb guard

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function textOf(xmlFragment) {
  // concatenates all <t>…</t> runs (rich text has several)
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xmlFragment))) out += decodeXml(m[1]);
  return out;
}

function colIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(buffer) {
  let total = 0;
  const files = unzipSync(new Uint8Array(buffer), {
    filter: (f) => {
      const wanted = f.name === 'xl/workbook.xml' || f.name === 'xl/sharedStrings.xml' ||
        f.name === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name);
      if (wanted) {
        total += f.originalSize;
        if (total > MAX_UNZIPPED_BYTES) throw new Error('Spreadsheet is too large.');
      }
      return wanted;
    },
  });
  const get = (n) => (files[n] ? strFromU8(files[n]) : null);

  const shared = [];
  const ss = get('xl/sharedStrings.xml');
  if (ss) {
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(ss))) shared.push(textOf(m[1]));
  }

  const workbook = get('xl/workbook.xml') || '';
  const rels = get('xl/_rels/workbook.xml.rels') || '';
  const relTarget = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1];
    const target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) relTarget[id] = target.replace(/^\/?(xl\/)?/, 'xl/');
  }

  const sheets = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = decodeXml(/name="([^"]*)"/.exec(m[0])?.[1] || 'Sheet');
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1];
    const path = relTarget[rid];
    const xml = path ? get(path) : null;
    if (!xml) continue;
    const rows = [];
    for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1];
        const body = cm[2] || '';
        const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const type = /t="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = null;
        if (type === 's') value = v != null ? shared[Number(v)] ?? '' : '';
        else if (type === 'inlineStr') value = textOf(body);
        else if (type === 'b') value = v === '1';
        else if (type === 'str' || type === 'e') value = v != null ? decodeXml(v) : '';
        else if (v != null) value = Number(v);
        const idx = ref ? colIndex(ref) : row.length;
        row[idx] = value;
      }
      rows.push(Array.from(row, (x) => (x === undefined ? null : x)));
    }
    sheets.push({ name, rows });
  }
  return sheets;
}
