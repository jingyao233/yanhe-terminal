import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("yanheDesktop", {
  minimize: () => ipcRenderer.invoke("window:minimize"),
  maximize: () => ipcRenderer.invoke("window:maximize"),
  close: () => ipcRenderer.invoke("window:close"),
  pickFile: (filters?: { name: string; extensions: string[] }[], multi?: boolean) =>
    ipcRenderer.invoke("dialog:pick-file", filters, multi),
  pickDirectory: () => ipcRenderer.invoke("dialog:pick-directory"),
  openPath: (targetPath: string) => ipcRenderer.invoke("shell:open-path", targetPath),
  openExternal: (url: string) => ipcRenderer.invoke("shell:open-external", url),
  importBitViaCas: () => ipcRenderer.invoke("cas:import-bit-schedule"),
  fetchYanheTokenViaLogin: () => ipcRenderer.invoke("yanhe:fetch-token-via-login"),
  openDetachedWindow: () => ipcRenderer.invoke("window:open-detached"),
  getUpdateMode: () => ipcRenderer.invoke("app:get-update-mode"),
  checkPackagedUpdate: (repo?: string, mirrorPrefix?: string) =>
    ipcRenderer.invoke("app:check-packaged-update", repo, mirrorPrefix),
  downloadPackagedUpdate: (mirrorPrefix?: string) =>
    ipcRenderer.invoke("app:download-packaged-update", mirrorPrefix),
  installPackagedUpdate: () => ipcRenderer.invoke("app:install-packaged-update"),
  relaunchApp: () => ipcRenderer.invoke("app:relaunch-source"),
  onUpdateEvent: (listener: (payload: any) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: any) => listener(payload);
    ipcRenderer.on("app:update-event", wrapped);
    return () => ipcRenderer.removeListener("app:update-event", wrapped);
  },
  downloadGpuPack: (repo?: string, mirrorPrefix?: string) =>
    ipcRenderer.invoke("gpu:download-pack", repo, mirrorPrefix),
  onGpuProgress: (listener: (payload: any) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: any) => listener(payload);
    ipcRenderer.on("gpu:progress", wrapped);
    return () => ipcRenderer.removeListener("gpu:progress", wrapped);
  },
  engineUrl: "http://127.0.0.1:18765",
  wsUrl: "ws://127.0.0.1:18765/ws/progress",
});
