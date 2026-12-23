import React, { useEffect, useRef, useState } from "react";

export const EChartsBlock: React.FC<{ optionRaw: string }> = ({ optionRaw }) => {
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
      <pre className="my-2 border border-[var(--rl-danger-line)] bg-[var(--rl-danger-soft)] p-2 text-xs text-[var(--rl-danger)]">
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

export const InteractiveAnimBlock: React.FC<{ specRaw: string }> = ({ specRaw }) => {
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

export const ThreeSceneBlock: React.FC<{ specRaw: string }> = ({ specRaw }) => {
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

export const H5VisualBlock: React.FC<{ code: string }> = ({ code }) => {
  const [height, setHeight] = useState(320);
  const [reloadKey, setReloadKey] = useState(0);
  const frameIdRef = useRef(`h5_${Math.random().toString(36).slice(2, 9)}`);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const isTruncated =
    (/<script/i.test(code) && !/<\/script>/i.test(code)) ||
    (/<html/i.test(code) && !/<\/html>/i.test(code));

  const srcDoc = React.useMemo(() => {
    if (isTruncated) return "";
    const cs = typeof window !== "undefined" ? getComputedStyle(document.documentElement) : null;
    const v = (name: string, fallback: string) => cs?.getPropertyValue(name).trim() || fallback;
    const rhineCursorOn =
      typeof document !== "undefined" && document.documentElement.dataset.rhineCursor === "true";
    const themeVars = `
      --rl-bg: ${v("--rl-bg", "#eceae4")} !important;
      --rl-surface: ${v("--rl-surface", "#f5f3ee")} !important;
      --rl-surface-soft: ${v("--rl-surface-soft", "#eae7e0")} !important;
      --rl-field: ${v("--rl-field", "#faf9f6")} !important;
      --rl-ink: ${v("--rl-ink", "#141613")} !important;
      --rl-ink-2: ${v("--rl-ink-2", "#3d4039")} !important;
      --rl-muted: ${v("--rl-muted", "#77756d")} !important;
      --rl-line: ${v("--rl-line", "#d4d0c6")} !important;
      --rl-accent: ${v("--rl-accent", "#9b6b36")} !important;
      --rl-accent-soft: ${v("--rl-accent-soft", "rgba(155, 107, 54, 0.14)")} !important;
    `;
    const fid = frameIdRef.current;
    const resizeScript = `<script>
      (function(){
        var fid = ${JSON.stringify(fid)};
        function report(){
          var bodyRect = document.body ? document.body.getBoundingClientRect().height : 0;
          var h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, Math.ceil(bodyRect));
          if(h > 60) parent.postMessage({ type: 'yh-h5-height', fid: fid, height: Math.min(680, Math.max(200, h + 16)) }, '*');
        }
        function forwardCursor(kind, e){
          var interactive = !!(e.target && e.target.closest && e.target.closest('button, a, input, select, [role="button"]'));
          parent.postMessage({ type: 'yh-h5-cursor', fid: fid, kind: kind, x: e.clientX, y: e.clientY, interactive: interactive }, '*');
        }
        window.addEventListener('mousemove', function(e){ forwardCursor('mousemove', e); }, { passive: true });
        window.addEventListener('mousedown', function(e){ forwardCursor('mousedown', e); });
        window.addEventListener('mouseup', function(e){ forwardCursor('mouseup', e); });
        window.addEventListener('load', report);
        if(window.ResizeObserver){ new ResizeObserver(report).observe(document.documentElement); }
        setTimeout(report, 60);
        setTimeout(report, 240);
        setTimeout(report, 600);
      })();
    </script>`;
    const cursorCss = rhineCursorOn ? "* { cursor: none !important; }" : "";
    const baseStyle = `<style>
      :root { ${themeVars} }
      * { box-sizing: border-box; }
      ${cursorCss}
      html, body { margin: 0; padding: 0; overflow-x: hidden; overflow-y: hidden; height: auto !important; min-height: 0 !important; }
      body { padding: 12px; font-family: system-ui, -apple-system, "Microsoft YaHei", sans-serif; background: var(--rl-field) !important; color: var(--rl-ink) !important; }
      .h5-ctrl { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; }
      .h5-btn { background: var(--rl-accent); color: #fff; border: 1px solid var(--rl-accent); padding: 4px 12px; font-size: 12px; font-weight: 600; }
      .h5-btn.ghost { background: var(--rl-surface); color: var(--rl-ink); border: 1px solid var(--rl-line); }
      .h5-btn:disabled { opacity: 0.45; }
      .h5-info { font-size: 12px; color: var(--rl-muted); }
      svg { width: 100%; height: auto; display: block; }
      button { font-family: inherit; }
    </style>`;
    const trimmed = code.trim();
    if (/<html[\s>]/i.test(trimmed)) {
      const cleanedHtml = trimmed.replace(/:root\s*\{[^}]*\}/gi, "");
      return cleanedHtml.replace(/<\/head>/i, `${baseStyle}</head>`).replace(/<\/body>/i, `${resizeScript}</body>`);
    }
    return `<!doctype html><html><head><meta charset="utf-8" />${baseStyle}</head><body>${trimmed}${resizeScript}</body></html>`;
  }, [code, reloadKey, isTruncated]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!e.data || e.data.fid !== frameIdRef.current) return;
      if (e.data.type === "yh-h5-height") {
        const h = Number(e.data.height);
        if (Number.isFinite(h) && h >= 180 && h <= 700) {
          setHeight(h);
        }
      } else if (e.data.type === "yh-h5-cursor" && iframeRef.current) {
        const rect = iframeRef.current.getBoundingClientRect();
        window.dispatchEvent(
          new CustomEvent("yh-cursor-proxy", {
            detail: {
              kind: String(e.data.kind || "mousemove"),
              x: rect.left + Number(e.data.x || 0),
              y: rect.top + Number(e.data.y || 0),
              interactive: Boolean(e.data.interactive),
            },
          })
        );
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  if (isTruncated) {
    return (
      <div className="my-3 border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-3.5 py-2.5 font-mono-tech text-xs text-[var(--rl-warn)]">
        WARN // 该交互图解代码块生成未完整闭合，请点击上方「重新生成」刷新本节讲义。
      </div>
    );
  }

  return (
    <div className="my-3 overflow-hidden border border-[var(--rl-line-strong)] bg-[var(--rl-field)]">
      <div className="flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-surface-soft)] px-3 py-1.5">
        <span className="font-mono-tech text-[10.5px] font-bold tracking-wider text-[var(--rl-accent)]">
          INTERACTIVE // H5 交互原理图解
        </span>
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          className="font-mono-tech text-[10.5px] text-[var(--rl-muted)] hover:text-[var(--rl-accent)]"
        >
          重置演示
        </button>
      </div>
      <iframe
        ref={iframeRef}
        key={reloadKey}
        title="H5 交互原理图解"
        sandbox="allow-scripts"
        scrolling="no"
        srcDoc={srcDoc}
        style={{ height: `${height}px` }}
        className="block w-full border-0 bg-[var(--rl-field)]"
      />
    </div>
  );
};
