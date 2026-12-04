// Text helpers shared by the main process (reading and writing files) and the renderer (status bar, find).
export type Eol = "crlf" | "lf" | "cr";
export type Encoding = "utf8" | "utf8bom" | "utf16le" | "utf16be" | "ansi";

export const EOL_CHARS: Record<Eol, string> = { crlf: "\r\n", lf: "\n", cr: "\r" };
export const EOL_LABEL: Record<Eol, string> = { crlf: "Windows (CRLF)", lf: "Unix (LF)", cr: "Macintosh (CR)" };
export const ENCODING_LABEL: Record<Encoding, string> = { utf8: "UTF-8", utf8bom: "UTF-8 with BOM", utf16le: "UTF-16 LE", utf16be: "UTF-16 BE", ansi: "ANSI" };

export function detectEol(text: string, fallback: Eol): Eol {
  let crlf = 0, lf = 0, cr = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) { crlf++; i++; } else cr++;
    } else if (c === 10) lf++;
  }
  if (!crlf && !lf && !cr) return fallback;
  if (crlf >= lf && crlf >= cr) return "crlf";
  return lf >= cr ? "lf" : "cr";
}

/** The editor always works with \n; the real line ending is put back on save. */
export const normalizeEol = (text: string): string => text.replace(/\r\n?/g, "\n");
export const applyEol = (text: string, eol: Eol): string => (eol === "lf" ? text : text.replace(/\n/g, EOL_CHARS[eol]));

export function decodeBytes(b: Uint8Array): { text: string; encoding: Encoding } {
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(b.subarray(3)), encoding: "utf8bom" };
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), encoding: "utf16le" };
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), encoding: "utf16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: "utf8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(b), encoding: "ansi" };
  }
}

const CP1252_HIGH = (() => {
  const m = new Map<number, number>();
  const d = new TextDecoder("windows-1252");
  for (let b = 0x80; b <= 0x9f; b++) m.set(d.decode(Uint8Array.of(b)).codePointAt(0)!, b);
  return m;
})();

export function encodeText(text: string, encoding: Encoding): Uint8Array {
  if (encoding === "utf8") return new TextEncoder().encode(text);
  if (encoding === "utf8bom") {
    const body = new TextEncoder().encode(text);
    const out = new Uint8Array(body.length + 3);
    out.set([0xef, 0xbb, 0xbf]);
    out.set(body, 3);
    return out;
  }
  if (encoding === "utf16le" || encoding === "utf16be") {
    const le = encoding === "utf16le";
    const out = new Uint8Array(2 + text.length * 2);
    out.set(le ? [0xff, 0xfe] : [0xfe, 0xff]);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      out[2 + i * 2] = le ? c & 0xff : c >> 8;
      out[3 + i * 2] = le ? c >> 8 : c & 0xff;
    }
    return out;
  }
  const bytes: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) bytes.push(c);
    else bytes.push(CP1252_HIGH.get(c) ?? 0x3f);
  }
  return Uint8Array.from(bytes);
}

/** 1-based line and column of a caret offset. */
export function lineCol(text: string, pos: number): { line: number; col: number } {
  let line = 1;
  let last = -1;
  for (let i = text.indexOf("\n"); i !== -1 && i < pos; i = text.indexOf("\n", i + 1)) { line++; last = i; }
  return { line, col: pos - last };
}

/** Offset of the start of a 1-based line, or null when the text has fewer lines. */
export function lineStart(text: string, line: number): number | null {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const i = text.indexOf("\n", at);
    if (i === -1) return null;
    at = i + 1;
  }
  return at;
}

export interface FindOpts { matchCase: boolean; wholeWord: boolean }

export function buildRegex(query: string, o: FindOpts): RegExp | null {
  if (!query) return null;
  let src = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (o.wholeWord) src = `(?<![\\p{L}\\p{N}_])${src}(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, o.matchCase ? "gu" : "giu");
}

export function countMatches(text: string, re: RegExp, selStart: number): { total: number; index: number } {
  let total = 0;
  let index = 0;
  re.lastIndex = 0;
  for (let m = re.exec(text); m && total < 100000; m = re.exec(text)) {
    if (m.index === selStart) index = total + 1;
    total++;
  }
  return { total, index };
}

/** Next match starting at or after `from` (dir 1) or the last one starting before `from` (dir -1). */
export function findFrom(text: string, re: RegExp, from: number, dir: 1 | -1, wrap: boolean): { start: number; end: number } | null {
  if (dir === 1) {
    re.lastIndex = from;
    let m = re.exec(text);
    if (!m && wrap && from > 0) { re.lastIndex = 0; m = re.exec(text); }
    return m ? { start: m.index, end: m.index + m[0].length } : null;
  }
  let best: { start: number; end: number } | null = null;
  let lastAny: { start: number; end: number } | null = null;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const hit = { start: m.index, end: m.index + m[0].length };
    lastAny = hit;
    if (hit.start < from) best = hit;
    else if (!wrap) break;
  }
  return best ?? (wrap ? lastAny : null);
}

export function replaceAll(text: string, re: RegExp, replacement: string): { text: string; count: number } {
  let count = 0;
  re.lastIndex = 0;
  const out = text.replace(re, () => { count++; return replacement; });
  return { text: out, count };
}
