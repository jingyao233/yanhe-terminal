import type { Transition } from "framer-motion";
import type { ThemeMode } from "../themeRegistry";

export interface ThemePageMotion {
  initial: Record<string, number>;
  animate: Record<string, number>;
  exit: Record<string, number>;
  transition: Transition;
  exitTransition: Transition;
}

const SERENE_EASE = [0.22, 1, 0.36, 1] as const;
const SHARP_EASE = [0.2, 0, 0, 1] as const;

const INSTANT_MOTION: ThemePageMotion = {
  initial: { opacity: 1 },
  animate: { opacity: 1 },
  exit: { opacity: 1 },
  transition: { duration: 0 },
  exitTransition: { duration: 0 },
};

/**
 * Per-theme physical page transition presets so switching tabs feels
 * authentic to each material system instead of a single generic fade.
 */
export function getThemePageTransition(
  theme: ThemeMode,
  motionDecor: boolean
): ThemePageMotion {
  if (!motionDecor) return INSTANT_MOTION;

  switch (theme) {
    case "eink":
      // Crisp e-ink screen refresh: no spatial drift, minimal duration
      return {
        initial: { opacity: 0.25 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.06, ease: "linear" },
        exitTransition: { duration: 0.04, ease: "linear" },
      };

    case "swiss-grid":
      // Horizontal railway track slide with decisive stop
      return {
        initial: { opacity: 0, x: 10 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: -6 },
        transition: { duration: 0.14, ease: SHARP_EASE },
        exitTransition: { duration: 0.09, ease: SHARP_EASE },
      };

    case "amber-crt":
      // Phosphor signal lock-in on vertical axis
      return {
        initial: { opacity: 0, scaleY: 0.985 },
        animate: { opacity: 1, scaleY: 1 },
        exit: { opacity: 0, scaleY: 0.992 },
        transition: { duration: 0.14, ease: SHARP_EASE },
        exitTransition: { duration: 0.08, ease: SHARP_EASE },
      };

    case "crystal":
      // Optical slide unfog / focus-in
      return {
        initial: { opacity: 0, scale: 0.994 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 1.003 },
        transition: { duration: 0.19, ease: SERENE_EASE },
        exitTransition: { duration: 0.1, ease: SERENE_EASE },
      };

    case "dark-blue":
      // Observatory glass focus-in
      return {
        initial: { opacity: 0, scale: 0.992 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 1.004 },
        transition: { duration: 0.2, ease: SERENE_EASE },
        exitTransition: { duration: 0.1, ease: SERENE_EASE },
      };

    case "bio-moss":
      // Gentle organic settle
      return {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -4 },
        transition: { duration: 0.24, ease: SERENE_EASE },
        exitTransition: { duration: 0.12, ease: SERENE_EASE },
      };

    case "darkroom":
      // Warm safelight exposure fade
      return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.21, ease: SERENE_EASE },
        exitTransition: { duration: 0.11, ease: SERENE_EASE },
      };

    case "dark-orange":
      // Tactical console lock
      return {
        initial: { opacity: 0, y: 5 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -3 },
        transition: { duration: 0.15, ease: SHARP_EASE },
        exitTransition: { duration: 0.08, ease: SHARP_EASE },
      };

    case "light":
    default:
      // Archival sheet settle
      return {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -4 },
        transition: { duration: 0.18, ease: SERENE_EASE },
        exitTransition: { duration: 0.09, ease: SERENE_EASE },
      };
  }
}
