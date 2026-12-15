import React, { useEffect, useRef, useState } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import {
  SLIDE_ANCHOR_SRC,
  normalizeNoteAnchors,
  parseSlideAnchor,
} from "../lib/noteAnchors";

let mermaidInitialized = false;

/**
 * 清洗大模型生成的 Mermaid 流程图语法，防止节点/连线中的括号、冒号、引号导致渲染崩溃。
 */
export function sanitizeMermaidCode(raw: string): string {
  const normalized = (raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/[—－]>/g, "-->")
    .trim();
  if (!normalized) return normalized;

  const isFlowchart = /^(?:flowchart|graph)\b/im.test(normalized);
  if (!isFlowchart) return normalized;

  const quoteInner = (text: string): string => {
    const trimmed = text.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed;
    }
    if (!/[()\[\]{}:;"'<>]/.test(trimmed)) {
      return trimmed;
    }
    const safe = trimmed.replace(/"/g, "#quot;");
    return `"${safe}"`;
  };

  return normalized
    .split("\n")
    .map((line) => {
      const stripped = line.trim();
      if (
        !stripped ||
        stripped.startsWith("%%") ||
        /^(?:flowchart|graph|subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(stripped)
      ) {
        return line;
      }
      // 1. 先处理连线标签 -->|label|
      let out = line.replace(/(\-\->|\-\.\->|==>|\-\-\-)\|([^|\n]+)\|/g, (_m, arrow: string, lbl: string) => {
        return `${arrow}|${quoteInner(lbl)}|`;
      });
      // 2. 处理常见节点形状：id[label] / id(label) / id{label}（单次扫描，避免二次匹配已包引号内部的括号）
      out = out.replace(
        /(\b[A-Za-z0-9_]+)(\[[^\]\n]+\]|\([^)\n]+\)|\{[^}\n]+\})/g,
        (full, id: string, bracketed: string) => {
          const openCh = bracketed[0];
          const closeCh = bracketed[bracketed.length - 1];
          const lbl = bracketed.slice(1, -1);
          if (lbl.startsWith(openCh) || lbl.startsWith('"')) return full;
          return `${id}${openCh}${quoteInner(lbl)}${closeCh}`;
        }
      );
      return out;
    })
    .join("\n");
}

const MermaidBlock: React.FC<{ code: string }> = ({ code }) => {
  const [svg, setSvg] = useState<string>("");
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      void import("mermaid").then(({ default: mermaid }) => {
        if (!alive) return;
        if (!mermaidInitialized) {
          mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "loose" });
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
            if (alive) setErr(String(e));
          });
      });
    }, 220);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [code]);

  if (err) {
    return (
      <pre className="my-2 overflow-x-auto border border-red-400/40 bg-red-500/10 p-2 text-xs text-red-400">
        FLOWCHART // 流程图解析异常: {err}
      </pre>
    );
  }
  return (
    <div
      className="my-3 flex justify-center overflow-x-auto border border-[var(--rl-line)] bg-[var(--rl-field)] p-3"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
};

const EChartsBlock: React.FC<{ optionRaw: string }> = ({ optionRaw }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let alive = true;
    let chart: any = null;
    void import("echarts").then((echarts) => {
      if (!alive || !hostRef.current) return;
      try {
        const opt = JSON.parse(optionRaw.trim());
        chart = echarts.init(hostRef.current);
        chart.setOption({ backgroundColor: "transparent", ...opt });
        setErr("");
      } catch (e) {
        setErr(String(e));
      }
    });
    const onResize = () => chart?.resize();
    window.addEventListener("resize", onResize);
    return () => {
      alive = false;
      window.removeEventListener("resize", onResize);
      chart?.dispose();
    };
  }, [optionRaw]);

  if (err) {
    return (
      <pre className="my-2 border border-red-400/40 bg-red-500/10 p-2 text-xs text-red-400">
        CHART // 图表配置解析异常: {err}
      </pre>
    );
  }
  return (
    <div className="my-3 border border-[var(--rl-line)] bg-[var(--rl-field)] p-3">
      <div className="mb-1 font-mono-tech text-[10px] tracking-wider text-[var(--rl-accent)]">
        ECHARTS // 动态数据图表（悬停读数）
      </div>
      <div ref={hostRef} className="h-[240px] w-full" />
    </div>
  );
};

const InteractiveAnimBlock: React.FC<{ specRaw: string }> = ({ specRaw }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  let spec: { type?: string; title?: string } = { type: "fourier", title: "傅里叶级数波形叠加" };
  try {
    spec = { ...spec, ...JSON.parse(specRaw.trim()) };
  } catch {
    if (specRaw.includes("damped")) spec = { type: "damped", title: "阻尼振动动态演化" };
    else if (specRaw.includes("normal")) spec = { type: "normal", title: "正态分布参数调节" };
  }

  const [paramA, setParamA] = useState(spec.type === "fourier" ? 5 : spec.type === "damped" ? 0.25 : 0);
  const [paramB, setParamB] = useState(spec.type === "normal" ? 1.0 : 2.2);
  const [paused, setPaused] = useState(
    () =>
      (typeof document !== "undefined" && document.documentElement.dataset.motionDecor === "false") ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const t0 = performance.now() / 1000;

    const draw = () => {
      rafId = requestAnimationFrame(draw);
      const t = paused ? 0 : performance.now() / 1000 - t0;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Grid & axes
      ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();

      ctx.strokeStyle = "#c4833d";
      ctx.lineWidth = 2.2;
      ctx.beginPath();

      for (let px = 0; px < w; px++) {
        const xNorm = (px / w) * 4 * Math.PI - 2 * Math.PI;
        let yVal = 0;
        if (spec.type === "damped") {
          const xPos = (px / w) * 10;
          const zeta = Math.max(0.02, paramA);
          const omega = Math.max(0.5, paramB);
          yVal = Math.exp(-zeta * xPos) * Math.cos(omega * xPos - t * 2.5);
        } else if (spec.type === "normal") {
          const x = (px / w) * 8 - 4;
          const mu = paramA;
          const sigma = Math.max(0.3, paramB);
          yVal = (1 / (sigma * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * ((x - mu) / sigma) ** 2) * 2.2 - 0.5;
        } else {
          // Fourier square-wave harmonic synthesis
          const nTerms = Math.max(1, Math.round(paramA));
          for (let k = 0; k < nTerms; k++) {
            const n = 2 * k + 1;
            yVal += (4 / (Math.PI * n)) * Math.sin(n * (xNorm - t * 1.4));
          }
          yVal *= 0.65;
        }
        const py = h / 2 - yVal * (h * 0.36);
        if (px === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    };
    draw();
    return () => cancelAnimationFrame(rafId);
  }, [spec.type, paramA, paramB, paused]);

  const labelA = spec.type === "fourier" ? `谐波阶数 N=${Math.round(paramA)}` : spec.type === "damped" ? `阻尼 ζ=${paramA.toFixed(2)}` : `均值 μ=${paramA.toFixed(1)}`;
  const labelB = spec.type === "normal" ? `标准差 σ=${paramB.toFixed(2)}` : `频率 ω=${paramB.toFixed(1)}`;

  return (
    <div className="my-3 border border-[var(--rl-accent)]/50 bg-[var(--rl-field)] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-mono-tech font-semibold text-[var(--rl-accent)]">
          INTERACTIVE // {spec.title}
        </span>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 font-mono-tech text-[10px] text-[var(--rl-ink-2)]">
            <span>{labelA}</span>
            <input
              type="range"
              min={spec.type === "fourier" ? 1 : spec.type === "damped" ? 0.05 : -2}
              max={spec.type === "fourier" ? 15 : spec.type === "damped" ? 0.8 : 2}
              step={spec.type === "fourier" ? 1 : 0.05}
              value={paramA}
              onChange={(e) => setParamA(Number(e.target.value))}
              className="w-20 accent-[var(--rl-accent)]"
            />
          </label>
          {spec.type !== "fourier" && (
            <label className="flex items-center gap-1.5 font-mono-tech text-[10px] text-[var(--rl-ink-2)]">
              <span>{labelB}</span>
              <input
                type="range"
                min={0.4}
                max={4.5}
                step={0.1}
                value={paramB}
                onChange={(e) => setParamB(Number(e.target.value))}
                className="w-20 accent-[var(--rl-accent)]"
              />
            </label>
          )}
          <button
            onClick={() => setPaused((v) => !v)}
            className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-0.5 text-[11px] text-[var(--rl-ink)]"
          >
            {paused ? "播放" : "暂停"}
          </button>
        </div>
      </div>
      <canvas ref={canvasRef} width={640} height={190} className="w-full border border-[var(--rl-line)] bg-[var(--rl-surface)]" />
    </div>
  );
};

const ThreeSceneBlock: React.FC<{ specRaw: string }> = ({ specRaw }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [paused, setPaused] = useState(
    () =>
      (typeof document !== "undefined" && document.documentElement.dataset.motionDecor === "false") ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  let spec: { type?: string; title?: string } = { type: "surface", title: "3D 空间模型" };
  try {
    spec = { ...spec, ...JSON.parse(specRaw.trim()) };
  } catch {
    if (specRaw.includes("orbit")) spec.type = "orbit";
    else if (specRaw.includes("vector")) spec.type = "vectors";
    else if (specRaw.includes("gear") || specRaw.includes("mech")) spec.type = "gear";
  }

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    let disposed = false;
    let cleanupFn: (() => void) | null = null;

    void import("three").then((THREE) => {
      if (disposed || !mountRef.current) return;
      const width = container.clientWidth || 420;
      const height = 240;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
      camera.position.set(3.4, 2.6, 3.8);
      camera.lookAt(0, 0, 0);

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const ambient = new THREE.AmbientLight(0xffffff, 0.7);
      const dir = new THREE.DirectionalLight(0xffffff, 1.0);
      dir.position.set(4, 6, 4);
      scene.add(ambient, dir);

      const axes = new THREE.AxesHelper(2.2);
      scene.add(axes);

      const group = new THREE.Group();
      scene.add(group);

      if (spec.type === "orbit") {
        const core = new THREE.Mesh(
          new THREE.SphereGeometry(0.45, 24, 24),
          new THREE.MeshStandardMaterial({ color: 0x9b6b36, roughness: 0.35 })
        );
        group.add(core);
        for (let i = 0; i < 3; i++) {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(1.1 + i * 0.35, 0.02, 12, 64),
            new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
          );
          ring.rotation.x = Math.PI / 3 + i * 0.5;
          ring.rotation.y = i * 0.7;
          const sat = new THREE.Mesh(
            new THREE.SphereGeometry(0.1, 16, 16),
            new THREE.MeshStandardMaterial({ color: 0xf59e0b })
          );
          sat.position.x = 1.1 + i * 0.35;
          ring.add(sat);
          group.add(ring);
        }
      } else if (spec.type === "vectors") {
        const origin = new THREE.Vector3(0, 0, 0);
        group.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0.3, 0.2).normalize(), origin, 1.8, 0xef4444));
        group.add(new THREE.ArrowHelper(new THREE.Vector3(0.1, 1, 0.4).normalize(), origin, 1.8, 0x22c55e));
        group.add(new THREE.ArrowHelper(new THREE.Vector3(0.2, -0.3, 1).normalize(), origin, 1.8, 0x38bdf8));
      } else if (spec.type === "gear") {
        const torus = new THREE.Mesh(
          new THREE.TorusKnotGeometry(0.85, 0.24, 90, 16),
          new THREE.MeshStandardMaterial({ color: 0x9b6b36, metalness: 0.45, roughness: 0.3 })
        );
        group.add(torus);
      } else {
        const geo = new THREE.PlaneGeometry(3.2, 3.2, 28, 28);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, wireframe: true });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.isWave = true;
        group.add(mesh);
      }

      let dragging = false;
      let prevX = 0;
      let prevY = 0;
      const onDown = (e: MouseEvent) => {
        dragging = true;
        prevX = e.clientX;
        prevY = e.clientY;
      };
      const onMove = (e: MouseEvent) => {
        if (!dragging) return;
        group.rotation.y += (e.clientX - prevX) * 0.01;
        group.rotation.x += (e.clientY - prevY) * 0.01;
        prevX = e.clientX;
        prevY = e.clientY;
      };
      const onUp = () => {
        dragging = false;
      };
      const dom = renderer.domElement;
      dom.addEventListener("mousedown", onDown);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);

      let frameId = 0;
      const clock = new THREE.Clock();
      const animate = () => {
        frameId = requestAnimationFrame(animate);
        const t = clock.getElapsedTime();
        if (!pausedRef.current) {
          if (!dragging) group.rotation.y += 0.006;
          group.children.forEach((ch: any) => {
            if (ch.userData?.isWave && ch.geometry?.attributes?.position) {
              const pos = ch.geometry.attributes.position;
              for (let i = 0; i < pos.count; i++) {
                const x = pos.getX(i);
                const z = pos.getZ(i);
                pos.setY(i, 0.35 * Math.sin(x * 2 + t * 2) * Math.cos(z * 2 + t * 1.5));
              }
              pos.needsUpdate = true;
            }
          });
        }
        renderer.render(scene, camera);
      };
      animate();

      cleanupFn = () => {
        cancelAnimationFrame(frameId);
        dom.removeEventListener("mousedown", onDown);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        renderer.dispose();
        renderer.forceContextLoss();
      };
    });

    return () => {
      disposed = true;
      cleanupFn?.();
    };
  }, [spec.type]);

  return (
    <div className="my-3 border border-[var(--rl-accent)]/50 bg-[var(--rl-field)] p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="font-semibold text-[var(--rl-accent)]">3D 交互模型 · {spec.title}（可拖拽旋转）</span>
        <button
          onClick={() => setPaused((v) => !v)}
          className="border border-[var(--rl-line)] bg-[var(--rl-surface)] px-2 py-0.5 text-[11px] text-[var(--rl-ink)]"
        >
          {paused ? "继续动画" : "暂停动画"}
        </button>
      </div>
      <div ref={mountRef} className="h-[240px] w-full cursor-grab overflow-hidden active:cursor-grabbing" />
    </div>
  );
};

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderKatexSafe(tex: string, displayMode = false): string {
  try {
    return katex.renderToString(tex.trim(), { displayMode, throwOnError: false });
  } catch {
    return escapeHtml(displayMode ? `$$${tex}$$` : `$${tex}$`);
  }
}

function renderInlineMathAndText(text: string): string {
  // 去掉锚点外的反引号、合并同一行里重复贴的时间戳/页戳（长课 3 位分钟、多页范围都要认）。
  const normalized = normalizeNoteAnchors(text);

  // Protect code spans & math expressions BEFORE HTML escaping so <, >, &, * inside LaTeX remain intact.
  const protectedTokens: string[] = [];
  const stash = (html: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(html);
    return `\u0000YHT_${idx}\u0000`;
  };

  let masked = normalized.replace(
    /`([^`]+)`/g,
    (_m, code) => stash(`<code class="border border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-1 py-0.5 font-mono-tech text-[12.5px]">${escapeHtml(code)}</code>`)
  );
  masked = masked.replace(/\$\$([^$\n]+?)\$\$/g, (_m, tex) => stash(renderKatexSafe(tex, false)));
  masked = masked.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => stash(renderKatexSafe(tex, false)));
  masked = masked.replace(/\$([^$\n]+?)\$/g, (_m, tex) => stash(renderKatexSafe(tex, false)));

  const html = escapeHtml(masked)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(
      new RegExp("\\[(\\d{1,3}):(\\d{2})\\]", "g"),
      (_m, mm, ss) =>
        `<button type="button" data-seek-sec="${Number(mm) * 60 + Number(ss)}" class="ml-1 inline-flex items-center gap-0.5 px-1 py-0 align-baseline font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)] opacity-65 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">@${mm}:${ss}</button>`
    )
    .replace(
      new RegExp(SLIDE_ANCHOR_SRC, "gi"),
      (whole) => {
        const { head, tail, isRange } = parseSlideAnchor(whole);
        if (!head) return whole;
        if (!isRange || tail === head) {
          return `<button type="button" data-seek-slide="${head}" class="ml-0.5 inline-flex items-center gap-0.5 px-1 py-0 align-baseline font-mono-tech text-[11px] tabular-nums text-[var(--rl-muted)] opacity-65 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${head}</button>`;
        }
        return (
          `<span class="ml-0.5 inline-flex items-center font-mono-tech text-[11px] tabular-nums">` +
          `<button type="button" data-seek-slide="${head}" class="px-1 py-0 text-[var(--rl-muted)] opacity-70 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${head}</button>` +
          `<span class="text-[var(--rl-muted)] opacity-45">–</span>` +
          `<button type="button" data-seek-slide="${tail}" class="px-1 py-0 text-[var(--rl-muted)] opacity-70 transition-colors hover:bg-[var(--rl-accent-soft)] hover:text-[var(--rl-accent)] hover:opacity-100">#P${tail}</button>` +
          `</span>`
        );
      }
    );

  return html.replace(/\u0000YHT_(\d+)\u0000/g, (_m, idx) => protectedTokens[Number(idx)] ?? "");
}

export const RichNotePreview: React.FC<{
  markdown: string;
  onSeekTimestamp?: (sec: number) => void;
  onSeekSlide?: (slideNum: number) => void;
  onEditBlock?: (rawBlock: string) => void;
  onDeleteBlock?: (rawBlock: string) => void;
}> = ({ markdown, onSeekTimestamp, onSeekSlide, onEditBlock, onDeleteBlock }) => {
  const segments = markdown.split(
    /(```(?:mermaid|3d|threejs|echarts|interactive|[\w-]*)\r?\n[\s\S]*?```|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g
  );

  const wrapEditableBlock = (key: React.Key, rawBlock: string, child: React.ReactNode) => {
    if (!onEditBlock && !onDeleteBlock) return <React.Fragment key={key}>{child}</React.Fragment>;
    return (
      <div key={key} className="group relative">
        <div className="pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
          {onEditBlock && (
            <button
              type="button"
              onClick={() => onEditBlock(rawBlock)}
              className="border border-[var(--rl-line-strong)] bg-[var(--rl-surface)]/95 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-[var(--rl-accent)] shadow-sm hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              编辑
            </button>
          )}
          {onDeleteBlock && (
            <button
              type="button"
              onClick={() => onDeleteBlock(rawBlock)}
              className="border border-red-400/50 bg-[var(--rl-surface)]/95 px-2 py-0.5 font-mono-tech text-[11px] font-semibold text-red-500 shadow-sm hover:bg-red-500 hover:text-white"
            >
              删除
            </button>
          )}
        </div>
        {child}
      </div>
    );
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const secBtn = target.closest<HTMLElement>("[data-seek-sec]");
    if (secBtn && onSeekTimestamp) {
      const sec = Number(secBtn.getAttribute("data-seek-sec"));
      if (Number.isFinite(sec)) onSeekTimestamp(sec);
      return;
    }
    const slideBtn = target.closest<HTMLElement>("[data-seek-slide]");
    if (slideBtn && onSeekSlide) {
      const slideNum = Number(slideBtn.getAttribute("data-seek-slide"));
      if (Number.isFinite(slideNum)) onSeekSlide(slideNum);
    }
  };

  return (
    <div onClick={handleContainerClick} className="mx-auto max-w-[74ch] space-y-2.5 text-[14px] leading-[1.75] text-[var(--rl-ink)]">
      {segments.map((seg, idx) => {
        if (!seg.trim()) return null;
        if (seg.startsWith("```mermaid")) {
          return wrapEditableBlock(idx, seg, <MermaidBlock code={seg.replace(/^```mermaid\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```echarts")) {
          return wrapEditableBlock(idx, seg, <EChartsBlock optionRaw={seg.replace(/^```echarts\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```interactive")) {
          return wrapEditableBlock(idx, seg, <InteractiveAnimBlock specRaw={seg.replace(/^```interactive\r?\n?/, "").replace(/```$/, "")} />);
        }
        if (seg.startsWith("```3d") || seg.startsWith("```threejs")) {
          return wrapEditableBlock(idx, seg, <ThreeSceneBlock specRaw={seg.replace(/^```(?:3d|threejs)\r?\n?/, "").replace(/```$/, "")} />);
        }
        if ((seg.startsWith("$$") && seg.endsWith("$$")) || (seg.startsWith("\\[") && seg.endsWith("\\]"))) {
          const tex = seg.slice(2, -2).trim();
          const html = renderKatexSafe(tex, true);
          return wrapEditableBlock(
            idx,
            seg,
            <div className="my-2 overflow-x-auto py-1" dangerouslySetInnerHTML={{ __html: html }} />
          );
        }
        if (seg.startsWith("```")) {
          const code = seg.replace(/^```[\w-]*\n?/, "").replace(/```$/, "");
          return wrapEditableBlock(
            idx,
            seg,
            <pre className="my-2 overflow-x-auto border border-[var(--rl-line)] bg-[var(--rl-field)] p-3 font-mono-tech text-xs leading-relaxed">
              {code}
            </pre>
          );
        }
        return (
          <div key={idx} className="space-y-1.5">
            {(() => {
              const rawLines = seg.split(/\r?\n/);
              const nodes: React.ReactNode[] = [];
              let i = 0;

              while (i < rawLines.length) {
                const rawLine = rawLines[i];
                const t = rawLine.trim();
                if (!t) {
                  i += 1;
                  continue;
                }

                // Markdown table block: | col1 | col2 |
                if (t.startsWith("|") && t.includes("|", 1)) {
                  const tableLines: string[] = [];
                  while (i < rawLines.length && rawLines[i].trim().startsWith("|")) {
                    tableLines.push(rawLines[i].trim());
                    i += 1;
                  }
                  const parseCells = (row: string) =>
                    row
                      .replace(/^\|/, "")
                      .replace(/\|$/, "")
                      .split("|")
                      .map((c) => c.trim());
                  if (tableLines.length >= 2) {
                    const headers = parseCells(tableLines[0]);
                    const isSep = /^[\s|:-]+$/.test(tableLines[1]);
                    const bodyRows = tableLines.slice(isSep ? 2 : 1).map(parseCells);
                    nodes.push(
                      <div key={`tbl_${i}`} className="my-2.5 overflow-x-auto border border-[var(--rl-line)]">
                        <table className="w-full border-collapse text-left text-[13px]">
                          <thead className="bg-[var(--rl-surface-soft)] text-[var(--rl-ink)]">
                            <tr>
                              {headers.map((h, hi) => (
                                <th
                                  key={hi}
                                  className="border-b border-r border-[var(--rl-line)] px-2.5 py-1.5 font-semibold last:border-r-0"
                                  dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(h) }}
                                />
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {bodyRows.map((cells, ri) => (
                              <tr key={ri} className="odd:bg-[var(--rl-field)] even:bg-[var(--rl-surface)]/40">
                                {headers.map((_, ci) => (
                                  <td
                                    key={ci}
                                    className="border-b border-r border-[var(--rl-line)] px-2.5 py-1.5 align-top last:border-r-0"
                                    dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(cells[ci] ?? "") }}
                                  />
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                    continue;
                  }
                }

                const headingMatch = t.match(/^(#{1,6})\s+(.+)$/);
                if (t === "---") {
                  nodes.push(<div key={i} className="my-3 h-px w-full bg-[var(--rl-line-strong)]" />);
                } else if (headingMatch) {
                  const level = headingMatch[1].length;
                  const headingText = headingMatch[2];
                  if (level === 1) {
                    nodes.push(
                      <h1
                        key={i}
                        className="pt-2 text-xl font-bold text-[var(--rl-accent)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else if (level === 2) {
                    nodes.push(
                      <h2
                        key={i}
                        className="border-b border-[var(--rl-line)] pt-3 pb-1 text-lg font-bold text-[var(--rl-ink)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else if (level === 3) {
                    nodes.push(
                      <h3
                        key={i}
                        className="pt-2 text-base font-bold text-[var(--rl-ink)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  } else {
                    const cls =
                      level === 4
                        ? "pt-1.5 text-[15px] font-bold text-[var(--rl-ink)]"
                        : "pt-1 text-sm font-semibold text-[var(--rl-ink-2)]";
                    nodes.push(
                      <h4
                        key={i}
                        className={cls}
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(headingText) }}
                      />
                    );
                  }
                } else if (t.startsWith(">")) {
                  const content = t.slice(1).trim();
                  const calloutMatch = content.match(/^\[!(IMPORTANT|TIP|WARNING|NOTE)\]\s*(.*)$/i);
                  if (calloutMatch) {
                    const kind = calloutMatch[1].toUpperCase();
                    const labelMap: Record<string, string> = {
                      IMPORTANT: "核心考点 / 重点提醒",
                      TIP: "学习技巧",
                      WARNING: "易错警示",
                      NOTE: "补充说明",
                    };
                    const bodyText = calloutMatch[2].trim();
                    nodes.push(
                      <blockquote
                        key={i}
                        className="my-2 border-l-2 border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3 py-2 text-[var(--rl-ink)]"
                      >
                        <div className="mb-0.5 font-mono-tech text-[11px] font-bold tracking-wide text-[var(--rl-accent)]">
                          {labelMap[kind] ?? kind}
                        </div>
                        {bodyText && (
                          <div dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(bodyText) }} />
                        )}
                      </blockquote>
                    );
                  } else {
                    nodes.push(
                      <blockquote
                        key={i}
                        className="border-l-2 border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] px-3 py-1.5 text-[var(--rl-ink)]"
                        dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(content) }}
                      />
                    );
                  }
                } else {
                  const imgMatch = t.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
                  const olMatch = t.match(/^(\d+)\.\s+(.*)$/);
                  const ulMatch = rawLine.match(/^(\s*)[-*]\s+(.*)$/);
                  if (imgMatch) {
                    nodes.push(
                      <div key={i} className="my-2 border border-[var(--rl-line)] bg-[var(--rl-field)] p-2">
                        <img src={imgMatch[2]} alt={imgMatch[1]} className="max-h-72 w-auto object-contain" />
                      </div>
                    );
                  } else if (olMatch) {
                    nodes.push(
                      <div key={i} className="flex gap-2 pl-2">
                        <span className="shrink-0 font-mono-tech font-semibold text-[var(--rl-accent)]">
                          {olMatch[1]}.
                        </span>
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(olMatch[2].trim()) }} />
                      </div>
                    );
                  } else if (ulMatch) {
                    const indentLevel = Math.min(3, Math.floor(ulMatch[1].length / 2));
                    nodes.push(
                      <div key={i} className="flex gap-2" style={{ paddingLeft: `${8 + indentLevel * 16}px` }}>
                        <span className="text-[var(--rl-accent)]">{indentLevel > 0 ? "◦" : "•"}</span>
                        <span dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(ulMatch[2].trim()) }} />
                      </div>
                    );
                  } else {
                    nodes.push(
                      <p key={i} dangerouslySetInnerHTML={{ __html: renderInlineMathAndText(t) }} />
                    );
                  }
                }
                i += 1;
              }
              return nodes;
            })()}
          </div>
        );
      })}
    </div>
  );
};
