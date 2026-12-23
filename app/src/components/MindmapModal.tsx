import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Crosshair,
  Download,
  FileText,
  GitBranch,
  Maximize2,
  Minimize2,
  Navigation,
  RefreshCw,
  X,
} from "lucide-react";
import type { Theme } from "mind-elixir";
import "mind-elixir/style.css";
import { TechTooltip } from "./TechTooltip";
import {
  convertTreeToMindElixir,
  treeToMarkdownOutline,
  type MindmapNodeMeta,
  type RawMindmapNode,
} from "../lib/mindmapAdapter";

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

type LayoutDirection = "side" | "right" | "down";

function buildRhineMindElixirTheme(): Theme {
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue("--rl-ink").trim() || "#1f2937";
  const accent = styles.getPropertyValue("--rl-accent").trim() || "#0284c7";
  const surface = styles.getPropertyValue("--rl-surface").trim() || "#ffffff";
  const field = styles.getPropertyValue("--rl-field").trim() || "#f8fafc";
  const lineStrong = styles.getPropertyValue("--rl-line-strong").trim() || "#cbd5e1";
  const signal = styles.getPropertyValue("--rl-signal").trim() || accent;
  const signalInk = styles.getPropertyValue("--rl-signal-ink").trim() || "#ffffff";

  return {
    name: "RhineLab",
    palette: [
      accent,
      "#0ea5e9",
      "#10b981",
      "#f59e0b",
      "#8b5cf6",
      "#ec4899",
      "#14b8a6",
    ],
    cssVar: {
      "--node-gap-x": "34px",
      "--node-gap-y": "12px",
      "--main-gap-x": "52px",
      "--main-gap-y": "24px",
      "--main-color": ink,
      "--main-bgcolor": surface,
      "--main-bgcolor-transparent": surface,
      "--main-border": `1px solid ${lineStrong}`,
      "--color": ink,
      "--bgcolor": field,
      "--selected": accent,
      "--accent-color": accent,
      "--root-color": signalInk,
      "--root-bgcolor": signal,
      "--root-border-color": accent,
      "--root-radius": "4px",
      "--main-radius": "4px",
      "--topic-padding": "6px 12px",
      "--panel-color": ink,
      "--panel-bgcolor": surface,
      "--panel-border-color": lineStrong,
      "--map-padding": "48px",
    },
  };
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
  const [direction, setDirection] = useState<LayoutDirection>("side");
  const [treeData, setTreeData] = useState<RawMindmapNode | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<MindmapNodeMeta | null>(null);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const meiRef = useRef<any>(null);
  const reqSeqRef = useRef(0);
  const actionHandlersRef = useRef({ onSeekTime, onSeekSlide, onOpenSession, onClose, scope });
  actionHandlersRef.current = { onSeekTime, onSeekSlide, onOpenSession, onClose, scope };

  const converted = useMemo(() => convertTreeToMindElixir(treeData), [treeData]);
  const metaMapRef = useRef<Record<string, MindmapNodeMeta>>({});
  metaMapRef.current = converted.metaById;

  const triggerNodeNavigation = (meta: MindmapNodeMeta | undefined) => {
    if (!meta) return;
    const h = actionHandlersRef.current;
    if (meta.session_dir && h.onOpenSession && h.scope === "course") {
      h.onOpenSession(meta.session_dir);
      h.onClose();
      return;
    }
    if (typeof meta.time_sec === "number" && h.onSeekTime) {
      h.onSeekTime(meta.time_sec);
      h.onClose();
      return;
    }
    if (typeof meta.slide_num === "number" && h.onSeekSlide) {
      h.onSeekSlide(meta.slide_num);
      h.onClose();
    }
  };

  const loadMindmap = async (targetScope: "session" | "course", refresh = false) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setErrMsg(null);
    setTreeData(null);
    setSelectedNode(null);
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
    if (!open || !treeData || !hostRef.current) return;
    let alive = true;
    let dblHandler: ((e: MouseEvent) => void) | null = null;
    const hostEl = hostRef.current;

    void import("mind-elixir").then(({ default: MindElixir }) => {
      if (!alive || !hostRef.current) return;
      hostRef.current.innerHTML = "";

      const dirNum =
        direction === "right"
          ? MindElixir.RIGHT
          : direction === "down"
            ? MindElixir.DOWN
            : MindElixir.SIDE;

      const mei = new MindElixir({
        el: hostRef.current,
        direction: dirNum,
        editable: false,
        contextMenu: false,
        toolBar: true,
        keypress: false,
        allowUndo: false,
        overflowHidden: false,
        scaleMin: 0.25,
        scaleMax: 2.5,
        theme: buildRhineMindElixirTheme(),
      });

      mei.init(converted.data);
      meiRef.current = mei;

      window.setTimeout(() => {
        if (!alive || !meiRef.current) return;
        try {
          meiRef.current.toCenter();
        } catch {
          // ignore
        }
      }, 60);

      mei.bus.addListener("selectNodes", (nodes) => {
        const first = nodes?.[0];
        if (!first) {
          setSelectedNode(null);
          return;
        }
        const meta = metaMapRef.current[first.id];
        setSelectedNode(meta ?? null);
      });

      dblHandler = (e: MouseEvent) => {
        const tpc = (e.target as HTMLElement | null)?.closest("me-tpc") as HTMLElement | null;
        const nodeId = tpc?.dataset?.nodeid?.replace(/^me-/, "");
        if (nodeId && metaMapRef.current[nodeId]) {
          triggerNodeNavigation(metaMapRef.current[nodeId]);
        }
      };
      hostEl.addEventListener("dblclick", dblHandler);
    });

    return () => {
      alive = false;
      if (dblHandler) {
        hostEl.removeEventListener("dblclick", dblHandler);
      }
      if (meiRef.current) {
        try {
          meiRef.current.destroy();
        } catch {
          // ignore
        }
        meiRef.current = null;
      }
      hostEl.innerHTML = "";
    };
  }, [open, treeData, converted.data]);

  useEffect(() => {
    const mei = meiRef.current;
    if (!mei) return;
    if (direction === "side") mei.initSide();
    else if (direction === "right") mei.initRight();
    else if (direction === "down") mei.initDown();
    window.setTimeout(() => {
      try {
        mei.toCenter();
      } catch {
        // ignore
      }
    }, 50);
  }, [direction]);

  if (!open) return null;

  const handleCenterFit = () => {
    const mei = meiRef.current;
    if (!mei) return;
    try {
      mei.scaleFit();
      mei.toCenter();
    } catch {
      mei.toCenter();
    }
  };

  const handleExpandAll = (expand: boolean) => {
    const mei = meiRef.current;
    if (!mei) return;
    try {
      const rootEl = mei.findEle(converted.rootId);
      if (rootEl) {
        mei.expandNodeAll(rootEl, expand);
        window.setTimeout(() => mei.toCenter(), 60);
      }
    } catch {
      // ignore
    }
  };

  const handleExportMarkdown = () => {
    const md = treeToMarkdownOutline(treeData);
    if (!md) return;
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${courseName || "mindmap"}-${scope}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSvgOrPng = () => {
    const host = hostRef.current;
    if (!host) return;
    const mapEl = (host.querySelector(".map-container") || host.querySelector(".map-canvas")) as HTMLElement | null;
    if (!mapEl) return;
    const nodesEl = mapEl.querySelector("me-nodes") as HTMLElement | null;
    const rect = mapEl.getBoundingClientRect();
    const nRect = nodesEl?.getBoundingClientRect();
    const w = Math.max(960, Math.round(Math.max(mapEl.scrollWidth, rect.width, (nRect?.width ?? 0) + 120)));
    const h = Math.max(640, Math.round(Math.max(mapEl.scrollHeight, rect.height, (nRect?.height ?? 0) + 120)));
    const clone = mapEl.cloneNode(true) as HTMLElement;
    clone.style.transform = "none";
    clone.style.width = `${w}px`;
    clone.style.height = `${h}px`;
    const rootStyle = getComputedStyle(document.documentElement);
    const bg = rootStyle.getPropertyValue("--rl-field").trim() || "#ffffff";
    const ink = rootStyle.getPropertyValue("--rl-ink").trim() || "#1f2937";
    const surface = rootStyle.getPropertyValue("--rl-surface").trim() || "#ffffff";
    const accent = rootStyle.getPropertyValue("--rl-accent").trim() || "#0284c7";
    const lineStrong = rootStyle.getPropertyValue("--rl-line-strong").trim() || "#cbd5e1";
    const serialized = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><style>:root{--rl-field:${bg};--rl-ink:${ink};--rl-surface:${surface};--rl-accent:${accent};--rl-line-strong:${lineStrong};font-family:sans-serif;}</style><rect width="100%" height="100%" fill="${bg}"/><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w * 2;
      canvas.height = h * 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${courseName || "mindmap"}-${scope}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      // 若浏览器受限于 foreignObject 安全策略，直接回退导出矢量 SVG
      const a = document.createElement("a");
      a.href = url;
      a.download = `${courseName || "mindmap"}-${scope}.svg`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    img.src = url;
  };

  const canNavigateSelected = Boolean(
    selectedNode &&
      ((selectedNode.session_dir && scope === "course") ||
        typeof selectedNode.time_sec === "number" ||
        typeof selectedNode.slide_num === "number")
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm">
      <div className="flex h-[86vh] w-full max-w-6xl flex-col border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] rl-modal-shadow">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <GitBranch className="h-4 w-4 text-[var(--rl-accent)]" />
            <div>
              <div className="font-mono-tech text-[10px] text-[var(--rl-accent)]">
                KNOWLEDGE MINDMAP // MIND ELIXIR
              </div>
              <h3 className="text-sm font-bold text-[var(--rl-ink)]">{courseName || "课程知识导图"}</h3>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <div className="flex border border-[var(--rl-line)] bg-[var(--rl-field)]">
              <button
                type="button"
                onClick={() => setScope("session")}
                className={`px-2.5 py-1 font-semibold ${scope === "session" ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
              >
                本节课导图
              </button>
              <button
                type="button"
                disabled={!courseDir}
                onClick={() => setScope("course")}
                className={`px-2.5 py-1 font-semibold disabled:opacity-40 ${scope === "course" ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
              >
                全课程汇总
              </button>
            </div>

            <div className="flex border border-[var(--rl-line)] bg-[var(--rl-field)]">
              {(
                [
                  ["side", "双翼"],
                  ["right", "右向"],
                  ["down", "树状"],
                ] as const
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirection(dir)}
                  className={`px-2 py-1 font-medium ${direction === dir ? "bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]" : "text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <TechTooltip compact label="自适应居中">
              <button
                type="button"
                onClick={handleCenterFit}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-medium text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                <Crosshair className="h-3.5 w-3.5" />
                居中
              </button>
            </TechTooltip>
            <TechTooltip compact label="展开全部节点">
              <button
                type="button"
                onClick={() => handleExpandAll(true)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-medium text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                <Maximize2 className="h-3 w-3" />
                展开
              </button>
            </TechTooltip>
            <TechTooltip compact label="折叠二级以下节点">
              <button
                type="button"
                onClick={() => handleExpandAll(false)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-medium text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
              >
                <Minimize2 className="h-3 w-3" />
                收起
              </button>
            </TechTooltip>

            <TechTooltip compact label="重新调用 AI 提炼并刷新导图">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadMindmap(scope, true)}
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                重新归纳
              </button>
            </TechTooltip>
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-medium text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
            >
              <FileText className="h-3.5 w-3.5" />
              大纲
            </button>
            <button
              type="button"
              onClick={handleExportSvgOrPng}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
            >
              <Download className="h-3.5 w-3.5" />
              导出图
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

        <div className="relative flex-1 overflow-hidden bg-[var(--rl-field)]">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--rl-surface)]/75 text-xs font-semibold text-[var(--rl-accent)]">
              正在构建 Mind Elixir 交互式思维导图...
            </div>
          )}
          {errMsg && <div className="p-6 text-center text-xs text-[var(--rl-danger)]">{errMsg}</div>}
          <div ref={hostRef} className="h-full w-full" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rl-line)] px-5 py-2 text-[11px] text-[var(--rl-muted)]">
          <span>
            操作：滚轮/双指缩放、拖拽画布、点击折叠气泡；双击节点或选中后点击右侧按钮可直接定位视频与 PPT
          </span>
          {canNavigateSelected && selectedNode && (
            <button
              type="button"
              onClick={() => triggerNodeNavigation(selectedNode)}
              className="flex items-center gap-1.5 bg-[var(--rl-signal)] px-3 py-1 font-mono-tech text-[11px] font-semibold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)]"
            >
              <Navigation className="h-3 w-3" />
              <span>定位「{selectedNode.name.slice(0, 14)}」</span>
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
