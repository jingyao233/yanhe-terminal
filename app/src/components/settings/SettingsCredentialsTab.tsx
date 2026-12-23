import React, { useState } from "react";
import { Check, KeyRound, Sparkles, Wifi, X } from "lucide-react";
import { RhinePanelFrame, RhineSelect } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";

const LLM_PRESETS = [
  {
    id: "dashscope",
    label: "阿里云百炼（通义千问 · 推荐）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: [
      { value: "qwen3.5-flash", label: "qwen3.5-flash（极速高性价比 · 默认）" },
      { value: "qwen3.5-plus", label: "qwen3.5-plus（综合笔记最强）" },
      { value: "qwen-max", label: "qwen-max（旗舰深度推理）" },
      { value: "qwen-vl-max", label: "qwen-vl-max（强视觉看图问 AI）" },
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek（深度求索）",
    baseUrl: "https://api.deepseek.com/v1",
    models: [
      { value: "deepseek-flash", label: "deepseek-flash（DeepSeek-V4.1-Flash · 默认）" },
      { value: "deepseek-v4-pro", label: "deepseek-v4-pro（DeepSeek-V4-Pro · 深度推理）" },
    ],
  },
  {
    id: "siliconflow",
    label: "硅基流动（SiliconFlow）",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: [
      { value: "Qwen/Qwen2.5-72B-Instruct", label: "Qwen2.5-72B-Instruct" },
      { value: "deepseek-ai/DeepSeek-V3", label: "DeepSeek-V3" },
      { value: "deepseek-ai/DeepSeek-R1", label: "DeepSeek-R1" },
    ],
  },
  {
    id: "zhipu",
    label: "智谱清言（BigModel）",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: [
      { value: "glm-4-flash", label: "glm-4-flash（免费高速）" },
      { value: "glm-4-plus", label: "glm-4-plus（高精推理）" },
    ],
  },
  {
    id: "openai",
    label: "OpenAI / 兼容中转",
    baseUrl: "https://api.openai.com/v1",
    models: [
      { value: "gpt-4o-mini", label: "gpt-4o-mini" },
      { value: "gpt-4o", label: "gpt-4o" },
      { value: "gpt-4.1", label: "gpt-4.1" },
    ],
  },
  {
    id: "custom",
    label: "自定义兼容接口（Ollama / 其他）",
    baseUrl: "",
    models: [],
  },
];

interface SettingsCredentialsTabProps {
  engineUrl: string;
  config: any;
  saveConfigPatch: (updater: (prev: any) => any) => Promise<void>;
  yanheToken: string;
  setYanheToken: (v: string) => void;
  hasSavedToken: boolean;
  onSaveToken: (tokenOverride?: string) => Promise<void>;
  llmApiKey: string;
  setLlmApiKey: (v: string) => void;
  modelKeyMasked: string;
  onSaveModelKey: () => Promise<void>;
  asrApiKey: string;
  setAsrApiKey: (v: string) => void;
  asrKeyMasked: string;
  onSaveAsrKey: () => Promise<void>;
}

export const SettingsCredentialsTab: React.FC<SettingsCredentialsTabProps> = ({
  engineUrl,
  config,
  saveConfigPatch,
  yanheToken,
  setYanheToken,
  hasSavedToken,
  onSaveToken,
  llmApiKey,
  setLlmApiKey,
  modelKeyMasked,
  onSaveModelKey,
  asrApiKey,
  setAsrApiKey,
  asrKeyMasked,
  onSaveAsrKey,
}) => {
  const [tokenCopied, setTokenCopied] = useState(false);
  const [fetchingToken, setFetchingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [customLlmModelMode, setCustomLlmModelMode] = useState(false);
  const [asrTest, setAsrTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [asrTesting, setAsrTesting] = useState(false);

  const matchedLlmPreset =
    LLM_PRESETS.find((p) => p.baseUrl && config?.llm?.base_url?.trim() === p.baseUrl) ??
    LLM_PRESETS[LLM_PRESETS.length - 1];
  const presetModelValues = matchedLlmPreset.models.map((m) => m.value);
  const currentLlmModel = config?.llm?.model ?? "";
  const isCustomLlmModel =
    customLlmModelMode ||
    matchedLlmPreset.id === "custom" ||
    (Boolean(currentLlmModel) && !presetModelValues.includes(currentLlmModel));

  const handleTestAsr = async () => {
    setAsrTesting(true);
    setAsrTest(null);
    try {
      const res = await fetch(`${engineUrl}/api/asr/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_url: config?.asr?.base_url ?? "",
          api_key: asrApiKey,
          model: config?.asr?.model ?? "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAsrTest({ ok: false, message: String(data?.detail || `测试失败（HTTP ${res.status}）`) });
      } else {
        setAsrTest({ ok: true, message: String(data?.message || "连接正常") });
      }
    } catch {
      setAsrTest({ ok: false, message: "无法连接本地引擎，请确认软件正在运行" });
    } finally {
      setAsrTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <RhinePanelFrame className="space-y-3 p-5">
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--rl-ink)]">
          <KeyRound className="h-4 w-4 text-[var(--rl-accent)]" />
          <span>延河课堂登录凭证</span>
          <span
            className={`ml-auto px-2.5 py-0.5 font-mono-tech text-[11px] font-medium ${
              hasSavedToken
                ? "bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                : "border border-[var(--rl-accent)]/50 bg-[var(--rl-accent-soft)] text-[var(--rl-accent)]"
            }`}
          >
            {hasSavedToken ? "已加密保存" : "未配置"}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--rl-muted)]">
          <TechTooltip termKey="yanhe_token">
            auth.token（保存后自动填入，无需重复填写）
          </TechTooltip>
          <div className="flex items-center gap-2">
            {window.yanheDesktop?.fetchYanheTokenViaLogin && (
              <button
                type="button"
                disabled={fetchingToken}
                onClick={async () => {
                  setFetchingToken(true);
                  setTokenError(null);
                  try {
                    const res = await window.yanheDesktop?.fetchYanheTokenViaLogin?.();
                    if (res?.token) {
                      setYanheToken(res.token);
                      await onSaveToken(res.token);
                    } else if (res?.error) {
                      setTokenError(`自动登录提取失败：${res.error}`);
                    }
                  } finally {
                    setFetchingToken(false);
                  }
                }}
                className="border border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)] disabled:opacity-50"
              >
                {fetchingToken ? "正在等待登录..." : "一键登录自动提取"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(
                  '(() => { const t = JSON.parse(localStorage.getItem("auth") || "{}").token || ""; if (!t) return "未登录延河课堂"; try { copy(t); return "已复制纯净 Token，回软件粘贴即可"; } catch { return t; } })()'
                );
                setTokenCopied(true);
                setTimeout(() => setTokenCopied(false), 2000);
              }}
              className="inline-flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 font-mono-tech text-[11px] text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)]"
            >
              {tokenCopied ? (
                <>
                  <span>已复制控制台代码</span>
                  <Check className="h-3 w-3 text-[var(--rl-ok)]" />
                </>
              ) : (
                "复制手动代码"
              )}
            </button>
          </div>
        </div>
        <div className="flex gap-2">
          <input
            type="password"
            value={yanheToken}
            onChange={(e) => setYanheToken(e.target.value)}
            placeholder="粘贴 localStorage.auth.token（或点击上方「一键登录自动提取」）"
            className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
          />
          <button
            onClick={() => void onSaveToken()}
            className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
          >
            保存
          </button>
        </div>
        {tokenError && (
          <div className="border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] px-3 py-1.5 text-xs text-[var(--rl-danger)]">
            {tokenError}
          </div>
        )}
      </RhinePanelFrame>

      {config && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RhinePanelFrame className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--rl-ink)]">
                <Sparkles className="h-4 w-4 text-[var(--rl-accent)]" />
                <TechTooltip termKey="unified_ai">文字总结大模型 (LLM API)</TechTooltip>
              </div>
              <RhineSelect
                value={matchedLlmPreset.id}
                onChange={(pid) => {
                  const next = LLM_PRESETS.find((p) => p.id === pid) ?? LLM_PRESETS[0];
                  setCustomLlmModelMode(next.id === "custom");
                  if (next.id === "custom") return;
                  saveConfigPatch((c) => ({
                    ...c,
                    llm: {
                      ...c.llm,
                      base_url: next.baseUrl,
                      model: next.models[0]?.value ?? c.llm.model,
                    },
                  }));
                }}
                options={LLM_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
                className="w-64 max-w-full"
                menuClassName="right-0 left-auto w-72"
              />
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                value={config.llm.base_url}
                onChange={(e) =>
                  saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, base_url: e.target.value } }))
                }
                placeholder="LLM Base URL"
                className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              {matchedLlmPreset.models.length > 0 ? (
                <RhineSelect
                  value={isCustomLlmModel ? "__custom__" : currentLlmModel}
                  onChange={(val) => {
                    if (val === "__custom__") {
                      setCustomLlmModelMode(true);
                      return;
                    }
                    setCustomLlmModelMode(false);
                    saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: val } }));
                  }}
                  options={[
                    ...matchedLlmPreset.models,
                    { value: "__custom__", label: "自定义其他模型名..." },
                  ]}
                  className="w-full font-mono-tech"
                />
              ) : (
                <input
                  value={config.llm.model}
                  onChange={(e) =>
                    saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: e.target.value } }))
                  }
                  placeholder="输入模型名 (如 qwen3.5-plus / llama3)"
                  className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                />
              )}
            </div>
            {matchedLlmPreset.models.length > 0 && isCustomLlmModel && (
              <input
                value={config.llm.model}
                onChange={(e) =>
                  saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, model: e.target.value } }))
                }
                placeholder="输入自定义模型名称 (如 qwen3-235b-a22b)"
                className="w-full border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
            )}
            <div className="flex gap-2">
              <input
                type="password"
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
                placeholder={
                  modelKeyMasked
                    ? `LLM Key 已保存 (${modelKeyMasked})，输入新 Key 可覆盖`
                    : "输入文字总结 LLM API Key"
                }
                className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
              />
              <button
                onClick={onSaveModelKey}
                className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
              >
                保存 LLM Key
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              {(
                [
                  ["enable_ai_title", "AI 课程主标题"],
                  ["enable_ai_hotwords", "AI 提炼热词"],
                ] as const
              ).map(([key, label]) => {
                const active = config.llm[key];
                return (
                  <button
                    key={key}
                    onClick={() =>
                      saveConfigPatch((c) => ({ ...c, llm: { ...c.llm, [key]: !active } }))
                    }
                    className={`inline-flex items-center gap-1 border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                      active
                        ? "border-[var(--rl-signal)] bg-[var(--rl-signal)] text-[var(--rl-signal-ink)]"
                        : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:border-[var(--rl-accent)] hover:text-[var(--rl-ink)]"
                    }`}
                  >
                    {active && <Check className="h-3 w-3 shrink-0" />}
                    {label}
                  </button>
                );
              })}
            </div>
          </RhinePanelFrame>

          <RhinePanelFrame className="space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TechTooltip termKey="asr_engine">
                <span className="text-sm font-bold text-[var(--rl-ink)]">语音识别模型 (ASR 独立 API)</span>
              </TechTooltip>
              <RhineSelect
                value={config.asr?.provider ?? "local"}
                onChange={(p) => {
                  const presets: Record<string, { engine: string; base_url: string; model: string }> = {
                    local: { engine: "faster-whisper", base_url: "", model: "small" },
                    siliconflow: {
                      engine: "sensevoice",
                      base_url: "https://api.siliconflow.cn/v1",
                      model: "FunAudioLLM/SenseVoiceSmall",
                    },
                    groq: {
                      engine: "groq-whisper",
                      base_url: "https://api.groq.com/openai/v1",
                      model: "whisper-large-v3-turbo",
                    },
                    "aliyun-paraformer": {
                      engine: "paraformer",
                      base_url: "https://dashscope.aliyuncs.com/api/v1",
                      model: "paraformer-v2",
                    },
                  };
                  const chosen = presets[p] ?? presets.local;
                  saveConfigPatch((c) => ({
                    ...c,
                    asr: {
                      ...c.asr,
                      provider: p,
                      engine: chosen.engine,
                      base_url: chosen.base_url,
                      model: chosen.model,
                    },
                  }));
                }}
                options={[
                  { value: "local", label: "本地高精度离线模型（Faster-Whisper / SenseVoice）" },
                  { value: "siliconflow", label: "硅基流动 SenseVoiceSmall（国内直连推荐）" },
                  { value: "groq", label: "Groq whisper-large-v3-turbo（极速免费层）" },
                  { value: "aliyun-paraformer", label: "阿里云百炼 Paraformer-v2（热词最强）" },
                ]}
                className="w-64 max-w-full"
                menuClassName="right-0 left-auto w-80"
              />
            </div>

            {(config.asr?.provider ?? "local") === "local" ? (
              <div className="flex items-center justify-between gap-3 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 text-xs">
                <span className="shrink-0 font-medium text-[var(--rl-ink-2)]">本地模型规格</span>
                <RhineSelect
                  value={config.asr?.engine === "sensevoice" ? "sensevoice-local" : (config.asr?.whisper_model_size ?? "small")}
                  onChange={(val) => {
                    if (val === "sensevoice-local") {
                      saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, engine: "sensevoice" } }));
                    } else {
                      saveConfigPatch((c) => ({
                        ...c,
                        asr: { ...c.asr, engine: "faster-whisper", whisper_model_size: val },
                      }));
                    }
                  }}
                  options={[
                    { value: "base", label: "Faster-Whisper base（轻量快速）" },
                    { value: "small", label: "Faster-Whisper small（均衡推荐）" },
                    { value: "medium", label: "Faster-Whisper medium（高精中文）" },
                    { value: "large-v3-turbo", label: "Faster-Whisper large-v3-turbo（本地最强 · 8G+ 显存）" },
                    { value: "sensevoice-local", label: "FunASR SenseVoice-Small（本地中文专精）" },
                  ]}
                  className="w-64 max-w-full font-mono-tech"
                  menuClassName="right-0 left-auto w-80"
                />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    value={config.asr?.base_url ?? ""}
                    onChange={(e) =>
                      saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, base_url: e.target.value } }))
                    }
                    placeholder="ASR Base URL"
                    className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <input
                    value={config.asr?.model ?? ""}
                    onChange={(e) =>
                      saveConfigPatch((c) => ({ ...c, asr: { ...c.asr, model: e.target.value } }))
                    }
                    placeholder="ASR 模型名"
                    className="border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={asrApiKey}
                    onChange={(e) => setAsrApiKey(e.target.value)}
                    placeholder={
                      asrKeyMasked
                        ? `ASR Key 已保存 (${asrKeyMasked})，输入新 Key 可覆盖`
                        : "输入语音识别 ASR API Key"
                    }
                    className="flex-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-3 py-2 font-mono-tech text-xs text-[var(--rl-ink)] focus:border-[var(--rl-accent)] focus:outline-none"
                  />
                  <button
                    onClick={onSaveAsrKey}
                    className="bg-[var(--rl-signal)] px-4 py-2 text-xs font-semibold text-[var(--rl-signal-ink)] transition-colors hover:bg-[var(--rl-accent)]"
                  >
                    保存 ASR Key
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestAsr()}
                    disabled={asrTesting}
                    className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)] disabled:opacity-50"
                  >
                    <Wifi className="h-3 w-3" /> {asrTesting ? "测试中..." : "测试连接"}
                  </button>
                  {asrTest && (
                    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${asrTest.ok ? "text-[var(--rl-ok)]" : "text-[var(--rl-danger)]"}`}>
                      {asrTest.ok ? <Check className="h-3 w-3 shrink-0" /> : <X className="h-3 w-3 shrink-0" />}
                      {asrTest.message}
                    </span>
                  )}
                  {!asrTest && (
                    <span className="text-[11px] text-[var(--rl-muted)]">
                      云端识别可达 100 倍以上速度，按量计费；本地加速包则完全离线
                    </span>
                  )}
                </div>
              </>
            )}
          </RhinePanelFrame>
        </div>
      )}
    </div>
  );
};
