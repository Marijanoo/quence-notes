import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from "electron";
import { existsSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { DEFAULT_SETTINGS, type InitInfo, type LoadResult, type SessionData, type Settings } from "../src/shared/api.ts";
import { decodeBytes, detectEol, encodeText, applyEol, normalizeEol, type Encoding, type Eol } from "../src/shared/text.ts";

const MAX_BYTES = 128 * 1024 * 1024;
const defaultEol: Eol = process.platform === "win32" ? "crlf" : "lf";
const dataDir = (): string => app.getPath("userData");
const settingsFile = (): string => join(dataDir(), "settings.json");
const sessionFile = (): string => join(dataDir(), "session.json");

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; }
}
function writeJson(file: string, data: unknown): void {
  mkdirSync(dataDir(), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}

let settings: Settings = DEFAULT_SETTINGS;
interface WindowState { width: number; height: number; x?: number; y?: number; maximized?: boolean }
const windows = new Map<number, BrowserWindow>();
const closing = new Set<number>();
let primaryId: number | null = null;

function applyTheme(): void { nativeTheme.themeSource = settings.theme; }

function loadWindowState(): WindowState {
  return readJson<WindowState>(join(dataDir(), "window.json")) ?? { width: 1000, height: 700 };
}
function saveWindowState(win: BrowserWindow): void {
  const b = win.getNormalBounds();
  writeJson(join(dataDir(), "window.json"), { ...b, maximized: win.isMaximized() });
}

/** Files named on the command line, ignoring flags and anything that is not an existing file. */
function filesFromArgv(argv: string[]): string[] {
  return argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith("-") && existsSync(a) && statSync(a).isFile());
}

function createWindow(initialFiles: string[] = [], primary = false): BrowserWindow {
  const state = loadWindowState();
  const offset = windows.size * 28;
  const win = new BrowserWindow({
    width: state.width, height: state.height,
    x: state.x !== undefined ? state.x + offset : undefined, y: state.y !== undefined ? state.y + offset : undefined,
    minWidth: 520, minHeight: 320,
    frame: false, show: false,
    backgroundColor: settings.theme === "light" || (settings.theme === "system" && !nativeTheme.shouldUseDarkColors) ? "#f6f6f3" : "#2b2b30",
    icon: join(__dirname, "..", "dist", "logo.png"),
    webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  const id = win.id;
  windows.set(id, win);
  if (primary || primaryId === null) primaryId = id;
  pending.set(id, { initialFiles, primary: primaryId === id });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => { if (state.maximized && windows.size === 1) win.maximize(); win.show(); });
  win.on("maximize", () => win.webContents.send("maximized", true));
  win.on("unmaximize", () => win.webContents.send("maximized", false));
  win.on("close", (e) => {
    if (closing.has(id)) return;
    e.preventDefault();
    win.webContents.send("close-request");
  });
  win.on("closed", () => {
    windows.delete(id);
    closing.delete(id);
    pending.delete(id);
    if (primaryId === id) {
      primaryId = windows.keys().next().value ?? null;
      if (primaryId !== null) windows.get(primaryId)?.webContents.send("primary");
    }
  });
  void win.loadFile(join(__dirname, "..", "dist", "index.html"));
  return win;
}

const pending = new Map<number, { initialFiles: string[]; primary: boolean }>();
const winOf = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender);

ipcMain.handle("app:init", (e): InitInfo => {
  const win = winOf(e);
  const p = (win && pending.get(win.id)) ?? { initialFiles: [], primary: false };
  const primary = win ? primaryId === win.id : false;
  return {
    settings, defaultEol, platform: process.platform, primary,
    initialFiles: p.initialFiles,
    session: primary && settings.restoreSession ? readJson<SessionData>(sessionFile()) : null,
  };
});

async function loadOne(path: string): Promise<LoadResult> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { path, error: "That is not a file." };
    if (info.size > MAX_BYTES) return { path, error: "That file is too large to open (limit 128 MB)." };
    const { text, encoding } = decodeBytes(await readFile(path));
    const eol = detectEol(text, defaultEol);
    return { path, name: basename(path), text: normalizeEol(text), encoding, eol, mtime: info.mtimeMs };
  } catch (err) {
    return { path, error: (err as NodeJS.ErrnoException).code === "ENOENT" ? "The file no longer exists." : (err as Error).message };
  }
}
ipcMain.handle("files:read", (_e, paths: string[]) => Promise.all(paths.map(loadOne)));
ipcMain.handle("files:stat", (_e, paths: string[]) => Promise.all(paths.map((p) => stat(p).then((s) => s.mtimeMs, () => null))));

ipcMain.handle("files:open-dialog", async (e) => {
  const win = winOf(e);
  const opts: Electron.OpenDialogOptions = { properties: ["openFile", "multiSelections"], filters: [{ name: "Text documents", extensions: ["txt", "log", "md", "ini", "csv", "json"] }, { name: "All files", extensions: ["*"] }] };
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("files:save-dialog", async (e, name: string) => {
  const win = winOf(e);
  const opts: Electron.SaveDialogOptions = { defaultPath: name, filters: [{ name: "Text documents", extensions: ["txt"] }, { name: "All files", extensions: ["*"] }] };
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  return r.canceled || !r.filePath ? null : r.filePath;
});
ipcMain.handle("files:write", async (_e, path: string, text: string, encoding: Encoding, eol: Eol) => {
  try {
    await writeFile(path, encodeText(applyEol(text, eol), encoding));
    return { ok: true as const, mtime: (await stat(path)).mtimeMs };
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
});

ipcMain.handle("settings:set", (_e, patch: Partial<Settings>) => {
  settings = { ...settings, ...patch };
  writeJson(settingsFile(), settings);
  if (patch.theme) applyTheme();
});
ipcMain.handle("session:save", (e, data: SessionData) => {
  const win = winOf(e);
  if (win && win.id === primaryId) writeJson(sessionFile(), data);
});
ipcMain.handle("window:print", async (e) => { await new Promise<void>((done) => e.sender.print({ printBackground: false }, () => done())); });

ipcMain.on("window:title", (e, title: string) => winOf(e)?.setTitle(title));
ipcMain.on("edit:cmd", (e, cmd: "undo" | "redo" | "cut" | "copy" | "paste" | "delete" | "selectAll") => e.sender[cmd]());
ipcMain.on("window:new", () => { createWindow(); });
ipcMain.on("shell:show", (_e, path: string) => shell.showItemInFolder(path));
ipcMain.on("window:minimize", (e) => winOf(e)?.minimize());
ipcMain.on("window:maximize", (e) => { const w = winOf(e); if (w) (w.isMaximized() ? w.unmaximize() : w.maximize()); });
ipcMain.on("window:close", (e) => winOf(e)?.close());
ipcMain.on("window:close-confirmed", (e) => {
  const w = winOf(e);
  if (!w) return;
  if (windows.size === 1 || w.id === primaryId) saveWindowState(w);
  closing.add(w.id);
  w.close();
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const files = filesFromArgv(argv);
    const win = (primaryId !== null ? windows.get(primaryId) : undefined) ?? [...windows.values()][0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    if (files.length) win.webContents.send("open-files", files);
  });
  const macOpen: string[] = [];
  app.on("open-file", (e, path) => {
    e.preventDefault();
    const win = primaryId !== null ? windows.get(primaryId) : undefined;
    if (win) win.webContents.send("open-files", [path]);
    else macOpen.push(path);
  });
  app.on("window-all-closed", () => app.quit());
  void app.whenReady().then(() => {
    settings = { ...DEFAULT_SETTINGS, ...(readJson<Partial<Settings>>(settingsFile()) ?? {}) };
    applyTheme();
    createWindow([...filesFromArgv(process.argv), ...macOpen], true);
  });
}
