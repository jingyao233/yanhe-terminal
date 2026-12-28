import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sanitizeMermaidCode } from "../../lib/noteBlockParser";

let mermaidInitialized = false;

export const MermaidBlock: React.FC<{ code: string }> = ({ code }) => {
  const [svg, setSvg] = useState<string>("");
  const [err, setErr] = useState<string>("");
  const [modalOpen, setModalOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      void import("mermaid").then(({ default: mermaid }) => {
        if (!alive) return;
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            theme: "neutral",
            securityLevel: "loose",
            suppressErrorRendering: true,
            flowchart: { useMaxWidth: false, htmlLabels: true, curve: "basis", padding: 20, nodeSpacing: 36, rankSpacing: 44 },
            themeVariables: { fontSize: "14px" },
          });
          mermaidInitialized = true;
        }
        const id = `mmd_${Math.random().toString(36).slice(2, 9)}`;
        const safeCode = sanitizeMermaidCode(code);
        mermaid
          .render(id, safeCode)
          .then((res) => {
            if (alive) {
              setSvg(res.svg);
              setErr("");
            }
          })
          .catch((e) => {
            document.getElementById(id)?.remove();
            document.getElementById(`d${id}`)?.remove();
            if (alive) setErr(String(e));
          });
      });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [code]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen]);

  const openModal = () => {
    setZoomScale(1.15);
    setPan({ x: 0, y: 0 });
    setModalOpen(true);
  };

  if (err) {
    return (
      <pre className="my-2 overflow-x-auto border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] p-2 text-xs text-[var(--rl-danger)]">
        FLOWCHART // 流程图解析异常: {err}
      </pre>
    );
  }
  return (
    <>
      <div className="my-3 border border-[var(--rl-line)] bg-[var(--rl-field)]">
        <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-3 py-1">
          <span className="font-mono-tech text-[10px] tracking-wider text-[var(--rl-accent)]">
            FLOWCHART // 知识脉络图
          </span>
          <button
            type="button"
            onClick={openModal}
            className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 font-mono-tech text-[10px] text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
          >
            全屏放大
          </button>
        </div>
        <div
          onDoubleClick={openModal}
          title="双击或点击右上角全屏放大，支持滚轮缩放与拖拽"
          className="rl-mermaid-host flex cursor-zoom-in justify-start overflow-x-auto p-3.5"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>

      {modalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9990] flex flex-col bg-black/75 backdrop-blur-sm"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface)] px-4 py-2.5"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono-tech text-xs font-bold tracking-wider text-[var(--rl-accent)]">
                FLOWCHART // 知识脉络大图（滚轮缩放 · 左键拖拽 · ESC 退出）
              </span>
              <div className="flex items-center gap-2 font-mono-tech text-xs">
                <button
                  type="button"
                  onClick={() => setZoomScale((s) => Math.max(0.4, Number((s - 0.2).toFixed(2))))}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                >
                  −
                </button>
                <span className="w-14 text-center tabular-nums text-[var(--rl-ink-2)]">
                  {Math.round(zoomScale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomScale((s) => Math.min(3.5, Number((s + 0.2).toFixed(2))))}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-1 text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoomScale(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)]"
                >
                  重置
                </button>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2.5 py-1 font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                >
                  关闭
                </button>
              </div>
            </div>

            <div
              className="relative flex-1 overflow-hidden bg-[var(--rl-field)]/95"
              onClick={(e) => e.stopPropagation()}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.15 : -0.15;
                setZoomScale((s) => Math.max(0.4, Math.min(3.5, Number((s + delta).toFixed(2)))));
              }}
              onMouseDown={(e) => {
                dragRef.current = { active: true, sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y };
              }}
              onMouseMove={(e) => {
                if (!dragRef.current.active) return;
                setPan({
                  x: dragRef.current.ox + (e.clientX - dragRef.current.sx),
                  y: dragRef.current.oy + (e.clientY - dragRef.current.sy),
                });
              }}
              onMouseUp={() => {
                dragRef.current.active = false;
              }}
              onMouseLeave={() => {
                dragRef.current.active = false;
              }}
            >
              <div
                className="rl-mermaid-modal-stage flex h-full w-full cursor-grab items-center justify-center active:cursor-grabbing"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoomScale})`,
                  transformOrigin: "center center",
                }}
                dangerouslySetInnerHTML={{ __html: svg }}
              />
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

