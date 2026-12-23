import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { CheckSquare, Download, Flag, RotateCcw, Search, Square, Star, Trash2 } from "lucide-react";
import type { QBankItem } from "./QuestionBankPanel";

interface QuestionListSidebarProps {
  questions: QBankItem[];
  activeId: string | null;
  onSelect: (qid: string) => void;
  onBatchDelete: (qids: string[]) => Promise<void>;
  onBatchExport: (qids: string[]) => Promise<void>;
  onBatchReset: (qids: string[]) => Promise<void>;
}

const TYPE_SHORT: Record<string, string> = {
  single_choice: "单选",
  multi_choice: "多选",
  true_false: "判断",
  fill_blank: "填空",
  short_answer: "简答",
  calculation: "计算",
};

const MASTERY_DOT: Record<string, string> = {
  new: "bg-[var(--rl-line-strong)]",
  weak: "bg-[var(--rl-danger)]",
  fuzzy: "bg-[var(--rl-warn)]",
  mastered: "bg-[var(--rl-ok)]",
};

export const QuestionListSidebar: React.FC<QuestionListSidebarProps> = ({
  questions,
  activeId,
  onSelect,
  onBatchDelete,
  onBatchExport,
  onBatchReset,
}) => {
  const [query, setQuery] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return questions;
    return questions.filter(
      (item) =>
        item.stem.toLowerCase().includes(q) ||
        (item.source_ref || "").toLowerCase().includes(q) ||
        (item.knowledge_tags || []).some((t) => t.toLowerCase().includes(q))
    );
  }, [questions, query]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAllVisible = () => {
    const visIds = visible.map((x) => x.id);
    const allSelected = visIds.length > 0 && visIds.every((id) => selectedIds.includes(id));
    setSelectedIds(allSelected ? [] : visIds);
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: -12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="flex h-full w-64 shrink-0 flex-col border border-[var(--rl-line)] bg-[var(--rl-surface)] p-2.5"
    >
      <div className="mb-2 flex items-center justify-between gap-1.5">
        <span className="font-mono-tech text-[10px] font-bold text-[var(--rl-muted)]">
          LIST // {visible.length} 题
        </span>
        <button
          type="button"
          onClick={() => {
            setSelectMode((v) => !v);
            setSelectedIds([]);
          }}
          className={`border px-1.5 py-0.5 font-mono-tech text-[10px] transition-colors ${
            selectMode
              ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
              : "border-[var(--rl-line)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
          }`}
          title={selectMode ? "退出多选模式" : "开启多选，批量导出、重置进度或删除题目"}
        >
          {selectMode ? "取消多选" : "多选"}
        </button>
      </div>

      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-[var(--rl-muted)]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜题干 / 考点 / 试卷..."
          title="按题干关键词、考点标签或试卷名称即时筛选"
          className="h-7 w-full border border-[var(--rl-line)] bg-[var(--rl-field)] pl-7 pr-2 text-[11px] text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
        />
      </div>

      {selectMode && (
        <div className="mb-2 space-y-1.5 border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)]/25 p-1.5 text-[10px]">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={toggleAllVisible}
              title="全选或取消全选当前列表中的所有题目"
              className="text-[var(--rl-accent)] hover:underline"
            >
              全选当前 ({selectedIds.length})
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => void onBatchExport(selectedIds)}
                title="导出选中题为 Word"
                className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-ink)] disabled:opacity-40"
              >
                <Download className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  void onBatchReset(selectedIds).then(() => setSelectedIds([]));
                }}
                title="重置选中题进度二刷"
                className="border border-[var(--rl-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-warn)] disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  void onBatchDelete(selectedIds).then(() => {
                    setSelectedIds([]);
                    setSelectMode(false);
                  });
                }}
                title="批量删除"
                className="border border-[var(--rl-danger-line)] bg-[var(--rl-surface)] p-1 text-[var(--rl-danger)] disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
        {visible.length === 0 ? (
          <div className="py-8 text-center text-[11px] text-[var(--rl-muted)]">无匹配题目</div>
        ) : (
          visible.map((q, idx) => {
            const mastery = q.progress?.mastery || "new";
            const isActive = q.id === activeId;
            const checked = selectedIds.includes(q.id);
            const snippet = q.stem.replace(/[`$#*]/g, "").replace(/\s+/g, " ").trim().slice(0, 32);
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => (selectMode ? toggleId(q.id) : onSelect(q.id))}
                title={selectMode ? "点击勾选或取消勾选此题" : "点击跳转到此题"}
                className={`flex w-full flex-col gap-1 border px-2 py-1.5 text-left transition-colors ${
                  isActive && !selectMode
                    ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]"
                    : checked
                      ? "border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)]/40"
                      : "border-[var(--rl-line)] bg-[var(--rl-field)] hover:border-[var(--rl-accent)]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="flex items-center gap-1 font-mono-tech text-[var(--rl-muted)]">
                    {selectMode && (checked ? <CheckSquare className="h-3 w-3 text-[var(--rl-accent)]" /> : <Square className="h-3 w-3" />)}
                    <span className={`h-1.5 w-1.5 ${MASTERY_DOT[mastery] || MASTERY_DOT.new}`} />
                    <span>#{idx + 1}</span>
                    <span>{TYPE_SHORT[q.type] || q.type}</span>
                    {q.source === "past_paper" && <span className="font-semibold text-[var(--rl-accent)]">真题</span>}
                  </span>
                  <span className="flex items-center gap-1">
                    {q.progress?.starred && <Star className="h-2.5 w-2.5 fill-amber-400 text-[var(--rl-warn)]" />}
                    {q.progress?.flagged && <Flag className="h-2.5 w-2.5 text-[var(--rl-warn)]" />}
                  </span>
                </div>
                <div className="truncate text-[11px] text-[var(--rl-ink)]">{snippet || "（空题干）"}</div>
              </button>
            );
          })
        )}
      </div>
    </motion.aside>
  );
};
