import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, FileDown, RefreshCw, Star, Trash2 } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { RhineEmptyState } from "../RhinePageStates";
import { TechTooltip } from "../TechTooltip";
import { ENGINE_URL, toFriendlyError } from "../../store/storeHelpers";

interface FavoriteSlideRecord {
  session_dir: string;
  session_folder: string;
  session_label: string;
  slide_id: string;
  slide_index: number;
  image: string;
  title: string;
  start_sec: number;
  note: string;
  created_at: string;
}

interface FavoriteSlidesPanelProps {
  courseDir: string;
  courseName: string;
  onOpenInWorkbench: (sessionDir: string, slideNum?: number) => void;
  onNotifyInfo: (msg: string) => void;
}

const fmtSec = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export const FavoriteSlidesPanel: React.FC<FavoriteSlidesPanelProps> = ({
  courseDir,
  courseName,
  onOpenInWorkbench,
  onNotifyInfo,
}) => {
  const [items, setItems] = useState<FavoriteSlideRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  const loadFavorites = useCallback(async () => {
    if (!courseDir) return;
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(
        `${ENGINE_URL}/api/course/slides/favorites?course_dir=${encodeURIComponent(courseDir)}`
      );
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err?.detail || `读取收藏失败（${resp.status}）`);
      }
      const data = await resp.json();
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setError(toFriendlyError(err, "读取收藏 PPT 失败，请检查后台连接"));
    } finally {
      setLoading(false);
    }
  }, [courseDir]);

  useEffect(() => {
    void loadFavorites();
  }, [loadFavorites]);

  const grouped = useMemo(() => {
    const map = new Map<string, { sessionDir: string; sessionLabel: string; rows: FavoriteSlideRecord[] }>();
    for (const it of items) {
      const existing = map.get(it.session_dir);
      if (existing) existing.rows.push(it);
      else map.set(it.session_dir, { sessionDir: it.session_dir, sessionLabel: it.session_label, rows: [it] });
    }
    return Array.from(map.values());
  }, [items]);

  const handleUnstar = async (rec: FavoriteSlideRecord) => {
    const prev = items;
    setItems((cur) => cur.filter((x) => !(x.session_dir === rec.session_dir && x.slide_id === rec.slide_id)));
    try {
      const resp = await fetch(`${ENGINE_URL}/api/slides/favorites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_dir: rec.session_dir, slide_id: rec.slide_id, starred: false }),
      });
      if (!resp.ok) throw new Error("取消收藏失败");
      onNotifyInfo(`已取消收藏 ${rec.session_label} #P${rec.slide_index}`);
    } catch (err) {
      setItems(prev);
      setError(toFriendlyError(err, "取消收藏失败，请重试"));
    }
  };

  const handleSaveNote = async (rec: FavoriteSlideRecord, nextNote: string) => {
    const trimmed = nextNote.trim();
    setEditingKey(null);
    if (trimmed === rec.note) return;
    const prev = items;
    setItems((cur) =>
      cur.map((x) =>
        x.session_dir === rec.session_dir && x.slide_id === rec.slide_id ? { ...x, note: trimmed } : x
      )
    );
    try {
      const resp = await fetch(`${ENGINE_URL}/api/slides/favorites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_dir: rec.session_dir,
          slide_id: rec.slide_id,
          starred: true,
          note: trimmed,
        }),
      });
      if (!resp.ok) throw new Error("保存备注失败");
      onNotifyInfo("收藏备注已保存");
    } catch (err) {
      setItems(prev);
      setError(toFriendlyError(err, "保存备注失败，请重试"));
    }
  };

  const handleExportPdf = async () => {
    if (items.length === 0 || exporting) return;
    setExporting(true);
    setError(null);
    try {
      const resp = await fetch(`${ENGINE_URL}/api/course/slides/export-favorites-handout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_dir: courseDir, grid: "2x2", invert_ink: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.detail || "导出精选 PDF 失败");
      }
      onNotifyInfo(`已导出精选 PPT 讲义：${data.path}`);
      if (data.path && window.yanheDesktop?.openPath) {
        void window.yanheDesktop.openPath(String(data.path));
      }
    } catch (err) {
      setError(toFriendlyError(err, "导出精选 PDF 失败，请稍后重试"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <RhinePanelFrame className="flex min-h-0 flex-1 flex-col p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rl-line)] pb-2.5">
        <div className="flex items-center gap-2 font-mono-tech text-xs">
          <Star className="h-4 w-4 fill-current text-[var(--rl-accent)]" />
          <span className="font-bold text-[var(--rl-ink)]">STAR // {courseName || "当前课程"} 收藏 PPT</span>
          <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 text-[11px] font-semibold text-[var(--rl-accent)] tabular-nums">
            共 {items.length} 页 · {grouped.length} 节
          </span>
        </div>
        <div className="flex items-center gap-2">
          <TechTooltip compact label="刷新当前课程收藏清单">
            <button
              type="button"
              onClick={() => void loadFavorites()}
              disabled={loading}
              className="flex h-7 items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 text-[11px] font-medium text-[var(--rl-ink-2)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              刷新
            </button>
          </TechTooltip>
          <TechTooltip compact label="将本课全部收藏 PPT 排成省墨 2×2 讲义 PDF">
            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={items.length === 0 || exporting}
              className="flex h-7 items-center gap-1 border border-[var(--rl-accent)] bg-[var(--rl-accent)] px-2.5 text-[11px] font-semibold text-[var(--rl-signal-ink)] hover:opacity-90 disabled:opacity-45"
            >
              <FileDown className="h-3.5 w-3.5" />
              {exporting ? "导出中..." : "导出精选 PDF"}
            </button>
          </TechTooltip>
        </div>
      </div>

      {error && (
        <div className="mb-3 border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-3 py-2 text-xs text-[var(--rl-danger)]">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {!loading && items.length === 0 ? (
          <div className="py-16">
            <RhineEmptyState
              code="STAR // 暂无收藏"
              title="这门课还没有收藏任何 PPT"
              description="在学习工作台里悬停 PPT 卡片点击右上角星标，或在放大灯箱按 S 键，即可把重点页汇总到这里集中复习。"
            />
          </div>
        ) : (
          <div className="space-y-5">
            {grouped.map((group) => (
              <div key={group.sessionDir}>
                <div className="mb-2 flex items-center justify-between border-l-2 border-[var(--rl-accent)] pl-2.5 text-xs">
                  <span className="font-semibold text-[var(--rl-ink)]">{group.sessionLabel}</span>
                  <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">{group.rows.length} 页</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {group.rows.map((rec) => {
                    const rowKey = `${rec.session_dir}::${rec.slide_id}`;
                    const isEditing = editingKey === rowKey;
                    return (
                      <div
                        key={rowKey}
                        className="group flex flex-col border border-[var(--rl-line)] bg-[var(--rl-field)] p-2 transition-colors hover:border-[var(--rl-accent)]"
                      >
                        <div
                          onClick={() => onOpenInWorkbench(rec.session_dir, rec.slide_index)}
                          className="relative cursor-pointer overflow-hidden bg-[var(--rl-surface-soft)]"
                        >
                          <img
                            src={`${ENGINE_URL}/api/slides/image?path=${encodeURIComponent(
                              `${rec.session_dir}/slides/${rec.image}`
                            )}`}
                            alt={`${rec.session_label} #P${rec.slide_index}`}
                            loading="lazy"
                            className="aspect-video w-full object-contain transition-opacity group-hover:opacity-90"
                          />
                          <span className="absolute top-1.5 left-1.5 border border-[var(--rl-line-strong)] bg-[var(--rl-bg)]/90 px-1.5 py-0.5 font-mono-tech text-[10px] font-bold text-[var(--rl-ink)]">
                            #P{String(rec.slide_index).padStart(2, "0")}
                          </span>
                          <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 border border-[var(--rl-accent)]/60 bg-[var(--rl-bg)]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rl-accent)] opacity-0 transition-opacity group-hover:opacity-100">
                            <ExternalLink className="h-2.5 w-2.5" /> 定位
                          </span>
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                          <span>{fmtSec(rec.start_sec)}</span>
                          <button
                            type="button"
                            onClick={() => void handleUnstar(rec)}
                            aria-label="取消收藏"
                            className="flex items-center gap-1 text-[var(--rl-muted)] transition-colors hover:text-[var(--rl-danger)]"
                          >
                            <Trash2 className="h-3 w-3" /> 取消
                          </button>
                        </div>

                        {rec.title && (
                          <div className="mt-1 truncate text-[11px] font-medium text-[var(--rl-ink)]">
                            {rec.title}
                          </div>
                        )}

                        {isEditing ? (
                          <input
                            autoFocus
                            type="text"
                            value={noteDraft}
                            onChange={(e) => setNoteDraft(e.target.value)}
                            onBlur={() => void handleSaveNote(rec, noteDraft)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleSaveNote(rec, noteDraft);
                              if (e.key === "Escape") setEditingKey(null);
                            }}
                            placeholder="添加复习备注，回车保存"
                            className="mt-1.5 h-6 w-full border border-[var(--rl-accent)] bg-[var(--rl-surface)] px-1.5 text-[11px] text-[var(--rl-ink)] outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingKey(rowKey);
                              setNoteDraft(rec.note || "");
                            }}
                            className="mt-1.5 truncate border border-dashed border-[var(--rl-line)] px-1.5 py-0.5 text-left text-[10px] text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                          >
                            {rec.note || "+ 添加复习备注"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </RhinePanelFrame>
  );
};
