// Fastest Log Secret Redactor: mask API keys, emails and card numbers.
//
// The three passes run in the brief's order, each on the text the previous
// pass produced: keys, then emails, then cards. Keys and cards use
// regular expressions, which V8 runs natively and fast, written in the
// shape the engine handles cheapest: the key prefixes share their tail
// ((?:mfk|[sp]k)_ instead of (?:sk|pk|mfk)_) and the card groups are
// unrolled instead of a counted repetition. Both match exactly the same
// strings as the brief's patterns. The email pattern is the expensive
// one as a regex (its first character class matches most of a log, so
// the engine tries it at nearly every position), so emails are found by
// scanning for '@' with indexOf instead:
//
//   - the local part is the maximal run of local-part characters ending
//     at the '@' (never reaching back past the previous match), which is
//     exactly where the regex's leftmost match starts;
//   - the domain is the maximal run of domain characters after the '@',
//     and the match ends at the rightmost dot in that run that has at
//     least one domain character before it and two letters after it,
//     extended over the whole letter run -- the same end the regex's
//     greedy domain plus backtracking settles on;
//   - a '@' with no local part or no such dot is skipped one character
//     later, so a later '@' can still start a match (a@b@c.io).
//
// The file is read and written as latin1, one character per byte. Every
// character the three patterns name is ASCII and non-ASCII bytes are
// never word characters here, so byte-wise latin1 gives byte-for-byte
// the same result as decoding UTF-8, without paying to decode or encode.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const LOCAL = new Uint8Array(256);
const DOMAIN = new Uint8Array(256);
const ALPHA = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  const alpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const digit = c >= 48 && c <= 57;
  ALPHA[c] = alpha ? 1 : 0;
  LOCAL[c] = alpha || digit || c === 46 || c === 95 || c === 37 || c === 43 || c === 45 ? 1 : 0;
  DOMAIN[c] = alpha || digit || c === 46 || c === 45 ? 1 : 0;
}

function redactEmails(text) {
  const parts = [];
  const n = text.length;
  let pos = 0;
  let search = 0;
  for (;;) {
    const at = text.indexOf('@', search);
    if (at < 0) break;
    let start = at;
    while (start > pos && LOCAL[text.charCodeAt(start - 1)]) start--;
    if (start === at) {
      search = at + 1;
      continue;
    }
    // Scan the domain run, remembering the rightmost dot that can end
    // the match: at least one domain character before it, and the two
    // characters after it both letters.
    let r = at + 1;
    let dot = -1;
    let code = 0;
    while (r < n && DOMAIN[(code = text.charCodeAt(r))]) {
      if (r > at + 3 && text.charCodeAt(r - 2) === 46 && ALPHA[text.charCodeAt(r - 1)] && ALPHA[code]) {
        dot = r - 2;
      }
      r++;
    }
    if (dot < 0) {
      search = at + 1;
      continue;
    }
    let end = dot + 3;
    while (end < n && ALPHA[text.charCodeAt(end)]) end++;
    parts.push(text.slice(pos, start), '[EMAIL]');
    pos = end;
    search = end;
  }
  if (parts.length === 0) return text;
  parts.push(text.slice(pos));
  return parts.join('');
}

function redact(text) {
  const keyed = text.replace(/(?:mfk|[sp]k)_[A-Za-z0-9_-]{12,}/g, '[KEY]');
  const emailed = redactEmails(keyed);
  return emailed.replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]');
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let files = null;
try {
  files = readdirSync(inputDir);
} catch {
  files = null;
}
if (files && files.length > 0) {
  let name = files[0];
  for (const f of files) {
    if (f.endsWith('.in')) {
      name = f;
      break;
    }
  }
  const text = readFileSync(inputDir + '/' + name, 'latin1');
  writeFileSync(outputDir + '/' + name.replace(/\.in$/, '.out'), redact(text), 'latin1');
} else {
  // Local sample check: no input directory, read standard input.
  writeFileSync(1, redact(readFileSync(0, 'latin1')), 'latin1');
}
