export const THEME_IDS = [
  "light",
  "dark-orange",
  "dark-blue",
  "crystal",
  "eink",
  "amber-crt",
  "swiss-grid",
  "darkroom",
  "bio-moss",
] as const;

export type ThemeMode = (typeof THEME_IDS)[number];

export interface CabinetPalette {
  isDark: boolean;
  bgHex: number;
  shellTint: number;
  backShellTint: number;
  accentHex: number;
  accentCss: string;
  ink: string;
  subInk: string;
  muted: string;
  line: string;
  keyLight: number;
  fillLight: number;
}

export interface ThemeMeta {
  id: ThemeMode;
  label: string;
  shortLabel: string;
  desc: string;
  isDark: boolean;
  swatches: [string, string, string];
  cabinet: CabinetPalette;
}

export const THEME_REGISTRY: ThemeMeta[] = [
  {
    id: "light",
    label: "原典灰",
    shortLabel: "原典",
    desc: "暖灰纸 · 赭石",
    isDark: false,
    swatches: ["#eceae4", "#f5f3ee", "#9b6b36"],
    cabinet: {
      isDark: false,
      bgHex: 0xeae5e1,
      shellTint: 0xffffff,
      backShellTint: 0xf7f5f0,
      accentHex: 0xc4833d,
      accentCss: "#9b6b36",
      ink: "#141613",
      subInk: "rgba(20, 22, 19, 0.68)",
      muted: "rgba(20, 22, 19, 0.42)",
      line: "rgba(20, 22, 19, 0.24)",
      keyLight: 0xfff4e6,
      fillLight: 0xdbeafe,
    },
  },
  {
    id: "dark-orange",
    label: "黑曜橙",
    shortLabel: "黑曜",
    desc: "战术黑 · 莱茵橙",
    isDark: true,
    swatches: ["#0b0d11", "#12151c", "#ff6b1a"],
    cabinet: {
      isDark: true,
      bgHex: 0x0e0f12,
      shellTint: 0x26282e,
      backShellTint: 0x222429,
      accentHex: 0xe87b24,
      accentCss: "#e87b24",
      ink: "#f4f0e8",
      subInk: "rgba(244, 240, 232, 0.72)",
      muted: "rgba(244, 240, 232, 0.44)",
      line: "rgba(244, 240, 232, 0.22)",
      keyLight: 0xffecd6,
      fillLight: 0xe87b24,
    },
  },
  {
    id: "dark-blue",
    label: "深空青",
    shortLabel: "深空",
    desc: "观测站 · 毛玻璃",
    isDark: true,
    swatches: ["#060b14", "#0f172a", "#38bdf8"],
    cabinet: {
      isDark: true,
      bgHex: 0x09101b,
      shellTint: 0x1b283d,
      backShellTint: 0x182336,
      accentHex: 0x38bdf8,
      accentCss: "#38bdf8",
      ink: "#e6f1ff",
      subInk: "rgba(230, 241, 255, 0.74)",
      muted: "rgba(230, 241, 255, 0.44)",
      line: "rgba(56, 189, 248, 0.25)",
      keyLight: 0xe0f2fe,
      fillLight: 0x38bdf8,
    },
  },
  {
    id: "crystal",
    label: "白匣",
    shortLabel: "白匣",
    desc: "光学玻璃 · 透光",
    isDark: false,
    swatches: ["#eef3f8", "#ffffff", "#3b82f6"],
    cabinet: {
      isDark: false,
      bgHex: 0xeaf0f6,
      shellTint: 0xf8fbff,
      backShellTint: 0xf1f6fb,
      accentHex: 0x3b82f6,
      accentCss: "#2563eb",
      ink: "#0f172a",
      subInk: "rgba(15, 23, 42, 0.7)",
      muted: "rgba(15, 23, 42, 0.44)",
      line: "rgba(59, 130, 246, 0.22)",
      keyLight: 0xffffff,
      fillLight: 0xbfdbfe,
    },
  },
  {
    id: "eink",
    label: "墨屏",
    shortLabel: "墨屏",
    desc: "电子纸 · 极简",
    isDark: false,
    swatches: ["#f4f3ef", "#faf9f5", "#111111"],
    cabinet: {
      isDark: false,
      bgHex: 0xf3f2ee,
      shellTint: 0xfbfaf7,
      backShellTint: 0xf4f3ef,
      accentHex: 0x18181b,
      accentCss: "#111111",
      ink: "#111111",
      subInk: "rgba(17, 17, 17, 0.75)",
      muted: "rgba(17, 17, 17, 0.48)",
      line: "rgba(17, 17, 17, 0.28)",
      keyLight: 0xfafaf8,
      fillLight: 0xe4e4e7,
    },
  },
  {
    id: "amber-crt",
    label: "示波器",
    shortLabel: "示波",
    desc: "琥珀荧光 · 复古",
    isDark: true,
    swatches: ["#0b0905", "#151109", "#f5a623"],
    cabinet: {
      isDark: true,
      bgHex: 0x0c0a05,
      shellTint: 0x221c11,
      backShellTint: 0x1a150c,
      accentHex: 0xf5a623,
      accentCss: "#f5a623",
      ink: "#fde6b0",
      subInk: "rgba(253, 230, 176, 0.74)",
      muted: "rgba(245, 166, 35, 0.5)",
      line: "rgba(245, 166, 35, 0.26)",
      keyLight: 0xffe4a3,
      fillLight: 0xf59e0b,
    },
  },
  {
    id: "swiss-grid",
    label: "导视牌",
    shortLabel: "导视",
    desc: "粗黑框 · 信号色",
    isDark: false,
    swatches: ["#f2f3f0", "#ffffff", "#e53917"],
    cabinet: {
      isDark: false,
      bgHex: 0xf0f1ee,
      shellTint: 0xffffff,
      backShellTint: 0xe8eae6,
      accentHex: 0xe53917,
      accentCss: "#e53917",
      ink: "#0b0c0c",
      subInk: "rgba(11, 12, 12, 0.76)",
      muted: "rgba(11, 12, 12, 0.5)",
      line: "rgba(11, 12, 12, 0.35)",
      keyLight: 0xffffff,
      fillLight: 0xfef08a,
    },
  },
  {
    id: "darkroom",
    label: "暗房",
    shortLabel: "暗房",
    desc: "暖炭黑 · 银盐",
    isDark: true,
    swatches: ["#14100e", "#1e1815", "#e05a47"],
    cabinet: {
      isDark: true,
      bgHex: 0x14100e,
      shellTint: 0x2b221e,
      backShellTint: 0x241c19,
      accentHex: 0xe05a47,
      accentCss: "#e05a47",
      ink: "#f3e9df",
      subInk: "rgba(243, 233, 223, 0.72)",
      muted: "rgba(243, 233, 223, 0.45)",
      line: "rgba(214, 174, 130, 0.22)",
      keyLight: 0xffdfd3,
      fillLight: 0xc97b63,
    },
  },
  {
    id: "bio-moss",
    label: "苔藓",
    shortLabel: "苔藓",
    desc: "洁净室 · 淡青绿",
    isDark: false,
    swatches: ["#e9efeb", "#f4f8f5", "#2b8a6b"],
    cabinet: {
      isDark: false,
      bgHex: 0xe8efea,
      shellTint: 0xf7fbf8,
      backShellTint: 0xeef5f0,
      accentHex: 0x2b8a6b,
      accentCss: "#2b8a6b",
      ink: "#13221c",
      subInk: "rgba(19, 34, 28, 0.7)",
      muted: "rgba(19, 34, 28, 0.46)",
      line: "rgba(43, 138, 107, 0.24)",
      keyLight: 0xf0fdf4,
      fillLight: 0xa7f3d0,
    },
  },
];

export function isValidThemeMode(val: string | null | undefined): val is ThemeMode {
  return Boolean(val && (THEME_IDS as readonly string[]).includes(val));
}

export function getThemeMeta(id: ThemeMode): ThemeMeta {
  return THEME_REGISTRY.find((t) => t.id === id) ?? THEME_REGISTRY[0];
}

export function getNextThemeMode(current: ThemeMode): ThemeMode {
  const idx = THEME_IDS.indexOf(current);
  return THEME_IDS[(idx + 1) % THEME_IDS.length];
}

export function getCabinetPalette(id: ThemeMode): CabinetPalette {
  return getThemeMeta(id).cabinet;
}
