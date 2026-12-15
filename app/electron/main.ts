import { app, BrowserWindow, ipcMain, dialog, shell } from "electron";
import { autoUpdater } from "electron-updater";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { buildMirrorOrder, downloadFileWithMirrors } from "./chunkDownloader";

let mainWindow: BrowserWindow | null = null;
let engineProcess: ChildProcess | null = null;
let isAppQuitting = false;
let engineRestartCount = 0;
let lastEngineStartMs = 0;
let engineRestartTimer: ReturnType<typeof setTimeout> | null = null;

const ENGINE_PORT = 18765;
const MAX_ENGINE_RESTARTS = 2;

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
ipcMain.handle("dialog:pick-file", async (_e, filters) => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile"],
    filters: filters ?? [{ name: "Media / JSON", extensions: ["mp4", "mkv", "json"] }],
  });
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle("dialog:pick-directory", async () => {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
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
// 并发抢答镜像池：ghfast.top、gh-proxy.com、githubproxy.cc、官方直连、ghproxy.net 兜底
const MIRROR_CANDIDATES = [
  "https://ghfast.top/",
  "https://gh-proxy.com/",
  "https://githubproxy.cc/",
  "",
  "https://ghproxy.net/",
];
const mirrorSpeedCache = new Map<string, string>();
let lastHealthyMirror: string | null = null;

function applyMirrorPrefix(rawUrl: string, mirrorPrefix?: string): string {
  const prefix = (mirrorPrefix || "").trim();
  if (!prefix || prefix === AUTO_MIRROR) return rawUrl;
  const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return `${normalized}${rawUrl}`;
}

async function probeMirrorSpeed(rawUrl: string, prefix: string, timeoutMs = 3500): Promise<number> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(applyMirrorPrefix(rawUrl, prefix), {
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

async function raceFetchWithMirrors(
  rawUrl: string,
  preferred?: string,
  timeoutMs = 5500
): Promise<{ resp: Response; prefix: string } | null> {
  const wanted = (preferred || "").trim();
  const candidates =
    wanted && wanted !== AUTO_MIRROR
      ? [wanted]
      : Array.from(new Set([...(lastHealthyMirror !== null ? [lastHealthyMirror] : []), ...MIRROR_CANDIDATES]));

  if (candidates.length === 1) {
    try {
      const resp = await fetch(applyMirrorPrefix(rawUrl, candidates[0]), {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "yanhe-terminal-updater", "Cache-Control": "no-cache" },
      });
      if (resp.ok) {
        lastHealthyMirror = candidates[0];
        return { resp, prefix: candidates[0] };
      }
    } catch {
      return null;
    }
    return null;
  }

  const controllers = candidates.map(() => new AbortController());
  const timer = setTimeout(() => {
    for (const c of controllers) c.abort();
  }, timeoutMs);

  try {
    const winner = await Promise.any(
      candidates.map(async (prefix, i) => {
        const resp = await fetch(applyMirrorPrefix(rawUrl, prefix), {
          signal: controllers[i].signal,
          headers: { "User-Agent": "yanhe-terminal-updater", "Cache-Control": "no-cache" },
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return { resp, prefix, idx: i };
      })
    );
    controllers.forEach((c, i) => {
      if (i !== winner.idx) c.abort();
    });
    lastHealthyMirror = winner.prefix;
    return { resp: winner.resp, prefix: winner.prefix };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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
      const resp = await fetch(applyMirrorPrefix(rawUrl, prefix), init);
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

  // 1. Try lightweight UI-bundle fast path first (parallel mirror race <= 5.5s)
  let fastPrefix: string | undefined =
    mirrorPrefix && mirrorPrefix !== AUTO_MIRROR ? mirrorPrefix : undefined;
  try {
    const cacheBust = Math.floor(Date.now() / 60000);
    const rawManifestUrl = `https://github.com/${owner}/${repoName}/releases/latest/download/ui-bundle.json?t=${cacheBust}`;
    const raced = await raceFetchWithMirrors(rawManifestUrl, mirrorPrefix, 5500);
    const resp = raced?.resp ?? null;
    if (raced) fastPrefix = raced.prefix;
    if (resp && resp.ok) {
      const manifest = (await resp.json()) as {
        version?: string;
        base_hash?: string;
        file?: string;
        sha256?: string;
        size?: number;
      };
      const remoteVer = String(manifest?.version || "").trim();
      if (remoteVer && remoteVer === localVersion) {
        return {
          ok: true,
          local_version: localVersion,
          remote_version: remoteVer,
          has_update: false,
          update_kind: "none",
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
          release_notes: `轻量界面极速更新（约 ${sizeMb} MB，底层引擎无变动，无需重下完整安装包）`,
          message: `发现轻量界面更新 v${remoteVer}（约 ${sizeMb} MB，秒级安装）`,
        };
      }
    }
  } catch {
    // Fall through to full installer check if ui-bundle.json is unavailable
  }

  // 2. Fallback to full installer via electron-updater (parallel probe latest.yml + hard 12s timeout)
  try {
    const baseReleaseUrl = `https://github.com/${owner}/${repoName}/releases/latest/download`;
    let resolvedPrefix = fastPrefix;
    if (resolvedPrefix === undefined) {
      const ymlRace = await raceFetchWithMirrors(`${baseReleaseUrl}/latest.yml`, mirrorPrefix, 5500);
      resolvedPrefix = ymlRace?.prefix ?? "";
    }
    if (resolvedPrefix && resolvedPrefix.trim()) {
      autoUpdater.setFeedURL({
        provider: "generic",
        url: applyMirrorPrefix(baseReleaseUrl, resolvedPrefix),
      });
    } else {
      autoUpdater.setFeedURL({ provider: "github", owner, repo: repoName });
    }
    const res = await Promise.race([
      autoUpdater.checkForUpdates(),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error("连接 GitHub 检查更新超时，请在设置中切换加速镜像后重试")), 12000)
      ),
    ]);
    const remoteVer = res?.updateInfo?.version || localVersion;
    const hasUpdate = Boolean(res?.updateInfo && remoteVer !== localVersion);
    if (hasUpdate) {
      const primaryFile = res?.updateInfo?.files?.[0];
      const rawFileName = primaryFile?.url ? path.basename(primaryFile.url) : `yanhe-terminal-setup-${remoteVer}.exe`;
      const downloadUrl =
        primaryFile?.url && /^https?:\/\//i.test(primaryFile.url)
          ? primaryFile.url
          : `https://github.com/${owner}/${repoName}/releases/download/v${remoteVer}/${rawFileName}`;
      pendingFullInstaller = {
        version: remoteVer,
        fileName: rawFileName,
        downloadUrl,
        sha512: primaryFile?.sha512,
        size: primaryFile?.size,
      };
    }
    const notesRaw = res?.updateInfo?.releaseNotes;
    const releaseNotes = formatReleaseNotesText(notesRaw);
    return {
      ok: true,
      local_version: localVersion,
      remote_version: remoteVer,
      has_update: hasUpdate,
      update_kind: hasUpdate ? "full_installer" : "none",
      release_notes: releaseNotes || "GitHub Releases 完整安装包更新（含底层引擎）",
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
        mirrors: buildMirrorOrder(mirrorPrefix, MIRROR_CANDIDATES),
        expectedSha512: installer.sha512,
        expectedSize: installer.size,
        concurrency: 4,
        stallTimeoutMs: 8000,
        minSpeedBytesPerSec: 80 * 1024,
        userAgent: "yanhe-terminal-updater",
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
  const zipPath = path.join(app.getPath("userData"), "gpu-pack.zip");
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

    sendGpuEvent({ type: "progress", percent: 4, message: "正在下载显卡加速包，请保持网络连接..." });
    const resp = await fetchWithMirrorFallback(`${releaseBase}/${fileName}`, mirrorPrefix, {
      signal: AbortSignal.timeout(1000 * 60 * 60),
      headers: { "User-Agent": "yanhe-terminal-gpu-pack" },
    });
    if (!resp || !resp.body) {
      throw new Error("加速包下载失败（各线路均不可用），请稍后重试或改用「从本地文件安装」");
    }

    const total = Number(resp.headers.get("content-length") || manifest.size || 0);
    const hash = crypto.createHash("sha256");
    let received = 0;
    let lastEmit = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += chunk.length;
        hash.update(chunk);
        const now = Date.now();
        if (now - lastEmit >= 400) {
          lastEmit = now;
          if (total > 0) {
            const pct = Math.min(96, Math.max(4, Math.round((received / total) * 92) + 4));
            sendGpuEvent({
              type: "progress",
              percent: pct,
              message: `正在下载显卡加速包 (${pct}%) · 已下载 ${(received / 1048576).toFixed(0)} MB`,
            });
          } else {
            sendGpuEvent({
              type: "progress",
              percent: 50,
              message: `正在下载显卡加速包 · 已下载 ${(received / 1048576).toFixed(0)} MB`,
            });
          }
        }
        cb(null, chunk);
      },
    });

    await pipeline(Readable.fromWeb(resp.body as any), meter, fs.createWriteStream(zipPath));

    const actualSha = hash.digest("hex");
    if (actualSha !== expectedSha) {
      throw new Error("加速包指纹校验失败（镜像站可能返回了异常页面），请切换镜像源或改用直连重试");
    }

    sendGpuEvent({ type: "progress", percent: 100, message: "加速包下载完成，正在安装..." });
    return {
      ok: true,
      path: zipPath,
      size_mb: Math.round((received / 1048576) * 10) / 10,
      sha256: actualSha,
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
    await child.loadFile(path.join(__dirname, "../dist/index.html"));
  }
  return true;
});

ipcMain.handle("yanhe:fetch-token-via-login", async () => {
  if (!mainWindow) return { canceled: true };

  return await new Promise<{ canceled?: boolean; token?: string; error?: string }>((resolve) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let clearedStaleOnce = false;

    const finish = (res: { canceled?: boolean; token?: string; error?: string }) => {
      if (settled) return;
      settled = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (!authWin.isDestroyed()) {
        authWin.close();
      }
      resolve(res);
    };

    const authWin = new BrowserWindow({
      parent: mainWindow ?? undefined,
      width: 1120,
      height: 760,
      title: "延河课堂登录 — 登录成功后自动提取 Token 并保存",
      autoHideMenuBar: true,
      webPreferences: {
        partition: "persist:bit-cas",
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    const tryExtractToken = async () => {
      if (settled || authWin.isDestroyed()) return;
      const url = authWin.webContents.getURL();
      if (!url.startsWith("https://www.yanhekt.cn") && !url.startsWith("https://yanhekt.cn")) {
        return;
      }
      try {
        const result = (await authWin.webContents.executeJavaScript(
          `(() => {
            try {
              const raw = localStorage.getItem("auth");
              if (!raw) return { status: "empty" };
              const parsed = JSON.parse(raw);
              const tok = String(parsed?.token || "").trim();
              if (!tok || tok === "undefined" || tok === "null") return { status: "empty" };
              const parts = tok.split(".");
              if (parts.length === 3) {
                try {
                  const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
                  const payload = JSON.parse(atob(b64));
                  if (payload?.exp && payload.exp * 1000 < Date.now() + 60000) {
                    return { status: "expired" };
                  }
                } catch {}
              }
              return { status: "ok", token: tok };
            } catch {
              return { status: "empty" };
            }
          })()`
        )) as { status: string; token?: string };

        if (result?.status === "ok" && result.token) {
          finish({ token: result.token });
        } else if (result?.status === "expired" && !clearedStaleOnce) {
          clearedStaleOnce = true;
          await authWin.webContents.executeJavaScript(
            `localStorage.removeItem("auth"); location.reload();`
          );
        }
      } catch {
        // page may be navigating
      }
    };

    authWin.on("closed", () => {
      finish({ canceled: true });
    });

    authWin.webContents.on("did-finish-load", () => {
      void tryExtractToken();
    });

    pollTimer = setInterval(() => {
      void tryExtractToken();
    }, 1200);

    void authWin.loadURL("https://www.yanhekt.cn/").catch((err) => {
      finish({ error: err?.message || String(err) });
    });
  });
});

ipcMain.handle("cas:import-bit-schedule", async () => {
  if (!mainWindow) return { canceled: true, items: [] };

  return await new Promise<{ canceled?: boolean; error?: string; items: any[] }>((resolve) => {
    let settled = false;
    const trackedWindows = new Set<BrowserWindow>();
    let scanTimer: ReturnType<typeof setInterval> | null = null;

    const finish = (res: { canceled?: boolean; error?: string; items: any[] }) => {
      if (settled) return;
      settled = true;
      if (scanTimer) {
        clearInterval(scanTimer);
        scanTimer = null;
      }
      for (const win of trackedWindows) {
        if (!win.isDestroyed()) win.close();
      }
      trackedWindows.clear();
      resolve(res);
    };

    const casWin = new BrowserWindow({
      parent: mainWindow ?? undefined,
      width: 1120,
      height: 780,
      title: "北京理工大学统一身份认证 (CAS) — 登录后自动扫描导入考试安排",
      autoHideMenuBar: true,
      webPreferences: {
        partition: "persist:bit-cas",
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    // Scan a single WebFrameMain (works across cross-origin iframes!)
    const extractExamScript = `
      (() => {
        const items = [];
        const seenKeys = new Set();
        const normText = (s) => (s || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
        const normalizeDate = (s) => {
          const m = (s || '').match(/(\\d{4})[-年/.](\\d{1,2})[-月/.](\\d{1,2})日?/);
          return m ? m[1] + '-' + m[2].padStart(2,'0') + '-' + m[3].padStart(2,'0') : '';
        };
        const normalizeTimes = (s) => {
          const clean = (s || '').replace(/：/g, ':').replace(/[－—~至]/g, '-');
          const m = clean.match(/(\\d{1,2}:\\d{2})\\s*-\\s*(\\d{1,2}:\\d{2})/);
          if (m) return [m[1].padStart(5, '0'), m[2].padStart(5, '0')];
          const single = clean.match(/(\\d{1,2}:\\d{2})/);
          if (single) {
            const [hh, mm] = single[1].split(':').map(Number);
            const endH = String(Math.min(23, hh + 2)).padStart(2, '0');
            return [single[1].padStart(5, '0'), endH + ':' + String(mm).padStart(2, '0')];
          }
          return null;
        };
        const pushItem = (course, date, times, location) => {
          if (!date) return;
          const cleanCourse = normText(course) || '考试安排';
          const cleanLoc = normText(location);
          const start_time = times ? times[0] : '09:00';
          const end_time = times ? times[1] : '11:00';
          const key = cleanCourse + '|' + date + '|' + start_time;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          items.push({
            kind: 'exam',
            course_name: cleanCourse,
            title: '考试安排',
            date,
            start_time,
            end_time,
            location: cleanLoc,
          });
        };

        const findColIndex = (headers, terms) =>
          headers.findIndex(h => terms.some(t => h.includes(t)));

        const parseRowsWithHeaders = (headers, dataRows) => {
          if (!headers || headers.length < 2) return;
          const courseCol = findColIndex(headers, ['课程名称', '考试课程', '课程', '科目']);
          const dateCol = findColIndex(headers, ['考试日期', '日期', '考试时间', '开考时间', '时间']);
          const timeCol = findColIndex(headers, ['时间段', '起止时间', '考试时间', '节次', '时间']);
          const placeCol = findColIndex(headers, ['考试地点', '考场', '地点', '教室', '校区']);
          const seatCol = findColIndex(headers, ['座位号', '座位']);
          if (courseCol < 0 && dateCol < 0) return;

          for (const row of dataRows) {
            const cells = Array.from(row.querySelectorAll('th,td')).map(x => normText(x.innerText));
            if (cells.length < 2) continue;
            const joined = cells.join(' ');
            const date = normalizeDate(dateCol >= 0 && cells[dateCol] ? cells[dateCol] : joined) || normalizeDate(joined);
            if (!date) continue;
            const timeSource = (timeCol >= 0 && cells[timeCol] ? cells[timeCol] : '') + ' ' + (dateCol >= 0 && cells[dateCol] ? cells[dateCol] : '') + ' ' + joined;
            const times = normalizeTimes(timeSource);
            const course = courseCol >= 0 && cells[courseCol] ? cells[courseCol] : cells[Math.min(2, cells.length - 1)];
            let location = placeCol >= 0 && cells[placeCol] ? cells[placeCol] : '';
            if (seatCol >= 0 && cells[seatCol]) {
              location = location ? (location + ' 座位' + cells[seatCol]) : ('座位' + cells[seatCol]);
            }
            pushItem(course, date, times, location);
          }
        };

        // 1) Standard tables & split header/body tables (ElementUI / AntD / bh-table / jqxGrid)
        const tables = Array.from(document.querySelectorAll('table'));
        for (let i = 0; i < tables.length; i++) {
          const table = tables[i];
          const rows = Array.from(table.querySelectorAll('tr'));
          if (rows.length === 0) continue;

          const firstCells = Array.from(rows[0].querySelectorAll('th,td')).map(x => normText(x.innerText));
          const hasHeaderTerms = findColIndex(firstCells, ['课程', '科目', '考试日期', '考试时间', '考场', '考试地点']) >= 0;

          if (rows.length >= 2 && hasHeaderTerms) {
            parseRowsWithHeaders(firstCells, rows.slice(1));
          } else if (!hasHeaderTerms && i > 0) {
            // Check if previous table(s) in same wrapper act as the split thead
            for (let p = i - 1; p >= Math.max(0, i - 2); p--) {
              const prevRows = Array.from(tables[p].querySelectorAll('tr'));
              if (prevRows.length === 0) continue;
              const prevHeaders = Array.from(prevRows[prevRows.length - 1].querySelectorAll('th,td')).map(x => normText(x.innerText));
              if (findColIndex(prevHeaders, ['课程', '科目', '考试日期', '考试时间', '考场', '考试地点']) >= 0) {
                parseRowsWithHeaders(prevHeaders, rows);
                break;
              }
            }
          }
        }

        // 2) Fallback A: Line-based parser on document.body.innerText (resilient to any div/card nesting in BIT studentWdksapApp)
        if (items.length === 0 && document.body) {
          const lines = (document.body.innerText || '').split(/\\r?\\n/).map(normText).filter(Boolean);
          for (let idx = 0; idx < lines.length; idx++) {
            const line = lines[idx];
            if (!/(考试时间|开考时间|时间[：:])/.test(line) && !normalizeDate(line)) continue;
            const date = normalizeDate(line);
            const times = normalizeTimes(line);
            if (!date || !times) continue;

            // Search upwards 1..4 lines for course name
            let course = '';
            for (let up = idx - 1; up >= Math.max(0, idx - 4); up--) {
              const prev = lines[up];
              if (/^(考试时间|主讲教师|考试地点|考场|座位|考生须知|已完成考试|未完成考试|已排考试)/.test(prev)) continue;
              const bracketMatch = prev.match(/^[A-Za-z0-9_-]+\\[([^\\]]+)\\]/);
              if (bracketMatch) {
                course = bracketMatch[1].trim();
                break;
              }
              if (!normalizeDate(prev) && prev.length >= 2 && prev.length <= 60) {
                course = prev.replace(/\\s*[（(]本[)）].*$/, '').trim();
                break;
              }
            }

            // Search downwards 1..5 lines for location
            let location = '';
            for (let dn = idx + 1; dn <= Math.min(lines.length - 1, idx + 5); dn++) {
              const next = lines[dn];
              if (/^[A-Za-z0-9_-]+\\[/.test(next) || /^(考试时间)/.test(next)) break;
              const locMatch = next.match(/^(?:考试地点|考场|地点|教室)[：:]\\s*(.+)$/);
              if (locMatch) {
                location = locMatch[1].trim();
                break;
              }
            }
            pushItem(course || '考试安排', date, times, location);
          }
        }

        // 2b) Fallback B: Innermost-container exam block parser
        if (items.length === 0) {
          const allBlocks = Array.from(document.querySelectorAll('div, li, section, article, tr'));
          const hasExamDateTime = (el) => {
            const t = normText(el.innerText);
            return t.length > 0 && t.length <= 350 && Boolean(normalizeDate(t)) && Boolean(normalizeTimes(t)) && /(考试时间|考试地点|考场|教室|座位|考试)/.test(t);
          };
          for (const block of allBlocks) {
            if (!hasExamDateTime(block)) continue;
            const hasMatchingChild = Array.from(block.children).some(ch => hasExamDateTime(ch));
            if (hasMatchingChild) continue;

            const rawLines = (block.innerText || '').split(/\\n+/).map(normText).filter(Boolean);
            const fullText = rawLines.join(' ');
            const date = normalizeDate(fullText);
            const times = normalizeTimes(fullText);
            if (!date || !times) continue;

            let course = '';
            for (const line of rawLines) {
              if (/^(考试时间|主讲教师|考试地点|考场|座位|考生须知|已完成考试|未完成考试)/.test(line)) continue;
              const bracketMatch = line.match(/^[A-Za-z0-9_-]+\\[([^\\]]+)\\]/);
              if (bracketMatch) {
                course = bracketMatch[1].trim();
                break;
              }
              if (!normalizeDate(line) && line.length >= 2 && line.length <= 50) {
                course = line.replace(/\\s*[（(]本[)）].*$/, '').trim();
                break;
              }
            }

            let location = '';
            const locMatch = fullText.match(/考试地点[：:]\\s*([^\\s]+)/) || fullText.match(/(?:考场|教室)[：:]\\s*([^\\s]+)/);
            if (locMatch) {
              location = locMatch[1].trim();
            } else {
              const locLine = rawLines.find(l => /(教室|考场|校区|教楼|楼\\d+|室)/.test(l) && !l.includes(course));
              if (locLine) location = locLine.replace(/^(考试地点|地点|教室|考场)[：:]\\s*/, '').trim();
            }

            pushItem(course || '考试安排', date, times, location);
          }
        }

        // 3) Auto-navigate BIT ehall portal -> "我的考试安排" -> "进入服务" -> expand "未完成考试"
        const host = location.hostname || '';
        const isAuthPage = host.includes('login') || host.includes('sso') || host.includes('auth');
        let autoClicked = false;

        if (items.length === 0 && !isAuthPage && host.includes('bit.edu.cn')) {
          const bodyText = document.body ? (document.body.innerText || '') : '';
          // 3a) On studentWdksapApp: auto-expand "未完成考试(N)" if collapsed
          if (location.href.includes('studentWdksapApp') || bodyText.includes('已排考试')) {
            const now = Date.now();
            if (!window.__yanheLastExpandTry || now - window.__yanheLastExpandTry > 3000) {
              const headers = Array.from(document.querySelectorAll('div, span, a, button, li, p, h3, h4'));
              const unfinished = headers.find(el => {
                if (el.children.length > 5) return false;
                const t = normText(el.innerText);
                return /^未完成考试\\s*[（(][1-9]\\d*[)）]$/.test(t);
              });
              if (unfinished) {
                window.__yanheLastExpandTry = now;
                autoClicked = true;
                unfinished.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                if (unfinished.parentElement) {
                  unfinished.parentElement.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                }
              }
            }
          } else {
            // 3b) On ehall portal modal: click "进入服务" button if visible
            if (!window.__yanheClickedEnterService) {
              const btns = Array.from(document.querySelectorAll('button, a, [role="button"], span, div'));
              const enterBtn = btns.find(el => {
                if (el.children.length > 2) return false;
                const t = normText(el.innerText);
                const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                return t === '进入服务' && (!rect || (rect.width > 0 && rect.height > 0));
              });
              if (enterBtn) {
                window.__yanheClickedEnterService = true;
                autoClicked = true;
                enterBtn.click();
              }
            }

            // 3c) On ehall portal home: click "我的考试安排" / "考试安排" tile
            if (!autoClicked && !window.__yanheClickedPortalTile) {
              const examKeywords = ['我的考试安排', '考试安排', '我的考试', '考试查询', '期末考试安排', '本科生考试安排', '学生考试安排', '考试信息'];
              const candidates = Array.from(document.querySelectorAll('a, button, [role="button"], .app-item, .bh-card, .service-item, li, span, div'));
              const target = candidates.find(el => {
                if (el.children.length > 4) return false;
                const firstLine = ((el.innerText || '').split(/\\n/)[0] || '').trim();
                const titleAttr = (el.getAttribute('title') || el.getAttribute('aria-label') || '').trim();
                return examKeywords.some(k => firstLine === k || titleAttr === k || (firstLine.length <= 16 && firstLine.includes(k)));
              });
              if (target) {
                window.__yanheClickedPortalTile = true;
                autoClicked = true;
                target.click();
              }
            }
          }
        }

        return {
          items,
          autoClicked,
          url: location.href,
          isAuthPage,
          tableCount: tables.length,
          tableHeaders: tables.slice(0, 5).map(t => {
            const r = t.querySelector('tr');
            return r ? Array.from(r.querySelectorAll('th,td')).map(x => normText(x.innerText)).slice(0, 10) : [];
          }),
          bodySample: isAuthPage ? '' : normText(document.body ? document.body.innerText : '').slice(0, 300),
        };
      })();
    `;

    const injectOverlayScript = `
      (() => {
        if (document.getElementById('__yanhe_cas_bar')) return;
        if (!document.body) return;
        const bar = document.createElement('div');
        bar.id = '__yanhe_cas_bar';
        bar.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483647;background:rgba(15,23,42,0.92);color:#f8fafc;border:1px solid rgba(56,189,248,0.45);border-radius:10px;padding:10px 14px;font-family:system-ui,-apple-system,sans-serif;font-size:12px;box-shadow:0 8px 24px rgba(0,0,0,0.35);display:flex;align-items:center;gap:8px;backdrop-filter:blur(8px);';
        const statusSpan = document.createElement('span');
        statusSpan.id = '__yanhe_cas_status';
        statusSpan.textContent = '延河课堂：自动扫描已开启（登录后请打开“考试安排”）';
        const scanBtn = document.createElement('button');
        scanBtn.textContent = '立即扫描';
        scanBtn.style.cssText = 'background:#0284c7;color:#fff;border:none;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:12px;font-weight:600;';
        scanBtn.onclick = () => {
          statusSpan.textContent = '正在扫描当前页面及子框架...';
          console.log('__YANHE_SCAN_NOW__');
        };
        const diagBtn = document.createElement('button');
        diagBtn.textContent = '复制诊断';
        diagBtn.title = '若已打开考试页面仍未自动导入，可点击复制页面结构信息';
        diagBtn.style.cssText = 'background:rgba(255,255,255,0.12);color:#e2e8f0;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:4px 8px;cursor:pointer;font-size:12px;';
        diagBtn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(window.__yanheDiagText || location.href);
            diagBtn.textContent = '已复制';
            setTimeout(() => { diagBtn.textContent = '复制诊断'; }, 2000);
          } catch {
            diagBtn.textContent = '复制失败';
          }
        };
        bar.appendChild(statusSpan);
        bar.appendChild(scanBtn);
        bar.appendChild(diagBtn);
        document.body.appendChild(bar);
      })();
    `;

    const scanAllWindows = async () => {
      if (settled) return;
      for (const win of Array.from(trackedWindows)) {
        if (win.isDestroyed()) {
          trackedWindows.delete(win);
          continue;
        }
        try {
          // Inject non-intrusive status bar in top frame
          await win.webContents.mainFrame.executeJavaScript(injectOverlayScript, true).catch(() => {});
          const frames = win.webContents.mainFrame.framesInSubtree;
          const diagFrames: any[] = [];
          for (const frame of frames) {
            if (settled) return;
            try {
              const res = (await frame.executeJavaScript(extractExamScript, true)) as {
                items?: any[];
                url?: string;
                isAuthPage?: boolean;
                tableCount?: number;
                tableHeaders?: string[][];
                bodySample?: string;
              } | null;
              if (res && Array.isArray(res.items) && res.items.length > 0) {
                finish({ items: res.items });
                return;
              }
              if (res) {
                diagFrames.push({
                  url: res.url,
                  isAuthPage: res.isAuthPage,
                  tableCount: res.tableCount,
                  tableHeaders: res.tableHeaders,
                  bodySample: res.bodySample,
                });
              }
            } catch {
              // Frame may be navigating or disposed
            }
          }
          if (diagFrames.length > 0) {
            const diagJson = JSON.stringify({ windows: trackedWindows.size, frames: diagFrames }, null, 2);
            const hasAuth = diagFrames.some(f => f.isAuthPage);
            const statusText = hasAuth
              ? "延河课堂：请先完成统一身份认证登录"
              : `延河课堂：已扫描 ${diagFrames.length} 个框架，未检测到已展开的考试时间（请展开“未完成考试”或点“复制诊断”）`;
            await win.webContents.mainFrame
              .executeJavaScript(
                `window.__yanheDiagText = ${JSON.stringify(diagJson)}; const s = document.getElementById('__yanhe_cas_status'); if (s) s.textContent = ${JSON.stringify(statusText)};`,
                true
              )
              .catch(() => {});
          }
        } catch {
          // Window may be navigating
        }
      }
    };

    const attachWindowHandlers = (win: BrowserWindow) => {
      trackedWindows.add(win);

      win.webContents.setWindowOpenHandler(({ url }) => {
        if (url && /^https?:\/\//i.test(url) && url !== "about:blank") {
          void win.loadURL(url);
          return { action: "deny" };
        }
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            parent: casWin.isDestroyed() ? undefined : casWin,
            width: 1100,
            height: 760,
            autoHideMenuBar: true,
            webPreferences: {
              partition: "persist:bit-cas",
              contextIsolation: true,
              nodeIntegration: false,
            },
          },
        };
      });

      win.webContents.on("did-create-window", (childWin) => {
        attachWindowHandlers(childWin);
      });

      win.webContents.on("did-finish-load", () => { void scanAllWindows(); });
      win.webContents.on("did-navigate", () => { void scanAllWindows(); });
      win.webContents.on("did-navigate-in-page", () => { void scanAllWindows(); });
      win.webContents.on("console-message", (_e, _level, message) => {
        if (message === "__YANHE_SCAN_NOW__") void scanAllWindows();
      });

      win.on("closed", () => {
        trackedWindows.delete(win);
        if (!settled && trackedWindows.size === 0) {
          if (scanTimer) {
            clearInterval(scanTimer);
            scanTimer = null;
          }
          settled = true;
          resolve({ canceled: true, items: [] });
        }
      });
    };

    attachWindowHandlers(casWin);
    scanTimer = setInterval(() => { void scanAllWindows(); }, 1500);

    casWin.loadURL("https://jxzxehall.bit.edu.cn/").catch((err) => {
      finish({ error: String(err), items: [] });
    });
  });
});

app.whenReady().then(() => {
  startPythonEngine();
  createWindow();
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
