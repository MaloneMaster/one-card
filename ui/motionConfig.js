export const MOTION_TIMINGS = {
  CARD_FLY_MS: 480,
  CARD_LAND_HOLD_MS: 500,
  DRAW_FLY_MS: 420,
  DRAW_STAGGER_MS: 180,
  COMBO_INTERVAL_MS: 600,
  SPECIAL_EFFECT_MS: 750,
  CALLOUT_HOLD_MS: 1100,
  CALLOUT_FADE_MS: 240,
  CHIP_SLIDE_MS: 420,
  AI_THINK_MIN_MS: 1100,
  AI_THINK_MAX_MS: 1600,
  AI_DRAW_THINK_MS: 950,
  AI_DECK_HIGHLIGHT_MS: 320,
  AI_CATCH_DELAY_MS: 1600,
};

export const SPEED_PRESETS = [
  { id: "slow", label: "느림 1.5x", multiplier: 1.5 },
  { id: "normal", label: "보통 1.0x", multiplier: 1.0 },
  { id: "fast", label: "빠름 0.5x", multiplier: 0.5 },
  { id: "off", label: "모션 끄기", multiplier: 0 },
];

export const DEFAULT_SPEED_MULTIPLIER = 1.0;

export function scaleTiming(baseMs, multiplier = DEFAULT_SPEED_MULTIPLIER) {
  if (multiplier === 0) return 0;
  const safeMult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1.0;
  return Math.max(40, Math.round(baseMs * safeMult));
}
