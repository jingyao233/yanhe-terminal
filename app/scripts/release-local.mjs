import fs from "node:fs";
import path from "node:path";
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
  node scripts/release-local.mjs --full [--dry-run]
  node scripts/release-local.mjs --help

默认模式：本地编译前端，生成并发布 ui-bundle.zip 与 ui-bundle.json。
--full：另外本地打包 Python 引擎和 Electron 安装程序，共发布五类产物。
--dry-run：只检查版本、更新说明和已有完整模式产物；不构建、不运行 gh、不上传。
--help：显示此说明，不做其他操作。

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

function findInstallerArtifacts(version) {
  const releaseDir = path.join(appDir, "release");
  if (!fs.existsSync(releaseDir)) fail("找不到 app/release/，完整发版产物尚未生成。");
  const files = fs.readdirSync(releaseDir).map((name) => path.join(releaseDir, name));
  const installer = files.find((file) =>
    fs.statSync(file).isFile() &&
    file.toLowerCase().endsWith(".exe") &&
    path.basename(file).toLowerCase().includes(version.toLowerCase())
  );
  if (!installer) fail(`缺少版本 ${version} 对应的主安装程序 .exe。`);
  const blockmap = files.find((file) => file === `${installer}.blockmap`);
  const latestYml = path.join(releaseDir, "latest.yml");
  if (!blockmap) fail(`缺少安装程序校验文件：${path.basename(installer)}.blockmap`);
  if (!fs.existsSync(latestYml)) fail("缺少完整安装包更新清单：app/release/latest.yml。");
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

function resolveGh() {
  const options = ["gh", "C:\\Program Files\\GitHub CLI\\gh.exe"];
  for (const executable of options) {
    const result = spawnSync(executable, ["auth", "status"], { stdio: "ignore" });
    if (result.status === 0) return executable;
  }
  fail("找不到已登录的 GitHub CLI。请安装 gh，并先运行 gh auth login。");
}

function publish(gh, tag, version, notesPath, files) {
  const repoArgs = ["-R", `${owner}/${repository}`];
  const view = spawnSync(gh, ["release", "view", tag, ...repoArgs], { stdio: "ignore" });
  if (view.error) fail(`检查 GitHub Release 失败：${view.error.message}`);

  if (view.status === 0) {
    log(`Release ${tag} 已存在，将更新说明并覆盖同名附件。`);
    run(gh, ["release", "edit", tag, ...repoArgs, "--title", tag, "--notes-file", notesPath], repoRoot);
  } else {
    log(`创建 Release ${tag}。`);
    run(gh, ["release", "create", tag, ...repoArgs, "--title", tag, "--notes-file", notesPath], repoRoot);
  }
  const releaseDir = path.dirname(files[0]);
  const uploadArgs = files.map((file) => {
    const lower = file.toLowerCase();
    if (lower.endsWith(".exe")) {
      const target = path.join(releaseDir, `${repository}-setup-${version}.exe`);
      if (file !== target) fs.copyFileSync(file, target);
      return target;
    }
    if (lower.endsWith(".exe.blockmap")) {
      const target = path.join(releaseDir, `${repository}-setup-${version}.exe.blockmap`);
      if (file !== target) fs.copyFileSync(file, target);
      return target;
    }
    return file;
  });
  run(gh, ["release", "upload", tag, ...repoArgs, ...uploadArgs, "--clobber"], repoRoot);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  const allowed = new Set(["--full", "--dry-run"]);
  const unknown = args.filter((arg) => !allowed.has(arg));
  if (unknown.length) fail(`不认识的参数：${unknown.join(", ")}。请运行 --help 查看用法。`);
  if (args.filter((arg) => arg === "--full").length > 1 ||
      args.filter((arg) => arg === "--dry-run").length > 1) {
    fail("参数重复，请运行 --help 查看用法。");
  }

  const fullMode = args.includes("--full");
  const dryRun = args.includes("--dry-run");
  const { version, tag, notesPath } = readReleaseInfo();
  const releaseDir = path.join(appDir, "release");
  const bundleFiles = [
    path.join(releaseDir, "ui-bundle.zip"),
    path.join(releaseDir, "ui-bundle.json"),
  ];
  log(`版本检查通过：${tag}。`);
  log("RELEASE_NOTES.md 存在且有内容。");

  if (dryRun) {
    const plannedFiles = [...bundleFiles, ...(fullMode ? findInstallerArtifacts(version) : [])];
    verifyFiles(plannedFiles);
    log("干跑检查通过；未构建、未调用 gh、未创建或上传 Release。");
    log(`模式：${fullMode ? "完整发版" : "轻量发版"}；计划产物：${plannedFiles.map((f) => path.basename(f)).join("、")}。`);
    return;
  }

  const gh = resolveGh();
  if (fullMode) {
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
      "src/yanhe_engine/cli_entry.py",
    ], path.join(appDir, "engine"), false, buildEnv);
    verifyEngineBundle(path.join(appDir, "engine", "dist", "yanhe-engine"));
  } else {
    log(`开始轻量本地打包：${tag}。`);
  }

  run("node", ["scripts/prepare-ui-bundle.mjs", "--write-base-hash"], appDir);
  run("npm", ["run", "build"], appDir);
  if (fullMode) {
    run("npx", ["electron-builder", "--win", "nsis", "--publish", "never"], appDir);
  }
  run("node", ["scripts/prepare-ui-bundle.mjs", "--package-bundle"], appDir);

  const uploadFiles = [...bundleFiles, ...(fullMode ? findInstallerArtifacts(version) : [])];
  verifyFiles(uploadFiles);
  log(`将发布 ${uploadFiles.length} 个核心产物：`);
  for (const file of uploadFiles) {
    const size = (fs.statSync(file).size / 1024 / 1024).toFixed(2);
    log(`  ${path.basename(file)}（${size} MB）`);
  }
  publish(gh, tag, version, notesPath, uploadFiles);
  log(`${tag} 本地打包并通过 gh 直传完成。`);
}

try {
  main();
} catch (error) {
  console.error(`\n[本地发版失败] ${error.message}`);
  process.exitCode = 1;
}
