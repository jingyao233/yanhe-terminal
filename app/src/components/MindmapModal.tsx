import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, GitBranch, RefreshCw, X } from "lucide-react";

interface MindmapModalProps {
  open: boolean;
  onClose: () => void;
  engineUrl: string;
  sessionDir: string | null;
  courseDir: string | null;
  courseName: string;
  notesMarkdown?: string;
  onSeekTime?: (sec: number) => void;
  onSeekSlide?: (slideNum: number) => void;
  onOpenSession?: (sessionDir: string) => void;
}

export const MindmapModal: React.FC<MindmapModalProps> = ({
  open,
  onClose,
  engineUrl,
  sessionDir,
  courseDir,
  courseName,
  notesMarkdown,
  onSeekTime,
  onSeekSlide,
  onOpenSession,
}) => {
  const [scope, setScope] = useState<"session" | "course">("session");
  const [treeData, setTreeData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const chartInstRef = useRef<any>(null);
  const reqSeqRef = useRef(0);
  const actionHandlersRef = useRef({ onSeekTime, onSeekSlide, onOpenSession, onClose, scope });
  actionHandlersRef.current = { onSeekTime, onSeekSlide, onOpenSession, onClose, scope };

  const loadMindmap = async (targetScope: "session" | "course", refresh = false) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrMsg(null);
    setTreeData(null);
    try {
      if (targetScope === "session" && sessionDir) {
        const res = await fetch(`${engineUrl}/api/notes/mindmap`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_dir: sessionDir, notes_markdown: notesMarkdown }),
        });
        if (!res.ok) throw new Error("单课导图生成失败");
        const data = await res.json();
        if (seq === reqSeqRef.current) setTreeData(data.tree);
      } else if (targetScope === "course" && courseDir) {
        const res = await fetch(`${engineUrl}/api/course/mindmap`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ course_dir: courseDir, refresh }),
        });
        if (!res.ok) throw new Error("全课程导图生成失败");
        const data = await res.json();
        if (seq === reqSeqRef.current) setTreeData(data.tree);
      } else {
        throw new Error(targetScope === "course" ? "当前课程目录不可用" : "当前课次目录不可用");
      }
    } catch (e: any) {
      if (seq === reqSeqRef.current) setErrMsg(e?.message || "导图加载失败");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadMindmap(scope, false);
  }, [open, scope, sessionDir, courseDir]);

  useEffect(() => {
    if (!open || !treeData || !chartHostRef.current) return;
    let alive = true;
    let resizeObs: ResizeObserver | null = null;

    void import("echarts").then((echarts) => {
      if (!alive || !chartHostRef.current) return;
      const chart = echarts.init(chartHostRef.current);
      chartInstRef.current = chart;
      const styles = getComputedStyle(document.documentElement);
      const ink = styles.getPropertyValue("--rl-ink").trim() || "#1f2937";
      const accent = styles.getPropertyValue("--rl-accent").trim() || "#0284c7";
      const surface = styles.getPropertyValue("--rl-surface").trim() || "#ffffff";
      const line = styles.getPropertyValue("--rl-line-strong").trim() || "#cbd5e1";

      chart.setOption({
        tooltip: {
          trigger: "item",
          triggerOn: "mousemove",
          formatter: (params: any) => {
            const d = params?.data || {};
            const hints: string[] = [];
            if (typeof d.time_sec === "number") {
              const mm = String(Math.floor(d.time_sec / 60)).padStart(2, "0");
              const ss = String(d.time_sec % 60).padStart(2, "0");
              hints.push(`点击跳转 @${mm}:${ss}`);
            }
            if (typeof d.slide_num === "number") hints.push(`#P${d.slide_num}`);
            return `<strong>${d.name || ""}</strong>${hints.length ? `<br/><span style="opacity:0.75">${hints.join(" · ")}</span>` : ""}`;
          },
        },
        series: [
          {
            type: "tree",
            data: [treeData],
            top: "5%",
            left: "10%",
            bottom: "5%",
            right: "22%",
            symbolSize: 9,
            roam: true,
            initialTreeDepth: 2,
            expandAndCollapse: true,
            itemStyle: { color: accent, borderColor: accent },
            lineStyle: { color: line, width: 1.4, curveness: 0.45 },
            label: {
              position: "left",
              verticalAlign: "middle",
              align: "right",
              fontSize: 12,
              color: ink,
              backgroundColor: surface,
              padding: [2, 5],
            },
            leaves: {
              label: {
                position: "right",
                verticalAlign: "middle",
                align: "left",
              },
            },
            animationDuration: 350,
            animationDurationUpdate: 450,
          },
        ],
      });

      chart.on("click", (params: any) => {
        const d = params?.data || {};
        const h = actionHandlersRef.current;
        if (typeof d.session_dir === "string" && d.session_dir && h.onOpenSession && h.scope === "course") {
          h.onOpenSession(d.session_dir);
          h.onClose();
          return;
        }
        if (typeof d.time_sec === "number" && h.onSeekTime) {
          h.onSeekTime(d.time_sec);
          h.onClose();
          return;
        }
        if (typeof d.slide_num === "number" && h.onSeekSlide) {
          h.onSeekSlide(d.slide_num);
          h.onClose();
        }
      });

      resizeObs = new ResizeObserver(() => chart.resize());
      resizeObs.observe(chartHostRef.current);
    });

    return () => {
      alive = false;
      resizeObs?.disconnect();
      if (chartInstRef.current) {
        chartInstRef.current.dispose();
        chartInstRef.current = null;
      }
    };
  }, [open, treeData]);

  if (!open) return null;

  const handleExportPng = () => {
    const chart = chartInstRef.current;
    if (!chart) return;
    const url = chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: "#ffffff" });
    const a = document.createElement("a");
    a.href = url;
    a.download = `${courseName || "mindmap"}-${scope}.png`;
    a.click();
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
      <div className="flex h-[84vh] w-full max-w-6xl flex-col border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <GitBranch className="h-4 w-4 text-[var(--rl-accent)]" />
            <div>
              <div className="font-mono-tech text-[10px] text-[var(--rl-accent)]">KNOWLEDGE MINDMAP // 交互导图</div>
              <h3 className="text-sm font-bold text-[var(--rl-ink)]">{courseName || "课程知识导图"}</h3>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex border border-[var(--rl-line)] bg-[var(--rl-field)]">
              <button
                type="button"
                onClick={() => setScope("session")}
                className={`px-3 py-1 font-semibold ${scope === "session" ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
              >
                本节课导图
              </button>
              <button
                type="button"
                disabled={!courseDir}
                onClick={() => setScope("course")}
                className={`px-3 py-1 font-semibold disabled:opacity-40 ${scope === "course" ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
              >
                全课程汇总
              </button>
            </div>
            {scope === "course" && (
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadMindmap("course", true)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                重新归纳
              </button>
            )}
            <button
              type="button"
              onClick={handleExportPng}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
            >
              <Download className="h-3.5 w-3.5" />
              导出 PNG
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex items-center gap-1 border border-[var(--rl-line)] px-2 py-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
            >
              <X className="h-3.5 w-3.5" />
              关闭
            </button>
          </div>
        </div>
        <div className="relative flex-1 bg-[var(--rl-field)]">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--rl-surface)]/75 text-xs font-semibold text-[var(--rl-accent)]">
              正在构建交互式思维导图...
            </div>
          )}
          {errMsg && (
            <div className="p-6 text-center text-xs text-red-500">{errMsg}</div>
          )}
          <div ref={chartHostRef} className="h-full w-full" />
        </div>
        <div className="border-t border-[var(--rl-line)] px-5 py-1.5 text-[11px] text-[var(--rl-muted)]">
          提示：滚轮缩放、左键拖拽漫游；点击分支圆点可折叠/展开；点击带时间戳或页码的节点可直接定位对应视频与 PPT。
        </div>
      </div>
    </div>,
    document.body
  );
};
