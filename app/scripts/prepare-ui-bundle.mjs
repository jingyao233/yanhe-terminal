import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(appDir, "..");

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === "__pycache__" || entry.name.endsWith(".egg-info")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (!exts || exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

export function computeBaseHash() {
  const hash = crypto.createHash("sha256");

  // 1. Electron main, preload, chunkDownloader & engine pyproject
  for (const rel of [
    "app/electron/main.ts",
    "app/electron/authWindows.ts",
    "app/electron/preload.ts",
    "app/electron/chunkDownloader.ts",
    "app/engine/pyproject.toml",
  ]) {
    const full = path.join(repoRoot, rel);
    if (fs.existsSync(full)) {
      hash.update(rel);
      hash.update(fs.readFileSync(full));
    }
  }

  // 1b. Plugin manifests (affect host capability wiring)
  const pluginsDir = path.join(appDir, "plugins");
  for (const file of walkFiles(pluginsDir, ["manifest.json"])) {
    const rel = path.relative(repoRoot, file).replace(/\\/g, "/");
    hash.update(rel);
    hash.update(fs.readFileSync(file));
  }

  // 2. package.json excluding version so UI-only bumps keep the same base hash
  const pkgPath = path.join(appDir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  const pkgClone = { ...pkg, version: "0.0.0" };
  hash.update("app/package.json");
  hash.update(JSON.stringify(pkgClone));

  // 3. Python backend engine sources
  const engineSrc = path.join(appDir, "engine", "src");
  for (const file of walkFiles(engineSrc, [".py", ".json", ".yaml", ".yml"])) {
    const rel = path.relative(repoRoot, file).replace(/\\/g, "/");
    hash.update(rel);
    hash.update(fs.readFileSync(file));
  }

  return hash.digest("hex").slice(0, 16);
}

function writeBaseHash() {
  const baseHash = computeBaseHash();
  const outPath = path.join(appDir, "public", "base-hash.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ base_hash: baseHash }, null, 2), "utf-8");
  console.log(`[prepare-ui-bundle] base_hash = ${baseHash} -> ${outPath}`);
}

function packageBundle() {
  const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf-8"));
  const distDir = path.join(appDir, "dist");
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error(`dist/index.html not found at ${distDir}. Run npm run build first.`);
  }

  const baseHashFile = path.join(distDir, "base-hash.json");
  const baseHash = fs.existsSync(baseHashFile)
    ? JSON.parse(fs.readFileSync(baseHashFile, "utf-8")).base_hash
    : computeBaseHash();

  const releaseDir = path.join(appDir, "release");
  fs.mkdirSync(releaseDir, { recursive: true });
  const zipPath = path.join(releaseDir, "ui-bundle.zip");
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  if (process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Compress-Archive -Path '${path.join(distDir, "*").replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: "inherit" }
    );
  } else {
    execFileSync("zip", ["-r", "-q", zipPath, "."], { cwd: distDir, stdio: "inherit" });
  }

  const zipBuf = fs.readFileSync(zipPath);
  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
  const manifest = {
    version: String(pkg.version || "0.0.0"),
    base_hash: String(baseHash),
    file: "ui-bundle.zip",
    sha256,
    size: zipBuf.length,
    released_at: new Date().toISOString(),
  };

  const manifestPath = path.join(releaseDir, "ui-bundle.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
  console.log(
    `[prepare-ui-bundle] packaged ui-bundle.zip (${(zipBuf.length / 1024 / 1024).toFixed(2)} MB, sha256=${sha256.slice(0, 12)}...)`
  );
}

function writeElectronPkg() {
  const outPath = path.join(appDir, "dist-electron", "package.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify({ type: "commonjs" }, null, 2), "utf-8");
  console.log(`[prepare-ui-bundle] wrote CommonJS marker -> ${outPath}`);
}

const args = new Set(process.argv.slice(2));
if (args.has("--write-base-hash")) {
  writeBaseHash();
} else if (args.has("--package-bundle")) {
  packageBundle();
} else if (args.has("--write-electron-pkg")) {
  writeElectronPkg();
} else {
  writeBaseHash();
  writeElectronPkg();
  packageBundle();
}
