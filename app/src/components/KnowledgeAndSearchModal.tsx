import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Network, Search, X } from "lucide-react";
import { RhinePanelFrame } from "./RhineDecorations";
import { TechTooltip } from "./TechTooltip";

interface KnowledgeAndSearchModalProps {
  open: boolean;
  onClose: () => void;
  engineUrl: string;
  graphEnabled?: boolean;
  onJumpToSession: (sessionDir: string) => void;
}

export const KnowledgeAndSearchModal: React.FC<KnowledgeAndSearchModalProps> = ({
  open,
  onClose,
  engineUrl,
  graphEnabled = true,
  onJumpToSession,
}) => {
  const [tab, setTab] = useState<"search" | "graph">("search");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<any[]>([]);
  const [searched, setSearched] = useState(false);
  const [presets, setPresets] = useState<{ terms: string[]; courses: string[] }>({ terms: [], courses: [] });
  const [graph, setGraph] = useState<{ nodes: any[]; edges: any[] }>({ nodes: [], edges: [] });

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!graphEnabled && tab === "graph") {
      setTab("search");
    }
  }, [graphEnabled, tab]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    fetch(`${engineUrl}/api/search/presets`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => d && setPresets({ terms: d.terms || [], courses: d.courses || [] }))
      .catch(() => setErrorMsg("预制热词加载失败，请确认本地引擎已启动。"));
  }, [open, engineUrl]);

  useEffect(() => {
    if (!open || tab !== "graph") return;
    setErrorMsg(null);
    fetch(`${engineUrl}/api/knowledge-graph`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => d && setGraph(d))
      .catch(() => setErrorMsg("知识图谱加载失败，请确认本地引擎已启动。"));
  }, [open, tab, engineUrl]);

  const handleSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) {
      setHits([]);
      setSearched(false);
      return;
    }
    if (overrideQuery !== undefined) {
      setQuery(overrideQuery);
    }
    setErrorMsg(null);
    try {
      const res = await fetch(`${engineUrl}/api/search/global?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = await res.json();
        setHits(data.hits || []);
        setSearched(true);
      } else {
        setErrorMsg(`全库搜索失败（状态码 ${res.status}），请稍后重试。`);
      }
    } catch {
      setErrorMsg("无法连接本地引擎执行搜索，请稍后重试。");
    }
  };

  const courseNodes = graph.nodes.filter((n) => n.type === "course");
  const termNodes = graph.nodes.filter((n) => n.type !== "course");
  const positionedNodes = [
    ...courseNodes.map((n, i) => {
      const angle = (i / Math.max(1, courseNodes.length)) * Math.PI * 2 - Math.PI / 2;
      const radius = courseNodes.length === 1 ? 0 : 108;
      return {
        ...n,
        x: 380 + Math.cos(angle) * radius,
        y: 230 + Math.sin(angle) * (radius * 0.72),
      };
    }),
    ...termNodes.map((n, i) => {
      const angle = (i / Math.max(1, termNodes.length)) * Math.PI * 2;
      const radius = termNodes.length > 14 ? (i % 2 === 0 ? 225 : 178) : 205;
      return {
        ...n,
        x: 380 + Math.cos(angle) * (radius * 1.15),
        y: 230 + Math.sin(angle) * (radius * 0.78),
      };
    }),
  ];
  const nodeMap = new Map(positionedNodes.map((n) => [n.id, n]));

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[9991] flex items-center justify-center bg-[var(--rl-overlay)] p-4 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <RhinePanelFrame className="border-[var(--rl-line-strong)] bg-[var(--rl-surface)] p-5 shadow-[0_24px_64px_var(--rl-shadow)]">
          <div className="mb-4 flex items-center justify-between border-b border-[var(--rl-line)] pb-3">
            <div className="flex items-center gap-3">
              <TechTooltip termKey="knowledge_graph">
                <span className="font-mono-tech text-[11px] font-semibold tracking-wider text-[var(--rl-accent)]">
                  INDEX // KNOWLEDGE_PROBE
                </span>
              </TechTooltip>
              <button
                onClick={() => setTab("search")}
                className={`flex items-center gap-1.5 border px-3 py-1 text-xs font-semibold transition-colors ${
                  tab === "search"
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                    : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
                }`}
              >
                <Search className="h-3.5 w-3.5" /> 全库转写检索
              </button>
              {graphEnabled && (
                <button
                  onClick={() => setTab("graph")}
                  className={`flex items-center gap-1.5 border px-3 py-1 text-xs font-semibold transition-colors ${
                    tab === "graph"
                      ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
                  }`}
                >
                  <Network className="h-3.5 w-3.5" /> 跨课程知识图谱
                </button>
              )}
            </div>
            <button onClick={onClose} className="p-1 text-[var(--rl-muted)] hover:text-[var(--rl-ink)]">
              <X className="h-4 w-4" />
            </button>
          </div>

          {errorMsg && (
            <div className="mb-3 border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-3 py-2 text-xs text-[var(--rl-danger)]">
              {errorMsg}
            </div>
          )}

          {tab === "search" ? (
            <div className="space-y-3 text-xs">
              <div className="flex gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void handleSearch()}
                  placeholder="输入关键词检索所有课程的语音、PPT 与笔记..."
                  className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                />
                <button
                  onClick={() => void handleSearch()}
                  className="bg-[var(--rl-signal)] px-4 py-2 font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                >
                  全库搜索
                </button>
              </div>
              {(presets.terms.length > 0 || presets.courses.length > 0) && (
                <div className="space-y-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)]/70 p-2.5">
                  <div className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
                    预制快捷检索（来自你的课程热词库，点击即搜）：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {presets.terms.map((term) => (
                      <button
                        key={`term:${term}`}
                        type="button"
                        onClick={() => void handleSearch(term)}
                        className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-0.5 text-[11px] text-[var(--rl-ink-2)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {hits.length === 0 ? (
                  <div className="py-10 text-center font-mono-tech text-[11px] text-[var(--rl-muted)]">
                    {searched
                      ? `未找到与「${query}」匹配的内容，可换个关键词或点击上方预制词`
                      : "点击上方预制词或输入关键词按 ENTER 开始全库检索（支持语音、PPT、笔记）"}
                  </div>
                ) : (
                  hits.map((h, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        onJumpToSession(h.session_dir);
                        onClose();
                      }}
                      className="rl-card-interactive block w-full border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 text-left hover:border-[var(--rl-accent)]"
                    >
                      <div className="flex items-center justify-between font-mono-tech text-[10px] text-[var(--rl-accent)]">
                        <span className="flex items-center gap-1.5">
                          <span className="border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-1 py-0 text-[9px]">
                            {h.source || "语音"}
                          </span>
                          <span>{h.course_name} · {h.session_name}</span>
                        </span>
                        <span>{h.start_sec > 0 ? `@${Math.floor(h.start_sec)}s` : "全文匹配"}</span>
                      </div>
                      <div className="mt-1 text-[var(--rl-ink)]">{h.text}</div>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="border border-[var(--rl-line)] bg-[var(--rl-field)] p-2">
              <div className="mb-1 flex items-center justify-between px-2 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                <span>NODES: {graph.nodes.length}</span>
                <span>EDGES: {graph.edges.length}</span>
              </div>
              <svg viewBox="0 0 760 460" className="h-[360px] w-full">
                {graph.edges.map((e, i) => {
                  const s = nodeMap.get(e.source);
                  const t = nodeMap.get(e.target);
                  if (!s || !t) return null;
                  return (
                    <line
                      key={i}
                      x1={s.x}
                      y1={s.y}
                      x2={t.x}
                      y2={t.y}
                      stroke="var(--rl-line-strong)"
                      strokeOpacity={0.45}
                      strokeWidth={1}
                    />
                  );
                })}
                {positionedNodes.map((n) => (
                  <g key={n.id}>
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={n.type === "course" ? 16 : 8}
                      fill={n.type === "course" ? "var(--rl-accent)" : "var(--rl-surface)"}
                      stroke="var(--rl-accent)"
                      strokeWidth={1.5}
                    />
                    <text
                      x={n.x}
                      y={n.y + (n.type === "course" ? 28 : 18)}
                      textAnchor="middle"
                      fontSize={n.type === "course" ? 11 : 9}
                      fill="var(--rl-ink)"
                    >
                      {String(n.label).slice(0, 12)}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          )}
        </RhinePanelFrame>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
