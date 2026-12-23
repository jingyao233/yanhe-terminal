import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FolderOpen,
  KeyRound,
  Layers,
  Radio,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { RhineHeaderTelemetry } from "./RhineDecorations";
import type { Tier } from "../store/useStudioStore";

export const ONBOARDING_DONE_KEY = "yanhe_onboarding_v2_done";

export function shouldShowOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_DONE_KEY) !== "true";
  } catch {
    return false;
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_DONE_KEY, "true");
  } catch {
    // ignore
  }
}

interface GuideStep {
  code: string;
  tag: string;
  title: string;
  subtitle: string;
  bullets: { label: string; text: string }[];
  tip: string;
}

const GUIDE_STEPS: GuideStep[] = [
  {
    code: "01",
    tag: "INPUT // 三路接入",
    title: "第一课，从三路输入开始",
    subtitle: "无论是学校录播、整门课程批量队列，还是电脑里的本地视频，都能直接送进处理流水线。",
    bullets: [
      { label: "单节拉流", text: "打开回放页复制网址（如 https://www.yanhekt.cn/session/962233，视频码即 962233），直接整条粘贴即可自动提取并校验。" },
      { label: "批量队列", text: "打开课程主页复制网址（如 https://www.yanhekt.cn/course/76522，课程码即 76522）或粘贴多行视频码，自动跳过已归档课次。" },
      { label: "本地直通", text: "拖入本地 .mp4 视频，若已有老师 PDF/PPT 或逐字稿，可展开「可选导入」跳过抽帧或转写。" },
    ],
    tip: "流水线会自动过滤黑屏、桌面与 No Signal 干扰帧，并把 PPT 内嵌演示视频切片出来。",
  },
  {
    code: "02",
    tag: "CREDENTIALS // 双密钥",
    title: "配好两把钥匙，解锁拉流与 AI 笔记",
    subtitle: "日常使用前只需在「系统设置」配置一次，所有凭证均在本地加密保存，不经过任何第三方中转。",
    bullets: [
      { label: "延河 Token", text: "网页登录延河课堂 -> 按 F12 打开控制台 -> 点击设置里的「复制获取 Token 代码」粘贴运行，拿到字符保存即可。" },
      { label: "大模型预设", text: "在「文字总结大模型」右上角直接下拉选厂商（如通义千问 / DeepSeek / 硅基流动）与模型，填好 API Key 即可。" },
      { label: "语音识别", text: "默认内置本地离线识别（首次用按需自动下模型）；若希望极速转写，也可切换硅基流动或 Groq 云端接口。" },
    ],
    tip: "如果以后 Token 过期，设置页顶部会亮出红色提醒，重新粘贴一次即可恢复。",
  },
  {
    code: "03",
    tag: "WORKBENCH // 四方联动",
    title: "点哪里，另外三处一起跳",
    subtitle: "学习工作台把视频、幻灯片、逐字稿与结构化笔记织成一张网，复习时不用在进度条里来回翻找。",
    bullets: [
      { label: "时间锚点", text: "点击任意一页 PPT、逐字稿某一段或笔记里的时间/范围页码徽章，视频与课件立刻精确跳转。" },
      { label: "指哪问哪", text: "鼠标悬停在没听懂的一页 PPT 上点「问 AI」，或直接框选局部公式截图，AI 会结合当段讲解直接答疑。" },
      { label: "自由拖拽分栏", text: "工作台两行面板均支持自由拖动分隔条调整大小（双击分隔条一键复位，布局自动记忆），笔记区支持全宽放大与公式/流程图预览。" },
      { label: "阅读线同步", text: "点击 PPT/逐字稿跳转时，笔记自动停在上方舒适阅读线（而非死板居中）；在课程档案点击「重跑流程」会强制清空旧缓存重建逐字稿。" },
    ],
    tip: "如果课堂里有现成的 PDF 讲义，可在幻灯片面板一键合并导入；笔记编辑按 Ctrl + S 即可快速保存。",
  },
  {
    code: "04",
    tag: "EXAM_PREP // 考前复习与题库",
    title: "精编讲义 + 考前题库，真题专刷一步到位",
    subtitle: "顶栏可在「精编讲义」与「题库专训」间一键切换（按课自动记忆上次位置），复习背诵与刷题检测闭环衔接。",
    bullets: [
      { label: "真题与 AI 出题", text: "支持导入 PDF / Word / 扫描件真题（自动视觉识图）与精编自测；AI 出题按 5 题微批次接力最多 60 题，可自定义方向与叠加老师考情原话。" },
      { label: "单卡与整卷连刷", text: "单卡支持快捷键（Space/A/S/D），整卷模式可连续滚动批量作答并一键判分；自动区分单选、多选、判断（正确/错误）与填空输入框。" },
      { label: "自动记录防剧透", text: "作答即自动记录 SM-2 进度与错题本（开「演练模式」则不改进度）；解析区可独立隐藏「考点标签」与「踩分点」。" },
      { label: "模考与导卷共享", text: "支持全屏「限时模考」、错因统计、题库体检，以及导出 Word 空白/解析卷与 JSON 共享题库包。" },
    ],
    tip: "从左侧「考前复习」进入后，可点击右侧「公式速查」随时对照全课公式与对比总表。",
  },
  {
    code: "05",
    tag: "ARCHIVE // 档案与复习",
    title: "双视图档案库，毫秒搜遍全库逐字稿",
    subtitle: "学完的课程会自动按学期与自然课次顺序归档，既可直观浏览，也能随时调出整门课的知识脉络。",
    bullets: [
      { label: "双视图切换", text: "在「课程档案」支持 3D 唱片展柜与高效网格卡片自由切换；网格模式下支持把课次直接拖拽转移到另一门课。" },
      { label: "复习工具箱", text: "工作台内可一键生成随堂测验（Quiz）、Anki 记忆卡、错题本与番茄钟专注计时。" },
      { label: "全库毫秒检索", text: "按 Ctrl + K 唤起命令面板，或点顶部「检索与图谱」，瞬间定位某个概念出现在哪门课的第几分钟。" },
    ],
    tip: "每节课转写时都会自动提取当页 PPT 专业名词作为热词，用拼音模糊音匹配大幅减少术语错别字。",
  },
  {
    code: "06",
    tag: "SCHEDULE // 课表与 DDL",
    title: "教务考试一键导入，作业 DDL 自动提取",
    subtitle: "把听课过程中容易漏掉的考核信息与时间节点收拢在一起，减少临考前手忙脚乱。",
    bullets: [
      { label: "北理 CAS 导入", text: "在「课程规划」点「北理教务一键导入」，扫码登录后自动抓取考试时间与地点并做冲突检测。" },
      { label: "AI 提取 DDL", text: "每节课程处理完或点击提取时，系统会从 PPT 考核页自动识别作业截止日期，放进待确认清单。" },
      { label: "导出日历", text: "确认后的日程与 DDL 可一键导出标准 .ics 文件，直接导入手机或系统日历提醒。" },
    ],
    tip: "也支持直接导入课程群截图，让多模态大模型帮你把图里的考核要求和截止时间识别出来。",
  },
  {
    code: "07",
    tag: "SYSTEM // 空间减负与更新",
    title: "默认不留大视频，轻薄本也能顺滑跑",
    subtitle: "所有资料默认保存在本地文件夹，存储空间与性能功耗完全由您自己掌控。",
    bullets: [
      { label: "一键直达目录", text: "左侧导航栏最底部的 download/ 显示真实存储路径，点击即可直接打开本地文件夹查看全部导出物。" },
      { label: "默认清理原视频", text: "为节省硬盘空间，系统默认处理完后不保留大体积原视频（如需保留，可在设置页手动勾选）。" },
      { label: "省电与升级", text: "在「模块中心」可一键切换「省电模式」关闭 3D 与动效；在「系统设置」点「检查更新」即可升级最新版。" },
    ],
    tip: "准备就绪。您可以先去设置页配好 Token 与大模型，或者直接输入第一节课次编号体验。",
  },
  {
    code: "08",
    tag: "PERFORMANCE // 提速与支持",
    title: "想快 8 倍？装上显卡加速包",
    subtitle: "语音转写默认走 CPU，一节课可能要 40 分钟；装上免费的显卡加速包后约 5 分钟，而且是一次性下载、升级不丢。",
    bullets: [
      { label: "为什么默认不装", text: "显卡运算库约 1.9 GB，塞进安装包会让每个人都多下 1.9 GB；做成按需下载，用不上的人完全不受影响。" },
      { label: "怎么装", text: "系统设置 → 硬件加速 →「下载并安装」，会自动挑最快的线路；下载约 0.9 GB，装完只需几秒。" },
      { label: "没有独显也行", text: "纯 CPU 仍可正常使用；也可以在「语音识别模型」里切换云端接口，速度可达百倍级。" },
      { label: "顺手点个 Star", text: "这是个人开源项目。如果它帮到了你，GitHub 上点个 Star 或提个 Issue，就是最大的支持（设置页底部有入口）。" },
    ],
    tip: "加速包装在数据目录里，随时可在同一处一键卸载；卸载后会立刻回退到 CPU 模式。",
  },
];

interface RhineOnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateTier: (tier: Tier) => void;
}

const StepVisualDiagram: React.FC<{ stepIdx: number }> = ({ stepIdx }) => {
  switch (stepIdx) {
    case 0:
      return (
        <div className="relative flex h-32 w-full items-center justify-between overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          <div className="space-y-2 z-10">
            {["单节拉流", "批量队列", "本地直通"].map((name, i) => (
              <motion.div
                key={name}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.1 }}
                className="flex items-center gap-2 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2.5 py-1 font-mono-tech text-[10px] text-[var(--rl-ink)]"
              >
                <span className="h-1.5 w-1.5 bg-[var(--rl-accent)]" />
                <span>{name}</span>
              </motion.div>
            ))}
          </div>
          <div className="relative flex-1 mx-4 h-[2px] bg-[var(--rl-line)] overflow-hidden">
            <motion.div
              animate={{ x: ["-40%", "140%"] }}
              transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
              className="h-full w-1/3 bg-[var(--rl-accent)]"
            />
          </div>
          <div className="z-10 flex flex-col items-center gap-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-4 py-2.5">
            <Radio className="h-5 w-5 text-[var(--rl-accent)]" />
            <span className="font-mono-tech text-[10px] font-bold text-[var(--rl-ink)]">PPT + ASR + 笔记</span>
          </div>
        </div>
      );
    case 1:
      return (
        <div className="relative flex h-32 w-full items-center justify-center gap-5 overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          {[
            { icon: <KeyRound className="h-4 w-4 text-[var(--rl-accent)]" />, label: "延河 auth.token", sub: "F12 一次获取" },
            { icon: <Sparkles className="h-4 w-4 text-[var(--rl-accent)]" />, label: "LLM API Key", sub: "通义 / DeepSeek 预选" },
          ].map((card, i) => (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.12 }}
              className="flex flex-1 items-center gap-3 border border-[var(--rl-line)] bg-[var(--rl-surface)] p-3"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)]">
                {card.icon}
              </div>
              <div className="min-w-0">
                <div className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">{card.label}</div>
                <div className="mt-0.5 text-[11px] text-[var(--rl-muted)]">{card.sub}</div>
              </div>
            </motion.div>
          ))}
          <div className="hidden sm:flex items-center gap-1.5 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-2.5 py-1.5 font-mono-tech text-[10px] text-[var(--rl-ok)]">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>本地加密</span>
          </div>
        </div>
      );
    case 2:
      return (
        <div className="relative flex h-32 w-full items-center justify-center overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          <div className="grid w-full max-w-md grid-cols-4 gap-2">
            {["视频进度", "PPT 幻灯片", "逐字稿高亮", "笔记锚点"].map((node, i) => (
              <motion.div
                key={node}
                animate={{
                  borderColor: ["rgba(249,115,22,0.25)", "rgba(249,115,22,0.95)", "rgba(249,115,22,0.25)"],
                }}
                transition={{ duration: 2.4, delay: i * 0.45, repeat: Infinity }}
                className="flex flex-col items-center justify-center border bg-[var(--rl-surface)] py-3 text-center"
              >
                <span className="font-mono-tech text-[10px] text-[var(--rl-accent)]">0{i + 1}</span>
                <span className="mt-1 text-xs font-semibold text-[var(--rl-ink)]">{node}</span>
              </motion.div>
            ))}
          </div>
        </div>
      );
    case 3:
      return (
        <div className="relative flex h-32 w-full items-center justify-around gap-3 overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-5">
          {[
            { title: "真题 / AI 出题", desc: "支持扫描件识图与微批次" },
            { title: "单卡 / 整卷连刷", desc: "单多选·判断·填空自动判分" },
            { title: "模考 / 导卷共享", desc: "限时考场与 Word / JSON" },
          ].map((item, i) => (
            <motion.div
              key={item.title}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.1 }}
              className="flex flex-1 flex-col items-center border border-[var(--rl-accent)]/40 bg-[var(--rl-surface)] px-3 py-3 text-center"
            >
              <Sparkles className="mb-1 h-4 w-4 text-[var(--rl-accent)]" />
              <span className="font-mono-tech text-[11px] font-bold text-[var(--rl-ink)]">{item.title}</span>
              <span className="mt-0.5 text-[10px] text-[var(--rl-muted)]">{item.desc}</span>
            </motion.div>
          ))}
        </div>
      );
    case 4:
      return (
        <div className="relative flex h-32 w-full items-center justify-around overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          {[
            { title: "3D 展柜 / 网格", desc: "拖拽转移归档" },
            { title: "Quiz / Anki", desc: "一键生成复习包" },
            { title: "Ctrl + K", desc: "全库毫秒检索" },
          ].map((item, i) => (
            <motion.div
              key={item.title}
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: i * 0.1 }}
              className="flex flex-col items-center border border-[var(--rl-line)] bg-[var(--rl-surface)] px-4 py-2.5 text-center"
            >
              <Layers className="mb-1 h-4 w-4 text-[var(--rl-accent)]" />
              <span className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">{item.title}</span>
              <span className="mt-0.5 text-[10px] text-[var(--rl-muted)]">{item.desc}</span>
            </motion.div>
          ))}
        </div>
      );
    case 5:
      return (
        <div className="relative flex h-32 w-full items-center justify-between overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)]">
              <Calendar className="h-5 w-5 text-[var(--rl-accent)]" />
            </div>
            <div>
              <div className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">CAS 教务考试 + AI DDL 识别</div>
              <div className="mt-0.5 text-[11px] text-[var(--rl-muted)]">自动冲突检测 · 导出 .ics 手机日历</div>
            </div>
          </div>
          <div className="hidden sm:flex flex-col gap-1 font-mono-tech text-[10px]">
            <span className="inline-flex items-center gap-1 border border-[var(--rl-ok-line)] bg-[var(--rl-ok-soft)] px-2 py-0.5 text-[var(--rl-ok)]">
              <Check className="h-3 w-3 shrink-0" /> 考试安排已导入
            </span>
            <span className="border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-2 py-0.5 text-[var(--rl-accent)]">! 2 项待确认 DDL</span>
          </div>
        </div>
      );
    case 7:
      return (
        <div className="relative flex h-32 w-full items-center justify-around gap-4 overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          <div className="flex-1 space-y-2.5">
            {[
              { label: "CPU 模式", width: "88%", text: "约 40 分钟 / 节", accent: false },
              { label: "装了显卡加速包", width: "22%", text: "约 5 分钟 / 节", accent: true },
            ].map((row) => (
              <div key={row.label}>
                <div className="mb-1 flex items-center justify-between font-mono-tech text-[10px]">
                  <span className="text-[var(--rl-ink-2)]">{row.label}</span>
                  <span className={row.accent ? "text-[var(--rl-ok)]" : "text-[var(--rl-muted)]"}>{row.text}</span>
                </div>
                <div className="h-2 w-full bg-[var(--rl-line)]">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: row.width }}
                    transition={{ duration: 0.7, ease: "easeOut" }}
                    className={row.accent ? "h-full bg-[var(--rl-ok)]" : "h-full bg-[var(--rl-muted)]"}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex shrink-0 flex-col items-center gap-1 border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] px-3 py-2">
            <Zap className="h-4 w-4 text-[var(--rl-accent)]" />
            <span className="font-mono-tech text-[10px] font-bold text-[var(--rl-ink)]">一次性下载</span>
            <span className="font-mono-tech text-[9px] text-[var(--rl-muted)]">约 0.9 GB</span>
          </div>
        </div>
      );
    default:
      return (
        <div className="relative flex h-32 w-full items-center justify-around overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-field)] px-6">
          <div className="flex items-center gap-2.5 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3.5 py-2.5">
            <FolderOpen className="h-4 w-4 text-[var(--rl-accent)]" />
            <div>
              <div className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">download/</div>
              <div className="text-[10px] text-[var(--rl-muted)]">左下角点击直达 · 默认不存原视频</div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3.5 py-2.5">
            <Cpu className="h-4 w-4 text-[var(--rl-accent)]" />
            <div>
              <div className="font-mono-tech text-xs font-bold text-[var(--rl-ink)]">省电模式 &amp; 一键更新</div>
              <div className="text-[10px] text-[var(--rl-muted)]">重型模块随时关 · 设置页检查更新</div>
            </div>
          </div>
        </div>
      );
  }
};

export const RhineOnboardingModal: React.FC<RhineOnboardingModalProps> = ({
  open,
  onClose,
  onNavigateTier,
}) => {
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
  }, [open]);

  const finishAndClose = (targetTier?: Tier) => {
    markOnboardingDone();
    onClose();
    if (targetTier) {
      onNavigateTier(targetTier);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        finishAndClose();
      } else if (e.key === "ArrowRight") {
        setStepIdx((prev) => Math.min(GUIDE_STEPS.length - 1, prev + 1));
      } else if (e.key === "ArrowLeft") {
        setStepIdx((prev) => Math.max(0, prev - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const step = GUIDE_STEPS[stepIdx];
  const isFirst = stepIdx === 0;
  const isLast = stepIdx === GUIDE_STEPS.length - 1;
  const pct = Math.round(((stepIdx + 1) / GUIDE_STEPS.length) * 100);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="rhine-chamfer relative flex w-full max-w-4xl flex-col overflow-hidden border border-[var(--rl-line-strong)] bg-[var(--rl-surface)] rl-modal-shadow"
          >
            {/* Top progress bar */}
            <div className="h-[3px] w-full bg-[var(--rl-line)]">
              <motion.div
                className="h-full bg-[var(--rl-accent)]"
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-bg)]/80 px-6 py-3.5">
              <div className="flex items-center gap-3">
                <span className="bg-[var(--rl-signal)] px-2 py-0.5 font-mono-tech text-[10px] font-bold tracking-[0.18em] text-[var(--rl-signal-ink)]">
                  TERMINAL GUIDE
                </span>
                <RhineHeaderTelemetry label={`STEP ${step.code} / 0${GUIDE_STEPS.length}`} />
              </div>
              <button
                type="button"
                onClick={() => finishAndClose()}
                aria-label="关闭新手引导"
                className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-[11px] font-medium text-[var(--rl-muted)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
              >
                <span>跳过引导</span>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Body: Left rail + Right detail */}
            <div className="grid grid-cols-1 md:grid-cols-12">
              <div className="border-b border-[var(--rl-line)] bg-[var(--rl-rail)]/60 p-4 md:col-span-4 md:border-r md:border-b-0">
                <div className="mb-2.5 font-mono-tech text-[10px] tracking-[0.2em] text-[var(--rl-muted)]">
                  OPERATION SEQUENCE
                </div>
                <div className="space-y-1.5">
                  {GUIDE_STEPS.map((item, idx) => {
                    const active = idx === stepIdx;
                    const passed = idx < stepIdx;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => setStepIdx(idx)}
                        className={`flex w-full items-center gap-2.5 border px-3 py-2 text-left transition-colors ${
                          active
                            ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] text-[var(--rl-ink)]"
                            : "border-transparent text-[var(--rl-muted)] hover:border-[var(--rl-line)] hover:bg-[var(--rl-surface)]/60 hover:text-[var(--rl-ink)]"
                        }`}
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center font-mono-tech text-[10px] font-bold ${
                            active
                              ? "bg-[var(--rl-accent)] text-[var(--rl-signal-ink)]"
                              : passed
                                ? "bg-[var(--rl-ok-soft)] text-[var(--rl-ok)]"
                                : "border border-[var(--rl-line)] text-[var(--rl-muted)]"
                          }`}
                        >
                          {passed ? <Check className="h-3 w-3" /> : item.code}
                        </span>
                        <span className="truncate text-xs font-semibold">{item.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col justify-between p-6 md:col-span-8">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={step.code}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div>
                      <div className="font-mono-tech text-[11px] font-semibold tracking-[0.16em] text-[var(--rl-accent)]">
                        {step.tag}
                      </div>
                      <h3 className="mt-1 text-xl font-bold text-[var(--rl-ink)]">{step.title}</h3>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--rl-muted)]">
                        {step.subtitle}
                      </p>
                    </div>

                    <StepVisualDiagram stepIdx={stepIdx} />

                    <div className="space-y-2">
                      {step.bullets.map((b, i) => (
                        <div
                          key={b.label}
                          className="flex items-start gap-2.5 border border-[var(--rl-line)] bg-[var(--rl-field)]/70 px-3 py-2 text-xs"
                        >
                          <span className="mt-0.5 shrink-0 border border-[var(--rl-accent)]/40 bg-[var(--rl-accent-soft)] px-1.5 py-0.5 font-mono-tech text-[10px] font-semibold text-[var(--rl-accent)]">
                            {i + 1}. {b.label}
                          </span>
                          <span className="leading-relaxed text-[var(--rl-ink-2)]">{b.text}</span>
                        </div>
                      ))}
                    </div>

                    <div className="border-l-2 border-[var(--rl-accent)] bg-[var(--rl-accent-soft)]/50 px-3 py-2 text-xs text-[var(--rl-ink-2)]">
                      {step.tip}
                    </div>
                  </motion.div>
                </AnimatePresence>

                {/* Footer Controls */}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rl-line)] pt-4">
                  <span className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                    支持键盘 ← / → 翻页 · Esc 跳过
                  </span>
                  <div className="flex items-center gap-2">
                    {!isFirst && (
                      <button
                        type="button"
                        onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                        className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3.5 py-2 text-xs font-semibold text-[var(--rl-ink)] hover:border-[var(--rl-accent)]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        上一步
                      </button>
                    )}
                    {!isLast ? (
                      <button
                        type="button"
                        onClick={() => setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))}
                        className="flex items-center gap-1 bg-[var(--rl-signal)] px-4 py-2 text-xs font-bold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)]"
                      >
                        下一步
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => finishAndClose("settings")}
                          className="flex items-center gap-1.5 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--rl-accent)] hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
                        >
                          <Settings className="h-3.5 w-3.5" />
                          去设置配钥匙
                        </button>
                        <button
                          type="button"
                          onClick={() => finishAndClose("overview")}
                          className="flex items-center gap-1.5 bg-[var(--rl-signal)] px-4 py-2 text-xs font-bold text-[var(--rl-signal-ink)] hover:bg-[var(--rl-accent)]"
                        >
                          进入延河终端
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
