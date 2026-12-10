// The phone names a recording after the saved contact ("Call Arjun I_….m4a"), so the number is missing. When the
// admin puts the phone's contacts export (.vcf) in the same Drive folder, the CRM looks the number up there and
// matches the lead by number. The contacts are only held in memory — nothing from the file goes into the database.
import { normalizePhone } from './importer.js';

/** Names compare without case, punctuation and extra spaces (phones drop characters a file name cannot have). */
export const nameKey = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[\\/:*?"<>|_.,;'’`()[\]{}~!@#$%^&+=-]+/g, ' ').replace(/\s+/g, ' ').trim();

function decodeValue(params, value) {
  if (!/QUOTED-PRINTABLE/i.test(params)) return value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
  const bytes = [];
  for (let i = 0; i < value.length; i++) {
    const hex = value[i] === '=' ? value.slice(i + 1, i + 3) : '';
    if (/^[0-9A-F]{2}$/i.test(hex)) { bytes.push(parseInt(hex, 16)); i += 2; } else bytes.push(...Buffer.from(value[i], 'utf8'));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** vCard 2.1 / 3.0 / 4.0 text → Map(name key → array of people; each person = Set of normalised numbers). */
export function parseContacts(text) {
  // Join folded lines: a leading space/tab (3.0+), or a trailing "=" in quoted-printable values (2.1).
  const lines = [];
  for (const raw of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const prev = lines[lines.length - 1];
    if (prev !== undefined && /^[^:]*QUOTED-PRINTABLE[^:]*:/i.test(prev) && prev.endsWith('=')) lines[lines.length - 1] = prev.slice(0, -1) + raw;
    else if (/^[ \t]/.test(raw) && prev !== undefined) lines[lines.length - 1] += raw.slice(1);
    else lines.push(raw);
  }
  const people = new Map();
  let card = null;
  const add = (c) => {
    const key = nameKey(c.fn || c.n);
    if (!key || !c.tel.size) return;
    const same = people.get(key) || [];
    // The same person is often saved twice (SIM + Google): cards sharing a number are one person.
    const twin = same.find((s) => [...c.tel].some((t) => s.has(t)));
    if (twin) c.tel.forEach((t) => twin.add(t));
    else same.push(c.tel);
    people.set(key, same);
  };
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) { card = { fn: '', n: '', tel: new Set() }; continue; }
    if (/^END:VCARD/i.test(line)) { if (card) add(card); card = null; continue; }
    const m = card && /^(?:[A-Za-z0-9-]+\.)?(FN|N|TEL)((?:;[^:]*)?):(.*)$/i.exec(line);
    if (!m) continue;
    const prop = m[1].toUpperCase();
    const value = decodeValue(m[2], m[3]);
    if (prop === 'FN') card.fn ||= value.trim();
    else if (prop === 'N') {
      const [last, first, middle, prefix, suffix] = value.split(';');
      card.n ||= [prefix, first, middle, last, suffix].filter((x) => x?.trim()).join(' ');
    } else {
      const { normalized } = normalizePhone(value.replace(/^tel:/i, ''));
      if (normalized) card.tel.add(normalized);
    }
  }
  return people;
}

/** Numbers of the one person saved under this name; [] when unknown or when two people share the name. */
export function numbersOf(people, name) {
  const found = people?.get(nameKey(name)) || [];
  return found.length === 1 ? [...found[0]] : [];
}
