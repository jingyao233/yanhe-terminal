import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(appDir, "..");
const owner = "jingyao233";
const repository = "yanhe-terminal";

const HELP = `延河终端本地发版工具

用法（请在 app/ 目录运行）：
  node scripts/release-local.mjs [--dry-run]
  node scripts/release-local.mjs --full [--dry-run] [--build-only]
  node scripts/release-local.mjs --gpu-pack [--build-only]
  node scripts/release-local.mjs --full --gpu-pack
  node scripts/release-local.mjs --help

默认模式：本地编译前端，生成并发布 ui-bundle.zip 与 ui-bundle.json。
--full：另外本地打包 Python 引擎和 Electron 安装程序，共发布五类产物。
--gpu-pack：把开发环境里的 CUDA 运行库压成显卡加速包并上传（约 0.9 GB，单独发布）。
--dry-run：只检查版本、更新说明和已有完整模式产物；不构建、不运行 gh、不上传。
--build-only：只构建并做产物自检（含命名规范与指纹校验），不调用 gh、不上传。
--force-republish：允许覆盖已存在的同版本 Release（默认禁止，见下方铁律）。
--help：显示此说明，不做其他操作。

【上传资源命名规范（唯一事实来源：脚本内的 ASSET_NAMES）】
  - 全小写 ASCII，禁止中文与空格，格式 <用途>-<版本>.<扩展名>
  - 主安装程序      yanhe-terminal-setup-<version>.exe
  - 安装包增量文件  yanhe-terminal-setup-<version>.exe.blockmap
  - 更新清单        latest.yml
  - 轻量界面包      ui-bundle.zip / ui-bundle.json
  - 显卡加速包      gpu-pack-cuda12-win-x64.zip / gpu-pack.json（长驻标签 gpu-pack）
  脚本按上述固定路径精确取件，并校验文件名与 latest.yml 指纹；不符合规范直接中止，绝不扫描目录猜文件。

【铁律：同一个版本号只发布一次】
  文件名里只带版本号，重复上传同一版本会复用同一个 URL，GitHub 的 CDN 仍可能回吐旧文件，
  导致用户下载后「sha512 校验失败」。要改内容就必须升版本号（0.2.1 -> 0.2.2），不要覆盖同一版本。

脚本不会提交源码、创建 Git 标签或推送 Git 分支。`;

class ReleaseError extends Error {}

function log(message) {
  console.log(`[本地发版] ${message}`);
}

function fail(message) {
  throw new ReleaseError(message);
}

function run(command, args, cwd, dryRun = false, extraEnv = {}) {
  log(`执行：${command} ${args.join(" ")}`);
  if (dryRun) {
    log("干跑模式：已跳过命令执行。");
    return;
  }
  const useShell = process.platform === "win32" && (command === "npm" || command === "npx");
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: useShell,
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) {
    fail(`无法运行“${command}”：${result.error.message}`);
  }
  if (result.status !== 0) {
    fail(`命令执行失败（退出码 ${result.status ?? "未知"}）：${command}`);
  }
}

function condaDllDir(python) {
  // conda 环境的 openssl / sqlite3 / tcl 等公共动态库放在 <base_prefix>/Library/bin，
  // PyInstaller 只按 PATH 找它们：不把该目录加进 PATH，成品会缺 DLL 直接启动失败。
  const probe = spawnSync(
    python,
    ["-c", "import os, sys; print(os.path.join(sys.base_prefix, 'Library', 'bin'))"],
    { encoding: "utf8" },
  );
  if (probe.status !== 0 || !probe.stdout) return "";
  const dir = probe.stdout.trim();
  return dir && fs.existsSync(dir) ? dir : "";
}

function readReleaseInfo() {
  const packagePath = path.join(appDir, "package.json");
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  } catch (error) {
    fail(`读取 app/package.json 失败：${error.message}`);
  }

  const version = String(pkg.version ?? "").trim();
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    fail(`版本号“${version || "（空）"}”格式不正确，请检查 app/package.json 的 version。`);
  }

  const notesPath = path.join(repoRoot, "RELEASE_NOTES.md");
  if (!fs.existsSync(notesPath)) {
    fail("项目根目录缺少 RELEASE_NOTES.md，请先填写本版更新说明。");
  }
  let notes;
  try {
    notes = fs.readFileSync(notesPath, "utf8").trim();
  } catch (error) {
    fail(`读取 RELEASE_NOTES.md 失败：${error.message}`);
  }
  if (!notes) fail("RELEASE_NOTES.md 是空文件，请先填写本版更新说明。");

  return { version, tag: `v${version}`, notesPath };
}

// ===== 上传资源命名规范（唯一事实来源，禁止在别处硬编码文件名）=====
// 规则：全小写 ASCII、无中文无空格，格式 <用途>-<版本/标识>.<扩展名>
const ASSET_NAMES = {
  installer: (version) => `yanhe-terminal-setup-${version}.exe`,
  installerBlockmap: (version) => `yanhe-terminal-setup-${version}.exe.blockmap`,
  latestYml: "latest.yml",
  uiBundle: "ui-bundle.zip",
  uiManifest: "ui-bundle.json",
  gpuPack: "gpu-pack-cuda12-win-x64.zip",
  gpuPackManifest: "gpu-pack.json",
};
const ASSET_NAME_PATTERN = /^[a-z0-9][a-z0-9.-]*$/;

function assertAssetName(fileName) {
  if (!ASSET_NAME_PATTERN.test(fileName)) {
    fail(
      `资源文件名「${fileName}」不符合命名规范：必须全小写 ASCII、只含字母数字点与短横线，` +
        "格式为 <用途>-<版本>.<扩展名>。请检查 electron-builder 的 artifactName 配置。"
    );
  }
}

function sha512Base64(file) {
  return crypto.createHash("sha512").update(fs.readFileSync(file)).digest("base64");
}

function assertInstallerMatchesManifest(installer, latestYml) {
  // electron-updater 会按 latest.yml 的 sha512 校验；两者不一致会导致用户端「下载后校验失败」
  const text = fs.readFileSync(latestYml, "utf8");
  const expectedSha = (text.match(/sha512:\s*(\S+)/) || [])[1] || "";
  const expectedSize = Number((text.match(/size:\s*(\d+)/) || [])[1] || 0);
  const actualSize = fs.statSync(installer).size;
  if (!expectedSha) fail("latest.yml 缺少 sha512 字段，无法校验安装包。");
  if (actualSize !== expectedSize || sha512Base64(installer) !== expectedSha) {
    fail(
      `安装包与 latest.yml 指纹不一致（安装包 ${actualSize} 字节 / 清单 ${expectedSize} 字节）。` +
        "已中止，避免发出「下载后校验失败」的版本。"
    );
  }
  log("安装包与 latest.yml 指纹校验通过。");
}

function resolveInstallerArtifacts(version) {
  // 按命名规范「精确取件」，绝不扫描目录猜文件（曾因此误取到上次的旧副本）
  const releaseDir = path.join(appDir, "release");
  if (!fs.existsSync(releaseDir)) fail("找不到 app/release/，完整发版产物尚未生成。");
  const installer = path.join(releaseDir, ASSET_NAMES.installer(version));
  const blockmap = path.join(releaseDir, ASSET_NAMES.installerBlockmap(version));
  const latestYml = path.join(releaseDir, ASSET_NAMES.latestYml);
  for (const [label, file] of [
    ["主安装程序", installer],
    ["安装包增量文件", blockmap],
    ["更新清单", latestYml],
  ]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || fs.statSync(file).size === 0) {
      fail(
        `缺少${label}：${path.relative(repoRoot, file)}。` +
          "请确认 electron-builder 的 artifactName 已设为 yanhe-terminal-setup-${version}.${ext}。"
      );
    }
    assertAssetName(path.basename(file));
  }
  assertInstallerMatchesManifest(installer, latestYml);
  return [installer, latestYml, blockmap];
}

function verifyEngineBundle(engineDistDir) {
  // 成品自检：这几样一旦缺失，用户端不是「语音识别直接崩」就是「联网/数据库直接崩」，
  // 所以必须在打包阶段就拦住，绝不允许把残缺的安装包传上去。
  const internal = path.join(engineDistDir, "_internal");
  if (!fs.existsSync(internal)) {
    fail("后端引擎打包产物缺少 _internal 目录，打包没有真正完成。");
  }
  const vadAssetsDir = path.join(internal, "faster_whisper", "assets");
  const vadPresent =
    fs.existsSync(vadAssetsDir) &&
    fs.readdirSync(vadAssetsDir).some((name) => /^silero_vad.*\.onnx$/i.test(name));
  const required = [
    ["人声检测小模型", vadPresent],
    ["OpenSSL 库", fs.existsSync(path.join(internal, "libssl-3-x64.dll"))],
    ["加密库", fs.existsSync(path.join(internal, "libcrypto-3-x64.dll"))],
    ["SQLite 库", fs.existsSync(path.join(internal, "sqlite3.dll"))],
    ["Tcl 运行时", fs.existsSync(path.join(internal, "tcl86t.dll"))],
  ];
  const missing = required.filter(([, ok]) => !ok).map(([name]) => name);
  if (missing.length) {
    fail(`后端引擎产物缺少必要组件：${missing.join("、")}。已中止，未上传任何文件。`);
  }
  log("后端引擎产物自检通过：人声检测模型与公共动态库均已就位。");
}

function verifyFiles(files) {
  for (const file of files) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      fail(`缺少发版产物：${path.relative(repoRoot, file)}`);
    }
    if (fs.statSync(file).size === 0) {
      fail(`发版产物是空文件：${path.relative(repoRoot, file)}`);
    }
  }
}

const GPU_PACK_PACKAGES = ["cublas", "cudnn", "cuda_nvrtc"];
const GPU_PACK_FILE = ASSET_NAMES.gpuPack;
const GPU_PACK_MANIFEST = ASSET_NAMES.gpuPackManifest;
const GPU_PACK_TAG = "gpu-pack";
const GPU_PACK_REQUIRED = ["cublas64_12.dll", "cublasLt64_12.dll", "cudnn64_9.dll"];

function find7zip() {
  // 7-Zip 的 LZMA 压缩比 .NET 自带 Deflate 小约 28%，能显著减少上传与下载量
  for (const candidate of [
    path.join(appDir, "node_modules", "electron-winstaller", "vendor", "7z.exe"),
    "C:\\Program Files\\7-Zip\\7z.exe",
    "C:\\Program Files (x86)\\7-Zip\\7z.exe",
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const probe = spawnSync("7z", ["i"], { stdio: "ignore" });
  return probe.status === 0 ? "7z" : "";
}

function buildGpuPack(version) {
  // 把开发环境里的 CUDA 运行库抽成「可选加速包」，主安装包保持轻量
  const source = path.join(appDir, "engine", ".venv", "Lib", "site-packages", "nvidia");
  if (!fs.existsSync(source)) {
    fail("找不到开发环境里的 CUDA 运行库（engine/.venv/.../nvidia），无法生成显卡加速包。");
  }
  const stage = path.join(appDir, "build", "gpu-pack");
  const zipPath = path.join(appDir, "release", GPU_PACK_FILE);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });

  let copied = 0;
  for (const pkg of GPU_PACK_PACKAGES) {
    const bin = path.join(source, pkg, "bin");
    if (!fs.existsSync(bin)) {
      log(`加速包缺少组件 ${pkg}，已跳过。`);
      continue;
    }
    for (const name of fs.readdirSync(bin)) {
      if (!name.toLowerCase().endsWith(".dll")) continue;
      fs.copyFileSync(path.join(bin, name), path.join(stage, name));
      copied += 1;
    }
  }
  if (copied === 0) fail("没有从开发环境收集到任何 CUDA 动态库，加速包生成中止。");
  for (const required of GPU_PACK_REQUIRED) {
    if (!fs.existsSync(path.join(stage, required))) {
      fail(`加速包缺少关键文件 ${required}，已中止（绝不上传残缺加速包）。`);
    }
  }
  const stagedBytes = fs
    .readdirSync(stage)
    .reduce((sum, name) => sum + fs.statSync(path.join(stage, name)).size, 0);
  log(`已收集 ${copied} 个动态库，共 ${(stagedBytes / 1024 / 1024).toFixed(0)} MB，开始压缩（约需数分钟）...`);

  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const sevenZip = find7zip();
  if (sevenZip) {
    // LZMA：体积比 Deflate 小约 28%，显著减少用户下载量；解压约 1 分钟
    log("使用 7-Zip LZMA 压缩（体积最小，用户下载最省流量）...");
    run(
      sevenZip,
      ["a", "-tzip", "-mx=9", "-mm=LZMA", "-mmt=16", zipPath, path.join(stage, "*")],
      repoRoot
    );
  } else {
    log("未找到 7-Zip，回退到系统自带 Deflate 压缩（体积会大 28% 左右）。");
    run("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${stage.replace(/'/g, "''")}', '${zipPath.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
    ], repoRoot);
  }

  const buffer = fs.readFileSync(zipPath);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const manifestPath = path.join(appDir, "release", GPU_PACK_MANIFEST);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        version,
        file: GPU_PACK_FILE,
        sha256,
        size: buffer.length,
        cuda: "12",
        cudnn: "9",
        built_at: new Date().toISOString(),
      },
      null,
      2
    ),
    "utf-8"
  );
  log(
    `显卡加速包已生成：${GPU_PACK_FILE}（${(buffer.length / 1024 / 1024).toFixed(0)} MB，sha256=${sha256.slice(0, 12)}...）`
  );
  fs.rmSync(stage, { recursive: true, force: true });
  return { zipPath, manifestPath };
}

function resolveGh() {
  const options = ["gh", "C:\\Program Files\\GitHub CLI\\gh.exe"];
  for (const executable of options) {
    const result = spawnSync(executable, ["auth", "status"], { stdio: "ignore" });
    if (result.status === 0) return executable;
  }
  fail("找不到已登录的 GitHub CLI。请安装 gh，并先运行 gh auth login。");
}

function runWithRetry(command, args, cwd, retries = 3, extraEnv = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    log(`执行（第 ${attempt}/${retries} 次）：${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, {
      cwd,
      stdio: "inherit",
      env: { ...process.env, ...extraEnv },
    });
    if (!result.error && result.status === 0) return;
    if (attempt < retries) {
      const waitSec = attempt * 5;
      log(`上传中断，${waitSec} 秒后自动重试...`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitSec * 1000);
    } else {
      fail(`命令在 ${retries} 次尝试后仍失败：${command}`);
    }
  }
}

function trimEngineBundle(engineDistDir) {
  let removedFiles = 0;
  let savedBytes = 0;
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "__pycache__" || entry.name === "tests" || entry.name === "test") {
          const sz = calcDirSize(full);
          fs.rmSync(full, { recursive: true, force: true });
          removedFiles += 1;
          savedBytes += sz;
          continue;
        }
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".pdb")) {
        savedBytes += fs.statSync(full).size;
        fs.unlinkSync(full);
        removedFiles += 1;
      }
    }
  };
  const calcDirSize = (d) => {
    let total = 0;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      total += e.isDirectory() ? calcDirSize(p) : fs.statSync(p).size;
    }
    return total;
  };
  walk(path.join(engineDistDir, "_internal"));
  if (removedFiles > 0) {
    log(`已精简引擎冗余调试符号与测试目录（清理 ${removedFiles} 项，减重 ${(savedBytes / 1024 / 1024).toFixed(1)} MB）。`);
  }
}

function adviseReleaseMode(fullMode) {
  try {
    const diff = spawnSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" });
    if (diff.status !== 0 || !diff.stdout) return;
    const lines = diff.stdout.split(/\r?\n/).filter(Boolean);
    const touchedEngine = lines.some((l) => l.includes("app/engine/"));
    if (!touchedEngine && fullMode) {
      log("提示：检测到本次未修改 app/engine/ 后端引擎，日常发版可改用不带 --full 的轻量模式（仅 ~4.5 MB，上传快数十倍）。");
    } else if (touchedEngine && !fullMode) {
      log("提示：检测到 app/engine/ 有改动，若需让用户端同步更新 Python 引擎，请使用 --full 模式。");
    }
  } catch {
    // ignore git probe errors
  }
}

function publish(gh, tag, version, notesPath, files, forceRepublish = false) {
  const repoArgs = ["-R", `${owner}/${repository}`];
  const view = spawnSync(gh, ["release", "view", tag, ...repoArgs], { stdio: "ignore" });
  if (view.error) fail(`检查 GitHub Release 失败：${view.error.message}`);

  if (view.status === 0) {
    if (!forceRepublish) {
      fail(
        `Release ${tag} 已存在。同一版本号只允许发布一次：重复上传会复用同一个下载地址，` +
          "GitHub CDN 可能继续回吐旧文件，导致用户端「sha512 校验失败」。\n" +
          "请先升版本号（例如 0.2.1 -> 0.2.2）再发；确需覆盖同一版本时，加 --force-republish。"
      );
    }
    log(`Release ${tag} 已存在，按 --force-republish 覆盖（注意镜像/CDN 可能仍返回旧文件）。`);
    run(gh, ["release", "edit", tag, ...repoArgs, "--title", tag, "--notes-file", notesPath], repoRoot);
  } else {
    log(`创建 Release ${tag}。`);
    run(gh, ["release", "create", tag, ...repoArgs, "--title", tag, "--notes-file", notesPath], repoRoot);
  }
  // 小文件先传，大文件(.exe/.zip)单独走带自动重试的上传，降低网络抖动整批重传开销
  const uploadFiles = files.map((file) => {
    assertAssetName(path.basename(file));
    return file;
  });
  const smallFiles = uploadFiles.filter((f) => fs.statSync(f).size < 20 * 1024 * 1024);
  const largeFiles = uploadFiles.filter((f) => fs.statSync(f).size >= 20 * 1024 * 1024);
  if (smallFiles.length > 0) {
    runWithRetry(gh, ["release", "upload", tag, ...repoArgs, ...smallFiles, "--clobber"], repoRoot, 3);
  }
  for (const lf of largeFiles) {
    log(`开始上传大文件 ${path.basename(lf)}（支持失败自动重试）...`);
    runWithRetry(gh, ["release", "upload", tag, ...repoArgs, lf, "--clobber"], repoRoot, 3);
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  const allowed = new Set(["--full", "--dry-run", "--gpu-pack", "--build-only", "--force-republish"]);
  const unknown = args.filter((arg) => !allowed.has(arg));
  if (unknown.length) fail(`不认识的参数：${unknown.join(", ")}。请运行 --help 查看用法。`);
  for (const flag of ["--full", "--dry-run", "--gpu-pack", "--build-only", "--force-republish"]) {
    if (args.filter((arg) => arg === flag).length > 1) {
      fail("参数重复，请运行 --help 查看用法。");
    }
  }

  const fullMode = args.includes("--full");
  const dryRun = args.includes("--dry-run");
  const buildOnly = args.includes("--build-only");
  const forceRepublish = args.includes("--force-republish");
  const gpuPackMode = args.includes("--gpu-pack");
  const gpuPackOnly = gpuPackMode && !fullMode;
  const { version, tag, notesPath } = readReleaseInfo();
  const releaseDir = path.join(appDir, "release");
  const bundleFiles = [
    path.join(releaseDir, ASSET_NAMES.uiBundle),
    path.join(releaseDir, ASSET_NAMES.uiManifest),
  ];
  log(`版本检查通过：${tag}。`);
  log("RELEASE_NOTES.md 存在且有内容。");
  adviseReleaseMode(fullMode);

  if (dryRun) {
    const plannedFiles = [
      ...(gpuPackOnly ? [] : bundleFiles),
      ...(fullMode ? resolveInstallerArtifacts(version) : []),
      ...(gpuPackMode
        ? [path.join(releaseDir, GPU_PACK_FILE), path.join(releaseDir, GPU_PACK_MANIFEST)]
        : []),
    ];
    verifyFiles(plannedFiles);
    log("干跑检查通过；未构建、未调用 gh、未创建或上传 Release。");
    log(`模式：${gpuPackOnly ? "仅显卡加速包" : fullMode ? "完整发版" : "轻量发版"}${gpuPackMode ? " + 加速包" : ""}；计划产物：${plannedFiles.map((f) => path.basename(f)).join("、")}。`);
    return;
  }

  const gh = buildOnly ? "" : resolveGh();
  if (gpuPackOnly) {
    log(`开始生成显卡加速包：${tag}。`);
  } else if (fullMode) {
    log(`开始完整本地打包：${tag}。`);
    const venvPython = path.join(appDir, "engine", ".venv", "Scripts", "python.exe");
    const python = fs.existsSync(venvPython) ? venvPython : "python";
    const dllDir = condaDllDir(python);
    if (dllDir) {
      log(`已把公共动态库目录加入打包搜索路径：${dllDir}`);
    } else {
      log("未检测到 conda 公共动态库目录，按当前环境继续打包。");
    }
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";
    const buildEnv = dllDir
      ? { [pathKey]: `${dllDir}${path.delimiter}${process.env[pathKey] ?? ""}` }
      : {};
    run(python, [
      "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir",
      "--name", "yanhe-engine", "--paths", "src",
      "--add-data", "src/yanhe_engine/data;yanhe_engine/data",
      "--collect-all", "rapidocr_onnxruntime",
      "--collect-all", "static_ffmpeg",
      "--collect-all", "faster_whisper",
      "--hidden-import", "uvicorn.logging",
      "--hidden-import", "uvicorn.loops.auto",
      "--hidden-import", "uvicorn.protocols.http.auto",
      "--hidden-import", "uvicorn.protocols.websockets.auto",
      "--hidden-import", "uvicorn.lifespan.on",
      "--exclude-module", "pytest",
      "--exclude-module", "tkinter",
      "--exclude-module", "_tkinter",
      "--exclude-module", "matplotlib",
      "--exclude-module", "IPython",
      "src/yanhe_engine/cli_entry.py",
    ], path.join(appDir, "engine"), false, buildEnv);
    trimEngineBundle(path.join(appDir, "engine", "dist", "yanhe-engine"));
    verifyEngineBundle(path.join(appDir, "engine", "dist", "yanhe-engine"));
  } else if (!gpuPackOnly) {
    log(`开始轻量本地打包：${tag}。`);
  }

  if (!gpuPackOnly) {
    run("node", ["scripts/prepare-ui-bundle.mjs", "--write-base-hash"], appDir);
    run("npm", ["run", "build"], appDir);
    if (fullMode) {
      run("npx", ["electron-builder", "--win", "nsis", "--publish", "never"], appDir);
    }
    run("node", ["scripts/prepare-ui-bundle.mjs", "--package-bundle"], appDir);

    const uploadFiles = [...bundleFiles, ...(fullMode ? resolveInstallerArtifacts(version) : [])];
    verifyFiles(uploadFiles);
    log(`本次产物 ${uploadFiles.length} 个：`);
    for (const file of uploadFiles) {
      assertAssetName(path.basename(file));
      const size = (fs.statSync(file).size / 1024 / 1024).toFixed(2);
      log(`  ${path.basename(file)}（${size} MB）`);
    }
    if (buildOnly) {
      log("仅构建模式：已跳过 GitHub 上传。产物命名规范校验通过。");
      return;
    }
    publish(gh, tag, version, notesPath, uploadFiles, forceRepublish);
    log(`${tag} 本地打包并通过 gh 直传完成。`);
  }

  if (gpuPackMode) {
    const { zipPath, manifestPath } = buildGpuPack(version);
    if (buildOnly) {
      log("仅构建模式：已生成加速包，跳过上传。");
      return;
    }
    const repoArgs = ["-R", `${owner}/${repository}`];
    // 加速包挂在固定的 gpu-pack 标签下，跨版本复用，避免每次发版都重传 1 GB
    const packTag = GPU_PACK_TAG;
    const view = spawnSync(gh, ["release", "view", packTag, ...repoArgs], { stdio: "ignore" });
    if (view.status !== 0) {
      log(`创建长驻 Release ${packTag} 用于承载加速包。`);
      run(gh, [
        "release", "create", packTag, ...repoArgs,
        "--title", "显卡加速包（长期有效，请勿删除）",
        "--notes", "本 Release 存放语音识别显卡加速包，供客户端按需下载。加速包与具体软件版本无关，可跨版本复用；删除会导致已装用户无法重新下载。",
      ], repoRoot);
    }
    log("正在上传显卡加速包（约 1 GB，请耐心等待）...");
    runWithRetry(gh, ["release", "upload", packTag, ...repoArgs, zipPath, manifestPath, "--clobber"], repoRoot, 3);
    log(`显卡加速包已发布到 ${packTag}，后续版本无需重传。`);
  }
}

try {
  main();
} catch (error) {
  console.error(`\n[本地发版失败] ${error.message}`);
  process.exitCode = 1;
}
