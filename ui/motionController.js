import { renderCardBackHtml, renderCardHtml } from "./cardRenderer.js";
import { renderChipStackHtml } from "./chipRenderer.js";
import {
  DEFAULT_SPEED_MULTIPLIER,
  MOTION_TIMINGS,
  scaleTiming,
} from "./motionConfig.js";

function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getCenterRect(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return r;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function restartClass(el, className, durationMs) {
  if (!el) return;
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  setTimeout(() => {
    el.classList.remove(className);
  }, durationMs + 40);
}

function runWebAnimation(node, keyframes, options) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const total = (options.duration || 0) + (options.delay || 0);
    const safety = setTimeout(finish, total + 100);
    try {
      const anim = node.animate(keyframes, options);
      anim.onfinish = () => {
        clearTimeout(safety);
        finish();
      };
      anim.oncancel = () => {
        clearTimeout(safety);
        finish();
      };
    } catch {
      clearTimeout(safety);
      finish();
    }
  });
}

export function createMotionController(refs, options = {}) {
  const onLockChange = options.onLockChange || (() => {});
  const queue = [];
  let running = false;
  let activeEpoch = 0;
  let speedMultiplier = options.initialSpeedMultiplier ?? DEFAULT_SPEED_MULTIPLIER;
  let motionOff = speedMultiplier === 0;
  let calloutHideTimer = null;
  let calloutClearTimer = null;

  function isMotionDisabled() {
    return motionOff || prefersReducedMotion();
  }

  function setSpeedMultiplier(mult) {
    if (mult === 0) {
      speedMultiplier = 0;
      motionOff = true;
      return;
    }
    if (Number.isFinite(mult) && mult > 0) {
      speedMultiplier = mult;
      motionOff = false;
    }
  }

  function getSpeedMultiplier() {
    return speedMultiplier;
  }

  function t(baseMs) {
    return scaleTiming(baseMs, speedMultiplier);
  }

  function clearCalloutTimers() {
    if (calloutHideTimer !== null) {
      clearTimeout(calloutHideTimer);
      calloutHideTimer = null;
    }
    if (calloutClearTimer !== null) {
      clearTimeout(calloutClearTimer);
      calloutClearTimer = null;
    }
  }

  function escapeCalloutText(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showCallout({ variant = "default", badge = "", icon = "", title = "", subtitle = "" }) {
    const slot = refs.calloutSlot;
    if (!slot || (!title && !icon)) return;
    clearCalloutTimers();

    const reduced = isMotionDisabled();
    const holdMs = reduced
      ? 420
      : Math.max(450, t(MOTION_TIMINGS.CALLOUT_HOLD_MS));
    const fadeMs = reduced ? 160 : MOTION_TIMINGS.CALLOUT_FADE_MS;

    slot.innerHTML = "";
    void slot.offsetWidth;

    const card = document.createElement("div");
    card.className = `callout-card callout-${variant}${reduced ? " is-reduced-motion" : ""}`;
    card.innerHTML = `
      ${badge ? `<span class="callout-badge">${escapeCalloutText(badge)}</span>` : ""}
      <div class="callout-main">
        ${icon ? `<span class="callout-icon" aria-hidden="true">${escapeCalloutText(icon)}</span>` : ""}
        ${title ? `<span class="callout-title">${escapeCalloutText(title)}</span>` : ""}
      </div>
      ${subtitle ? `<div class="callout-sub">${escapeCalloutText(subtitle)}</div>` : ""}
    `;
    slot.appendChild(card);

    calloutHideTimer = setTimeout(() => {
      calloutHideTimer = null;
      card.classList.add("is-fading");
      calloutClearTimer = setTimeout(() => {
        calloutClearTimer = null;
        if (slot.contains(card)) {
          slot.innerHTML = "";
        }
      }, fadeMs + 20);
    }, holdMs);
  }

  function setLocked(locked) {
    if (refs.appShell) {
      refs.appShell.classList.toggle("is-motion-locked", locked);
    }
    onLockChange(locked);
  }

  async function processQueue() {
    if (running) return;
    running = true;
    setLocked(true);

    while (queue.length > 0) {
      const item = queue.shift();
      if (item.epoch !== activeEpoch) continue;
      try {
        await item.task(() => item.epoch !== activeEpoch);
      } catch {
        // Keep queue alive even if an individual animation fails
      }
    }

    running = false;
    setLocked(false);
  }

  function enqueue(task) {
    const epoch = activeEpoch;
    queue.push({ task, epoch });
    processQueue();
  }

  function isLocked() {
    return running || queue.length > 0;
  }

  function clear() {
    activeEpoch += 1;
    queue.length = 0;
    clearCalloutTimers();
    if (refs.calloutSlot) {
      refs.calloutSlot.innerHTML = "";
    }
    setDeckHighlight(false, false);
    if (refs.overlayLayer) {
      refs.overlayLayer.innerHTML = "";
    }
    if (running) {
      running = false;
      setLocked(false);
    }
  }

  function captureCardRects(cardIds) {
    const rects = [];
    if (!refs.playerHandFan || !Array.isArray(cardIds)) return rects;
    for (const id of cardIds) {
      const safeId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
      const btn = refs.playerHandFan.querySelector(`[data-card-id="${safeId}"]`);
      const rect = getCenterRect(btn);
      rects.push(
        rect
          ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          : null
      );
    }
    return rects;
  }

  function getSeatElement(seatId) {
    return document.querySelector(`[data-seat-id="${seatId}"]`);
  }

  function pulseSeatCardBadge(seatId) {
    if (isMotionDisabled()) return;
    const seatEl = getSeatElement(seatId);
    if (!seatEl) return;
    const badge = seatEl.querySelector(".seat-cards-badge");
    if (badge) {
      restartClass(badge, "is-count-pulse", 320);
    }
  }

  function setDeckHighlight(active, isAttack = false) {
    const drawBtn = refs.drawPileBtn;
    if (!drawBtn) return;
    drawBtn.classList.toggle("is-ai-deck-focus", Boolean(active));
    drawBtn.classList.toggle("is-ai-deck-attack", Boolean(active && isAttack));
  }

  function getDrawTargetElement(seatId, viewerSeatId) {
    if (seatId === viewerSeatId && refs.playerHandFan) {
      return refs.playerHandFan;
    }
    return getSeatElement(seatId);
  }

  function randomLandingAngle() {
    return Math.round((Math.random() * 18 - 9) * 10) / 10;
  }

  async function flyCardsToDiscard({
    cards = [],
    seatId,
    sourceRects = [],
    landingAngles = [],
    onEachLaunch,
    onEachLand,
  }) {
    if (!cards.length) return;
    if (isMotionDisabled() || !refs.overlayLayer || !refs.discardPileView) {
      cards.forEach((_, idx) => {
        if (onEachLaunch) onEachLaunch(idx);
        if (onEachLand) onEachLand(idx);
      });
      return;
    }

    const layerRect = getCenterRect(refs.overlayLayer);
    const toRect = getCenterRect(refs.discardPileView);
    const fallbackFrom = getCenterRect(getSeatElement(seatId));
    if (!layerRect || !toRect) {
      cards.forEach((_, idx) => {
        if (onEachLaunch) onEachLaunch(idx);
        if (onEachLand) onEachLand(idx);
      });
      return;
    }

    const endX = toRect.left + toRect.width / 2 - layerRect.left;
    const endY = toRect.top + toRect.height / 2 - layerRect.top;
    const duration = t(MOTION_TIMINGS.CARD_FLY_MS);
    const stagger = cards.length > 1 ? t(MOTION_TIMINGS.COMBO_INTERVAL_MS) : 0;

    const flights = cards.map((card, idx) => {
      const fromRect = sourceRects[idx] || fallbackFrom || toRect;
      const startX = fromRect.left + fromRect.width / 2 - layerRect.left;
      const startY = fromRect.top + fromRect.height / 2 - layerRect.top;
      const dx = endX - startX;
      const dy = endY - startY;
      const liftY = -52;
      const startRot = fromRect === toRect ? 0 : Math.random() * 14 - 7;
      const midRot = startRot + (dx >= 0 ? 14 : -14);
      const endRot = landingAngles[idx] ?? randomLandingAngle();

      const wrap = document.createElement("div");
      wrap.className = "flying-card-wrap";
      wrap.style.left = `${startX - 45}px`;
      wrap.style.top = `${startY - 63}px`;
      wrap.innerHTML = renderCardHtml(card, { size: "normal" });
      refs.overlayLayer.appendChild(wrap);

      const delay = idx * stagger;
      if (delay === 0) {
        if (onEachLaunch) onEachLaunch(idx);
      } else {
        setTimeout(() => {
          if (onEachLaunch) onEachLaunch(idx);
        }, delay);
      }

      return runWebAnimation(
        wrap,
        [
          {
            transform: `translate(0px, 0px) rotate(${startRot}deg) scale(1)`,
            opacity: 0.96,
          },
          {
            transform: `translate(${(dx * 0.56).toFixed(1)}px, ${(dy * 0.56 + liftY).toFixed(1)}px) rotate(${midRot.toFixed(1)}deg) scale(1.14)`,
            opacity: 1,
            offset: 0.48,
          },
          {
            transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${endRot}deg) scale(1)`,
            opacity: 1,
          },
        ],
        {
          duration,
          delay,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          fill: "forwards",
        }
      ).then(() => {
        wrap.remove();
        if (onEachLand) onEachLand(idx);
      });
    });

    await Promise.all(flights);
  }

  async function flyDrawCards({
    count = 1,
    seatId,
    viewerSeatId,
    isAttackDraw = false,
    onEachLaunch,
    onEachLand,
  }) {
    const visualCount = Math.min(Math.max(1, count), isAttackDraw ? 12 : 4);
    if (isMotionDisabled() || !refs.overlayLayer || !refs.drawPileStack) {
      for (let i = 0; i < visualCount; i += 1) {
        if (onEachLaunch) onEachLaunch(i);
        if (onEachLand) onEachLand(i);
      }
      return;
    }

    const layerRect = getCenterRect(refs.overlayLayer);
    const fromRect = getCenterRect(refs.drawPileStack);
    const targetEl = getDrawTargetElement(seatId, viewerSeatId);
    const toRect = getCenterRect(targetEl);
    if (!layerRect || !fromRect || !toRect) {
      for (let i = 0; i < visualCount; i += 1) {
        if (onEachLaunch) onEachLaunch(i);
        if (onEachLand) onEachLand(i);
      }
      return;
    }

    const startX = fromRect.left + fromRect.width / 2 - layerRect.left;
    const startY = fromRect.top + fromRect.height / 2 - layerRect.top;
    const baseEndX = toRect.left + toRect.width / 2 - layerRect.left;
    const baseEndY = toRect.top + toRect.height / 2 - layerRect.top;
    const duration = t(MOTION_TIMINGS.DRAW_FLY_MS);
    const stagger = t(MOTION_TIMINGS.DRAW_STAGGER_MS);

    const flights = [];
    for (let i = 0; i < visualCount; i += 1) {
      const spreadX =
        visualCount > 1
          ? (i - (visualCount - 1) / 2) * (seatId === viewerSeatId ? 18 : 6)
          : 0;
      const dx = baseEndX + spreadX - startX;
      const dy = baseEndY - startY;
      const endRot = Math.round((Math.random() * 16 - 8) * 10) / 10;

      const wrap = document.createElement("div");
      wrap.className = "flying-card-wrap";
      wrap.style.left = `${startX - 45}px`;
      wrap.style.top = `${startY - 63}px`;
      wrap.innerHTML = renderCardBackHtml({ size: "normal" });
      refs.overlayLayer.appendChild(wrap);

      const delay = i * stagger;
      if (delay === 0) {
        if (onEachLaunch) onEachLaunch(i);
      } else {
        setTimeout(() => {
          if (onEachLaunch) onEachLaunch(i);
        }, delay);
      }

      flights.push(
        runWebAnimation(
          wrap,
          [
            {
              transform: "translate(0px, 0px) rotate(0deg) scale(0.94)",
              opacity: 0.96,
            },
            {
              transform: `translate(${(dx * 0.54).toFixed(1)}px, ${(dy * 0.54 - 36).toFixed(1)}px) rotate(${dx >= 0 ? 10 : -10}deg) scale(1.06)`,
              opacity: 1,
              offset: 0.48,
            },
            {
              transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${endRot}deg) scale(${seatId === viewerSeatId ? 1.02 : 0.72})`,
              opacity: 0.88,
            },
          ],
          {
            duration,
            delay,
            easing: "cubic-bezier(0.16, 1, 0.3, 1)",
            fill: "forwards",
          }
        ).then(() => {
          wrap.remove();
          if (isAttackDraw) {
            restartClass(getSeatElement(seatId), "is-hit-recoil", 180);
          }
          if (onEachLand) onEachLand(i);
        })
      );
    }

    await Promise.all(flights);
  }

  async function holdAfterLand(isSpecial = false) {
    if (isMotionDisabled()) return;
    const baseMs = isSpecial
      ? MOTION_TIMINGS.SPECIAL_EFFECT_MS
      : MOTION_TIMINGS.CARD_LAND_HOLD_MS;
    await wait(t(baseMs));
  }

  function triggerFeltRebound() {
    if (isMotionDisabled()) return;
    restartClass(refs.discardPileView, "is-felt-rebound", 200);
  }

  async function triggerImpactEffect({ kind, tier = 1, eventType = "" }) {
    if (isMotionDisabled()) {
      return;
    }
    const totalMs = t(MOTION_TIMINGS.SPECIAL_EFFECT_MS);

    if (kind === "attack") {
      const safeTier = Math.max(1, Math.min(3, tier));
      const hitstopMs = t(45 + safeTier * 20);
      await wait(hitstopMs);
      restartClass(
        refs.casinoTable,
        safeTier >= 2 ? "table-shake-heavy" : "table-shake-light",
        280
      );
      restartClass(refs.tableFelt, "felt-flash-attack", 340);
      if (refs.attackBanner) {
        restartClass(refs.attackBanner, "is-pulsing", 340);
      }
      await wait(Math.max(0, totalMs - hitstopMs));
      return;
    }

    if (kind === "shield") {
      const hitstopMs = t(55);
      await wait(hitstopMs);
      restartClass(refs.casinoTable, "table-shake-light", 220);
      restartClass(refs.tableFelt, "felt-flash-shield", 340);
      if (refs.overlayLayer && refs.discardPileView) {
        const layerRect = getCenterRect(refs.overlayLayer);
        const discardRect = getCenterRect(refs.discardPileView);
        if (layerRect && discardRect) {
          const cx = discardRect.left + discardRect.width / 2 - layerRect.left;
          const cy = discardRect.top + discardRect.height / 2 - layerRect.top;
          const ripple = document.createElement("div");
          ripple.className = "shield-ripple";
          ripple.style.left = `${cx - 48}px`;
          ripple.style.top = `${cy - 48}px`;
          refs.overlayLayer.appendChild(ripple);
          setTimeout(() => ripple.remove(), 420);
        }
      }
      await wait(Math.max(0, totalMs - hitstopMs));
      return;
    }

    // Special turn cards: J, K, Q
    triggerFeltRebound();
    if (eventType === "reverse" && refs.directionBadge) {
      restartClass(refs.directionBadge, "is-direction-pulse", 420);
    } else {
      restartClass(refs.tableFelt, "felt-flash-special", 320);
    }
    await wait(totalMs);
  }

  async function slideChipStack({ fromEl, toEl, amount, duration, delay = 0 }) {
    if (amount <= 0 || isMotionDisabled() || !refs.overlayLayer || !fromEl || !toEl) {
      return;
    }
    const layerRect = getCenterRect(refs.overlayLayer);
    const fromRect = getCenterRect(fromEl);
    const toRect = getCenterRect(toEl);
    if (!layerRect || !fromRect || !toRect) return;

    const startX = fromRect.left + fromRect.width / 2 - layerRect.left;
    const startY = fromRect.top + fromRect.height / 2 - layerRect.top;
    const endX = toRect.left + toRect.width / 2 - layerRect.left;
    const endY = toRect.top + toRect.height / 2 - layerRect.top;
    const dx = endX - startX;
    const dy = endY - startY;
    const actualDuration = duration ?? t(MOTION_TIMINGS.CHIP_SLIDE_MS);

    const stackEl = document.createElement("div");
    stackEl.className = "flying-chip-stack";
    stackEl.style.left = `${startX}px`;
    stackEl.style.top = `${startY}px`;
    stackEl.innerHTML = renderChipStackHtml(amount, {
      size: "small",
      maxPerColumn: 4,
      maxColumns: 3,
    });
    refs.overlayLayer.appendChild(stackEl);

    await runWebAnimation(
      stackEl,
      [
        {
          transform: "translate(-50%, -50%) scale(0.95)",
          opacity: 0.96,
        },
        {
          transform: `translate(calc(-50% + ${(dx * 0.5).toFixed(1)}px), calc(-50% + ${(dy * 0.5 - 14).toFixed(1)}px)) scale(1.08)`,
          opacity: 1,
          offset: 0.55,
        },
        {
          transform: `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px)) scale(0.86)`,
          opacity: 0.08,
        },
      ],
      {
        duration: actualDuration,
        delay: t(delay),
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        fill: "forwards",
      }
    );

    stackEl.remove();
  }

  return {
    enqueue,
    isLocked,
    clear,
    setSpeedMultiplier,
    getSpeedMultiplier,
    captureCardRects,
    getSeatElement,
    pulseSeatCardBadge,
    setDeckHighlight,
    randomLandingAngle,
    flyCardsToDiscard,
    flyDrawCards,
    holdAfterLand,
    triggerFeltRebound,
    triggerImpactEffect,
    slideChipStack,
    showCallout,
  };
}
