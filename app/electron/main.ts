import { app, BrowserWindow, ipcMain, dialog, shell, net, screen } from "electron";
import { autoUpdater } from "electron-updater";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { buildMirrorOrder, downloadFileWithMirrors } from "./chunkDownloader";
import { registerAuthWindowHandlers } from "./authWindows";

let mainWindow: BrowserWindow | null = null;
let engineProcess: ChildProcess | null = null;
let isAppQuitting = false;
let engineRestartCount = 0;
let lastEngineStartMs = 0;
let engineRestartTimer: ReturnType<typeof setTimeout> | null = null;

const ENGINE_PORT = 18765;
const MAX_ENGINE_RESTARTS = 2;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });
}

function getAppRoot(): string {
  // In dev: app/dist-electron -> app/
  return path.resolve(__dirname, "..");
}

function startPythonEngine(): void {
  if (engineProcess && !engineProcess.killed) {
    return;
  }
  const appRoot = getAppRoot();
  const packagedExe = path.join(process.resourcesPath, "engine", "yanhe-engine.exe");
  const isPackagedMode = app.isPackaged && fs.existsSync(packagedExe);

  const venvPython = path.join(appRoot, "engine", ".venv", "Scripts", "python.exe");
  const pythonExec = fs.existsSync(venvPython) ? venvPython : "python";

  const spawnCmd = isPackagedMode ? packagedExe : pythonExec;
  const spawnArgs = isPackagedMode
    ? ["--host", "127.0.0.1", "--port", String(ENGINE_PORT)]
    : [
        "-m",
        "uvicorn",
        "yanhe_engine.server:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(ENGINE_PORT),
      ];
  const spawnCwd = isPackagedMode ? path.dirname(packagedExe) : path.join(appRoot, "engine");

  lastEngineStartMs = Date.now();
  const child = spawn(spawnCmd, spawnArgs, {
    cwd: spawnCwd,
    env: isPackagedMode
      ? {
          ...process.env,
          YANHE_RESOURCES_DIR: process.resourcesPath,
          YANHE_DATA_DIR: app.getPath("userData"),
        }
      : process.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  engineProcess = child;

  child.stdout?.on("data", (chunk) => {
    console.log(`[engine] ${chunk.toString().trim()}`);
  });
  child.stderr?.on("data", (chunk) => {
    console.error(`[engine] ${chunk.toString().trim()}`);
  });
  child.on("error", (err) => {
    console.error(`[engine] 后台引擎启动失败: ${err.message}`);
  });
  child.on("exit", (code, signal) => {
    if (engineProcess === child) {
      engineProcess = null;
    }
    if (isAppQuitting || code === 0) {
      return;
    }
    console.error(`[engine] 后台引擎意外退出 (退出码: ${code ?? "null"}, 信号: ${signal ?? "none"})`);
    if (Date.now() - lastEngineStartMs > 15000) {
      engineRestartCount = 0;
    }
    if (engineRestartCount < MAX_ENGINE_RESTARTS) {
      engineRestartCount += 1;
      console.error(`[engine] 1.5 秒后尝试自动重启后台引擎 (第 ${engineRestartCount}/${MAX_ENGINE_RESTARTS} 次)...`);
      if (engineRestartTimer) clearTimeout(engineRestartTimer);
      engineRestartTimer = setTimeout(() => {
        engineRestartTimer = null;
        if (!isAppQuitting) startPythonEngine();
      }, 1500);
    } else {
      console.error("[engine] 后台引擎连续异常退出，已停止自动重启，请检查后台日志");
    }
  });
}

function attachCmdContextMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", async (_event, params) => {
    const hasSelection = Boolean(params.selectionText && params.selectionText.length > 0);
    if (params.isEditable) {
      if (hasSelection) {
        win.webContents.copy();
        return;
      }
      try {
        await win.webContents.executeJavaScript(
          `(() => {
            const el = document.elementFromPoint(${Math.round(params.x)}, ${Math.round(params.y)});
            if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
              if (document.activeElement !== el) el.focus();
            }
          })();`
        );
      } catch {
        // ignore focus helper errors
      }
      win.webContents.paste();
      return;
    }
    if (hasSelection) {
      win.webContents.copy();
    }
  });
}

function getAppIconPath(): string | undefined {
  const candidates = [
    path.join(getAppRoot(), "build", "icon.png"),
    path.join(getAppRoot(), "dist", "icon.png"),
    path.join(process.resourcesPath || "", "icon.png"),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    frame: false,
    title: "延河终端",
    titleBarStyle: "hidden",
    backgroundColor: "#0b0d10",
    icon: getAppIconPath(),
    show: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  attachCmdContextMenu(mainWindow);

  const useDevServer = Boolean(process.env.VITE_DEV_SERVER_URL) || process.argv.includes("--dev");
  if (useDevServer) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || "http://localhost:5173");
  } else {
    const override = getActiveUiOverride();
    if (override) {
      mainWindow.loadFile(override.indexHtml);
    } else {
      mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
    }
  }
}

ipcMain.handle("window:minimize", () => mainWindow?.minimize());
ipcMain.handle("window:maximize", () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle("window:close", () => mainWindow?.close());
function refreshCursorAfterDialog(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.focus();
  mainWindow.webContents.focus();
  try {
    const pt = screen.getCursorScreenPoint();
    const bounds = mainWindow.getBounds();
    const x = Math.max(2, Math.min(bounds.width - 3, Math.round(pt.x - bounds.x)));
    const y = Math.max(2, Math.min(bounds.height - 3, Math.round(pt.y - bounds.y)));
    const nudge = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      // Move by 1px and back so Windows Chromium does not deduplicate the WM_SETCURSOR update as a no-op.
      mainWindow.webContents.sendInputEvent({ type: "mouseMove", x: x + 1, y });
      mainWindow.webContents.sendInputEvent({ type: "mouseMove", x, y });
    };
    setTimeout(nudge, 30);
    setTimeout(nudge, 120);
  } catch {
    // ignore cursor refresh helper errors
  }
}

ipcMain.handle("dialog:pick-file", async (_e, filters, multi = false) => {
  if (!mainWindow) return multi ? [] : null;
  const props: Array<"openFile" | "multiSelections"> = multi
    ? ["openFile", "multiSelections"]
    : ["openFile"];
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: props,
    filters: filters ?? [{ name: "Media / JSON", extensions: ["mp4", "mkv", "json"] }],
  });
  refreshCursorAfterDialog();
  if (multi) return res.canceled ? [] : res.filePaths;
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle("dialog:pick-directory", async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
  refreshCursorAfterDialog();
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle("shell:open-path", async (_e, targetPath: string) => {
  return shell.openPath(targetPath);
});
ipcMain.handle("shell:open-external", async (_e, url: string) => {
  // 只允许打开 https 链接，避免被界面拼出 file:// 之类的危险打开
  const target = String(url || "").trim();
  if (!/^https:\/\//i.test(target)) {
    return "仅支持打开 https 链接";
  }
  await shell.openExternal(target);
  return "";
});

// ==================== In-App Dual-Mode Updater (Smart UI Bundle + Full Installer + Mirror) ====================
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

const DEFAULT_GITHUB_OWNER = "jingyao233";
const DEFAULT_GITHUB_REPO = "yanhe-terminal";

interface PendingUiBundleInfo {
  version: string;
  base_hash: string;
  sha256: string;
  size: number;
  downloadUrl: string;
}

interface PendingFullInstallerInfo {
  version: string;
  fileName: string;
  downloadUrl: string;
  sha512?: string;
  size?: number;
}

let pendingUiBundle: PendingUiBundleInfo | null = null;
let pendingFullInstaller: PendingFullInstallerInfo | null = null;
let downloadedInstallerPath: string | null = null;
let pendingInstallMode: "ui_bundle" | "full_installer" = "full_installer";

function getLocalBaseHash(): string | null {
  try {
    const hashFile = path.join(__dirname, "../dist/base-hash.json");
    if (fs.existsSync(hashFile)) {
      const parsed = JSON.parse(fs.readFileSync(hashFile, "utf-8"));
      if (parsed?.base_hash) return String(parsed.base_hash);
    }
  } catch {
    // ignore
  }
  return null;
}

function getUiOverrideDir(): string {
  return path.join(app.getPath("userData"), "ui-override");
}

function getActiveUiOverride(): { indexHtml: string; version: string; baseHash: string } | null {
  if (!app.isPackaged) return null;
  try {
    const dir = getUiOverrideDir();
    const indexHtml = path.join(dir, "index.html");
    const metaPath = path.join(dir, "ui-meta.json");
    if (!fs.existsSync(indexHtml) || !fs.existsSync(metaPath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    const localBaseHash = getLocalBaseHash();
    if (!localBaseHash || meta?.base_hash !== localBaseHash) {
      // Base runtime changed (e.g., user installed a newer full .exe), discard stale override.
      fs.rmSync(dir, { recursive: true, force: true });
      return null;
    }
    return {
      indexHtml,
      version: String(meta?.version || app.getVersion()),
      baseHash: String(meta.base_hash),
    };
  } catch {
    return null;
  }
}

const AUTO_MIRROR = "auto";
// 并发抢答镜像池：ghfast.top、gh-proxy.com、github.akams.cn、githubproxy.cc、官方直连
const MIRROR_CANDIDATES = [
  "https://ghfast.top/",
  "https://gh-proxy.com/",
  "https://github.akams.cn/",
  "https://githubproxy.cc/",
  "",
];
const mirrorSpeedCache = new Map<string, string>();
let lastHealthyMirror: string | null = null;

function applyMirrorPrefix(rawUrl: string, mirrorPrefix?: string): string {
  const prefix = (mirrorPrefix || "").trim();
  if (!prefix || prefix === AUTO_MIRROR) return rawUrl;
  const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return `${normalized}${rawUrl}`;
}

// 优先走 Electron net.fetch，自动继承 Windows 系统代理 / Clash / 浏览器代理设置。
const appFetch: typeof fetch = (input, init) => {
  if (app.isReady()) {
    return net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1]);
  }
  return globalThis.fetch(input, init);
};

async function probeMirrorSpeed(rawUrl: string, prefix: string, timeoutMs = 3500): Promise<number> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await appFetch(applyMirrorPrefix(rawUrl, prefix), {
      headers: { Range: "bytes=0-262143", "User-Agent": "yanhe-mirror-probe" },
      signal: controller.signal,
    });
    if (!resp.ok && resp.status !== 206) return 0;
    const reader = resp.body?.getReader();
    let got = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value?.length || 0;
      if (got >= 131072) break;
    }
    const seconds = Math.max(0.08, (Date.now() - started) / 1000);
    return got > 0 ? got / seconds : 1024 / seconds;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveMirrorPrefix(rawUrl: string, preferred?: string): Promise<string> {
  // 用户明确选了某条线路就照办；选「自动」则并发实测挑最快，总耗时 <= 3.5s
  const wanted = (preferred || "").trim();
  if (wanted && wanted !== AUTO_MIRROR) return wanted;
  const cached = mirrorSpeedCache.get(rawUrl);
  if (cached !== undefined) return cached;

  const probes = await Promise.all(
    MIRROR_CANDIDATES.map(async (prefix) => ({
      prefix,
      speed: await probeMirrorSpeed(rawUrl, prefix, 3500),
    }))
  );
  let bestPrefix = lastHealthyMirror ?? "";
  let bestSpeed = 0;
  for (const item of probes) {
    if (item.speed > bestSpeed) {
      bestSpeed = item.speed;
      bestPrefix = item.prefix;
    }
  }
  if (bestSpeed > 0) {
    mirrorSpeedCache.set(rawUrl, bestPrefix);
    lastHealthyMirror = bestPrefix;
  }
  sendGpuEvent({
    type: "mirror",
    message: bestSpeed > 0
      ? `已并发选出最快线路（${bestPrefix || "官方直连"} · ${Math.round(bestSpeed / 1024)} KB/s）`
      : "各线路测速均不理想，已使用默认线路",
  });
  return bestPrefix;
}

async function raceFetchVerified<T>(
  rawUrl: string,
  preferred: string | undefined,
  validator: (resp: Response) => Promise<T | null>,
  timeoutMs = 6500
): Promise<{ data: T; prefix: string } | null> {
  const wanted = (preferred || "").trim();
  const baseOrder = Array.from(
    new Set([...(lastHealthyMirror !== null ? [lastHealthyMirror] : []), ...MIRROR_CANDIDATES])
  );
  // If user chose a specific mirror, try it first; if it fails/hijacks, auto-fallback to healthy pool.
  const tryPool = async (pool: string[]): Promise<{ data: T; prefix: string } | null> => {
    if (pool.length === 0) return null;
    if (pool.length === 1) {
      try {
        const resp = await appFetch(applyMirrorPrefix(rawUrl, pool[0]), {
          signal: AbortSignal.timeout(timeoutMs),
          headers: { "User-Agent": "yanhe-terminal-updater", "Cache-Control": "no-cache" },
        });
        if (!resp.ok) return null;
        const parsed = await validator(resp);
        if (parsed !== null) {
          lastHealthyMirror = pool[0];
          return { data: parsed, prefix: pool[0] };
        }
      } catch {
        return null;
      }
      return null;
    }

    const controllers = pool.map(() => new AbortController());
    const timer = setTimeout(() => {
      for (const c of controllers) c.abort();
    }, timeoutMs);

    try {
      const winner = await Promise.any(
        pool.map(async (prefix, i) => {
          const resp = await appFetch(applyMirrorPrefix(rawUrl, prefix), {
            signal: controllers[i].signal,
            headers: { "User-Agent": "yanhe-terminal-updater", "Cache-Control": "no-cache" },
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const parsed = await validator(resp);
          if (parsed === null) throw new Error("Invalid mirror payload");
          return { data: parsed, prefix, idx: i };
        })
      );
      controllers.forEach((c, i) => {
        if (i !== winner.idx) c.abort();
      });
      lastHealthyMirror = winner.prefix;
      return { data: winner.data, prefix: winner.prefix };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  if (wanted && wanted !== AUTO_MIRROR) {
    const directRes = await tryPool([wanted]);
    if (directRes) return directRes;
    // Fallback to healthy pool when user's saved/selected mirror is dead (e.g. legacy ghproxy.net)
    return tryPool(baseOrder.filter((p) => p !== wanted));
  }
  return tryPool(baseOrder);
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface ParsedLatestYml {
  version: string;
  fileUrl: string;
  sha512?: string;
  size?: number;
}

function parseLatestYml(raw: string): ParsedLatestYml | null {
  const text = (raw || "").trim();
  if (!text || /^<!doctype|^<html/i.test(text)) return null;
  const verMatch = text.match(/^version:\s*['"]?([^\s'"]+)['"]?/m);
  if (!verMatch) return null;
  const version = verMatch[1].trim();
  const urlMatch = text.match(/^\s*-\s*url:\s*['"]?([^\r\n'"]+)['"]?/m);
  const pathMatch = text.match(/^path:\s*['"]?([^\r\n'"]+)['"]?/m);
  const fileUrl = (urlMatch?.[1] || pathMatch?.[1] || "").trim();
  if (!fileUrl) return null;
  const shaMatch = text.match(/^\s*sha512:\s*['"]?([^\s'"]+)['"]?/m);
  const sizeMatch = text.match(/^\s*size:\s*(\d+)/m);
  return {
    version,
    fileUrl,
    sha512: shaMatch?.[1]?.trim(),
    size: sizeMatch ? Number(sizeMatch[1]) : undefined,
  };
}

async function fetchWithMirrorFallback(
  rawUrl: string,
  preferred: string | undefined,
  init: RequestInit = {}
): Promise<Response | null> {
  const chosen = await resolveMirrorPrefix(rawUrl, preferred);
  const order = Array.from(new Set([chosen, ...MIRROR_CANDIDATES]));
  for (const prefix of order) {
    try {
      const resp = await appFetch(applyMirrorPrefix(rawUrl, prefix), init);
      if (resp.ok) {
        lastHealthyMirror = prefix;
        return resp;
      }
    } catch {
      // 换下一条线路重试
    }
  }
  return null;
}

function parseRepoSlug(repo?: string): { owner: string; repoName: string } {
  if (repo && repo.includes("/")) {
    const [o, r] = repo.split("/", 2);
    if (o?.trim() && r?.trim()) {
      return { owner: o.trim(), repoName: r.trim() };
    }
  }
  return { owner: DEFAULT_GITHUB_OWNER, repoName: DEFAULT_GITHUB_REPO };
}

function formatReleaseNotesText(raw: unknown): string {
  const str = typeof raw === "string"
    ? raw
    : Array.isArray(raw)
      ? raw.map((n: any) => n?.note || "").filter(Boolean).join("\n")
      : "";
  if (!str) return "";
  return str
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|h[1-6]|div|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<hr\s*\/?>/gi, "────────────────\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sendUpdateEvent(payload: Record<string, unknown>): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("app:update-event", payload);
  }
}

async function fetchLatestReleaseNotes(
  owner: string,
  repoName: string,
  version: string,
  mirrorPrefix?: string
): Promise<string> {
  const cleanVer = version.replace(/^v/i, "").trim();
  const tag = cleanVer ? `v${cleanVer}` : "";
  const cacheBust = Math.floor(Date.now() / 60000);

  // 1) Try GitHub Releases API directly (fast 3.5s timeout)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const apiUrl = tag
        ? `https://api.github.com/repos/${owner}/${repoName}/releases/tags/${tag}`
        : `https://api.github.com/repos/${owner}/${repoName}/releases/latest`;
      const resp = await appFetch(apiUrl, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "YanheTerminal-Updater/1.0",
        },
        signal: ctrl.signal,
      });
      if (resp.ok) {
        const data = (await resp.json()) as { body?: unknown };
        const formatted = formatReleaseNotesText(data?.body);
        if (formatted) return formatted;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fallback to mirrored RELEASE_NOTES.md
  }

  // 2) Fallback: race mirrors for tagged RELEASE_NOTES.md (works well in China)
  try {
    const ref = tag || "main";
    const rawNotesUrl = `https://raw.githubusercontent.com/${owner}/${repoName}/${ref}/RELEASE_NOTES.md?t=${cacheBust}`;
    const notesRaced = await raceFetchVerified(
      rawNotesUrl,
      mirrorPrefix,
      async (resp) => {
        const text = await resp.text();
        if (!text || /^\s*</.test(text)) return null;
        const formatted = formatReleaseNotesText(text);
        return formatted || null;
      },
      4500
    );
    if (notesRaced?.data) return notesRaced.data;
  } catch {
    // Leave caller fallback intact
  }

  return "";
}

autoUpdater.on("download-progress", (info) => {
  sendUpdateEvent({
    type: "progress",
    percent: Math.round(info.percent || 0),
    message: `正在下载完整安装包 (${Math.round(info.percent || 0)}%)...`,
  });
});

autoUpdater.on("update-downloaded", (info) => {
  pendingInstallMode = "full_installer";
  sendUpdateEvent({
    type: "downloaded",
    percent: 100,
    version: info.version,
    update_kind: "full_installer",
    message: `新版本 v${info.version} 完整安装包已就绪，点击「立即重启安装」即可升级！`,
  });
});

autoUpdater.on("error", (err) => {
  sendUpdateEvent({
    type: "error",
    message: `安装包更新异常：${err?.message || String(err)}`,
  });
});

ipcMain.handle("app:get-update-mode", () => {
  let localVersion = app.getVersion();
  if (app.isPackaged) {
    const override = getActiveUiOverride();
    if (override?.version) {
      localVersion = override.version;
    }
  } else {
    try {
      const pkgPath = path.join(getAppRoot(), "package.json");
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
        if (pkg?.version) localVersion = String(pkg.version);
      }
    } catch {
      // fallback to app.getVersion()
    }
  }
  return {
    mode: app.isPackaged ? "packaged" : "source",
    version: localVersion,
  };
});

ipcMain.handle("app:check-packaged-update", async (_e, repo?: string, mirrorPrefix?: string) => {
  const override = getActiveUiOverride();
  const localVersion = override?.version || app.getVersion();
  if (!app.isPackaged) {
    return {
      ok: false,
      local_version: localVersion,
      has_update: false,
      message: "当前处于源码运行模式，将自动使用源码直通车更新。",
    };
  }

  pendingUiBundle = null;
  pendingFullInstaller = null;
  downloadedInstallerPath = null;
  const { owner, repoName } = parseRepoSlug(repo);
  const localBaseHash = getLocalBaseHash();

  // 1. Try lightweight UI-bundle fast path first (parallel mirror race with JSON payload verification)
  let fastPrefix: string | undefined =
    mirrorPrefix && mirrorPrefix !== AUTO_MIRROR ? mirrorPrefix : undefined;
  try {
    const cacheBust = Math.floor(Date.now() / 60000);
    const rawManifestUrl = `https://github.com/${owner}/${repoName}/releases/latest/download/ui-bundle.json?t=${cacheBust}`;
    const raced = await raceFetchVerified(
      rawManifestUrl,
      mirrorPrefix,
      async (resp) => {
        try {
          const text = await resp.text();
          if (/^\s*</.test(text)) return null;
          const obj = JSON.parse(text) as {
            version?: string;
            base_hash?: string;
            file?: string;
            sha256?: string;
            size?: number;
          };
          return obj && typeof obj.version === "string" && obj.version.trim() ? obj : null;
        } catch {
          return null;
        }
      },
      6000
    );
    if (raced) {
      fastPrefix = raced.prefix;
      const manifest = raced.data;
      const remoteVer = String(manifest?.version || "").trim();
      if (remoteVer && compareSemver(remoteVer, localVersion) <= 0) {
        const notes = await fetchLatestReleaseNotes(owner, repoName, remoteVer, fastPrefix ?? mirrorPrefix);
        return {
          ok: true,
          local_version: localVersion,
          remote_version: remoteVer,
          has_update: false,
          update_kind: "none",
          release_notes: notes,
          current_release_notes: notes,
          message: `当前已是最新版本 (v${localVersion})`,
        };
      }
      if (
        remoteVer &&
        localBaseHash &&
        manifest?.base_hash === localBaseHash &&
        manifest?.sha256 &&
        manifest?.file
      ) {
        const rawZipUrl = `https://github.com/${owner}/${repoName}/releases/download/v${remoteVer}/${manifest.file}`;
        const sizeMb = Number(((manifest.size || 0) / (1024 * 1024)).toFixed(2));
        const [fetchedNotes, currentNotes] = await Promise.all([
          fetchLatestReleaseNotes(owner, repoName, remoteVer, fastPrefix ?? mirrorPrefix),
          fetchLatestReleaseNotes(owner, repoName, localVersion, fastPrefix ?? mirrorPrefix),
        ]);
        pendingUiBundle = {
          version: remoteVer,
          base_hash: String(manifest.base_hash),
          sha256: String(manifest.sha256),
          size: Number(manifest.size || 0),
          downloadUrl: rawZipUrl,
        };
        return {
          ok: true,
          local_version: localVersion,
          remote_version: remoteVer,
          has_update: true,
          update_kind: "ui_bundle",
          bundle_size_mb: sizeMb,
          release_notes:
            fetchedNotes || `轻量界面极速更新（约 ${sizeMb} MB，底层引擎无变动，无需重下完整安装包）`,
          current_release_notes: currentNotes,
          message: `发现轻量界面更新 v${remoteVer}（约 ${sizeMb} MB，秒级安装）`,
        };
      }
    }
  } catch {
    // Fall through to full installer check if ui-bundle.json is unavailable
  }

  // 2. Fallback to full installer by directly racing & verifying latest.yml (bypassing single-thread electron-updater timeout)
  try {
    const cacheBust = Math.floor(Date.now() / 60000);
    const baseReleaseUrl = `https://github.com/${owner}/${repoName}/releases/latest/download`;
    const ymlRaced = await raceFetchVerified(
      `${baseReleaseUrl}/latest.yml?t=${cacheBust}`,
      fastPrefix !== undefined ? fastPrefix : mirrorPrefix,
      async (resp) => parseLatestYml(await resp.text()),
      6500
    );
    if (!ymlRaced) {
      throw new Error("所有更新线路均无法获取有效版本清单，请检查网络连接或稍后重试");
    }
    const yml = ymlRaced.data;
    const remoteVer = yml.version;
    const hasUpdate = compareSemver(remoteVer, localVersion) > 0;
    if (hasUpdate) {
      const rawFileName = path.basename(yml.fileUrl) || `yanhe-terminal-setup-${remoteVer}.exe`;
      const downloadUrl = /^https?:\/\//i.test(yml.fileUrl)
        ? yml.fileUrl
        : `https://github.com/${owner}/${repoName}/releases/download/v${remoteVer}/${rawFileName}`;
      pendingFullInstaller = {
        version: remoteVer,
        fileName: rawFileName,
        downloadUrl,
        sha512: yml.sha512,
        size: yml.size,
      };
    }
    const [fetchedNotes, currentNotes] = hasUpdate
      ? await Promise.all([
          fetchLatestReleaseNotes(owner, repoName, remoteVer, ymlRaced.prefix ?? mirrorPrefix),
          fetchLatestReleaseNotes(owner, repoName, localVersion, ymlRaced.prefix ?? mirrorPrefix),
        ])
      : [
          await fetchLatestReleaseNotes(owner, repoName, remoteVer, ymlRaced.prefix ?? mirrorPrefix),
          "",
        ];
    return {
      ok: true,
      local_version: localVersion,
      remote_version: remoteVer,
      has_update: hasUpdate,
      update_kind: hasUpdate ? "full_installer" : "none",
      release_notes:
        fetchedNotes || (hasUpdate ? "GitHub Releases 完整安装包更新（支持多段并发高速下载）" : ""),
      current_release_notes: hasUpdate ? currentNotes : fetchedNotes,
      message: hasUpdate
        ? `发现完整安装包新版本 v${remoteVer}（含底层引擎更新）`
        : `当前已是最新版本 (v${localVersion})`,
    };
  } catch (err: any) {
    return {
      ok: false,
      local_version: localVersion,
      has_update: false,
      message: `检查安装包更新失败：${err?.message || String(err)}`,
    };
  }
});

ipcMain.handle("app:download-packaged-update", async (_e, mirrorPrefix?: string) => {
  if (pendingUiBundle) {
    const bundle = pendingUiBundle;
    const tempZip = path.join(app.getPath("temp"), "yanhe-ui-bundle.zip");
    const stagingDir = path.join(app.getPath("userData"), "ui-override-staging");
    const targetDir = getUiOverrideDir();
    try {
      sendUpdateEvent({
        type: "progress",
        percent: 8,
        message: `正在拉取轻量界面包 v${bundle.version}...`,
      });
      const resp = await fetchWithMirrorFallback(bundle.downloadUrl, mirrorPrefix, {
        signal: AbortSignal.timeout(120000),
        headers: { "User-Agent": "yanhe-terminal-updater", "Cache-Control": "no-cache" },
      });
      if (!resp || !resp.body) {
        throw new Error("下载失败（各线路均不可用），请稍后重试或改用直连");
      }
      const total = Number(resp.headers.get("content-length") || bundle.size || 0);
      const chunks: Buffer[] = [];
      let received = 0;
      const reader = resp.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const buf = Buffer.from(value);
          chunks.push(buf);
          received += buf.length;
          if (total > 0) {
            const pct = Math.min(92, Math.max(10, Math.round((received / total) * 90)));
            sendUpdateEvent({
              type: "progress",
              percent: pct,
              message: `正在下载轻量界面包 (${pct}%)...`,
            });
          }
        }
      }
      const fullBuf = Buffer.concat(chunks);
      const actualSha = crypto.createHash("sha256").update(fullBuf).digest("hex");
      if (actualSha !== bundle.sha256) {
        throw new Error("文件指纹校验失败（镜像站可能返回了异常页面），请切换镜像源或改用直连重试");
      }
      fs.writeFileSync(tempZip, fullBuf);

      fs.rmSync(stagingDir, { recursive: true, force: true });
      fs.mkdirSync(stagingDir, { recursive: true });
      sendUpdateEvent({
        type: "progress",
        percent: 95,
        message: "正在校验并解压轻量界面包...",
      });

      if (process.platform === "win32") {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `Expand-Archive -Path '${tempZip.replace(/'/g, "''")}' -DestinationPath '${stagingDir.replace(/'/g, "''")}' -Force`,
          ],
          { stdio: "ignore" }
        );
      } else {
        execFileSync("unzip", ["-o", "-q", tempZip, "-d", stagingDir], { stdio: "ignore" });
      }

      if (!fs.existsSync(path.join(stagingDir, "index.html"))) {
        throw new Error("解压后的界面包缺少 index.html，已保留原界面不受影响");
      }
      fs.writeFileSync(
        path.join(stagingDir, "ui-meta.json"),
        JSON.stringify(
          {
            version: bundle.version,
            base_hash: bundle.base_hash,
            updated_at: new Date().toISOString(),
          },
          null,
          2
        ),
        "utf-8"
      );

      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, targetDir);
      try {
        fs.unlinkSync(tempZip);
      } catch {
        // ignore temp cleanup failure
      }

      pendingInstallMode = "ui_bundle";
      sendUpdateEvent({
        type: "downloaded",
        percent: 100,
        version: bundle.version,
        update_kind: "ui_bundle",
        message: `轻量界面包 v${bundle.version} 已就绪，点击「立即重启生效」即可秒级切换！`,
      });
      return { ok: true };
    } catch (err: any) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      return { ok: false, message: err?.message || String(err) };
    }
  }

  if (pendingFullInstaller) {
    const installer = pendingFullInstaller;
    const destPath = path.join(app.getPath("temp"), installer.fileName);
    let lastPct = 1;
    try {
      pendingInstallMode = "full_installer";
      sendUpdateEvent({
        type: "progress",
        percent: 1,
        message: "正在初始化多段并发下载与镜像测速...",
      });
      await downloadFileWithMirrors({
        rawUrl: installer.downloadUrl,
        destPath,
        mirrors: buildMirrorOrder(
          lastHealthyMirror !== null ? lastHealthyMirror : mirrorPrefix,
          MIRROR_CANDIDATES
        ),
        expectedSha512: installer.sha512,
        expectedSize: installer.size,
        concurrency: 4,
        stallTimeoutMs: 8000,
        minSpeedBytesPerSec: 80 * 1024,
        userAgent: "yanhe-terminal-updater",
        fetchImpl: appFetch,
        onMirrorSwitch: ({ mirror, reason }) => {
          sendUpdateEvent({
            type: "progress",
            percent: lastPct,
            message: `${reason} → 尝试线路：${mirror}`,
          });
        },
        onProgress: ({ percent, speedBytesPerSec, mirror }) => {
          lastPct = Math.max(lastPct, percent);
          const speedText =
            speedBytesPerSec >= 1048576
              ? `${(speedBytesPerSec / 1048576).toFixed(2)} MB/s`
              : `${Math.max(1, Math.round(speedBytesPerSec / 1024))} KB/s`;
          sendUpdateEvent({
            type: "progress",
            percent: lastPct,
            message: `正在并发下载完整安装包 (${lastPct}% · ${speedText} · ${mirror})...`,
          });
        },
      });
      downloadedInstallerPath = destPath;
      sendUpdateEvent({
        type: "downloaded",
        percent: 100,
        version: installer.version,
        update_kind: "full_installer",
        message: `新版本 v${installer.version} 完整安装包已就绪（已校验完整性），点击「立即重启安装」即可升级`,
      });
      return { ok: true };
    } catch (err: any) {
      return { ok: false, message: `下载安装包失败：${err?.message || String(err)}` };
    }
  }

  try {
    pendingInstallMode = "full_installer";
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err: any) {
    return { ok: false, message: `下载安装包失败：${err?.message || String(err)}` };
  }
});

const GPU_PACK_MANIFEST = "gpu-pack.json";

function sendGpuEvent(payload: Record<string, unknown>): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("gpu:progress", payload);
  }
}

ipcMain.handle("gpu:download-pack", async (_e, repo?: string, mirrorPrefix?: string) => {
  // 下载可选的显卡加速包；下载、镜像、指纹校验与界面包走同一套机制
  const { owner, repoName } = parseRepoSlug(repo);
  // 加速包放在固定的 gpu-pack 标签下，跨版本复用，不必每次发版都重传 1 GB
  const releaseBase = `https://github.com/${owner}/${repoName}/releases/download/gpu-pack`;
  const zipPath = path.join(app.getPath("temp"), "yanhe-gpu-pack.zip");
  try {
    sendGpuEvent({ type: "progress", percent: 2, message: "正在获取显卡加速包清单（自动选择最快线路）..." });
    const manifestResp = await fetchWithMirrorFallback(`${releaseBase}/${GPU_PACK_MANIFEST}`, mirrorPrefix, {
      signal: AbortSignal.timeout(20000),
      headers: { "User-Agent": "yanhe-terminal-gpu-pack" },
    });
    if (!manifestResp) {
      throw new Error("获取加速包清单失败（各线路均不可用）：当前版本可能还未提供加速包，请稍后再试或改用本地安装");
    }
    const manifest = (await manifestResp.json()) as { file?: string; sha256?: string; size?: number };
    const fileName = String(manifest.file || "").trim();
    const expectedSha = String(manifest.sha256 || "").trim().toLowerCase();
    if (!fileName || !expectedSha) {
      throw new Error("加速包清单内容不完整（缺少文件名或校验码），已中止下载");
    }

    sendGpuEvent({ type: "progress", percent: 4, message: "正在多线程分片下载显卡加速包，请保持网络连接..." });
    const rawPackUrl = `${releaseBase}/${fileName}`;
    const expectedSize = Number(manifest.size || 0);
    let lastPct = 4;
    await downloadFileWithMirrors({
      rawUrl: rawPackUrl,
      destPath: zipPath,
      mirrors: buildMirrorOrder(
        lastHealthyMirror !== null ? lastHealthyMirror : mirrorPrefix,
        MIRROR_CANDIDATES
      ),
      expectedSha256: expectedSha,
      expectedSize,
      concurrency: 4,
      stallTimeoutMs: 12000,
      minSpeedBytesPerSec: 80 * 1024,
      userAgent: "yanhe-terminal-gpu-pack",
      fetchImpl: appFetch,
      onMirrorSwitch: ({ mirror, reason }) => {
        sendGpuEvent({
          type: "progress",
          percent: lastPct,
          message: `${reason} → 尝试线路：${mirror}`,
        });
      },
      onProgress: ({ receivedBytes, totalBytes, speedBytesPerSec, mirror }) => {
        const denom = totalBytes > 0 ? totalBytes : expectedSize;
        if (denom > 0) {
          lastPct = Math.min(96, Math.max(4, Math.round((receivedBytes / denom) * 92) + 4));
        } else {
          lastPct = Math.min(90, lastPct + 1);
        }
        const speedMb = speedBytesPerSec > 0 ? ` · ${(speedBytesPerSec / 1048576).toFixed(2)} MB/s` : "";
        const mbDone = (receivedBytes / 1048576).toFixed(0);
        const mbAll = denom > 0 ? ` / ${(denom / 1048576).toFixed(0)} MB` : " MB";
        const route = mirror ? ` · ${mirror}` : "";
        sendGpuEvent({
          type: "progress",
          percent: lastPct,
          message: `正在下载显卡加速包 (${lastPct}%) · ${mbDone}${mbAll}${speedMb}${route}`,
        });
      },
    });

    const finalSize = fs.existsSync(zipPath) ? fs.statSync(zipPath).size : 0;
    sendGpuEvent({ type: "progress", percent: 100, message: "加速包下载完成，正在安装..." });
    return {
      ok: true,
      path: zipPath,
      size_mb: Math.round((finalSize / 1048576) * 10) / 10,
      sha256: expectedSha,
    };
  } catch (err: any) {
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {
      // 清理失败不影响主流程
    }
    return { ok: false, message: err?.message || String(err) };
  }
});

ipcMain.handle("app:install-packaged-update", () => {
  isAppQuitting = true;
  if (engineRestartTimer) {
    clearTimeout(engineRestartTimer);
    engineRestartTimer = null;
  }
  if (engineProcess) {
    engineProcess.kill();
    engineProcess = null;
  }
  if (pendingInstallMode === "ui_bundle") {
    app.relaunch();
    app.exit(0);
    return true;
  }
  if (downloadedInstallerPath && fs.existsSync(downloadedInstallerPath)) {
    const child = spawn(downloadedInstallerPath, [], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    app.exit(0);
    return true;
  }
  autoUpdater.quitAndInstall(false, true);
  return true;
});

ipcMain.handle("app:relaunch-source", () => {
  isAppQuitting = true;
  if (engineRestartTimer) {
    clearTimeout(engineRestartTimer);
    engineRestartTimer = null;
  }
  if (engineProcess) {
    engineProcess.kill();
    engineProcess = null;
  }
  app.relaunch({ args: process.argv.slice(1) });
  app.exit(0);
  return true;
});

ipcMain.handle("window:open-detached", async () => {
  const child = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#0b0d10",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  attachCmdContextMenu(child);
  if (Boolean(process.env.VITE_DEV_SERVER_URL) || process.argv.includes("--dev")) {
    await child.loadURL(process.env.VITE_DEV_SERVER_URL || "http://localhost:5173");
  } else {
    const override = getActiveUiOverride();
    if (override) {
      await child.loadFile(override.indexHtml);
    } else {
      await child.loadFile(path.join(__dirname, "../dist/index.html"));
    }
  }
  return true;
});

registerAuthWindowHandlers(() => mainWindow);

app.whenReady().then(() => {
  // 先创建并显示主窗口，避免 677MB 引擎与窗口同时抢占首次扫盘 I/O 拖慢弹窗
  createWindow();
  let engineStarted = false;
  const bootEngineOnce = () => {
    if (engineStarted) return;
    engineStarted = true;
    startPythonEngine();
  };
  mainWindow?.webContents.once("did-finish-load", () => {
    setTimeout(bootEngineOnce, 250);
  });
  setTimeout(bootEngineOnce, 1200);

  // 异步清理历史版本遗留在 userData 下的 gpu-pack.zip 缓存，不阻塞启动首屏
  setTimeout(() => {
    for (const staleZip of [
      path.join(app.getPath("userData"), "gpu-pack.zip"),
      path.join(app.getPath("temp"), "yanhe-gpu-pack.zip"),
    ]) {
      try {
        if (fs.existsSync(staleZip)) fs.unlinkSync(staleZip);
      } catch {
        // ignore cleanup failure
      }
    }
  }, 5000);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  isAppQuitting = true;
  if (engineRestartTimer) {
    clearTimeout(engineRestartTimer);
    engineRestartTimer = null;
  }
});

app.on("window-all-closed", () => {
  isAppQuitting = true;
  if (engineRestartTimer) {
    clearTimeout(engineRestartTimer);
    engineRestartTimer = null;
  }
  if (engineProcess) {
    engineProcess.kill();
    engineProcess = null;
  }
  if (process.platform !== "darwin") app.quit();
});
