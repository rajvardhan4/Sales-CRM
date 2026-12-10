// Ask AI answer text → blocks: title lines, "•" rows with their small detail lines, and normal lines (the layout is
// asked for in src/services/assistant.js). Also copes with what models sometimes write instead: "- ", "* ", "1. ",
// "## Title" and simple tables. No DOM here, so the tests can use it.
export function answerBlocks(text) {
  const out = [];
  let row = null;
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim() || /^[\s|:-]*-{3,}[\s|:-]*$/.test(line)) { row = null; continue; } // empty line, "---", table rule
    if ((m = line.match(/^\s*#{1,4}\s+(.+)$/)) || (m = line.match(/^\s*\*\*([^*]+)\*\*:?$/))) {
      out.push({ type: 'title', text: m[1].replace(/\*\*/g, '').replace(/:$/, '') });
      row = null;
    } else if (row && /^\s{2,}/.test(line)) {
      const detail = line.trim().replace(/^[•●▪*–-]\s+/, '');
      if (!row.text.toLowerCase().includes(detail.toLowerCase())) row.details.push(detail); // not the same words twice
    } else if ((m = line.match(/^\s*(?:[•●▪*–-]|\d{1,2}[.)])\s+(.+)$/))) {
      row = { type: 'row', text: m[1].replace(/\s+[–—-]$/, ''), details: [] };
      out.push(row);
    } else if (/^\s*\|.*\|$/.test(line)) {
      out.push({ type: 'row', text: line.split('|').map((x) => x.trim()).filter(Boolean).join(' – '), details: [] });
      row = null;
    } else {
      out.push({ type: 'text', text: line.trim() });
      row = null;
    }
  }
  return out;
}
