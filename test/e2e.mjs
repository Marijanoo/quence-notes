// End-to-end: drives the real Electron app (run under xvfb on Linux): npm run build && xvfb-run -a npm run e2e
import { _electron } from "playwright-core";
import electron from "electron";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const S = mkdtempSync(join(tmpdir(), "quence-notes-e2e-"));
mkdirSync(`${S}/files`);
const exe = electron;
const ud = `${S}/userdata`;
let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const launch = (extra = [], dir = ud) => _electron.launch({ executablePath: exe, args: ["--no-sandbox", "--disable-gpu", `--user-data-dir=${dir}`, ROOT, ...extra] });
const text = (p, s) => p.locator(s).innerText();
// The status bar repaints on the next animation frame, so wait for it instead of reading it straight away.
const shows = (p, sel, value) => p.waitForFunction(([s, v]) => document.querySelector(s)?.textContent === v, [sel, value], { timeout: 4000 }).then(() => true, () => false);
writeFileSync(`${S}/files/crlf.txt`, "line one\r\nline two\r\nline three\r\n");
writeFileSync(`${S}/files/u16.txt`, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("héllo\nwörld\n", "utf16le")]));
let app = await launch([`${S}/files/crlf.txt`, `${S}/files/u16.txt`]);
let p = await app.firstWindow();
await p.waitForSelector(".tab");
await p.waitForTimeout(800);
ok((await p.locator(".tab").count()) === 2, "two tabs opened from the command line (empty untitled tab replaced)");
ok((await text(p, ".tab.active .name")) === "u16.txt", "last file is active");
ok(await shows(p, "#st-enc", "UTF-16 LE"), "UTF-16 LE detected");
ok((await p.inputValue(".editor:not([hidden])")) === "héllo\nwörld\n", "UTF-16 text decoded");
await p.click(".tab >> nth=0");
ok(await shows(p, "#st-eol", "Windows (CRLF)"), "CRLF detected");
ok((await p.inputValue(".editor:not([hidden])")) === "line one\nline two\nline three\n", "CRLF normalised in the editor");

// edit + save keeps CRLF
await p.click(".editor:not([hidden])");
await p.keyboard.press("Control+End");
await p.keyboard.type("added");
ok(await p.locator(".tab.active.dirty").count() === 1, "typing marks the tab modified");
ok(await shows(p, "#st-pos", "Ln 4, Col 6"), "status position: " + (await text(p, "#st-pos")));
await p.keyboard.press("Control+s");
await p.waitForTimeout(500);
ok(await p.locator(".tab.dirty").count() === 0, "save clears the modified dot");
ok(readFileSync(`${S}/files/crlf.txt`, "utf8") === "line one\r\nline two\r\nline three\r\nadded", "file saved with CRLF endings kept");

// find / replace
await p.keyboard.press("Control+Home");
await p.keyboard.press("Control+f");
await p.fill("#find-input", "line");
await p.waitForTimeout(200);
ok((await text(p, "#find-count")).includes("of 3"), "find count: " + (await text(p, "#find-count")));
await p.keyboard.press("Enter");
const sel = await p.evaluate(() => { const t = document.querySelector(".editor:not([hidden])"); return t.value.slice(t.selectionStart, t.selectionEnd); });
ok(sel === "line", "find selects the match");
await p.click("#find-toggle");
await p.fill("#replace-input", "LINE");
await p.click("#replace-all");
await p.waitForTimeout(200);
ok((await p.inputValue(".editor:not([hidden])")).startsWith("LINE one\nLINE two\nLINE three"), "replace all");
await p.keyboard.press("Escape");
await p.click(".editor:not([hidden])");
await p.keyboard.press("Control+z");
ok((await p.inputValue(".editor:not([hidden])")).startsWith("line one"), "replace all is one undo step");

// go to line
await p.keyboard.press("Control+g");
await p.fill(".dialog input", "3");
await p.keyboard.press("Enter");
await p.waitForTimeout(150);
ok(await shows(p, "#st-pos", "Ln 3, Col 1"), "go to line: " + (await text(p, "#st-pos")));

// zoom
await p.keyboard.press("Control+=");
ok(await shows(p, "#st-zoom", "110%"), "zoom in");

// unsaved untitled tab, then session restore
await p.keyboard.press("Control+n");
await p.keyboard.type("remember me");
await p.waitForTimeout(900);
await app.close();

app = await launch();
p = await app.firstWindow();
await p.waitForSelector(".tab");
await p.waitForTimeout(900);
ok((await p.locator(".tab").count()) === 3, "tabs restored after restart: " + (await p.locator(".tab").count()));
const names = await p.locator(".tab .name").allInnerTexts();
ok(names.join(",") === "crlf.txt,u16.txt,Untitled", "tab names restored: " + names);
ok((await p.inputValue(".editor:not([hidden])")) === "remember me", "unsaved text restored");
ok(await p.locator(".tab.active.dirty").count() === 1, "restored tab is still marked modified");
ok(await shows(p, "#st-zoom", "110%"), "zoom setting persisted");

// external change: a clean tab reloads silently, a modified tab asks first
writeFileSync(`${S}/files/u16.txt`, "changed outside\n");
await p.click(".tab >> nth=1");
await p.evaluate(() => window.dispatchEvent(new Event("focus")));
await p.waitForTimeout(700);
ok((await p.inputValue(".editor:not([hidden])")) === "changed outside\n", "clean tab reloads after an outside change");
writeFileSync(`${S}/files/crlf.txt`, "theirs\n");
await p.evaluate(() => window.dispatchEvent(new Event("focus")));
await p.waitForSelector(".dialog");
ok((await text(p, ".dialog h2")).includes("changed on disk"), "modified tab asks before reloading");
await p.click(".dialog .btn >> text=Keep mine");
await p.waitForTimeout(200);
ok(await p.locator(".scrim").count() === 0, "dialog closes");
ok((await p.inputValue(".editor:not([hidden])")).startsWith("line one"), "kept the modified tab content");

// light theme + settings
await p.click("#settings-btn");
await p.selectOption(".dialog select", "light");
await p.click(".dialog .btn.primary");
await p.waitForTimeout(400);
await app.close();

writeFileSync(`${S}/files/long.txt`, Array.from({ length: 600 }, (_, i) => `line ${i + 1} ${i === 450 ? "NEEDLE" : "filler text here"}`).join("\n"));
const app2 = await launch([`${S}/files/long.txt`], `${S}/ud3`);
const q = await app2.firstWindow();
await q.waitForSelector(".tab"); await q.waitForTimeout(600);
await q.keyboard.press("Control+f");
await q.fill("#find-input", "NEEDLE"); await q.waitForTimeout(300);
const top = await q.evaluate(() => document.querySelector(".editor:not([hidden])").scrollTop);
ok(top > 5000, "find scrolls the match into view (scrollTop " + top + ")");
await q.keyboard.press("Control+g"); await q.fill(".dialog input", "5"); await q.keyboard.press("Enter"); await q.waitForTimeout(300);
const top2 = await q.evaluate(() => document.querySelector(".editor:not([hidden])").scrollTop);
ok(top2 < 200, "go to line scrolls back up (scrollTop " + top2 + ")");
await app2.close();
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
