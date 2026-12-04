import { DEFAULT_SETTINGS, type InitInfo, type LoadedFile, type NotesApi, type SessionData, type Settings } from "../shared/api.ts";
import { buildRegex, countMatches, ENCODING_LABEL, EOL_LABEL, findFrom, lineCol, lineStart, replaceAll, type Encoding, type Eol } from "../shared/text.ts";

declare global { interface Window { notes: NotesApi } }
const notes = window.notes;

interface Tab {
  id: number;
  path: string | null;
  name: string;
  ta: HTMLTextAreaElement;
  dirty: boolean;
  encoding: Encoding;
  eol: Eol;
  mtime: number | null;
}

let settings: Settings = { ...DEFAULT_SETTINGS };
let platform: NodeJS.Platform = "linux";
let defaultEol: Eol = "lf";
let primary = false;
let tabs: Tab[] = [];
let active: Tab | null = null;
let nextId = 1;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const tabsEl = $("tabs");
const editorsEl = $("editors");
const popup = $("popup");
const modalRoot = $("modal-root");
const hl = h("div", { id: "hl", "aria-hidden": "true", hidden: true });
editorsEl.prepend(hl);

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Record<string, unknown> | null, ...kids: (Node | string | null)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const kid of kids) if (kid != null) el.append(kid);
  return el;
}

const mac = (): boolean => platform === "darwin";
const acc = (s: string): string => (mac() ? s.replace("Ctrl+", "⌘").replace("Alt+", "⌥").replace("Shift+", "⇧") : s);

let toastTimer = 0;
function toast(msg: string): void {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove("on"), 1800);
}

/* ---------- dialogs ---------- */

interface DialogButton<T extends string> { id: T; label: string; primary?: boolean }

function modal<T extends string>(title: string, body: (Node | string)[], buttons: DialogButton<T>[], focus?: HTMLElement): Promise<T | null> {
  return new Promise((resolve) => {
    const done = (v: T | null): void => { scrim.remove(); document.removeEventListener("keydown", onKey, true); resolve(v); };
    const primaryBtn = buttons.find((b) => b.primary);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === "Enter" && primaryBtn && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLSelectElement)) { e.preventDefault(); e.stopPropagation(); done(primaryBtn.id); }
    };
    const btns = buttons.map((b) => h("button", { class: `btn ${b.primary ? "primary" : ""}`, type: "button", onclick: () => done(b.id) }, b.label));
    const scrim = h("div", { class: "scrim", onmousedown: (e: Event) => { if (e.target === scrim) done(null); } },
      h("div", { class: "dialog", role: "dialog", "aria-label": title }, h("h2", null, title), ...body.map((b) => (typeof b === "string" ? h("p", null, b) : b)), h("div", { class: "row" }, ...btns)));
    modalRoot.append(scrim);
    document.addEventListener("keydown", onKey, true);
    (focus ?? btns[btns.length - 1])?.focus();
    if (focus instanceof HTMLInputElement) focus.select();
  });
}

const alertBox = (title: string, msg: string): Promise<"ok" | null> => modal(title, [msg], [{ id: "ok", label: "OK", primary: true }]);

/* ---------- popup menus ---------- */

interface Item { label?: string; acc?: string; run?: () => void; disabled?: boolean; checked?: boolean; sep?: boolean }

let closePopup: (() => void) | null = null;
function openPopup(items: Item[], x: number, y: number, onClose?: () => void): void {
  closePopup?.();
  popup.replaceChildren(...items.map((it) => {
    if (it.sep) return h("div", { class: "msep" });
    const el = h("div", { class: `mi ${it.disabled ? "disabled" : ""} ${it.checked ? "checked" : ""}`, role: "menuitem" }, it.label ?? "", it.acc ? h("span", { class: "acc" }, acc(it.acc)) : null);
    el.addEventListener("click", () => { if (it.disabled) return; closePopup?.(); it.run?.(); });
    return el;
  }));
  popup.hidden = false;
  const r = popup.getBoundingClientRect();
  popup.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  popup.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  const away = (e: Event): void => { if (!popup.contains(e.target as Node)) closePopup?.(); };
  const esc = (e: KeyboardEvent): void => { if (e.key === "Escape") { e.stopPropagation(); closePopup?.(); active?.ta.focus(); } };
  setTimeout(() => document.addEventListener("mousedown", away, true));
  document.addEventListener("keydown", esc, true);
  addEventListener("blur", away);
  closePopup = () => {
    popup.hidden = true;
    document.removeEventListener("mousedown", away, true);
    document.removeEventListener("keydown", esc, true);
    removeEventListener("blur", away);
    closePopup = null;
    onClose?.();
  };
}

/* ---------- tabs ---------- */

function makeTab(init: { path?: string | null; name?: string; text?: string; encoding?: Encoding; eol?: Eol; mtime?: number | null; dirty?: boolean }): Tab {
  const ta = h("textarea", { class: "editor", spellcheck: "false", autocapitalize: "off", autocomplete: "off", "aria-label": "Text editor" });
  ta.value = init.text ?? "";
  ta.wrap = settings.wordWrap ? "soft" : "off";
  const tab: Tab = { id: nextId++, path: init.path ?? null, name: init.name ?? "Untitled", ta, dirty: init.dirty ?? false, encoding: init.encoding ?? "utf8", eol: init.eol ?? defaultEol, mtime: init.mtime ?? null };
  ta.hidden = true;
  ta.addEventListener("input", () => { if (!tab.dirty) { tab.dirty = true; renderTabs(); } updateStatus(); updateTitle(); queueSession(); if (findOpen()) updateFindCount(); });
  for (const ev of ["keyup", "mouseup", "focus", "blur", "select"]) ta.addEventListener(ev, () => updateStatus());
  ta.addEventListener("scroll", syncHighlight);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { e.preventDefault(); document.execCommand("insertText", false, "\t"); }
  });
  ta.addEventListener("wheel", (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 10 : -10); } }, { passive: false });
  ta.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const sel = ta.selectionStart !== ta.selectionEnd;
    openPopup([
      { label: "Undo", acc: "Ctrl+Z", run: () => edit("undo") }, { label: "Redo", acc: "Ctrl+Y", run: () => edit("redo") }, { sep: true },
      { label: "Cut", acc: "Ctrl+X", disabled: !sel, run: () => edit("cut") }, { label: "Copy", acc: "Ctrl+C", disabled: !sel, run: () => edit("copy") },
      { label: "Paste", acc: "Ctrl+V", run: () => edit("paste") }, { label: "Delete", disabled: !sel, run: () => edit("delete") }, { sep: true },
      { label: "Select all", acc: "Ctrl+A", run: () => edit("selectAll") },
    ], e.clientX, e.clientY, () => ta.focus());
  });
  editorsEl.append(ta);
  tabs.push(tab);
  return tab;
}

function isPristine(t: Tab): boolean { return !t.path && !t.dirty && t.ta.value === ""; }

function activate(tab: Tab): void {
  active = tab;
  for (const t of tabs) t.ta.hidden = t !== tab;
  renderTabs();
  updateStatus();
  updateTitle();
  tab.ta.focus();
  queueSession();
  if (findOpen()) updateFindCount();
}

let dragId: number | null = null;
function renderTabs(): void {
  tabsEl.replaceChildren(...tabs.map((t) => {
    const el = h("div", { class: `tab ${t === active ? "active" : ""} ${t.dirty ? "dirty" : ""}`, role: "tab", "aria-selected": String(t === active), title: t.path ?? t.name, draggable: true },
      h("span", { class: "name" }, t.name),
      h("span", { class: "dot" }),
      h("button", { class: "x", type: "button", "aria-label": `Close ${t.name}`, onclick: (e: Event) => { e.stopPropagation(); void closeTab(t); } }, svg("M2.5 2.5l7 7M9.5 2.5l-7 7")),
    );
    el.addEventListener("mousedown", (e) => { if (e.button === 1) { e.preventDefault(); void closeTab(t); } });
    el.addEventListener("click", () => activate(t));
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const i = tabs.indexOf(t);
      openPopup([
        { label: "Close tab", acc: "Ctrl+W", run: () => void closeTab(t) },
        { label: "Close other tabs", disabled: tabs.length < 2, run: () => void closeMany(tabs.filter((x) => x !== t)) },
        { label: "Close tabs to the right", disabled: i >= tabs.length - 1, run: () => void closeMany(tabs.slice(i + 1)) },
        { sep: true },
        { label: "Copy file path", disabled: !t.path, run: () => void navigator.clipboard.writeText(t.path ?? "") },
        { label: platform === "darwin" ? "Reveal in Finder" : "Show in folder", disabled: !t.path, run: () => t.path && notes.showInFolder(t.path) },
      ], e.clientX, e.clientY);
    });
    el.addEventListener("dragstart", (e) => { dragId = t.id; e.dataTransfer?.setData("text/x-quence-tab", String(t.id)); });
    el.addEventListener("dragend", () => { dragId = null; });
    el.addEventListener("dragover", (e) => { if (dragId !== null && dragId !== t.id) { e.preventDefault(); el.classList.add("drop-before"); } });
    el.addEventListener("dragleave", () => el.classList.remove("drop-before"));
    el.addEventListener("drop", (e) => {
      el.classList.remove("drop-before");
      const from = tabs.find((x) => x.id === dragId);
      if (!from || from === t) return;
      e.preventDefault();
      tabs = tabs.filter((x) => x !== from);
      tabs.splice(tabs.indexOf(t), 0, from);
      renderTabs();
      queueSession();
    });
    return el;
  }));
  tabsEl.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function svg(d: string): SVGElement {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 12 12");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d);
  s.append(p);
  return s;
}

function newTab(): Tab {
  const t = makeTab({});
  activate(t);
  return t;
}

async function closeTab(tab: Tab): Promise<boolean> {
  if (tab.dirty) {
    activate(tab);
    const r = await confirmSave(tab);
    if (r === null) return false;
    if (r === "save" && !(await saveTab(tab, false))) return false;
  }
  if (tabs.length === 1) {
    removeTab(tab);
    notes.closeWindow();
    return true;
  }
  const i = tabs.indexOf(tab);
  removeTab(tab);
  if (active === tab || !active) activate(tabs[Math.min(i, tabs.length - 1)]!);
  else renderTabs();
  queueSession();
  return true;
}

function removeTab(tab: Tab): void {
  tab.ta.remove();
  tabs = tabs.filter((t) => t !== tab);
  if (active === tab) active = null;
  renderTabs();
}

async function closeMany(list: Tab[]): Promise<void> {
  for (const t of list) if (!(await closeTab(t))) return;
}

async function confirmSave(tab: Tab): Promise<"save" | "discard" | null> {
  return modal(`Do you want to save changes to ${tab.name}?`, [tab.path ?? "Your changes will be lost if you don't save them."], [
    { id: "discard", label: "Don’t save" }, { id: "cancel", label: "Cancel" }, { id: "save", label: "Save", primary: true },
  ]).then((r) => (r === "save" || r === "discard" ? r : null));
}

/* ---------- files ---------- */

async function saveTab(tab: Tab, forceAs: boolean): Promise<boolean> {
  let path = tab.path;
  if (!path || forceAs) {
    path = await notes.saveAsDialog(tab.path ?? (tab.name.includes(".") ? tab.name : `${tab.name}.txt`));
    if (!path) return false;
  }
  const r = await notes.writeFile(path, tab.ta.value, tab.encoding, tab.eol);
  if (!r.ok) { await alertBox("Could not save the file", r.error); return false; }
  tab.path = path;
  tab.name = path.split(/[\\/]/).pop() ?? path;
  tab.mtime = r.mtime;
  tab.dirty = false;
  renderTabs();
  updateTitle();
  queueSession();
  return true;
}

async function saveAll(): Promise<void> {
  for (const t of tabs) if (t.dirty && !(await saveTab(t, false))) return;
}

async function openPaths(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const results = await notes.readFiles(paths);
  let last: Tab | null = null;
  for (const r of results) {
    if ("error" in r) { await alertBox("Could not open the file", `${r.path}\n${r.error}`); continue; }
    const existing = tabs.find((t) => t.path === r.path);
    if (existing) { last = existing; continue; }
    const only = tabs.length === 1 && active && isPristine(active) ? active : null;
    if (only) { applyLoaded(only, r); last = only; continue; }
    last = makeTab({ path: r.path, name: r.name, text: r.text, encoding: r.encoding, eol: r.eol, mtime: r.mtime });
  }
  if (last) activate(last);
}

function applyLoaded(tab: Tab, f: LoadedFile): void {
  tab.path = f.path; tab.name = f.name; tab.encoding = f.encoding; tab.eol = f.eol; tab.mtime = f.mtime; tab.dirty = false;
  tab.ta.value = f.text;
  tab.ta.setSelectionRange(0, 0);
}

async function openDialog(): Promise<void> { await openPaths(await notes.openDialog()); }

let checking = false;
async function checkExternalChanges(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const withPath = tabs.filter((t) => t.path && t.mtime !== null);
    const stats = await notes.statFiles(withPath.map((t) => t.path!));
    for (let i = 0; i < withPath.length; i++) {
      const t = withPath[i]!;
      const m = stats[i];
      if (m === null || m === undefined || m === t.mtime) continue;
      if (t.dirty) {
        activate(t);
        const r = await modal(`${t.name} was changed on disk`, ["Another program modified this file. Keep your version or load the one on disk?"], [{ id: "keep", label: "Keep mine" }, { id: "reload", label: "Reload", primary: true }]);
        if (r !== "reload") { t.mtime = m; continue; }
      }
      const [res] = await notes.readFiles([t.path!]);
      if (res && !("error" in res)) {
        const sel = t.ta.selectionStart;
        applyLoaded(t, res);
        t.ta.setSelectionRange(Math.min(sel, res.text.length), Math.min(sel, res.text.length));
        renderTabs();
        if (t === active) updateStatus();
        toast(`Reloaded ${t.name} from disk`);
      }
    }
  } finally { checking = false; }
}

/* ---------- status bar, title ---------- */

let statusQueued = false;
function updateStatus(): void {
  if (statusQueued) return;
  statusQueued = true;
  requestAnimationFrame(() => {
    statusQueued = false;
    const t = active;
    if (!t) return;
    const ta = t.ta;
    const caret = ta.selectionDirection === "backward" ? ta.selectionStart : ta.selectionEnd;
    const { line, col } = lineCol(ta.value, caret);
    const sel = ta.selectionEnd - ta.selectionStart;
    $("st-pos").textContent = `Ln ${line.toLocaleString()}, Col ${col.toLocaleString()}`;
    $("st-chars").textContent = sel ? `${sel.toLocaleString()} of ${ta.value.length.toLocaleString()} characters` : `${ta.value.length.toLocaleString()} characters`;
    $("st-eol").textContent = EOL_LABEL[t.eol];
    $("st-enc").textContent = ENCODING_LABEL[t.encoding];
    $("st-zoom").textContent = `${settings.zoom}%`;
    paintHighlight();
  });
}

function updateTitle(): void {
  if (!active) return;
  const title = `${active.dirty ? "*" : ""}${active.name} - Quence Notes`;
  document.title = title;
  notes.setTitle(title);
}

/* ---------- edit commands ---------- */

function edit(cmd: Parameters<NotesApi["edit"]>[0]): void {
  active?.ta.focus();
  notes.edit(cmd);
}

function insertText(s: string): void {
  active?.ta.focus();
  document.execCommand("insertText", false, s);
}

function insertTimeDate(): void {
  const d = new Date();
  insertText(`${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} ${d.toLocaleDateString()}`);
}

/* ---------- find and replace ---------- */

const findBar = $("findbar");
const findInput = $<HTMLInputElement>("find-input");
const replaceInput = $<HTMLInputElement>("replace-input");
const opts = { matchCase: false, wholeWord: false, wrap: true };
const findOpen = (): boolean => !findBar.hidden;
const regex = (): RegExp | null => buildRegex(findInput.value, opts);

function openFind(replace: boolean): void {
  const ta = active?.ta;
  if (ta && ta.selectionStart !== ta.selectionEnd) {
    const s = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (!s.includes("\n") && s.length < 200) findInput.value = s;
  }
  findBar.hidden = false;
  setReplace(replace || !$("replace-row").hidden);
  findInput.focus();
  findInput.select();
  updateFindCount();
}
function closeFind(): void { findBar.hidden = true; paintHighlight(); active?.ta.focus(); }
function setReplace(on: boolean): void { $("replace-row").hidden = !on; $("find-toggle").classList.toggle("open", on); }

function updateFindCount(): void {
  const re = regex();
  const el = $("find-count");
  if (!re || !active) { el.textContent = ""; return; }
  const { total, index } = countMatches(active.ta.value, re, active.ta.selectionStart);
  el.textContent = total === 0 ? "No results" : `${index || "–"} of ${total >= 100000 ? "99,999+" : total.toLocaleString()}`;
}

function selectRange(start: number, end: number): void {
  const ta = active?.ta;
  if (!ta) return;
  const keepFocus = document.activeElement === findInput || document.activeElement === replaceInput ? document.activeElement as HTMLElement : null;
  ta.focus();
  ta.setSelectionRange(start, end);
  revealSelection(ta);
  keepFocus?.focus();
  updateStatus();
}

function findNext(dir: 1 | -1, fromStart = false): boolean {
  const re = regex();
  const ta = active?.ta;
  if (!re || !ta) return false;
  const from = fromStart ? ta.selectionStart : dir === 1 ? ta.selectionEnd : ta.selectionStart;
  const hit = findFrom(ta.value, re, from, dir, opts.wrap);
  if (!hit) { $("find-count").textContent = "No results"; return false; }
  selectRange(hit.start, hit.end);
  updateFindCount();
  return true;
}

function replaceOne(): void {
  const re = regex();
  const ta = active?.ta;
  if (!re || !ta) return;
  re.lastIndex = ta.selectionStart;
  const m = re.exec(ta.value);
  if (m && m.index === ta.selectionStart && m[0].length === ta.selectionEnd - ta.selectionStart && m[0].length > 0) {
    ta.focus();
    document.execCommand("insertText", false, replaceInput.value);
    replaceInput.focus();
  }
  findNext(1);
}

function replaceEverything(): void {
  const re = regex();
  const ta = active?.ta;
  if (!re || !ta) return;
  const { text, count } = replaceAll(ta.value, re, replaceInput.value);
  if (!count) { toast("No results"); return; }
  ta.focus();
  ta.setSelectionRange(0, ta.value.length);
  document.execCommand("insertText", false, text);
  toast(`Replaced ${count.toLocaleString()} occurrence${count === 1 ? "" : "s"}`);
  updateFindCount();
}

function wireFind(): void {
  findInput.addEventListener("input", () => { updateFindCount(); if (findInput.value) findNext(1, true); });
  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); findNext(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  });
  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); replaceOne(); }
    else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
  });
  const toggle = (id: string, key: "matchCase" | "wholeWord" | "wrap"): void => {
    $(id).addEventListener("click", () => {
      opts[key] = !opts[key];
      $(id).classList.toggle("on", opts[key]);
      $(id).setAttribute("aria-pressed", String(opts[key]));
      updateFindCount();
      findInput.focus();
    });
  };
  toggle("opt-case", "matchCase"); toggle("opt-word", "wholeWord"); toggle("opt-wrap", "wrap");
  $("find-next").addEventListener("click", () => findNext(1));
  $("find-prev").addEventListener("click", () => findNext(-1));
  $("find-close").addEventListener("click", closeFind);
  $("find-toggle").addEventListener("click", () => { setReplace($("replace-row").hidden); });
  $("replace-one").addEventListener("click", replaceOne);
  $("replace-all").addEventListener("click", replaceEverything);
}

/** A copy of the editor text with identical metrics, used to find where the selection sits on screen. */
function buildMirror(ta: HTMLTextAreaElement): HTMLElement | null {
  if (ta.value.length > 2_000_000) return null;
  const cs = getComputedStyle(ta);
  const wrap = ta.wrap !== "off";
  const inner = h("div", { class: "inner" }, ta.value.slice(0, ta.selectionStart), h("mark", null, ta.value.slice(ta.selectionStart, ta.selectionEnd) || "\u200b"), ta.value.slice(ta.selectionEnd));
  Object.assign(inner.style, { font: cs.font, letterSpacing: cs.letterSpacing, lineHeight: cs.lineHeight, tabSize: cs.tabSize, padding: cs.padding, whiteSpace: wrap ? "pre-wrap" : "pre", width: wrap ? `${ta.clientWidth}px` : "max-content", minHeight: "100%" });
  Object.assign(hl.style, { width: `${ta.clientWidth}px`, height: `${ta.clientHeight}px` });
  hl.replaceChildren(inner);
  hl.hidden = false;
  return inner;
}

/** Draws the selected match behind the editor while focus is elsewhere (the find box). */
function paintHighlight(): void {
  const ta = active?.ta;
  if (!ta || document.activeElement === ta || !findOpen() || ta.selectionStart === ta.selectionEnd || !buildMirror(ta)) { hl.hidden = true; return; }
  syncHighlight();
}
function syncHighlight(): void {
  const inner = hl.firstElementChild as HTMLElement | null;
  if (inner && active) inner.style.transform = `translate(${-active.ta.scrollLeft}px, ${-active.ta.scrollTop}px)`;
}

/** Scrolls the editor so the selection is visible; a textarea does not do this when its selection is set from code. */
function revealSelection(ta: HTMLTextAreaElement): void {
  const inner = buildMirror(ta);
  const mark = inner?.querySelector("mark");
  if (!inner || !mark) return;
  inner.style.transform = "none";
  const box = inner.getBoundingClientRect();
  const r = mark.getClientRects()[0] ?? mark.getBoundingClientRect();
  const top = r.top - box.top;
  const left = r.left - box.left;
  const lineH = r.height || 20;
  if (top < ta.scrollTop + lineH || top + lineH > ta.scrollTop + ta.clientHeight - lineH) ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
  if (ta.wrap === "off" && (left < ta.scrollLeft || left > ta.scrollLeft + ta.clientWidth - 60)) ta.scrollLeft = Math.max(0, left - ta.clientWidth / 3);
  hl.hidden = true;
}

/* ---------- go to, settings, zoom ---------- */

async function gotoLine(): Promise<void> {
  const ta = active?.ta;
  if (!ta) return;
  const total = ta.value.split("\n").length;
  const input = h("input", { type: "number", min: "1", value: String(lineCol(ta.value, ta.selectionEnd).line), "aria-label": "Line number" });
  const err = h("p", { style: "color:var(--danger);margin:8px 0 0;min-height:18px" });
  for (;;) {
    const r = await modal("Go to line", [h("div", { class: "fields", style: "grid-template-columns:100px 1fr" }, h("label", null, "Line number"), input), err], [{ id: "cancel", label: "Cancel" }, { id: "go", label: "Go to", primary: true }], input);
    if (r !== "go") { ta.focus(); return; }
    const n = Math.floor(Number(input.value));
    const at = n >= 1 ? lineStart(ta.value, n) : null;
    if (at === null) { err.textContent = `The line number must be between 1 and ${total.toLocaleString()}.`; continue; }
    selectRange(at, at);
    return;
  }
}

function applySettings(): void {
  document.documentElement.dataset.theme = settings.theme;
  editorsEl.style.setProperty("--editor-font", settings.fontFamily);
  editorsEl.style.setProperty("--editor-size", `${(settings.fontSize * settings.zoom) / 100}px`);
  $("statusbar").hidden = !settings.statusBar;
  for (const t of tabs) t.ta.wrap = settings.wordWrap ? "soft" : "off";
  updateStatus();
}

function patchSettings(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  void notes.setSettings(patch);
  applySettings();
}

function zoomBy(delta: number): void {
  const z = Math.max(20, Math.min(500, settings.zoom + delta));
  if (z !== settings.zoom) patchSettings({ zoom: z });
}

async function openSettings(): Promise<void> {
  const theme = h("select", null, ...(["dark", "light", "system"] as const).map((v) => h("option", { value: v, selected: settings.theme === v }, v === "system" ? "Use system setting" : v[0]!.toUpperCase() + v.slice(1))));
  const font = h("input", { type: "text", value: settings.fontFamily, list: "font-list", spellcheck: "false" });
  const fonts = h("datalist", { id: "font-list" }, ...["Cascadia Mono", "Consolas", "Courier New", "Menlo", "SF Mono", "DejaVu Sans Mono", "Segoe UI", "system-ui", "monospace"].map((f) => h("option", { value: f })));
  const size = h("input", { type: "number", min: "8", max: "72", value: String(settings.fontSize) });
  const check = (on: boolean): HTMLInputElement => h("input", { type: "checkbox", checked: on });
  const wrap = check(settings.wordWrap), bar = check(settings.statusBar), restore = check(settings.restoreSession);
  const row = (label: string, el: HTMLElement): Node[] => [h("label", null, label), el];
  const r = await modal("Settings", [h("div", { class: "fields" }, ...row("Theme", theme), ...row("Font", font), ...row("Font size", size), ...row("Word wrap", wrap), ...row("Status bar", bar), ...row("Restore tabs", restore)), fonts], [{ id: "cancel", label: "Cancel" }, { id: "save", label: "Save", primary: true }], theme);
  active?.ta.focus();
  if (r !== "save") return;
  patchSettings({
    theme: theme.value as Settings["theme"],
    fontFamily: font.value.trim() || DEFAULT_SETTINGS.fontFamily,
    fontSize: Math.max(8, Math.min(72, Math.round(Number(size.value)) || DEFAULT_SETTINGS.fontSize)),
    wordWrap: wrap.checked, statusBar: bar.checked, restoreSession: restore.checked,
  });
  queueSession();
}

/* ---------- menus ---------- */

function menuItems(which: string): Item[] {
  const t = active;
  const sel = !!t && t.ta.selectionStart !== t.ta.selectionEnd;
  if (which === "file") return [
    { label: "New tab", acc: "Ctrl+N", run: () => newTab() },
    { label: "New window", acc: "Ctrl+Shift+N", run: () => notes.newWindow() },
    { label: "Open…", acc: "Ctrl+O", run: () => void openDialog() },
    { sep: true },
    { label: "Save", acc: "Ctrl+S", run: () => t && void saveTab(t, false) },
    { label: "Save as…", acc: "Ctrl+Shift+S", run: () => t && void saveTab(t, true) },
    { label: "Save all", acc: "Ctrl+Alt+S", run: () => void saveAll() },
    { sep: true },
    { label: "Print…", acc: "Ctrl+P", run: () => void printActive() },
    { sep: true },
    { label: "Close tab", acc: "Ctrl+W", run: () => t && void closeTab(t) },
    { label: "Close window", acc: "Ctrl+Shift+W", run: () => notes.closeWindow() },
  ];
  if (which === "edit") return [
    { label: "Undo", acc: "Ctrl+Z", run: () => edit("undo") },
    { label: "Redo", acc: "Ctrl+Y", run: () => edit("redo") },
    { sep: true },
    { label: "Cut", acc: "Ctrl+X", disabled: !sel, run: () => edit("cut") },
    { label: "Copy", acc: "Ctrl+C", disabled: !sel, run: () => edit("copy") },
    { label: "Paste", acc: "Ctrl+V", run: () => edit("paste") },
    { label: "Delete", acc: "Del", disabled: !sel, run: () => edit("delete") },
    { sep: true },
    { label: "Find…", acc: "Ctrl+F", run: () => openFind(false) },
    { label: "Find next", acc: "F3", run: () => (regex() ? findNext(1) : openFind(false)) },
    { label: "Find previous", acc: "Shift+F3", run: () => (regex() ? findNext(-1) : openFind(false)) },
    { label: "Replace…", acc: "Ctrl+H", run: () => openFind(true) },
    { label: "Go to…", acc: "Ctrl+G", run: () => void gotoLine() },
    { sep: true },
    { label: "Select all", acc: "Ctrl+A", run: () => edit("selectAll") },
    { label: "Time/Date", acc: "F5", run: insertTimeDate },
  ];
  return [
    { label: "Zoom in", acc: "Ctrl++", run: () => zoomBy(10) },
    { label: "Zoom out", acc: "Ctrl+−", run: () => zoomBy(-10) },
    { label: "Restore default zoom", acc: "Ctrl+0", run: () => patchSettings({ zoom: 100 }) },
    { sep: true },
    { label: "Status bar", checked: settings.statusBar, run: () => patchSettings({ statusBar: !settings.statusBar }) },
    { label: "Word wrap", checked: settings.wordWrap, run: () => patchSettings({ wordWrap: !settings.wordWrap }) },
  ];
}

function wireMenus(): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".menu-btn")];
  let openBtn: HTMLButtonElement | null = null;
  const show = (b: HTMLButtonElement): void => {
    const r = b.getBoundingClientRect();
    openBtn?.classList.remove("open");
    openBtn = b;
    b.classList.add("open");
    openPopup(menuItems(b.dataset.menu!), r.left, r.bottom + 2, () => { b.classList.remove("open"); if (openBtn === b) openBtn = null; active?.ta.focus(); });
  };
  for (const b of buttons) {
    b.addEventListener("mousedown", (e) => { e.preventDefault(); if (openBtn === b) closePopup?.(); else show(b); });
    b.addEventListener("mouseenter", () => { if (openBtn && openBtn !== b) show(b); });
  }
  $("settings-btn").addEventListener("click", () => void openSettings());
  $("newtab").addEventListener("click", () => newTab());
  $("wmin").addEventListener("click", () => notes.minimize());
  $("wmax").addEventListener("click", () => notes.toggleMaximize());
  $("wclose").addEventListener("click", () => notes.closeWindow());
  $("titlebar").addEventListener("dblclick", (e) => { if ((e.target as HTMLElement).closest(".drag")) notes.toggleMaximize(); });
  $("st-zoom").addEventListener("click", () => patchSettings({ zoom: 100 }));
  $("st-eol").addEventListener("click", (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openPopup((["crlf", "lf", "cr"] as Eol[]).map((v) => ({ label: EOL_LABEL[v], checked: active?.eol === v, run: () => { if (active && active.eol !== v) { active.eol = v; active.dirty = true; renderTabs(); updateStatus(); queueSession(); } } })), r.left, r.top - 112);
  });
  $("st-enc").addEventListener("click", (e) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openPopup((["utf8", "utf8bom", "utf16le", "utf16be", "ansi"] as Encoding[]).map((v) => ({ label: ENCODING_LABEL[v], checked: active?.encoding === v, run: () => { if (active && active.encoding !== v) { active.encoding = v; active.dirty = true; renderTabs(); updateStatus(); queueSession(); } } })), Math.min(r.left, innerWidth - 240), r.top - 168);
  });
}

async function printActive(): Promise<void> {
  if (!active) return;
  $("print-area").textContent = active.ta.value;
  await notes.print();
  $("print-area").textContent = "";
}

/* ---------- keyboard ---------- */

function wireKeys(): void {
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (fn: () => void): void => { e.preventDefault(); fn(); };
    if (e.key === "F5") return run(insertTimeDate);
    if (e.key === "F3") return run(() => (regex() ? findNext(e.shiftKey ? -1 : 1) : openFind(false)));
    if (e.key === "Escape" && findOpen() && !modalRoot.childElementCount) return run(closeFind);
    if (!mod) return;
    if (e.altKey) { if (k === "s") run(() => void saveAll()); return; }
    switch (k) {
      case "n": return run(() => (e.shiftKey ? notes.newWindow() : void newTab()));
      case "o": return run(() => void openDialog());
      case "s": return run(() => active && void saveTab(active, e.shiftKey));
      case "w": return run(() => (e.shiftKey ? notes.closeWindow() : active && void closeTab(active)));
      case "p": return run(() => void printActive());
      case "f": return run(() => openFind(false));
      case "h": return run(() => openFind(true));
      case "g": return run(() => void gotoLine());
      case "=": case "+": return run(() => zoomBy(10));
      case "-": case "_": return run(() => zoomBy(-10));
      case "0": return run(() => patchSettings({ zoom: 100 }));
      case "tab": case "pagedown": case "pageup": {
        const dir = k === "pageup" || (k === "tab" && e.shiftKey) ? -1 : 1;
        return run(() => { if (active && tabs.length > 1) activate(tabs[(tabs.indexOf(active) + dir + tabs.length) % tabs.length]!); });
      }
    }
  }, true);
}

/* ---------- session ---------- */

let sessionTimer = 0;
function snapshot(): SessionData {
  return {
    active: Math.max(0, active ? tabs.indexOf(active) : 0),
    tabs: tabs.map((t) => ({ path: t.path, name: t.name, text: !t.path || t.dirty ? t.ta.value : null, dirty: t.dirty, encoding: t.encoding, eol: t.eol, selStart: t.ta.selectionStart, selEnd: t.ta.selectionEnd })),
  };
}
function queueSession(): void {
  if (!primary) return;
  clearTimeout(sessionTimer);
  sessionTimer = window.setTimeout(() => void flushSession(), 500);
}
async function flushSession(): Promise<void> {
  clearTimeout(sessionTimer);
  if (primary) await notes.saveSession(settings.restoreSession ? snapshot() : { tabs: [], active: 0 });
}

async function restore(session: SessionData | null): Promise<void> {
  if (session?.tabs.length) {
    const paths = session.tabs.filter((s) => s.path && !s.dirty).map((s) => s.path!);
    const loaded = new Map((await notes.readFiles(paths)).map((r) => [r.path, r]));
    const dirtyPaths = session.tabs.filter((s) => s.path && s.dirty).map((s) => s.path!);
    const mtimes = new Map(dirtyPaths.map((p, i) => [p, i]));
    const stats = await notes.statFiles(dirtyPaths);
    let activeTab: Tab | null = null;
    session.tabs.forEach((s, i) => {
      let tab: Tab | null = null;
      if (s.path && !s.dirty) {
        const r = loaded.get(s.path);
        if (r && !("error" in r)) tab = makeTab({ path: r.path, name: r.name, text: r.text, encoding: r.encoding, eol: r.eol, mtime: r.mtime });
      } else if (s.text !== null) {
        tab = makeTab({ path: s.path, name: s.name, text: s.text, encoding: s.encoding, eol: s.eol, dirty: s.dirty, mtime: s.path ? stats[mtimes.get(s.path)!] ?? null : null });
      }
      if (!tab) return;
      tab.ta.setSelectionRange(Math.min(s.selStart, tab.ta.value.length), Math.min(s.selEnd, tab.ta.value.length));
      if (i === session.active) activeTab = tab;
    });
    if (tabs.length) { activate(activeTab ?? tabs[0]!); return; }
  }
  newTab();
}

/* ---------- boot ---------- */

function wireWindow(): void {
  notes.onCloseRequest(async () => {
    const dirty = tabs.filter((t) => t.dirty);
    const keep = primary && settings.restoreSession;
    if (dirty.length && !keep) {
      for (const t of dirty) {
        activate(t);
        const r = await confirmSave(t);
        if (r === null) return;
        if (r === "save" && !(await saveTab(t, false))) return;
      }
    }
    await flushSession();
    notes.closeConfirmed();
  });
  notes.onOpenFiles((paths) => void openPaths(paths));
  notes.onPrimary(() => { primary = true; queueSession(); });
  notes.onMaximized(() => {});
  addEventListener("focus", () => void checkExternalChanges());
  addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); editorsEl.classList.add("dragover"); } });
  addEventListener("dragleave", (e) => { if (e.relatedTarget === null) editorsEl.classList.remove("dragover"); });
  addEventListener("drop", (e) => {
    editorsEl.classList.remove("dragover");
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void openPaths(files.map((f) => notes.pathForFile(f)).filter(Boolean));
  });
  tabsEl.addEventListener("wheel", (e) => { tabsEl.scrollLeft += e.deltaY + e.deltaX; }, { passive: true });
}

async function boot(): Promise<void> {
  const info: InitInfo = await notes.init();
  settings = info.settings;
  platform = info.platform;
  defaultEol = info.defaultEol;
  primary = info.primary;
  document.body.dataset.platform = platform;
  applySettings();
  wireMenus();
  wireFind();
  wireKeys();
  wireWindow();
  await restore(info.session);
  if (info.initialFiles.length) await openPaths(info.initialFiles);
}

void boot();
