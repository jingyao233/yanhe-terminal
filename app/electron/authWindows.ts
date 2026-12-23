import { BrowserWindow, ipcMain, session } from "electron";

export function registerAuthWindowHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle("yanhe:fetch-token-via-login", async () => {
    const mainWindow = getMainWindow();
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
    const mainWindow = getMainWindow();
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

}
