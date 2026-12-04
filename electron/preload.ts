import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { NotesApi } from "../src/shared/api.ts";

const api: NotesApi = {
  init: () => ipcRenderer.invoke("app:init"),
  readFiles: (paths) => ipcRenderer.invoke("files:read", paths),
  openDialog: () => ipcRenderer.invoke("files:open-dialog"),
  saveAsDialog: (name) => ipcRenderer.invoke("files:save-dialog", name),
  writeFile: (path, text, encoding, eol) => ipcRenderer.invoke("files:write", path, text, encoding, eol),
  statFiles: (paths) => ipcRenderer.invoke("files:stat", paths),
  setSettings: (patch) => ipcRenderer.invoke("settings:set", patch),
  saveSession: (data) => ipcRenderer.invoke("session:save", data),
  setTitle: (title) => ipcRenderer.send("window:title", title),
  edit: (cmd) => ipcRenderer.send("edit:cmd", cmd),
  print: () => ipcRenderer.invoke("window:print"),
  newWindow: () => ipcRenderer.send("window:new"),
  showInFolder: (path) => ipcRenderer.send("shell:show", path),
  pathForFile: (file) => webUtils.getPathForFile(file),
  minimize: () => ipcRenderer.send("window:minimize"),
  toggleMaximize: () => ipcRenderer.send("window:maximize"),
  closeWindow: () => ipcRenderer.send("window:close"),
  closeConfirmed: () => ipcRenderer.send("window:close-confirmed"),
  onCloseRequest: (cb) => { ipcRenderer.on("close-request", () => cb()); },
  onOpenFiles: (cb) => { ipcRenderer.on("open-files", (_e, paths: string[]) => cb(paths)); },
  onMaximized: (cb) => { ipcRenderer.on("maximized", (_e, m: boolean) => cb(m)); },
  onPrimary: (cb) => { ipcRenderer.on("primary", () => cb()); },
};

contextBridge.exposeInMainWorld("notes", api);
