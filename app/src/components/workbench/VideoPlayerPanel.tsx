import React, { useState } from "react";
import { Camera, Check, Sparkles } from "lucide-react";
import { RhinePanelFrame } from "../RhineDecorations";
import { TechTooltip } from "../TechTooltip";

interface VideoPlayerPanelProps {
  engineUrl: string;
  videoPath: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  transcriptSegments: Array<{ start?: number; start_sec?: number; end?: number; text: string }>;
  setCurrentTime: (t: number) => void;
  onCaptureSlide: () => void;
  onAskFrame?: (imageDataUrl: string, timeSec: number) => void;
  renderHeader: () => React.ReactNode;
}

export const VideoPlayerPanel: React.FC<VideoPlayerPanelProps> = ({
  engineUrl,
  videoPath,
  videoRef,
  transcriptSegments,
  setCurrentTime,
  onCaptureSlide,
  onAskFrame,
  renderHeader,
}) => {
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [skipSilence, setSkipSilence] = useState(false);

  const changeRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const captureFrameForAi = () => {
    if (!onAskFrame) return;
    const video = videoRef.current;
    const t = video?.currentTime ?? 0;
    let dataUrl = "";
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      try {
        const scale = Math.min(1, 960 / video.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        }
      } catch {
        dataUrl = "";
      }
    }
    onAskFrame(dataUrl, t);
  };

  return (
    <RhinePanelFrame className="flex h-full min-h-0 flex-col p-4">
      {renderHeader()}
      <div className="min-h-0 flex-1 overflow-hidden border border-[var(--rl-line)] bg-[var(--rl-signal)]">
        <video
          ref={videoRef}
          src={`${engineUrl}/api/media/video?path=${encodeURIComponent(videoPath)}`}
          crossOrigin="anonymous"
          controls
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            if (skipSilence && transcriptSegments.length > 0) {
              const segs = transcriptSegments;
              const inSeg = segs.some((s) => {
                const st = Number(s.start ?? s.start_sec ?? 0);
                const en = Number(s.end ?? st + 4);
                return t >= st - 0.5 && t <= en + 0.5;
              });
              if (!inSeg) {
                const nextSeg = segs.find((s) => Number(s.start ?? s.start_sec ?? 0) > t + 3.5);
                if (nextSeg) {
                  e.currentTarget.currentTime = Number(nextSeg.start ?? nextSeg.start_sec ?? t);
                }
              }
            }
          }}
          className="h-full w-full object-contain"
        />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {[1.0, 1.25, 1.5, 2.0, 2.5].map((r) => (
            <button
              key={r}
              onClick={() => changeRate(r)}
              className={`px-2 py-0.5 font-mono-tech text-[11px] transition-colors ${
                playbackRate === r
                  ? "bg-[var(--rl-signal)] font-semibold text-[var(--rl-signal-ink)]"
                  : "border border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)] hover:text-[var(--rl-ink)]"
              }`}
            >
              {r}x
            </button>
          ))}
          <TechTooltip termKey="skip_silence">
            <button
              onClick={() => setSkipSilence((v) => !v)}
              className={`ml-1 inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] transition-colors ${
                skipSilence
                  ? "border-[var(--rl-accent)] bg-[var(--rl-accent-soft)] font-semibold text-[var(--rl-accent)]"
                  : "border-[var(--rl-line)] bg-[var(--rl-field)] text-[var(--rl-muted)]"
              }`}
            >
              {skipSilence && <Check className="h-3 w-3 shrink-0" />}
              跳过静音
            </button>
          </TechTooltip>
        </div>
        <div className="flex items-center gap-1.5">
          {onAskFrame && (
            <button
              type="button"
              onClick={captureFrameForAi}
              className="flex items-center gap-1 border border-[var(--rl-line)] bg-[var(--rl-field)] px-2.5 py-1 text-xs font-medium text-[var(--rl-ink)] transition-colors hover:border-[var(--rl-accent)] hover:text-[var(--rl-accent)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--rl-accent)]" /> 截图问 AI
            </button>
          )}
          <TechTooltip compact label="截取当前视频画面并追加到 PPT 列表">
            <button
              onClick={onCaptureSlide}
              className="flex items-center gap-1 border border-[var(--rl-accent)]/60 bg-[var(--rl-accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--rl-accent)] transition-colors hover:bg-[var(--rl-accent)] hover:text-[var(--rl-signal-ink)]"
            >
              <Camera className="h-3.5 w-3.5" /> 补截当前帧
            </button>
          </TechTooltip>
        </div>
      </div>
    </RhinePanelFrame>
  );
};
