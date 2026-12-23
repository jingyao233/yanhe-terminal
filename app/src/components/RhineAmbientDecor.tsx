import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { ThemeMode } from "../themeRegistry";

interface RhineAmbientDecorProps {
  theme: ThemeMode;
  active: boolean;
}

/**
 * Theme-differentiated two-layer ambient background choreography:
 * - Background glow layer (z-0): wide atmospheric light/nebula/caustic washes behind panels
 * - Foreground edge layer (z-20): compact, low-opacity signature motifs tucked along safe
 *   window edges/corners so they stay clearly visible even on dense Workbench/ExamPrep pages
 * - Strictly pointer-events-none, rl-no-print, below dropdowns/modals (z-50+) and cursor (z-9999)
 * - Immediately unmounts when motionDecor or rhine-fx is disabled
 */
export const RhineAmbientDecor: React.FC<RhineAmbientDecorProps> = ({ theme, active }) => {
  if (!active) return null;

  return (
    <>
      {/* Layer 1: Soft background glow washes (behind panels) */}
      <div
        aria-hidden="true"
        className="rl-no-print pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={`bg-${theme}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            {theme === "light" && <div className="rl-amb-sun-beam" />}
            {theme === "dark-blue" && (
              <>
                <div className="rl-amb-nebula rl-amb-nebula-a" />
                <div className="rl-amb-nebula rl-amb-nebula-b" />
              </>
            )}
            {theme === "crystal" && (
              <>
                <div className="rl-amb-caustic rl-amb-caustic-a" />
                <div className="rl-amb-caustic rl-amb-caustic-b" />
              </>
            )}
            {theme === "darkroom" && <div className="rl-amb-safelight" />}
            {theme === "bio-moss" && <div className="rl-amb-moss-tide" />}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Layer 2: Compact edge-docked signature motifs (visible on all dense pages) */}
      <div
        aria-hidden="true"
        className="rl-no-print pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={`fg-${theme}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            {theme === "light" && (
              <div className="rl-amb-caliper-wrap">
                <div className="rl-amb-caliper-h" />
                <div className="rl-amb-caliper-v" />
                <div className="rl-amb-caliper-dot" />
              </div>
            )}

            {theme === "dark-orange" && (
              <>
                <svg viewBox="0 0 220 220" className="rl-amb-radar">
                  <defs>
                    <linearGradient id="rlRadarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="rgba(255, 107, 26, 0.42)" />
                      <stop offset="100%" stopColor="rgba(255, 107, 26, 0)" />
                    </linearGradient>
                  </defs>
                  <circle cx="110" cy="110" r="98" fill="none" stroke="rgba(255,107,26,0.34)" strokeWidth="1.2" strokeDasharray="4 6" />
                  <circle cx="110" cy="110" r="64" fill="none" stroke="rgba(255,107,26,0.24)" strokeWidth="1" />
                  <circle cx="110" cy="110" r="30" fill="none" stroke="rgba(255,107,26,0.2)" strokeWidth="1" />
                  <line x1="12" y1="110" x2="208" y2="110" stroke="rgba(255,107,26,0.18)" strokeWidth="0.9" />
                  <line x1="110" y1="12" x2="110" y2="208" stroke="rgba(255,107,26,0.18)" strokeWidth="0.9" />
                  <g className="rl-amb-radar-arm">
                    <path d="M110 110 L110 12 A98 98 0 0 1 195 61 Z" fill="url(#rlRadarGrad)" />
                    <line x1="110" y1="110" x2="110" y2="12" stroke="rgba(255,107,26,0.72)" strokeWidth="1.4" />
                  </g>
                </svg>
                <div className="rl-amb-beacon" style={{ left: "228px", top: "46px", animationDelay: "0s" }} />
                <div className="rl-amb-beacon" style={{ left: "50%", top: "46px", animationDelay: "1.1s" }} />
                <div className="rl-amb-beacon" style={{ left: "228px", bottom: "10px", animationDelay: "2.1s" }} />
              </>
            )}

            {theme === "dark-blue" && (
              <svg viewBox="0 0 260 220" className="rl-amb-orbit">
                <g transform="translate(130, 110) rotate(-22)">
                  <ellipse cx="0" cy="0" rx="108" ry="42" fill="none" stroke="rgba(56,189,248,0.34)" strokeWidth="1.2" strokeDasharray="5 5" />
                  <g className="rl-amb-sat-a">
                    <circle cx="0" cy="0" r="4" fill="#38bdf8" />
                  </g>
                </g>
                <g transform="translate(130, 110) rotate(32)">
                  <ellipse cx="0" cy="0" rx="84" ry="30" fill="none" stroke="rgba(129,140,248,0.28)" strokeWidth="1" />
                  <g className="rl-amb-sat-b">
                    <circle cx="0" cy="0" r="3.2" fill="#a5b4fc" />
                  </g>
                </g>
                <circle cx="130" cy="110" r="6" fill="none" stroke="rgba(56,189,248,0.55)" strokeWidth="1.3" />
              </svg>
            )}

            {theme === "crystal" && (
              <svg viewBox="0 0 180 180" className="rl-amb-lens">
                <circle cx="90" cy="90" r="76" fill="none" stroke="rgba(37,99,235,0.28)" strokeWidth="1.3" strokeDasharray="24 12" className="rl-amb-lens-cw" />
                <circle cx="90" cy="90" r="54" fill="none" stroke="rgba(59,130,246,0.34)" strokeWidth="1.4" strokeDasharray="10 18" className="rl-amb-lens-ccw" />
                <circle cx="90" cy="90" r="26" fill="none" stroke="rgba(37,99,235,0.22)" strokeWidth="1" />
              </svg>
            )}

            {theme === "eink" && (
              <>
                <svg viewBox="0 0 120 120" className="rl-amb-eink-dial">
                  <circle cx="60" cy="60" r="46" fill="none" stroke="rgba(17,17,17,0.32)" strokeWidth="1.2" />
                  <circle cx="60" cy="60" r="34" fill="none" stroke="rgba(17,17,17,0.22)" strokeWidth="1" strokeDasharray="2 6" />
                  <g className="rl-amb-eink-hand">
                    <line x1="60" y1="60" x2="60" y2="20" stroke="rgba(17,17,17,0.62)" strokeWidth="1.8" />
                    <circle cx="60" cy="60" r="3.4" fill="rgba(17,17,17,0.62)" />
                  </g>
                </svg>
                <div className="rl-amb-eink-dots">
                  <span style={{ animationDelay: "0s" }} />
                  <span style={{ animationDelay: "0.45s" }} />
                  <span style={{ animationDelay: "0.9s" }} />
                  <span style={{ animationDelay: "1.35s" }} />
                </div>
              </>
            )}

            {theme === "amber-crt" && (
              <>
                <div className="rl-amb-crt-beam" />
                <svg viewBox="0 0 800 44" preserveAspectRatio="none" className="rl-amb-crt-wave-wrap">
                  <g className="rl-amb-crt-wave">
                    <path
                      d="M0 22 Q25 6 50 22 T100 22 T150 22 L175 22 L185 6 L195 38 L205 22 L250 22 Q275 8 300 22 T350 22 T400 22 Q425 6 450 22 T500 22 T550 22 L575 22 L585 6 L595 38 L605 22 L650 22 Q675 8 700 22 T750 22 T800 22"
                      fill="none"
                      stroke="rgba(245, 166, 35, 0.45)"
                      strokeWidth="1.8"
                    />
                  </g>
                </svg>
              </>
            )}

            {theme === "swiss-grid" && (
              <>
                <div className="rl-amb-transit-track-h">
                  <span className="rl-amb-transit-dot-h" />
                </div>
                <div className="rl-amb-transit-track-v">
                  <span className="rl-amb-transit-dot-v" />
                </div>
                <div className="rl-amb-signal-blocks">
                  <span style={{ animationDelay: "0s" }} />
                  <span style={{ animationDelay: "1.2s" }} />
                  <span style={{ animationDelay: "2.4s" }} />
                </div>
              </>
            )}

            {theme === "darkroom" && (
              <div className="rl-amb-ripple-wrap">
                <span className="rl-amb-ripple" style={{ animationDelay: "0s" }} />
                <span className="rl-amb-ripple" style={{ animationDelay: "3.25s" }} />
              </div>
            )}

            {theme === "bio-moss" && (
              <>
                {[
                  { left: "1.2%", size: 12, dur: "11s", delay: "0s" },
                  { left: "5.2%", size: 8, dur: "13s", delay: "2.5s" },
                  { left: "14.5%", size: 14, dur: "15s", delay: "5s" },
                  { right: "1.2%", size: 11, dur: "10s", delay: "1.2s" },
                  { right: "2.6%", size: 15, dur: "14s", delay: "3.8s" },
                  { right: "4.8%", size: 9, dur: "12s", delay: "6.4s" },
                ].map((b, i) => (
                  <span
                    key={i}
                    className="rl-amb-bubble"
                    style={{
                      ...(b.left ? { left: b.left } : { right: b.right }),
                      width: b.size,
                      height: b.size,
                      animationDuration: b.dur,
                      animationDelay: b.delay,
                    }}
                  />
                ))}
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
};
