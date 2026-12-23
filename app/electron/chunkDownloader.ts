import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ChunkRange {
  index: number;
  start: number;
  end: number;
  offset: number;
}

export interface DownloadProgressInfo {
  percent: number;
  receivedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  mirror: string;
}

export interface ChunkDownloadOptions {
  rawUrl: string;
  destPath: string;
  mirrors: string[];
  expectedSha512?: string;
  expectedSha256?: string;
  expectedSize?: number;
  concurrency?: number;
  stallTimeoutMs?: number;
  minSpeedBytesPerSec?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (info: DownloadProgressInfo) => void;
  onMirrorSwitch?: (info: { mirror: string; reason: string }) => void;
}

class MirrorSwitchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MirrorSwitchError";
  }
}

export function applyMirrorToUrl(rawUrl: string, mirrorPrefix?: string): string {
  const prefix = (mirrorPrefix || "").trim();
  if (!prefix || prefix === "auto") return rawUrl;
  const normalized = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return `${normalized}${rawUrl}`;
}

export function buildMirrorOrder(preferred: string | undefined, pool: string[]): string[] {
  const pref = (preferred || "").trim();
  const base = pref && pref !== "auto" ? [pref, ...pool] : [...pool];
  return Array.from(new Set(base));
}

export function splitIntoChunks(totalBytes: number, concurrency: number): ChunkRange[] {
  if (totalBytes <= 0) return [];
  const count = Math.max(1, Math.min(concurrency, Math.ceil(totalBytes / (1024 * 1024))));
  const chunkSize = Math.ceil(totalBytes / count);
  const chunks: ChunkRange[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    if (start >= totalBytes) break;
    const end = Math.min(totalBytes - 1, (i + 1) * chunkSize - 1);
    chunks.push({ index: i, start, end, offset: start });
  }
  return chunks;
}

export function parseTotalSizeFromHeaders(status: number, headers: Headers): { totalBytes: number; supportsRange: boolean } {
  const contentRange = headers.get("content-range") || "";
  const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (status === 206 && match) {
    return { totalBytes: Number(match[1]), supportsRange: true };
  }
  const acceptRanges = (headers.get("accept-ranges") || "").toLowerCase();
  const len = Number(headers.get("content-length") || 0);
  return {
    totalBytes: Number.isFinite(len) && len > 0 ? len : 0,
    supportsRange: status === 206 || acceptRanges.includes("bytes"),
  };
}

async function probeMirror(
  url: string,
  userAgent: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<{ totalBytes: number; supportsRange: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        Range: "bytes=0-0",
        "User-Agent": userAgent,
      },
      signal: controller.signal,
    });
    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    if (!resp.ok && resp.status !== 206) {
      throw new MirrorSwitchError(`HTTP ${resp.status}`);
    }
    if (contentType.includes("text/html")) {
      throw new MirrorSwitchError("镜像返回了网页而非安装包");
    }
    const parsed = parseTotalSizeFromHeaders(resp.status, resp.headers);
    try {
      await resp.body?.cancel();
    } catch {
      // ignore cancel error
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFileHash(
  filePath: string,
  expectedSha512?: string,
  expectedSha256?: string,
  expectedSize?: number
): Promise<void> {
  if (expectedSize && expectedSize > 0) {
    const actualSize = fs.statSync(filePath).size;
    if (actualSize !== expectedSize) {
      throw new Error(`安装包大小不完整（已收 ${actualSize} / 应有 ${expectedSize} 字节）`);
    }
  }
  if (!expectedSha512 && !expectedSha256) return;
  const hash512 = expectedSha512 ? crypto.createHash("sha512") : null;
  const hash256 = expectedSha256 ? crypto.createHash("sha256") : null;

  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      hash512?.update(buf);
      hash256?.update(buf);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve());
  });

  if (hash512 && expectedSha512) {
    const actual = hash512.digest("base64");
    if (actual !== expectedSha512.trim()) {
      throw new Error("安装包 SHA-512 指纹校验未通过，文件可能损坏");
    }
  }
  if (hash256 && expectedSha256) {
    const actual = hash256.digest("hex").toLowerCase();
    if (actual !== expectedSha256.trim().toLowerCase()) {
      throw new Error("文件 SHA-256 指纹校验未通过，文件可能损坏");
    }
  }
}

export async function downloadFileWithMirrors(options: ChunkDownloadOptions): Promise<string> {
  const {
    rawUrl,
    destPath,
    mirrors,
    expectedSha512,
    expectedSha256,
    expectedSize = 0,
    concurrency = 4,
    stallTimeoutMs = 8000,
    minSpeedBytesPerSec = 80 * 1024,
    userAgent = "yanhe-terminal-downloader",
    fetchImpl = globalThis.fetch,
    onProgress,
    onMirrorSwitch,
  } = options;

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;

  let chunks: ChunkRange[] | null = null;
  let totalBytes = expectedSize;
  let preallocated = false;
  let lastError: Error | null = null;

  for (const mirrorPrefix of mirrors) {
    const mirrorLabel = mirrorPrefix || "官方直连";
    const targetUrl = applyMirrorToUrl(rawUrl, mirrorPrefix);
    onMirrorSwitch?.({ mirror: mirrorLabel, reason: "正在连接线路并测速" });

    try {
      const probed = await probeMirror(targetUrl, userAgent, 7000, fetchImpl);
      if (probed.totalBytes > 0) {
        totalBytes = probed.totalBytes;
      }
      if (!chunks) {
        const useMulti = probed.supportsRange && totalBytes >= 4 * 1024 * 1024;
        chunks = useMulti
          ? splitIntoChunks(totalBytes, concurrency)
          : totalBytes > 0
            ? [{ index: 0, start: 0, end: totalBytes - 1, offset: 0 }]
            : [{ index: 0, start: 0, end: Number.MAX_SAFE_INTEGER, offset: 0 }];
      }

      if (!preallocated) {
        const fhInit = await fs.promises.open(partPath, "w");
        try {
          if (totalBytes > 0) {
            await fhInit.truncate(totalBytes);
          }
        } finally {
          await fhInit.close();
        }
        preallocated = true;
      }

      const pendingChunks = chunks.filter((c) => c.offset <= c.end);
      if (pendingChunks.length === 0) break;

      if (!probed.supportsRange && pendingChunks.some((c) => c.offset > 0)) {
        // Mirror does not support Range resume from mid-file; reset to single stream from 0
        chunks = totalBytes > 0
          ? [{ index: 0, start: 0, end: totalBytes - 1, offset: 0 }]
          : [{ index: 0, start: 0, end: Number.MAX_SAFE_INTEGER, offset: 0 }];
      }

      const fh = await fs.promises.open(partPath, "r+");
      const mirrorAbort = new AbortController();
      const startedAt = Date.now();
      let lastByteAt = Date.now();
      const samples: Array<{ t: number; bytes: number }> = [];
      let mirrorReason = "";

      const getReceivedBytes = () =>
        (chunks || []).reduce((acc, c) => acc + Math.max(0, c.offset - c.start), 0);

      const monitor = setInterval(() => {
        const now = Date.now();
        while (samples.length > 0 && now - samples[0].t > 5000) {
          samples.shift();
        }
        const windowBytes = samples.reduce((s, item) => s + item.bytes, 0);
        const windowSpanSec =
          samples.length >= 2 ? Math.max(1, (now - samples[0].t) / 1000) : Math.max(1, (now - startedAt) / 1000);
        const speed = windowBytes / windowSpanSec;
        const received = getReceivedBytes();
        const pct = totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : 0;

        onProgress?.({
          percent: pct,
          receivedBytes: received,
          totalBytes,
          speedBytesPerSec: speed,
          mirror: mirrorLabel,
        });

        const remainingChunks = (chunks || []).filter((c) => c.offset <= c.end).length;
        const nearFinish = pct >= 95 || remainingChunks <= 1;
        const effectiveStallMs = nearFinish ? Math.max(stallTimeoutMs * 2, 16000) : stallTimeoutMs;

        if (now - lastByteAt > effectiveStallMs) {
          mirrorReason = `${mirrorLabel} 超过 ${Math.round(effectiveStallMs / 1000)} 秒无响应`;
          mirrorAbort.abort(new MirrorSwitchError(mirrorReason));
        } else if (!nearFinish && now - startedAt > 7000 && speed < minSpeedBytesPerSec) {
          mirrorReason = `${mirrorLabel} 速度过慢 (${Math.round(speed / 1024)} KB/s)`;
          mirrorAbort.abort(new MirrorSwitchError(mirrorReason));
        }
      }, 700);

      try {
        await Promise.all(
          chunks
            .filter((c) => c.offset <= c.end)
            .map(async (chunk) => {
              const reqHeaders: Record<string, string> = { "User-Agent": userAgent };
              if (probed.supportsRange && chunk.end < Number.MAX_SAFE_INTEGER) {
                reqHeaders.Range = `bytes=${chunk.offset}-${chunk.end}`;
              } else if (chunk.offset > 0) {
                reqHeaders.Range = `bytes=${chunk.offset}-`;
              }

              const resp = await fetchImpl(targetUrl, {
                headers: reqHeaders,
                signal: mirrorAbort.signal,
              });

              const ctype = (resp.headers.get("content-type") || "").toLowerCase();
              if (ctype.includes("text/html")) {
                throw new MirrorSwitchError(`${mirrorLabel} 返回了异常网页`);
              }
              if (resp.status >= 400) {
                throw new MirrorSwitchError(`${mirrorLabel} 返回 HTTP ${resp.status}`);
              }
              if (reqHeaders.Range && resp.status !== 206 && (chunks!.length > 1 || chunk.offset > 0)) {
                throw new MirrorSwitchError(`${mirrorLabel} 忽略分片请求，无法安全拼接`);
              }
              if (!resp.body) {
                throw new MirrorSwitchError(`${mirrorLabel} 响应体为空`);
              }

              const reader = resp.body.getReader();
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (!value || value.length === 0) continue;

                const buf = Buffer.from(value);
                const maxWritable =
                  chunk.end < Number.MAX_SAFE_INTEGER ? Math.max(0, chunk.end - chunk.offset + 1) : buf.length;
                const writeLen = Math.min(buf.length, maxWritable);
                if (writeLen > 0) {
                  await fh.write(buf, 0, writeLen, chunk.offset);
                  chunk.offset += writeLen;
                  lastByteAt = Date.now();
                  samples.push({ t: lastByteAt, bytes: writeLen });
                }
                if (chunk.offset > chunk.end) {
                  try {
                    await reader.cancel();
                  } catch {
                    // ignore
                  }
                  break;
                }
              }
              if (chunk.end === Number.MAX_SAFE_INTEGER) {
                // Unknown total size single stream finished cleanly
                chunk.end = chunk.offset - 1;
              }
            })
        );
      } catch (err: any) {
        if (mirrorAbort.signal.aborted && mirrorReason) {
          throw new MirrorSwitchError(mirrorReason);
        }
        throw err;
      } finally {
        clearInterval(monitor);
        await fh.close();
      }

      if (chunks.every((c) => c.offset > c.end)) {
        break;
      }
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      onMirrorSwitch?.({
        mirror: mirrorLabel,
        reason: lastError.message || "连接失败，切换下一条线路",
      });
    }
  }

  if (!chunks || !chunks.every((c) => c.offset > c.end)) {
    throw new Error(`所有镜像线路均下载失败：${lastError?.message || "请检查网络或切换代理"}`);
  }

  try {
    await verifyFileHash(partPath, expectedSha512, expectedSha256, totalBytes > 0 ? totalBytes : expectedSize);
  } catch (err) {
    try {
      fs.unlinkSync(partPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
  if (fs.existsSync(destPath)) {
    fs.unlinkSync(destPath);
  }
  fs.renameSync(partPath, destPath);
  return destPath;
}
