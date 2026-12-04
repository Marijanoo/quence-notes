import type { Encoding, Eol } from "./text.ts";

export interface Settings {
  theme: "dark" | "light" | "system";
  fontFamily: string;
  fontSize: number;
  wordWrap: boolean;
  statusBar: boolean;
  restoreSession: boolean;
  zoom: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  fontFamily: "Cascadia Mono, Consolas, 'SF Mono', Menlo, 'DejaVu Sans Mono', monospace",
  fontSize: 14,
  wordWrap: true,
  statusBar: true,
  restoreSession: true,
  zoom: 100,
};

export interface LoadedFile { path: string; name: string; text: string; encoding: Encoding; eol: Eol; mtime: number }
export type LoadResult = LoadedFile | { path: string; error: string };

export interface SessionTab {
  path: string | null;
  name: string;
  /** Only kept for tabs that would otherwise lose work: untitled or modified. */
  text: string | null;
  dirty: boolean;
  encoding: Encoding;
  eol: Eol;
  selStart: number;
  selEnd: number;
}
export interface SessionData { tabs: SessionTab[]; active: number }

export interface InitInfo {
  settings: Settings;
  session: SessionData | null;
  initialFiles: string[];
  platform: NodeJS.Platform;
  primary: boolean;
  defaultEol: Eol;
}

export interface NotesApi {
  init(): Promise<InitInfo>;
  readFiles(paths: string[]): Promise<LoadResult[]>;
  openDialog(): Promise<string[]>;
  saveAsDialog(suggestedName: string): Promise<string | null>;
  writeFile(path: string, text: string, encoding: Encoding, eol: Eol): Promise<{ ok: true; mtime: number } | { ok: false; error: string }>;
  statFiles(paths: string[]): Promise<(number | null)[]>;
  setSettings(patch: Partial<Settings>): Promise<void>;
  saveSession(data: SessionData): Promise<void>;
  setTitle(title: string): void;
  edit(cmd: "undo" | "redo" | "cut" | "copy" | "paste" | "delete" | "selectAll"): void;
  print(): Promise<void>;
  newWindow(): void;
  showInFolder(path: string): void;
  pathForFile(file: File): string;
  minimize(): void;
  toggleMaximize(): void;
  closeWindow(): void;
  closeConfirmed(): void;
  onCloseRequest(cb: () => void): void;
  onOpenFiles(cb: (paths: string[]) => void): void;
  onMaximized(cb: (maximized: boolean) => void): void;
  onPrimary(cb: () => void): void;
}
