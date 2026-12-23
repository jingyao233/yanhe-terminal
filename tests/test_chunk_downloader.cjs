const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const {
  splitIntoChunks,
  buildMirrorOrder,
  downloadFileWithMirrors,
} = require("../app/dist-electron/chunkDownloader.js");

test("splitIntoChunks covers entire range without gaps or overlaps", () => {
  const total = 5 * 1024 * 1024 + 123;
  const chunks = splitIntoChunks(total, 4);
  assert.equal(chunks.length, 4);
  assert.equal(chunks[0].start, 0);
  for (let i = 0; i < chunks.length; i++) {
    assert.equal(chunks[i].offset, chunks[i].start);
    if (i > 0) {
      assert.equal(chunks[i].start, chunks[i - 1].end + 1);
    }
  }
  assert.equal(chunks[chunks.length - 1].end, total - 1);
});

test("buildMirrorOrder puts preferred mirror first and deduplicates", () => {
  const pool = ["https://ghfast.top/", "https://gh-proxy.com/", ""];
  assert.deepEqual(buildMirrorOrder("https://gh-proxy.com/", pool), [
    "https://gh-proxy.com/",
    "https://ghfast.top/",
    "",
  ]);
  assert.deepEqual(buildMirrorOrder("auto", pool), pool);
});

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/`,
      });
    });
  });
}

test("downloadFileWithMirrors fails over from HTML/stalled mirrors and verifies sha512", async () => {
  const payload = crypto.randomBytes(5 * 1024 * 1024); // 5 MB
  const expectedSha512 = crypto.createHash("sha512").update(payload).digest("base64");

  // Mirror 1: returns HTML error page
  const m1 = await startMockServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><body>Blocked</body></html>");
  });

  // Mirror 2: accepts probe, sends 64 KB on chunk then stalls
  const m2 = await startMockServer((req, res) => {
    const rangeHeader = req.headers.range || "";
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : payload.length - 1;
    if (start === 0 && end === 0) {
      res.writeHead(206, {
        "Content-Range": `bytes 0-0/${payload.length}`,
        "Accept-Ranges": "bytes",
        "Content-Length": "1",
      });
      res.end(payload.subarray(0, 1));
      return;
    }
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${payload.length}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
    });
    const firstSliceEnd = Math.min(end + 1, start + 32768);
    res.write(payload.subarray(start, firstSliceEnd));
    // Intentionally stall without ending
  });

  // Mirror 3: healthy Range server
  let rangeRequestsOnM3 = 0;
  const m3 = await startMockServer((req, res) => {
    const rangeHeader = req.headers.range || "";
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : payload.length - 1;
    if (!(start === 0 && end === 0)) {
      rangeRequestsOnM3 += 1;
    }
    const slice = payload.subarray(start, end + 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${payload.length}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(slice.length),
    });
    res.end(slice);
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yanhe-dl-test-"));
  const destPath = path.join(tmpDir, "installer.exe");
  const switches = [];

  try {
    await downloadFileWithMirrors({
      rawUrl: "file.exe",
      destPath,
      mirrors: [m1.baseUrl, m2.baseUrl, m3.baseUrl],
      expectedSha512,
      expectedSize: payload.length,
      concurrency: 4,
      stallTimeoutMs: 1200,
      minSpeedBytesPerSec: 1024,
      onMirrorSwitch: (info) => switches.push(info),
    });

    assert.equal(fs.existsSync(destPath), true);
    assert.equal(fs.existsSync(`${destPath}.part`), false);
    const downloaded = fs.readFileSync(destPath);
    assert.equal(Buffer.compare(downloaded, payload), 0);
    assert.ok(rangeRequestsOnM3 >= 1, "Mirror 3 should serve remaining range requests");
    assert.ok(switches.length >= 2, "Should record failover from m1 and m2");
  } finally {
    m1.server.close();
    m2.server.close();
    m3.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("downloadFileWithMirrors rejects sha512 mismatch and cleans .part file", async () => {
  const payload = crypto.randomBytes(128 * 1024);
  const m = await startMockServer((req, res) => {
    res.writeHead(200, { "Content-Length": String(payload.length) });
    res.end(payload);
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yanhe-dl-badhash-"));
  const destPath = path.join(tmpDir, "bad.exe");

  try {
    await assert.rejects(
      downloadFileWithMirrors({
        rawUrl: "bad.exe",
        destPath,
        mirrors: [m.baseUrl],
        expectedSha512: "invalid-base64-hash",
      }),
      /SHA-512/
    );
    assert.equal(fs.existsSync(destPath), false);
    assert.equal(fs.existsSync(`${destPath}.part`), false);
  } finally {
    m.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("downloadFileWithMirrors rejects mirror ignoring Range on multi-chunk and fails over cleanly", async () => {
  const payload = crypto.randomBytes(5 * 1024 * 1024);
  const expectedSha512 = crypto.createHash("sha512").update(payload).digest("base64");

  // Mirror 1: claims Range support in probe, but returns 200 full body on chunk requests
  const badRange = await startMockServer((req, res) => {
    const rangeHeader = req.headers.range || "";
    if (rangeHeader === "bytes=0-0") {
      res.writeHead(206, {
        "Content-Range": `bytes 0-0/${payload.length}`,
        "Accept-Ranges": "bytes",
        "Content-Length": "1",
      });
      res.end(payload.subarray(0, 1));
      return;
    }
    res.writeHead(200, { "Content-Length": String(payload.length) });
    res.end(payload);
  });

  // Mirror 2: proper 206 Range server
  const goodRange = await startMockServer((req, res) => {
    const rangeHeader = req.headers.range || "";
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Number(match[2]) : payload.length - 1;
    const slice = payload.subarray(start, end + 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${payload.length}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(slice.length),
    });
    res.end(slice);
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yanhe-dl-bad200-"));
  const destPath = path.join(tmpDir, "ok.exe");
  const switches = [];

  try {
    await downloadFileWithMirrors({
      rawUrl: "ok.exe",
      destPath,
      mirrors: [badRange.baseUrl, goodRange.baseUrl],
      expectedSha512,
      expectedSize: payload.length,
      concurrency: 4,
      fetchImpl: (url, init) => globalThis.fetch(url, init),
      onMirrorSwitch: (info) => switches.push(info),
    });
    assert.equal(Buffer.compare(fs.readFileSync(destPath), payload), 0);
    assert.ok(switches.some((s) => s.reason.includes("忽略分片请求")));
  } finally {
    badRange.server.close();
    goodRange.server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
