import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { AnimatePresence, motion } from "framer-motion";
import { Search } from "lucide-react";
import { RhineRollingDigits } from "./RhineDecorations";
import { TechTooltip } from "./TechTooltip";

interface CourseCassetteCabinetProps {
  courses: any[];
  confirmDeleteKey: string | null;
  movingSessionDir: string | null;
  moveTargetCourse: string;
  setMovingSessionDir: (dir: string | null) => void;
  setMoveTargetCourse: (name: string) => void;
  onOpenSession: (sessionPath: string) => void;
  onResumeSession: (
    sessionPath: string,
    title: string,
    options?: { forceRun?: boolean; mode?: "full" | "notes_only" }
  ) => void;
  onMoveSession: (sessionPath: string) => void;
  onDeleteSession: (sessionPath: string, title: string) => void;
  onDeleteCourse: (coursePath: string, courseName: string) => void;
}

const COLUMN_SPACING = 5.2;
const ROW_SPACING = 0.62;
import { getCabinetPalette, isValidThemeMode, type ThemeMode } from "../themeRegistry";

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;

type ThemeId = ThemeMode;

function readThemeId(): ThemeId {
  const t = document.documentElement.getAttribute("data-theme");
  return isValidThemeMode(t) ? t : "light";
}

function getThemePalette(themeId: ThemeId) {
  return getCabinetPalette(themeId);
}

const smooth = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (10 + c * (-15 + 6 * c));
};
const bell = (x: number, width: number) => Math.exp(-0.5 * (x / width) ** 2);

function baselineSelectionWave(distance: number, age: number) {
  if (age < 0 || age > 3.2) return 0;
  return (
    0.8 *
    smooth(age / 0.2) *
    Math.exp(-age * 1.15) *
    Math.cos((distance - age * 8) * 0.58) *
    bell(distance - age * 8, 3.4)
  );
}

/**
 * High-DPI (1536x1024) etched RhineLab optical specimen cover texture with max anisotropy
 * so oblique viewing angles stay crisp and legible directly on the cassette face.
 */
function createEtchedCoverTexture(
  laneIdx: number,
  rowIdx: number,
  courseName: string,
  sessionTitle: string,
  hasNotes: boolean,
  palette: ReturnType<typeof getThemePalette>,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1536;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const isCourseHead = rowIdx === 0;
  const { ink, subInk, muted, line, accentCss: accent } = palette;

  // Top & bottom 3px precision rules
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(84, 148);
  ctx.lineTo(1452, 148);
  ctx.moveTo(84, 868);
  ctx.lineTo(1452, 868);
  ctx.stroke();

  // Solid industrial index block
  ctx.fillStyle = isCourseHead || hasNotes ? accent : ink;
  ctx.fillRect(84, 78, 92, 34);
  ctx.fillStyle = "#ffffff";
  ctx.font = '600 24px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`C${String(laneIdx + 1).padStart(2, "0")}`, 100, 103);

  ctx.fillStyle = subInk;
  ctx.font = '500 30px "JetBrains Mono", Consolas, monospace';
  ctx.fillText(`TRACK.${String(rowIdx + 1).padStart(2, "0")}`, 196, 105);

  // Right status tag
  ctx.textAlign = "right";
  ctx.fillStyle = hasNotes ? accent : muted;
  ctx.fillText(isCourseHead ? "COURSE // INDEX" : hasNotes ? "ARCHIVED // NOTES" : "RAW // MEDIA", 1452, 105);
  ctx.textAlign = "left";

  if (isCourseHead) {
    // First cassette in each column prominently displays the COURSE NAME
    ctx.fillStyle = accent;
    ctx.font = '600 30px "JetBrains Mono", Consolas, monospace';
    ctx.fillText("COURSE ARCHIVE // 课程门类", 88, 226);

    ctx.fillStyle = ink;
    ctx.font = '600 84px "MiSans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(courseName.slice(0, 12), 88, 348);
    if (courseName.length > 12) {
      ctx.fillText(courseName.slice(12, 24), 88, 448);
    }

    ctx.fillStyle = subInk;
    ctx.font = '300 38px "MiSans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(`01 · ${sessionTitle.slice(0, 22)}`, 88, 540);
  } else {
    // Subsequent cassettes display the specific session title with course subtitle
    ctx.fillStyle = muted;
    ctx.font = '400 34px "MiSans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(courseName.slice(0, 20), 88, 224);

    ctx.fillStyle = ink;
    ctx.font = '500 66px "MiSans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(sessionTitle.slice(0, 15), 88, 326);
    if (sessionTitle.length > 15) {
      ctx.fillStyle = subInk;
      ctx.font = '300 46px "MiSans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(sessionTitle.slice(15, 34), 88, 404);
    }
  }

  // Minimalist optical reticle ring in bottom-right
  ctx.strokeStyle = line;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(1336, 724, 88, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(1336, 724, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(1224, 724);
  ctx.lineTo(1448, 724);
  ctx.moveTo(1336, 612);
  ctx.lineTo(1336, 836);
  ctx.stroke();

  // Footer micro-telemetry
  ctx.fillStyle = muted;
  ctx.font = '400 34px "JetBrains Mono", Consolas, monospace';
  ctx.fillText("RHINE LAB // OPTICAL ARCHIVE CARTRIDGE", 88, 936);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export const CourseCassetteCabinet: React.FC<CourseCassetteCabinetProps> = ({
  courses,
  confirmDeleteKey,
  movingSessionDir,
  moveTargetCourse,
  setMovingSessionDir,
  setMoveTargetCourse,
  onOpenSession,
  onResumeSession,
  onMoveSession,
  onDeleteSession,
  onDeleteCourse,
}) => {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const [selectedLane, setSelectedLane] = useState(0);
  const [selectedRow, setSelectedRow] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [glbLoaded, setGlbLoaded] = useState(false);
  const [themeId, setThemeId] = useState<ThemeId>(() => readThemeId());

  useEffect(() => {
    const obs = new MutationObserver(() => setThemeId(readThemeId()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  const selRef = useRef({ lane: 0, row: 0, waveAt: 0 });
  const wakeRef = useRef<(durationSec?: number) => void>(() => {});
  useEffect(() => {
    const safeLane = Math.min(selectedLane, Math.max(0, courses.length - 1));
    const sessLen = courses[safeLane]?.sessions?.length ?? 1;
    const safeRow = Math.min(selectedRow, Math.max(0, sessLen - 1));
    if (safeLane !== selectedLane) setSelectedLane(safeLane);
    if (safeRow !== selectedRow) setSelectedRow(safeRow);
    selRef.current = { lane: safeLane, row: safeRow, waveAt: performance.now() / 1000 };
    wakeRef.current(2.4);
  }, [selectedLane, selectedRow, courses]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: { lane: number; row: number; label: string }[] = [];
    courses.forEach((c, l) => {
      (c.sessions ?? []).forEach((s: any, r: number) => {
        const title = s.meta?.primary_title || s.label || "";
        if (c.course_name.toLowerCase().includes(q) || title.toLowerCase().includes(q)) {
          hits.push({ lane: l, row: r, label: `${c.course_name} · ${title}` });
        }
      });
    });
    return hits;
  }, [courses, searchQuery]);

  useEffect(() => {
    if (searchMatches.length > 0) {
      setSelectedLane(searchMatches[0].lane);
      setSelectedRow(searchMatches[0].row);
    }
  }, [searchMatches]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSelectedLane((l) => Math.max(0, l - 1));
        setSelectedRow(0);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setSelectedLane((l) => Math.min(Math.max(0, courses.length - 1), l + 1));
        setSelectedRow(0);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedRow((r) => Math.max(0, r - 1));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const maxR = Math.max(0, (courses[selectedLane]?.sessions?.length ?? 1) - 1);
        setSelectedRow((r) => Math.min(maxR, r + 1));
      } else if (e.key === "Enter") {
        const sess = courses[selectedLane]?.sessions?.[selectedRow];
        if (sess) onOpenSession(sess.path);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [courses, selectedLane, selectedRow, onOpenSession]);

  const coursesSignature = React.useMemo(
    () =>
      courses
        .map(
          (c: any) =>
            `${c.course_name ?? c.name ?? ""}:${(c.sessions ?? [])
              .map((s: any) => `${s.path ?? ""}|${s.meta?.primary_title ?? s.primary_title ?? ""}|${s.has_notes ? 1 : 0}`)
              .join(",")}`
        )
        .join(";"),
    [courses]
  );

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const width = host.clientWidth || 1080;
    const height = host.clientHeight || 560;
    const dpr = Math.min(window.devicePixelRatio, 2);

    const palette = getThemePalette(themeId);
    const currentBg = new THREE.Color(palette.bgHex);

    const scene = new THREE.Scene();
    scene.background = currentBg;
    const fog = new THREE.Fog(palette.bgHex, 26, 68);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(21, width / height, 0.3, 140);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setSize(width, height);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = palette.isDark ? 1.12 : 1.02;
    host.innerHTML = "";
    host.appendChild(renderer.domElement);

    const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 4);

    // Post-processing: RenderPass -> SMAAPass -> OutputPass for crisp oblique edges
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const smaaPass = new SMAAPass();
    smaaPass.setSize(Math.round(width * dpr), Math.round(height * dpr));
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(smaaPass);
    composer.addPass(outputPass);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = palette.isDark ? 0.38 : 0.56;

    const mainLight = new THREE.DirectionalLight(palette.keyLight, palette.isDark ? 1.55 : 1.75);
    mainLight.position.set(-8, 14, 4);
    const fillLight = new THREE.DirectionalLight(palette.fillLight, palette.isDark ? 0.65 : 0.34);
    fillLight.position.set(10, 6, -6);
    const hemi = new THREE.HemisphereLight(palette.keyLight, palette.bgHex, palette.isDark ? 0.36 : 0.52);
    scene.add(mainLight, fillLight, hemi);

    const arrayGroup = new THREE.Group();
    scene.add(arrayGroup);

    // 3D Coordinate Axis Rail directly beneath the cassettes
    const axisGroup = new THREE.Group();
    const axisY = -2.05;
    const axisZ = 0.65;
    const totalLanesForAxis = Math.max(6, courses.length);
    const axisColor = palette.isDark ? 0x64748b : 0x57534e;
    const axisPoints: THREE.Vector3[] = [
      new THREE.Vector3(-2.6, axisY, axisZ),
      new THREE.Vector3(totalLanesForAxis * COLUMN_SPACING + 2.6, axisY, axisZ),
    ];
    for (let l = 0; l < totalLanesForAxis; l++) {
      const cx = l * COLUMN_SPACING;
      axisPoints.push(new THREE.Vector3(cx, axisY, axisZ), new THREE.Vector3(cx, axisY + 0.24, axisZ));
      for (let sub = 1; sub <= 3; sub++) {
        const sx = cx + (sub * COLUMN_SPACING) / 4;
        axisPoints.push(new THREE.Vector3(sx, axisY, axisZ), new THREE.Vector3(sx, axisY + 0.1, axisZ));
      }
    }
    const axisGeo = new THREE.BufferGeometry().setFromPoints(axisPoints);
    const axisMat = new THREE.LineBasicMaterial({ color: axisColor, transparent: true, opacity: 0.55 });
    axisGroup.add(new THREE.LineSegments(axisGeo, axisMat));

    const axisCursor = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.06, 0.08),
      new THREE.MeshBasicMaterial({ color: palette.accentHex })
    );
    axisCursor.position.set(0, axisY + 0.02, axisZ);
    axisGroup.add(axisCursor);
    scene.add(axisGroup);

    type SlotItem = {
      mesh: THREE.Object3D;
      lane: number;
      row: number;
      isReal: boolean;
      hasNotes: boolean;
      currentY: number;
      frostedMats: THREE.MeshPhysicalMaterial[];
      amberMats: THREE.MeshStandardMaterial[];
      labelMat: THREE.MeshBasicMaterial | null;
    };
    const slots: SlotItem[] = [];
    const createdTextures: THREE.CanvasTexture[] = [];
    const totalLanes = Math.max(6, courses.length);
    const rowsPerLane = Math.max(12, ...courses.map((c) => c.sessions?.length ?? 0));

    const buildSlots = (template: THREE.Object3D) => {
      arrayGroup.clear();
      slots.length = 0;

      // Measure exact GLB front face so cover etching sits flush on the outside surface
      const box = new THREE.Box3().setFromObject(template);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const frontZ = box.max.z + 0.012;
      const labelW = Math.max(3.6, size.x * 0.9);
      const labelH = Math.max(2.4, size.y * 0.86);

      for (let lane = 0; lane < totalLanes; lane++) {
        const course = courses[lane];
        const realCount = course?.sessions?.length ?? 0;
        for (let row = 0; row < rowsPerLane; row++) {
          const isReal = lane < courses.length && row < realCount;
          const sess = isReal ? course.sessions[row] : null;
          const hasNotes = Boolean(sess?.has_notes);
          const clone = template.clone(true);
          clone.position.set(lane * COLUMN_SPACING, 0, -row * ROW_SPACING);
          clone.userData = { lane, row, isReal };

          const frostedMats: THREE.MeshPhysicalMaterial[] = [];
          const amberMats: THREE.MeshStandardMaterial[] = [];

          clone.traverse((obj: any) => {
            if (!obj.isMesh) return;
            obj.userData = { lane, row, isReal };
            if (!obj.material) return;
            const clonedMat = obj.material.clone();
            obj.material = clonedMat;

            const mName = String(clonedMat.name || obj.name || "").toLowerCase();
            if (!isReal) {
              if (clonedMat.color) {
                clonedMat.color.setHex(palette.backShellTint);
              }
              if (mName.includes("amber") || mName.includes("lightguide")) {
                clonedMat.emissive = new THREE.Color(palette.accentHex);
                clonedMat.emissiveIntensity = 0.06;
              }
            } else {
              if (clonedMat.color && !mName.includes("amber") && !mName.includes("lightguide")) {
                clonedMat.color.setHex(palette.shellTint);
              }
              if (mName.includes("frost") || mName.includes("polymer") || mName.includes("glass")) {
                frostedMats.push(clonedMat);
              }
              if (mName.includes("amber") || mName.includes("lightguide")) {
                clonedMat.color = new THREE.Color(palette.accentHex);
                clonedMat.emissive = new THREE.Color(hasNotes ? palette.accentHex : 0x475569);
                clonedMat.emissiveIntensity = hasNotes ? 0.72 : 0.14;
                amberMats.push(clonedMat);
              }
            }
          });

          let labelMat: THREE.MeshBasicMaterial | null = null;
          if (isReal && sess) {
            const sTitle = sess.meta?.primary_title || sess.label || "未命名课次";
            const tex = createEtchedCoverTexture(
              lane,
              row,
              course.course_name,
              sTitle,
              hasNotes,
              palette,
              maxAniso
            );
            createdTextures.push(tex);
            labelMat = new THREE.MeshBasicMaterial({
              map: tex,
              transparent: true,
              opacity: 0.88,
              depthWrite: false,
              polygonOffset: true,
              polygonOffsetFactor: -3,
              polygonOffsetUnits: -3,
            });
            const labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(labelW, labelH), labelMat);
            labelMesh.position.set(center.x, center.y, frontZ);
            labelMesh.renderOrder = 12;
            labelMesh.userData = { lane, row, isReal };
            clone.add(labelMesh);
          }

          arrayGroup.add(clone);
          slots.push({
            mesh: clone,
            lane,
            row,
            isReal,
            hasNotes,
            currentY: 0,
            frostedMats,
            amberMats,
            labelMat,
          });
        }
      }
      setGlbLoaded(true);
      wakeRef.current(2.4);
    };

    const loader = new GLTFLoader();
    loader.load(
      "./assets/archive-assembly.glb",
      (gltf) => buildSlots(gltf.scene),
      undefined,
      () => {
        const fallback = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.BoxGeometry(4.8, 3.4, 0.30),
          new THREE.MeshPhysicalMaterial({
            name: "Frosted_Polymer",
            color: 0xe8e3dc,
            roughness: 0.35,
            transmission: 0.45,
            thickness: 0.4,
          })
        );
        fallback.add(body);
        buildSlots(fallback);
      }
    );

    // Inertial ArchiveDrag (pan across course lanes & session rows by dragging anywhere)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragState: {
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      velLane: number;
      velRow: number;
      moved: boolean;
    } | null = null;
    const dragOffset = { lane: 0, row: 0, velLane: 0, velRow: 0 };

    const onDown = (e: MouseEvent) => {
      wakeUp(2.2);
      dragState = {
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        velLane: 0,
        velRow: 0,
        moved: false,
      };
    };

    const onMove = (e: MouseEvent) => {
      if (!dragState) return;
      wakeUp(2.2);
      const dx = e.clientX - dragState.lastX;
      const dy = e.clientY - dragState.lastY;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 7) {
        dragState.moved = true;
      }
      if (dragState.moved) {
        const dLane = -dx * 0.008;
        const dRow = dy * 0.025;
        dragOffset.lane += dLane;
        dragOffset.row += dRow;
        dragState.velLane = dLane * 24;
        dragState.velRow = dRow * 24;
      }
    };

    const onUp = (e: MouseEvent) => {
      wakeUp(2.2);
      if (dragState && !dragState.moved) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster.intersectObjects(arrayGroup.children, true);
        const hit = hits.find((h) => h.object.userData?.isReal);
        if (hit) {
          setSelectedLane(hit.object.userData.lane);
          setSelectedRow(hit.object.userData.row);
        }
      } else if (dragState && dragState.moved) {
        const nextLane = Math.max(
          0,
          Math.min(courses.length - 1, Math.round(selRef.current.lane + dragOffset.lane))
        );
        const maxR = Math.max(0, (courses[nextLane]?.sessions?.length ?? 1) - 1);
        const nextRow = Math.max(0, Math.min(maxR, Math.round(selRef.current.row + dragOffset.row)));
        setSelectedLane(nextLane);
        setSelectedRow(nextRow);
        dragOffset.lane = 0;
        dragOffset.row = 0;
      }
      dragState = null;
    };

    let hoverTarget: { lane: number; row: number } | null = null;
    const onDomHover = (e: MouseEvent) => {
      if (dragState) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(arrayGroup.children, true);
      const hit = hits.find((h) => h.object.userData?.isReal);
      const next = hit
        ? { lane: hit.object.userData.lane as number, row: hit.object.userData.row as number }
        : null;
      if (next?.lane !== hoverTarget?.lane || next?.row !== hoverTarget?.row) {
        hoverTarget = next;
        wakeUp(1.4);
      }
    };
    const onDomLeave = () => {
      if (hoverTarget) {
        hoverTarget = null;
        wakeUp(1.2);
      }
    };
    const dom = renderer.domElement;
    dom.addEventListener("mousedown", onDown);
    dom.addEventListener("mousemove", onDomHover);
    dom.addEventListener("mouseleave", onDomLeave);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);

    const onResize = () => {
      if (!host) return;
      const w = host.clientWidth || 1080;
      const h = host.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      smaaPass.setSize(Math.round(w * dpr), Math.round(h * dpr));
      wakeUp(0.8);
    };
    window.addEventListener("resize", onResize);

    const camTarget = new THREE.Vector3(2.2, 1.4, -1.5);
    let rafId = 0;
    let isDisposed = false;
    let lastT = performance.now() / 1000;
    let sleepDeadline = lastT + 2.4;

    const tick = () => {
      rafId = 0;
      if (isDisposed || document.hidden) return;
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, Math.max(0.001, now - lastT));
      lastT = now;

      const { lane: sLane, row: sRow, waveAt } = selRef.current;
      const waveAge = now - waveAt;
      let maxDelta = 0;

      for (const item of slots) {
        const isSel = item.lane === sLane && item.row === sRow && item.isReal;
        const isHover =
          !isSel &&
          item.isReal &&
          hoverTarget?.lane === item.lane &&
          hoverTarget?.row === item.row;
        const dist = Math.hypot(item.row - sRow, (item.lane - sLane) * 1.8);
        const ripple = baselineSelectionWave(dist, waveAge);
        const targetY = (isSel ? 1.95 : isHover ? 0.32 : 0) + (isSel ? 0 : ripple * 0.65);
        const diff = Math.abs(targetY - item.currentY);
        if (diff > maxDelta) maxDelta = diff;
        item.currentY += (targetY - item.currentY) * (1 - Math.exp(-dt * 7.5));
        item.mesh.position.y = item.currentY;

        // glassReveal: frosted polymer turns crystal-clear as cassette lifts
        if (item.isReal) {
          const clarity = THREE.MathUtils.clamp(item.currentY / 1.8, 0, 1);
          for (const fm of item.frostedMats) {
            fm.roughness = THREE.MathUtils.lerp(0.42, 0.04, clarity);
          }
          for (const am of item.amberMats) {
            am.emissiveIntensity = (item.hasNotes ? 0.55 : 0.14) + clarity * 0.65;
          }
          if (item.labelMat) {
            item.labelMat.opacity = isSel ? 1.0 : 0.72 + clarity * 0.28;
          }
        }
      }

      const desiredX = (sLane + dragOffset.lane) * COLUMN_SPACING + 2.2;
      const desiredZ = -(sRow + dragOffset.row) * ROW_SPACING;
      const camDelta = Math.abs(desiredX - camTarget.x) + Math.abs(desiredZ - camTarget.z);
      camTarget.x += (desiredX - camTarget.x) * (1 - Math.exp(-dt * 6.5));
      camTarget.z += (desiredZ - camTarget.z) * (1 - Math.exp(-dt * 6.5));
      axisCursor.position.x += ((sLane + dragOffset.lane) * COLUMN_SPACING - axisCursor.position.x) * (1 - Math.exp(-dt * 8));

      const az = THREE.MathUtils.degToRad(34);
      const el = THREE.MathUtils.degToRad(18);
      const distCam = 25.5;
      camera.position.set(
        camTarget.x + distCam * Math.cos(el) * Math.sin(az),
        camTarget.y + distCam * Math.sin(el),
        camTarget.z + distCam * Math.cos(el) * Math.cos(az)
      );
      camera.lookAt(camTarget.x, camTarget.y + 0.85, camTarget.z);
      composer.render();

      const stillAnimating =
        dragState !== null || now < sleepDeadline || maxDelta > 0.0015 || camDelta > 0.0015;
      if (stillAnimating && !isDisposed && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const wakeUp = (durationSec = 2.2) => {
      if (isDisposed || document.hidden) return;
      const until = performance.now() / 1000 + durationSec;
      if (until > sleepDeadline) sleepDeadline = until;
      if (!rafId) {
        lastT = performance.now() / 1000;
        rafId = requestAnimationFrame(tick);
      }
    };
    wakeRef.current = wakeUp;

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        wakeUp(1.2);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    wakeUp(2.4);

    return () => {
      isDisposed = true;
      wakeRef.current = () => {};
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      dom.removeEventListener("mousedown", onDown);
      dom.removeEventListener("mousemove", onDomHover);
      dom.removeEventListener("mouseleave", onDomLeave);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("resize", onResize);
      scene.traverse((obj: any) => {
        if (obj.geometry && typeof obj.geometry.dispose === "function") {
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && typeof m.dispose === "function") {
              m.dispose();
            }
          }
        }
      });
      axisGeo.dispose();
      axisMat.dispose();
      createdTextures.forEach((t) => t.dispose());
      envTex.dispose();
      pmrem.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      if (dom.parentNode === host) {
        host.removeChild(dom);
      }
    };
  }, [coursesSignature, themeId]);

  const activeCourse = courses[selectedLane] ?? courses[0];
  const sessions: any[] = activeCourse?.sessions ?? [];
  const activeSession = sessions[selectedRow] ?? sessions[0];
  if (!activeCourse) return null;

  const primaryTitle = activeSession?.meta?.primary_title || activeSession?.label || "暂无课次";
  const timeSlot = activeSession?.meta?.time_slot || activeSession?.label || "";

  const handleWheel = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 12) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nearBottomAxis = e.clientY - rect.top > rect.height * 0.68;
    if (e.shiftKey || nearBottomAxis) {
      setSelectedLane((l) =>
        e.deltaY > 0 ? Math.min(courses.length - 1, l + 1) : Math.max(0, l - 1)
      );
      setSelectedRow(0);
    } else {
      setSelectedRow((r) =>
        e.deltaY > 0 ? Math.max(0, r - 1) : Math.min(Math.max(0, sessions.length - 1), r + 1)
      );
    }
  };

  return (
    <div
      onWheel={handleWheel}
      className="relative h-[calc(100vh-195px)] min-h-[540px] w-full overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-surface-soft)]"
    >
      {/* Full-bleed 3D Optical Cassette Array */}
      <div ref={canvasHostRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

      {/* Top Hairline Status & Search Bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between border-b border-[var(--rl-line)] bg-[var(--rl-bg)]/70 px-5 py-2.5 backdrop-blur-md">
        <div className="pointer-events-auto flex items-center gap-4">
          <TechTooltip termKey="cassette_cabinet">
            <span className="shrink-0 font-mono-tech text-[10px] font-light tracking-[0.2em] text-[var(--rl-accent)]">
              {glbLoaded ? "ARCHIVE // 3D" : "LOADING..."}
            </span>
          </TechTooltip>
          <span className="font-mono-tech text-[10px] text-[var(--rl-muted)]">
            {courses.length} COURSES · {courses.reduce((n, c) => n + (c.sessions?.length ?? 0), 0)} TRACKS
          </span>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-2 border-b border-[var(--rl-line-strong)] pb-0.5">
          <Search className="h-3.5 w-3.5 text-[var(--rl-muted)]" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="定位课程 / 节次..."
            className="w-36 bg-transparent text-xs font-light text-[var(--rl-ink)] outline-none placeholder:text-[var(--rl-muted)]"
          />
        </div>
      </div>

      {/* Right-side Floating Hairline Typography Overlay */}
      <div className="pointer-events-none absolute inset-y-0 right-0 flex w-full max-w-[440px] items-center justify-end bg-gradient-to-l from-[var(--rl-bg)]/95 via-[var(--rl-bg)]/78 to-transparent pr-12 pl-16">
        <AnimatePresence mode="wait">
          <motion.div
            key={`${selectedLane}-${selectedRow}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.24, ease: SERENE_EASE }}
            className="pointer-events-auto w-full space-y-5"
          >
            <div className="flex items-center justify-between font-mono-tech text-[11px] font-light tracking-[0.22em] text-[var(--rl-accent)]">
              <span className="flex items-center gap-1.5">
                <span>ARCHIVE //</span>
                <RhineRollingDigits
                  value={`${String(selectedLane + 1).padStart(2, "0")} · ${String(selectedRow + 1).padStart(2, "0")}`}
                />
              </span>
              <span className="text-[var(--rl-muted)]">{activeCourse.semester}</span>
            </div>

            <div>
              <div className="text-xs font-light tracking-wide text-[var(--rl-muted)]">
                {activeCourse.course_name}
              </div>
              <h3 className="mt-1.5 text-2xl font-light leading-snug tracking-tight text-[var(--rl-ink)]">
                {primaryTitle}
              </h3>
            </div>

            <div className="h-px w-full bg-[var(--rl-line-strong)]/60" />

            <div className="space-y-2 text-xs font-light text-[var(--rl-ink-2)]">
              {timeSlot && timeSlot !== primaryTitle && (
                <div className="font-mono-tech text-[11px] text-[var(--rl-muted)]">
                  TIME · {timeSlot}
                </div>
              )}
              <div className="flex items-center gap-3 font-mono-tech text-[11px]">
                {activeSession?.skipped_empty || activeSession?.meta?.skipped_empty ? (
                  <TechTooltip termKey="session_skip_empty">
                    <span className="border border-[var(--rl-warn-line)] bg-[var(--rl-warn-soft)] px-2 py-0.5 font-bold text-[var(--rl-warn)]">
                      ○ SKIP // 空课已拦截
                    </span>
                  </TechTooltip>
                ) : activeSession?.interrupted || activeSession?.meta?.status === "interrupted" ? (
                  <TechTooltip termKey="session_pause_resume">
                    <span className="border border-[var(--rl-info-line)] bg-[var(--rl-info-soft)] px-2 py-0.5 font-bold text-[var(--rl-info)]">
                      ◐ PAUSE // 断点可续跑
                    </span>
                  </TechTooltip>
                ) : (
                  <span className={activeSession?.has_notes ? "text-[var(--rl-accent)]" : "text-[var(--rl-muted)]"}>
                    {activeSession?.has_notes ? "● 已归档笔记" : "○ 待解析"}
                  </span>
                )}
                {activeSession?.has_media && (
                  <span className="text-[var(--rl-muted)]">· 含本地录播视频</span>
                )}
              </div>
            </div>

            {activeSession && (
              <div className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center gap-5">
                  <button
                    onClick={() => onOpenSession(activeSession.path)}
                    className="group relative pb-1 text-sm font-normal tracking-wide text-[var(--rl-ink)] transition-colors hover:text-[var(--rl-accent)]"
                  >
                    <span>进入工作台 →</span>
                    <span className="absolute bottom-0 left-0 h-px w-full bg-[var(--rl-accent)] transition-transform duration-200 group-hover:scale-x-105" />
                  </button>

                  <button
                    onClick={() => {
                      const isEmptySkipped = Boolean(
                        activeSession.skipped_empty || activeSession.meta?.skipped_empty
                      );
                      const isInterrupted = Boolean(
                        activeSession.interrupted || activeSession.meta?.status === "interrupted"
                      );
                      onResumeSession(
                        activeSession.path,
                        primaryTitle,
                        isEmptySkipped || !isInterrupted
                          ? { forceRun: true, mode: "full" }
                          : { mode: "full" }
                      );
                    }}
                    className={`text-xs font-light hover:underline ${
                      activeSession.skipped_empty || activeSession.meta?.skipped_empty
                        ? "font-medium text-[var(--rl-warn)]"
                        : "text-[var(--rl-accent)]"
                    }`}
                  >
                    {activeSession.skipped_empty || activeSession.meta?.skipped_empty
                      ? "强制解析"
                      : activeSession.interrupted || activeSession.meta?.status === "interrupted"
                        ? "继续处理"
                        : "重跑流程"}
                  </button>

                  <button
                    onClick={() => {
                      setMovingSessionDir(
                        movingSessionDir === activeSession.path ? null : activeSession.path
                      );
                      setMoveTargetCourse(activeCourse.course_name);
                    }}
                    className="text-xs font-light text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
                  >
                    归类
                  </button>

                  <button
                    onClick={() => onDeleteSession(activeSession.path, primaryTitle)}
                    className={`text-xs font-light transition-colors ${
                      confirmDeleteKey === `session:${activeSession.path}`
                        ? "font-normal text-[var(--rl-danger)]"
                        : "text-[var(--rl-muted)] hover:text-[var(--rl-danger)]"
                    }`}
                  >
                    {confirmDeleteKey === `session:${activeSession.path}` ? "确认删除?" : "删除此讲"}
                  </button>
                </div>

                {movingSessionDir === activeSession.path && (
                  <div className="flex items-center gap-2 border-b border-[var(--rl-line-strong)] pb-1.5">
                    <input
                      list="cabinet-move-options"
                      value={moveTargetCourse}
                      onChange={(e) => setMoveTargetCourse(e.target.value)}
                      placeholder="目标课程名称..."
                      className="min-w-0 flex-1 bg-transparent text-xs font-light text-[var(--rl-ink)] outline-none"
                    />
                    <datalist id="cabinet-move-options">
                      {courses.map((cc: any) => (
                        <option key={cc.course_name} value={cc.course_name} />
                      ))}
                    </datalist>
                    <button
                      onClick={() => onMoveSession(activeSession.path)}
                      className="font-mono-tech text-[11px] font-normal text-[var(--rl-accent)] hover:underline"
                    >
                      确认转移
                    </button>
                  </div>
                )}

                <div className="pt-3">
                  <button
                    onClick={() => onDeleteCourse(activeCourse.path, activeCourse.course_name)}
                    className={`font-mono-tech text-[11px] font-light tracking-wider transition-colors ${
                      confirmDeleteKey === `course:${activeCourse.path}`
                        ? "text-[var(--rl-danger)]"
                        : "text-[var(--rl-muted)] opacity-60 hover:text-[var(--rl-danger)] hover:opacity-100"
                    }`}
                  >
                    {confirmDeleteKey === `course:${activeCourse.path}`
                      ? "CONFIRM // 确认删除整门课程?"
                      : "ARCHIVE // 删除整门课程 ×"}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Far-Right Vertical Session Track Ruler */}
      <div className="absolute inset-y-16 right-4 z-10 flex flex-col items-end justify-center gap-1.5">
        {sessions.map((_s: any, idx: number) => (
          <button
            key={idx}
            onMouseEnter={() => setSelectedRow(idx)}
            onClick={() => setSelectedRow(idx)}
            className="group flex items-center gap-1.5 py-0.5"
          >
            <span
              className={`font-mono-tech text-[9px] transition-opacity ${
                idx === selectedRow
                  ? "text-[var(--rl-accent)] opacity-100"
                  : "text-[var(--rl-muted)] opacity-0 group-hover:opacity-100"
              }`}
            >
              {String(idx + 1).padStart(2, "0")}
            </span>
            <span
              className={`block h-px transition-all duration-200 ${
                idx === selectedRow
                  ? "w-5 bg-[var(--rl-accent)]"
                  : "w-2.5 bg-[var(--rl-line-strong)] group-hover:w-4 group-hover:bg-[var(--rl-ink)]"
              }`}
            />
          </button>
        ))}
      </div>

      {/* Bottom Coordinate Axis Ruler (Scrolling wheel here switches course lanes horizontally!) */}
      <div
        onWheel={(e) => {
          e.stopPropagation();
          if (Math.abs(e.deltaY) < 8) return;
          setSelectedLane((l) =>
            e.deltaY > 0 ? Math.min(courses.length - 1, l + 1) : Math.max(0, l - 1)
          );
          setSelectedRow(0);
        }}
        className="absolute inset-x-0 bottom-0 z-10 flex items-center justify-between border-t border-[var(--rl-line)] bg-[var(--rl-bg)]/80 px-5 py-2 backdrop-blur-md"
      >
        <div className="flex items-center gap-3 overflow-x-auto pr-4">
          <span className="shrink-0 font-mono-tech text-[9px] tracking-[0.2em] text-[var(--rl-accent)]">
            AXIS // X-LANE
          </span>
          <div className="flex items-center">
            {courses.map((c, idx) => (
              <button
                key={c.path ?? idx}
                onClick={() => {
                  setSelectedLane(idx);
                  setSelectedRow(0);
                }}
                className="group flex items-center gap-1.5 px-2.5 py-0.5 text-left"
              >
                <span
                  className={`block h-2.5 w-px transition-all ${
                    idx === selectedLane
                      ? "h-3.5 w-0.5 bg-[var(--rl-accent)]"
                      : "bg-[var(--rl-line-strong)] group-hover:bg-[var(--rl-ink)]"
                  }`}
                />
                <span
                  className={`font-mono-tech text-[10px] transition-colors ${
                    idx === selectedLane
                      ? "font-semibold text-[var(--rl-accent)]"
                      : "text-[var(--rl-muted)] group-hover:text-[var(--rl-ink)]"
                  }`}
                >
                  {String(idx + 1).padStart(2, "0")} {c.course_name.slice(0, 8)}
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="pointer-events-none shrink-0 font-mono-tech text-[10px] font-light tracking-wider text-[var(--rl-muted)]">
          轴上滚轮切课程 · 卡匣滚轮切节次
        </div>
      </div>
    </div>
  );
};
