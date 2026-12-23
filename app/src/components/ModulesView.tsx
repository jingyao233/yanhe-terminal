import React from "react";
import { motion } from "framer-motion";
import { ArrowUpRight, BatteryCharging, Check, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { RhineHeaderTelemetry, RhinePanelFrame } from "./RhineDecorations";
import { TechTooltip } from "./TechTooltip";
import type { Tier } from "../store/useStudioStore";

interface ModuleSpecMeta {
  controls: string[];
  impact: string;
  targetLabel: string;
  targetAction: "tier" | "kg";
  targetTier?: Tier;
}

const MODULE_SPECS: Record<string, ModuleSpecMeta> = {
  "3d-cabinet": {
    controls: ["课程档案 3D 展柜视图", "Three.js 磁带导轨渲染"],
    impact: "停用后课程档案直接默认使用轻快、支持拖拽排序的网格卡片，零显卡渲染开销。",
    targetLabel: "前往课程档案",
    targetAction: "tier",
    targetTier: "courses",
  },
  "rich-notes": {
    controls: ["3D 交互模型插入", "ECharts 图表 & Mermaid 流程图", "内置手绘白板"],
    impact: "停用后仅收起重型 3D/图表插槽与白板，基础双栏预览与 KaTeX 数学公式渲染依然永久可用。",
    targetLabel: "前往学习工作台",
    targetAction: "tier",
    targetTier: "workbench",
  },
  "knowledge-graph": {
    controls: ["跨课程概念图谱视图"],
    impact: "停用后仅隐藏弹窗中的蜘蛛网图谱标签页，「全库逐字稿毫秒检索」永久保留可用。",
    targetLabel: "打开检索与图谱",
    targetAction: "kg",
  },
  "study-loop": {
    controls: ["工作台复习闭环面板", "Quiz / Anki / 番茄钟 / 错题本"],
    impact: "停用后工作台与工具栏同步收起复习扩展面板，只保留 PPT、笔记、逐字稿、视频与问 AI。",
    targetLabel: "前往学习工作台",
    targetAction: "tier",
    targetTier: "workbench",
  },
  "rhine-fx": {
    controls: ["开屏授权序列动画", "双层光学准星光标", "全局遥测扫光装饰"],
    impact: "停用后切换为安静零动效的极简办公光标与界面，显著减少轻薄本电量消耗。",
    targetLabel: "前往外观设置",
    targetAction: "tier",
    targetTier: "settings",
  },
};

const CORE_BUILTIN_CAPS = [
  "延河拉流 & 本地直通",
  "本地/云端语音转写",
  "CAS 导入 & 整库备份",
  "全库逐字稿毫秒检索",
  "笔记双栏与 KaTeX 公式",
];

interface ModulesViewProps {
  plugins: any[];
  onTogglePlugin: (p: any) => Promise<void>;
  onApplyPreset: (mode: "full" | "eco") => Promise<void>;
  onNavigateTier: (tier: Tier) => void;
  onOpenKnowledgeGraph: () => void;
}

export const ModulesView: React.FC<ModulesViewProps> = ({
  plugins,
  onTogglePlugin,
  onApplyPreset,
  onNavigateTier,
  onOpenKnowledgeGraph,
}) => {
  const enabledCount = plugins.filter((p) => p.enabled).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--rl-line)] pb-3.5">
        <div>
          <div className="flex items-center gap-3 font-mono-tech text-[11px] font-medium text-[var(--rl-accent)]">
            <span>06 // MODULES</span>
            <RhineHeaderTelemetry label={`EXT // ${enabledCount}/${plugins.length} ACTIVE`} />
          </div>
          <TechTooltip termKey="module_kernel" indicator>
            <h2 className="mt-0.5 text-xl font-bold text-[var(--rl-ink)]">非必要扩展模块中心</h2>
          </TechTooltip>
        </div>

        <TechTooltip termKey="module_presets">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onApplyPreset("full")}
              className="flex items-center gap-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              全功能科研模式
            </button>
            <button
              type="button"
              onClick={() => void onApplyPreset("eco")}
              className="flex items-center gap-1.5 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-1.5 text-xs font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
            >
              <BatteryCharging className="h-3.5 w-3.5 text-[var(--rl-accent)]" />
              轻量化省电模式
            </button>
          </div>
        </TechTooltip>
      </div>

      {/* Permanent Core Capabilities Bar */}
      <RhinePanelFrame className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--rl-ink)]">
          <ShieldCheck className="h-4 w-4 text-[var(--rl-accent)]" />
          <span>核心刚需底座（永久内置 · 开箱即用）</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {CORE_BUILTIN_CAPS.map((cap) => (
            <span
              key={cap}
              className="rl-badge inline-flex items-center gap-1 text-[11px] text-[var(--rl-ink-2)]"
            >
              <Check className="h-3 w-3 text-[var(--rl-accent)]" />
              {cap}
            </span>
          ))}
        </div>
      </RhinePanelFrame>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {plugins.map((p, idx) => {
          const spec = MODULE_SPECS[p.id];
          const active = Boolean(p.enabled);

          return (
            <motion.div
              key={p.id}
              initial={idx < 6 ? { opacity: 0, y: 8 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(idx, 5) * 0.035, ease: [0.22, 1, 0.36, 1] }}
              className="h-full"
            >
            <RhinePanelFrame
              className={`flex h-full flex-col justify-between p-5 transition-opacity ${
                active ? "" : "opacity-80"
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-[var(--rl-accent)]" : "text-[var(--rl-line-strong)]"
                      }`}
                    />
                    <span className="text-sm font-bold text-[var(--rl-ink)]">{p.name}</span>
                    <span className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-2 py-0.5 font-mono-tech text-[10px] text-[var(--rl-muted)]">
                      {String(p.category || "ext").toUpperCase()} · v{p.version}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void onTogglePlugin(p)}
                    className={`shrink-0 px-3.5 py-1 font-mono-tech text-xs font-semibold ${
                      active ? "rl-btn-primary" : "rl-btn-ghost text-[var(--rl-muted)]"
                    }`}
                  >
                    {active ? "已启用" : "已停用"}
                  </button>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-[var(--rl-ink-2)]">{p.description}</p>

                {spec && (
                  <div className="mt-3 space-y-2 border-t border-[var(--rl-line)] pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">控制范围:</span>
                      {spec.controls.map((c) => (
                        <span
                          key={c}
                          className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-1.5 py-0.5 text-[10px] text-[var(--rl-ink-2)]"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                    <div className="text-[11px] leading-relaxed text-[var(--rl-muted)]">{spec.impact}</div>
                  </div>
                )}
              </div>

              {spec && (
                <div className="mt-3.5 flex items-center justify-between border-t border-[var(--rl-line)] pt-2.5">
                  <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
                    STATE // {active ? "ACTIVE" : "SUSPENDED"}
                  </span>
                  <button
                    type="button"
                    disabled={!active}
                    onClick={() => {
                      if (spec.targetAction === "kg") {
                        onOpenKnowledgeGraph();
                      } else if (spec.targetTier) {
                        onNavigateTier(spec.targetTier);
                      }
                    }}
                    className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-[11px] font-medium text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>{spec.targetLabel}</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
              )}
            </RhinePanelFrame>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
};
