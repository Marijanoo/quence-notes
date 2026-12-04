import test from "node:test";
import assert from "node:assert/strict";
import { applyEol, buildRegex, countMatches, decodeBytes, detectEol, encodeText, findFrom, lineCol, lineStart, normalizeEol, replaceAll, type Encoding } from "../src/shared/text.ts";

test("line endings are detected, normalised and restored", () => {
  assert.equal(detectEol("a\r\nb\r\nc\n", "lf"), "crlf");
  assert.equal(detectEol("a\nb\nc\r\n", "crlf"), "lf");
  assert.equal(detectEol("a\rb\rc", "lf"), "cr");
  assert.equal(detectEol("no breaks", "crlf"), "crlf");
  assert.equal(normalizeEol("a\r\nb\rc\nd"), "a\nb\nc\nd");
  assert.equal(applyEol("a\nb", "crlf"), "a\r\nb");
  assert.equal(applyEol("a\nb", "cr"), "a\rb");
  assert.equal(applyEol("a\nb", "lf"), "a\nb");
});

test("every encoding round-trips", () => {
  const text = "héllo wörld € – “quotes” 日本語 😀";
  for (const enc of ["utf8", "utf8bom", "utf16le", "utf16be"] as Encoding[]) {
    const back = decodeBytes(encodeText(text, enc));
    assert.equal(back.encoding, enc);
    assert.equal(back.text, text);
  }
  const ansi = encodeText("café € – ok", "ansi");
  assert.deepEqual([...ansi.subarray(3, 4)], [0xe9]);
  const d = decodeBytes(ansi);
  assert.equal(d.encoding, "ansi");
  assert.equal(d.text, "café € – ok");
  assert.equal(decodeBytes(encodeText("日", "ansi")).text, "?");
});

test("plain ASCII is UTF-8 and invalid UTF-8 falls back to ANSI", () => {
  assert.equal(decodeBytes(new TextEncoder().encode("hello")).encoding, "utf8");
  assert.equal(decodeBytes(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)).encoding, "ansi");
  assert.equal(decodeBytes(new Uint8Array()).text, "");
});

test("line and column", () => {
  const t = "ab\ncde\n\nf";
  assert.deepEqual(lineCol(t, 0), { line: 1, col: 1 });
  assert.deepEqual(lineCol(t, 2), { line: 1, col: 3 });
  assert.deepEqual(lineCol(t, 3), { line: 2, col: 1 });
  assert.deepEqual(lineCol(t, 7), { line: 3, col: 1 });
  assert.deepEqual(lineCol(t, 9), { line: 4, col: 2 });
  assert.deepEqual(lineCol("\nx", 0), { line: 1, col: 1 });
  assert.equal(lineStart(t, 1), 0);
  assert.equal(lineStart(t, 2), 3);
  assert.equal(lineStart(t, 4), 8);
  assert.equal(lineStart(t, 5), null);
});

test("find: case, whole word, direction, wrap", () => {
  const t = "Cat cat concat CAT";
  const loose = buildRegex("cat", { matchCase: false, wholeWord: false })!;
  const exact = buildRegex("cat", { matchCase: true, wholeWord: false })!;
  const word = buildRegex("cat", { matchCase: false, wholeWord: true })!;
  assert.equal(countMatches(t, loose, 0).total, 4);
  assert.equal(countMatches(t, exact, 0).total, 2);
  assert.equal(countMatches(t, word, 0).total, 3);
  assert.deepEqual(countMatches(t, loose, 4), { total: 4, index: 2 });
  assert.deepEqual(findFrom(t, loose, 1, 1, true), { start: 4, end: 7 });
  assert.equal(findFrom(t, loose, 16, 1, false), null);
  assert.deepEqual(findFrom(t, loose, 16, 1, true), { start: 0, end: 3 });
  assert.deepEqual(findFrom(t, loose, 4, -1, false), { start: 0, end: 3 });
  assert.equal(findFrom(t, loose, 0, -1, false), null);
  assert.deepEqual(findFrom(t, loose, 0, -1, true), { start: 15, end: 18 });
  assert.equal(buildRegex("", { matchCase: false, wholeWord: false }), null);
});

test("special characters are searched literally", () => {
  const t = "a.b (c) [d] a+b $5";
  for (const q of [".", "(c)", "[d]", "+", "$5"]) {
    const re = buildRegex(q, { matchCase: true, wholeWord: false })!;
    assert.equal(countMatches(t, re, 0).total, 1, q);
  }
});

test("replace all", () => {
  const re = buildRegex("a", { matchCase: false, wholeWord: false })!;
  assert.deepEqual(replaceAll("Banana", re, "$&x"), { text: "B$&xn$&xn$&x", count: 3 });
});
