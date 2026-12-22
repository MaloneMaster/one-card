import { PHASES, SUIT_META, DEFAULT_SEAT_PRESETS, formatCardLabel } from "../engine/constants.js";
import { createLocalTransport } from "../transport/localTransport.js";
import { createSocketTransport } from "../transport/socketTransport.js";
import { renderCardBackHtml, renderCardHtml } from "./cardRenderer.js";
import { renderChipLegendHtml, renderChipStackHtml } from "./chipRenderer.js";
import { DEFAULT_SPEED_MULTIPLIER, MOTION_TIMINGS } from "./motionConfig.js";
import { createMotionController } from "./motionController.js";
import {
  playAttackHit,
  playCardSnap,
  playChipClink,
  playFeltLand,
  playOneCardAlert,
  playShieldDing,
  playWinFanfare,
  toggleMute,
} from "./soundFx.js";

const STAKES_PRESETS = {
  small: { startingChips: 500, roundStake: 25 },
  normal: { startingChips: 1000, roundStake: 50 },
  big: { startingChips: 2500, roundStake: 100 },
};

const LEDGER_LABELS = {
  stake: "판돈",
  ante: "판돈",
  penalty: "소멸",
  payout: "팟 획득",
};

const REASON_LABELS = {
  empty_hand: "패 소진 승리",
  hand_limit: "패 한도 초과(파산)",
  forfeit: "기권",
};

let motion = null;
let currentSpeedMultiplier = DEFAULT_SPEED_MULTIPLIER;

const useSocketMode = typeof window !== "undefined" && typeof window.io === "function";

const transport = useSocketMode
  ? createSocketTransport({
      onAiPreDraw: ({ seatId, active, isAttack }) => {
        if (motion) {
          motion.setDeckHighlight(active, isAttack);
        }
      },
      onActionError: (errMsg) => {
        if (errMsg) showToast(errMsg, "alert");
      },
      onRoomChange: () => {
        updateRoomUi();
      },
    })
  : createLocalTransport({
      aiThinkMinMs: MOTION_TIMINGS.AI_THINK_MIN_MS,
      aiThinkMaxMs: MOTION_TIMINGS.AI_THINK_MAX_MS,
      aiDrawThinkMs: MOTION_TIMINGS.AI_DRAW_THINK_MS,
      aiDeckHighlightMs: MOTION_TIMINGS.AI_DECK_HIGHLIGHT_MS,
      aiCatchDelayMs: MOTION_TIMINGS.AI_CATCH_DELAY_MS,
      speedMultiplier: currentSpeedMultiplier,
      onAiPreDraw: ({ seatId, active, isAttack }) => {
        if (motion) {
          motion.setDeckHighlight(active, isAttack);
        }
      },
    });

let draftLobbySeats = DEFAULT_SEAT_PRESETS.map((s) => ({ ...s }));
let draftFillEmptyWithAI = false;
let activeDrawerTab = "ledger";
let comboMode = false;
let selectedComboIds = [];
let touchFocusedCardId = null;
let handExpanded = false;
let handScrollOffset = 0;
let handMaxScroll = 0;
let handScrollStartOffset = 0;
let handDraggingScroll = false;
let touchExpandJustOpened = false;
let touchStartX = 0;
let touchStartY = 0;
let touchDidSlide = false;
let suppressClickUntil = 0;
let lastPointerType = "mouse";
let lastTurnKey = "";
let pendingHumanCardRects = null;
let deferSummaryModal = false;
let deferSuitModal = false;
let stagedTurnSeatId = null;
let seatCountOverrides = {};
let lastRenderedSeatCounts = {};
let seatLastActions = {};
const visualDiscard = {
  topCard: null,
  topAngle: 0,
  prevCard: null,
  prevAngle: 0,
};

const el = {
  appShell: document.getElementById("app"),
  casinoTable: document.querySelector(".casino-table"),
  tableFelt: document.querySelector(".table-felt"),
  hudRoundBadge: document.getElementById("hudRoundBadge"),
  hudStakesBadge: document.getElementById("hudStakesBadge"),
  hudRoomBadge: document.getElementById("hudRoomBadge"),
  chipLegendBar: document.getElementById("chipLegendBar"),
  btnOpenRules: document.getElementById("btnOpenRules"),
  btnOpenLedger: document.getElementById("btnOpenLedger"),
  btnToggleMute: document.getElementById("btnToggleMute"),
  btnOpenLobby: document.getElementById("btnOpenLobby"),
  motionOverlayLayer: document.getElementById("motionOverlayLayer"),
  seatSlots: [
    document.getElementById("seatSlot0"),
    document.getElementById("seatSlot1"),
    document.getElementById("seatSlot2"),
    document.getElementById("seatSlot3"),
  ],
  directionRing: document.getElementById("directionRing"),
  attackBanner: document.getElementById("attackBanner"),
  attackBannerValue: document.getElementById("attackBannerValue"),
  drawPileBtn: document.getElementById("drawPileBtn"),
  drawPileStack: document.getElementById("drawPileStack"),
  drawPileActionLabel: document.getElementById("drawPileActionLabel"),
  drawPileCount: document.getElementById("drawPileCount"),
  potZone: document.getElementById("potZone"),
  potChipStack: document.getElementById("potChipStack"),
  potAmountValue: document.getElementById("potAmountValue"),
  discardPileView: document.getElementById("discardPileView"),
  calloutSlot: document.getElementById("calloutSlot"),
  toastSlot: document.getElementById("toastSlot"),
  viewerTurnBadge: document.getElementById("viewerTurnBadge"),
  viewerCardCount: document.getElementById("viewerCardCount"),
  playerHandFan: document.getElementById("playerHandFan"),
  btnComboMode: document.getElementById("btnComboMode"),
  btnComboSubmit: document.getElementById("btnComboSubmit"),
  btnOneCard: document.getElementById("btnOneCard"),
  btnDrawAction: document.getElementById("btnDrawAction"),
  btnForfeit: document.getElementById("btnForfeit"),
  lobbyModal: document.getElementById("lobbyModal"),
  btnCloseLobby: document.getElementById("btnCloseLobby"),
  inputPlayerName: document.getElementById("inputPlayerName"),
  btnCreateRoom: document.getElementById("btnCreateRoom"),
  inputRoomCode: document.getElementById("inputRoomCode"),
  btnJoinRoom: document.getElementById("btnJoinRoom"),
  lobbyRoomStatus: document.getElementById("lobbyRoomStatus"),
  chkFillEmptyAI: document.getElementById("chkFillEmptyAI"),
  lobbyActiveCountBadge: document.getElementById("lobbyActiveCountBadge"),
  lobbySeatGrid: document.getElementById("lobbySeatGrid"),
  inputStartingChips: document.getElementById("inputStartingChips"),
  inputRoundStake: document.getElementById("inputRoundStake"),
  lobbyErrorMsg: document.getElementById("lobbyErrorMsg"),
  btnLobbyStart: document.getElementById("btnLobbyStart"),
  suitModal: document.getElementById("suitModal"),
  summaryModal: document.getElementById("summaryModal"),
  summaryTitle: document.getElementById("summaryTitle"),
  summarySubtitle: document.getElementById("summarySubtitle"),
  summaryPotBanner: document.getElementById("summaryPotBanner"),
  summaryTableWrap: document.getElementById("summaryTableWrap"),
  btnSummaryLobby: document.getElementById("btnSummaryLobby"),
  btnSummaryNextRound: document.getElementById("btnSummaryNextRound"),
  rulesModal: document.getElementById("rulesModal"),
  btnCloseRules: document.getElementById("btnCloseRules"),
  ledgerDrawer: document.getElementById("ledgerDrawer"),
  btnCloseLedger: document.getElementById("btnCloseLedger"),
  ledgerList: document.getElementById("ledgerList"),
  eventsList: document.getElementById("eventsList"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getViewerSeatId(baseView) {
  if (typeof transport.getRoomInfo === "function") {
    const info = transport.getRoomInfo();
    if (info.roomCode) {
      return info.seatId;
    }
  }
  const activeHumans = baseView.activeSeats.filter(
    (id) => baseView.seats[id].effectiveController === "human"
  );
  if (activeHumans.length === 0) {
    const anyHuman = baseView.seats.find((s) => s.effectiveController === "human");
    return anyHuman ? anyHuman.id : (baseView.activeSeats[0] ?? 0);
  }
  if (
    baseView.phase === PHASES.AWAITING_SUIT &&
    activeHumans.includes(baseView.pendingSuitSeatId)
  ) {
    return baseView.pendingSuitSeatId;
  }
  if (
    baseView.phase === PHASES.PLAYING &&
    activeHumans.includes(baseView.currentSeatId)
  ) {
    return baseView.currentSeatId;
  }
  return activeHumans[0];
}

let toastHideTimer = null;
let toastClearTimer = null;

function showToast(text, kind = "normal") {
  if (!el.toastSlot || !text) return;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  if (toastClearTimer) {
    clearTimeout(toastClearTimer);
    toastClearTimer = null;
  }
  el.toastSlot.innerHTML = "";
  const box = document.createElement("div");
  box.className = `table-toast-box${kind === "alert" ? " is-alert" : ""}`;
  box.textContent = text;
  el.toastSlot.appendChild(box);
  requestAnimationFrame(() => {
    box.classList.add("is-visible");
  });
  toastHideTimer = setTimeout(() => {
    box.classList.remove("is-visible");
    box.classList.add("is-leaving");
    toastClearTimer = setTimeout(() => {
      if (el.toastSlot && el.toastSlot.firstChild === box) {
        el.toastSlot.innerHTML = "";
      }
      toastClearTimer = null;
    }, 200);
    toastHideTimer = null;
  }, 1800);
}

function formatNetProfitHtml(netProfit) {
  const val = Number(netProfit) || 0;
  if (val > 0) return `<span class="profit-pos">+${val.toLocaleString()}</span>`;
  if (val < 0) return `<span class="profit-neg">${val.toLocaleString()}</span>`;
  return `<span class="profit-zero">0</span>`;
}

function renderMiniCardFanHtml(count) {
  const safeCount = Math.max(0, Math.floor(count || 0));
  if (safeCount === 0) {
    return `<span class="seat-fan-empty">—</span>`;
  }
  const visible = Math.min(safeCount, 8);
  const overlap = visible <= 4 ? -6 : visible <= 6 ? -9 : -11;
  return Array.from({ length: visible })
    .map(
      () =>
        `<span class="seat-fan-back" style="--fan-overlap:${overlap}px;" aria-hidden="true">◆</span>`
    )
    .join("");
}

function renderSpectatorHandHtml(hand) {
  return hand
    .map((card) => {
      if (card.rank === "JOKER_BW") {
        return `<span class="spec-card is-joker-bw" title="흑 조커">🃏흑</span>`;
      }
      if (card.rank === "JOKER_COLOR") {
        return `<span class="spec-card is-joker-color" title="색 조커">🃏색</span>`;
      }
      const meta = SUIT_META[card.suit];
      const cls = meta?.color === "red" ? "is-red" : "is-black";
      return `<span class="spec-card ${cls}">${meta ? meta.symbol : ""}${card.rank}</span>`;
    })
    .join("");
}

function renderSeat(seat, view) {
  const anchorSeatId =
    typeof view.viewerSeatId === "number" && view.viewerSeatId >= 0 && view.viewerSeatId < 4
      ? view.viewerSeatId
      : 0;
  const visualSlotIndex = (seat.id - anchorSeatId + 4) % 4;
  const slot = el.seatSlots[visualSlotIndex];
  if (!slot) return;

  if (seat.effectiveController === "empty") {
    slot.classList.add("is-empty-slot");
    slot.innerHTML = "";
    return;
  }
  slot.classList.remove("is-empty-slot");

  const activeTurnSeatId =
    stagedTurnSeatId !== null
      ? stagedTurnSeatId
      : view.phase === PHASES.PLAYING
      ? view.currentSeatId
      : view.phase === PHASES.AWAITING_SUIT
      ? view.pendingSuitSeatId
      : null;
  const isCurrentTurn = activeTurnSeatId === seat.id;
  const underAttack = isCurrentTurn && view.attackStack > 0 && view.phase === PHASES.PLAYING;
  const classes = ["seat-plate"];
  if (isCurrentTurn) classes.push("is-active-turn");
  if (underAttack) classes.push("is-attack-danger");
  if (seat.busted) classes.push("is-busted");
  if (seat.oneCardVulnerable) classes.push("is-vulnerable");

  const displayCount =
    seatCountOverrides[seat.id] !== undefined
      ? seatCountOverrides[seat.id]
      : seat.cardCount;
  const isOneCard = displayCount === 1;
  const isVulnOne = isOneCard && seat.oneCardVulnerable;
  const isHighCount = displayCount >= 12;

  const isAutoAi = seat.controller === "empty" && seat.effectiveController === "ai";
  const tagClass =
    seat.effectiveController === "human"
      ? "seat-tag-human"
      : isAutoAi
      ? "seat-tag-auto"
      : "seat-tag-ai";
  const tagText =
    seat.effectiveController === "human" ? "HUMAN" : isAutoAi ? "AUTO AI" : "AI";

  let statusPill = "";
  const isGameOver = Boolean(view.lastRoundSummary?.isGameOver);
  if (seat.busted) {
    statusPill = `<span class="seat-status-pill seat-status-busted">${isGameOver ? "파산" : "관전 (파산)"}</span>`;
  } else if (underAttack) {
    statusPill = `<span class="seat-status-pill seat-status-attack">⚔️ +${view.attackStack}</span>`;
  } else if (seat.oneCardVulnerable) {
    statusPill = `<span class="seat-status-pill seat-status-vuln">미선언!</span>`;
  } else if (seat.oneCardCalled || displayCount === 1) {
    statusPill = `<span class="seat-status-pill seat-status-onecard">ONE CARD</span>`;
  } else if (isCurrentTurn) {
    statusPill = `<span class="seat-status-pill seat-status-turn">진행 중</span>`;
  }

  const lastAction = seatLastActions[seat.id] || null;
  let actionText = "대기 중";
  let actionKindClass = "";
  if (seat.busted) {
    actionText = "파산 · 관전 중";
  } else if (isCurrentTurn) {
    if (view.phase === PHASES.AWAITING_SUIT) {
      actionText = "문양 선택 중...";
      actionKindClass = "is-special";
    } else if (underAttack) {
      actionText = "공격 대응 중";
      actionKindClass = "is-attack";
    } else if (seat.oneCardVulnerable) {
      actionText = "원카드 미선언!";
      actionKindClass = "is-attack";
    } else if (seat.oneCardCalled || displayCount === 1) {
      actionText = "ONE CARD!";
      actionKindClass = "is-special";
    } else {
      actionText =
        seat.effectiveController === "human" ? "내 차례 · 생각 중..." : "생각 중...";
      actionKindClass = "is-play";
    }
  } else if (seat.oneCardVulnerable) {
    actionText = "원카드 미선언!";
    actionKindClass = "is-attack";
  } else if (seat.oneCardCalled || displayCount === 1) {
    actionText = "ONE CARD!";
    actionKindClass = "is-special";
  } else if (lastAction) {
    actionText = lastAction.text;
    actionKindClass = `is-${lastAction.kind}`;
  }

  const widgetClasses = ["seat-cards-widget"];
  if (isOneCard) widgetClasses.push("is-one-card");
  if (isVulnOne) widgetClasses.push("is-vuln");
  if (isHighCount) widgetClasses.push("is-high-count");

  const badgeClasses = ["seat-cards-badge"];
  if (isOneCard) badgeClasses.push(isVulnOne ? "is-vuln" : "is-one");
  const badgeText = isOneCard ? "1!" : String(displayCount);
  const subText = isOneCard
    ? `<span class="seat-onecard-sub ${isVulnOne ? "is-vuln" : ""}">${isVulnOne ? "미선언" : "ONE CARD"}</span>`
    : "";

  slot.innerHTML = `
    <div class="${classes.join(" ")}" data-seat-id="${seat.id}">
      <div class="seat-top-row">
        <div class="seat-name-group">
          <span class="seat-name">${escapeHtml(seat.name)}</span>
          <span class="seat-tag ${tagClass}">${tagText}</span>
        </div>
        ${statusPill}
      </div>
      <div class="seat-last-action ${actionKindClass}" title="${escapeHtml(actionText)}">${escapeHtml(actionText)}</div>
      <div class="seat-bottom-row">
        <div class="seat-chips-info">
          <span class="seat-chips-value">${seat.chips.toLocaleString()}</span>
        </div>
        <div class="${widgetClasses.join(" ")}" title="보유 카드 ${displayCount}장">
          ${
            view.isSpectator && Array.isArray(seat.hand) && seat.hand.length > 0
              ? `<div class="seat-spectator-hand">${renderSpectatorHandHtml(seat.hand)}</div>`
              : `<div class="seat-card-fan">${renderMiniCardFanHtml(displayCount)}</div>`
          }
          <div class="seat-cards-meta">
            <span class="${badgeClasses.join(" ")}">${badgeText}</span>
            ${subText}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderDrawAndDiscard(view, isHumanTurn) {
  el.drawPileCount.textContent = String(view.drawPileCount);
  const layerCount = view.drawPileCount === 0 ? 0 : Math.min(3, Math.ceil(view.drawPileCount / 14));
  let stackHtml = "";
  for (let i = 0; i < layerCount; i += 1) {
    stackHtml += `<div style="position:absolute; top:${-i * 2}px; left:${-i * 2}px;">${renderCardBackHtml()}</div>`;
  }
  el.drawPileStack.innerHTML = stackHtml;

  el.drawPileBtn.disabled = !isHumanTurn;
  if (isHumanTurn) {
    el.drawPileActionLabel.classList.remove("is-hidden");
    if (view.attackStack > 0) {
      el.drawPileActionLabel.textContent = `+${view.attackStack}장 받기`;
      el.drawPileActionLabel.classList.add("is-attack-draw");
    } else {
      el.drawPileActionLabel.textContent = "1장 드로우";
      el.drawPileActionLabel.classList.remove("is-attack-draw");
    }
  } else {
    el.drawPileActionLabel.classList.add("is-hidden");
  }

  if (!visualDiscard.topCard && view.topCard) {
    visualDiscard.topCard = view.topCard;
    visualDiscard.topAngle = 0;
  } else if (!view.topCard) {
    visualDiscard.topCard = null;
    visualDiscard.prevCard = null;
  }
  renderDiscardPile();
}

function applyHandScrollPositions() {
  if (!el.playerHandFan) return;
  handScrollOffset = Math.max(-handMaxScroll, Math.min(handMaxScroll, handScrollOffset));
  el.playerHandFan.querySelectorAll(".fan-card-slot").forEach((slot) => {
    const baseX = Number(slot.dataset.baseX) || 0;
    const half = Number(slot.dataset.cardHalf) || 43;
    slot.style.left = `calc(50% + ${(baseX - handScrollOffset).toFixed(1)}px - ${half}px)`;
  });
  const leftBtn = el.playerHandFan.querySelector('[data-hand-slide="-1"]');
  const rightBtn = el.playerHandFan.querySelector('[data-hand-slide="1"]');
  if (leftBtn) leftBtn.disabled = handScrollOffset <= -handMaxScroll + 0.5;
  if (rightBtn) rightBtn.disabled = handScrollOffset >= handMaxScroll - 0.5;
}

function renderPlayerHand(view, viewerSeat, isHumanViewer) {
  const hand = viewerSeat?.hand || [];
  el.viewerCardCount.textContent = `${viewerSeat ? viewerSeat.cardCount : 0}장`;

  if (view.isSpectator) {
    el.viewerTurnBadge.textContent = "관전 모드 · 전체 패 공개";
    el.viewerTurnBadge.className = "viewer-turn-badge";
    el.playerHandFan.classList.remove("expanded");
    el.playerHandFan.innerHTML = `<div class="spectator-hand-notice">파산하여 관전 중입니다 · 남은 플레이어의 패를 모두 볼 수 있습니다</div>`;
    return;
  }

  if (view.phase === PHASES.PLAYING && view.isViewerTurn && isHumanViewer) {
    el.viewerTurnBadge.textContent = `${viewerSeat.name}의 턴`;
    el.viewerTurnBadge.className = "viewer-turn-badge is-my-turn";
  } else if (view.phase === PHASES.AWAITING_SUIT) {
    const pendingSeat = view.seats[view.pendingSuitSeatId];
    el.viewerTurnBadge.textContent = `${pendingSeat?.name || ""} 문양 선택 중`;
    el.viewerTurnBadge.className = "viewer-turn-badge";
  } else if (view.phase === PHASES.PLAYING) {
    const curr = view.seats[view.currentSeatId];
    el.viewerTurnBadge.textContent = `${curr?.name || ""} 차례`;
    el.viewerTurnBadge.className = "viewer-turn-badge";
  } else {
    el.viewerTurnBadge.textContent = view.phase === PHASES.ROUND_OVER ? "라운드 종료" : "대기 중";
    el.viewerTurnBadge.className = "viewer-turn-badge";
  }

  if (hand.length === 0) {
    el.playerHandFan.innerHTML = `<div class="hand-empty-note">${
      view.phase === PHASES.LOBBY ? "라운드를 시작하면 패가 배분됩니다." : "남은 카드 없음"
    }</div>`;
    return;
  }

  const playableSet = new Set(isHumanViewer ? view.playableCardIds : []);
  const selectedSet = new Set(selectedComboIds);
  const firstSelectedCard =
    selectedComboIds.length > 0
      ? hand.find((c) => c.id === selectedComboIds[0]) || null
      : null;
  const canInteract = isHumanViewer && view.isViewerTurn && view.phase === PHASES.PLAYING;
  const isMobile = window.innerWidth <= 768;
  const cardWidth = isMobile ? 74 : 86;
  const cardHalf = cardWidth / 2;
  const expandScale = isMobile ? 1.22 : 1.28;
  const maxStep = isMobile ? 46 : 62;
  const minStep = isMobile ? 28 : 34;
  const containerWidth = el.playerHandFan.clientWidth || window.innerWidth;
  const availableWidth = isMobile
    ? Math.min(containerWidth, window.innerWidth) - 16
    : Math.max(220, containerWidth - 24);
  const maxSpan = Math.max(0, availableWidth / expandScale - cardWidth - 16);
  const rawStep = hand.length > 1 ? maxSpan / (hand.length - 1) : 0;
  const idealStep = hand.length > 1 ? Math.max(minStep, Math.min(maxStep, rawStep)) : 0;
  const totalWidth = idealStep * (hand.length - 1);
  handMaxScroll = Math.max(0, (totalWidth - maxSpan) / 2);
  handScrollOffset = Math.max(-handMaxScroll, Math.min(handMaxScroll, handScrollOffset));
  const mid = (hand.length - 1) / 2;

  el.playerHandFan.classList.toggle("expanded", handExpanded);

  const maxAngle = handMaxScroll > 0 ? 8 : isMobile ? 12 : 18;
  const cardsMarkup = hand
    .map((card, idx) => {
      const x = idx * idealStep - totalWidth / 2;
      const rel = mid === 0 ? 0 : (idx - mid) / Math.max(1, mid);
      const angle = rel * Math.min(maxAngle, hand.length * (isMobile ? 1.4 : 1.9));
      const arcDrop = Math.pow(Math.abs(rel), 2) * (handMaxScroll > 0 ? 6 : isMobile ? 9 : 14);
      const isSelected = selectedSet.has(card.id);
      const isTouchFocused = !comboMode && touchFocusedCardId === card.id;
      const isComboMatch =
        comboMode &&
        firstSelectedCard !== null &&
        (firstSelectedCard.isJoker
          ? card.isJoker
          : !card.isJoker && card.rank === firstSelectedCard.rank);
      const isPlayable = playableSet.has(card.id) || isComboMatch;
      const cardHtml = renderCardHtml(card, {
        size: "hand",
        interactive: true,
        selected: isSelected || isTouchFocused,
        playable: canInteract && isPlayable && !isSelected && !isTouchFocused,
        disabled: canInteract && !isPlayable && !isSelected && !isTouchFocused,
      });
      const slotClasses = ["fan-card-slot"];
      if (isSelected) slotClasses.push("is-selected-slot");
      if (isTouchFocused) slotClasses.push("is-touch-focused");
      const comboOrderIdx = comboMode ? selectedComboIds.indexOf(card.id) : -1;
      const orderBadgeHtml =
        comboOrderIdx !== -1
          ? `<span class="combo-order-badge" aria-label="연타 순서 ${comboOrderIdx + 1}">${comboOrderIdx + 1}</span>`
          : "";
      return `
        <div class="${slotClasses.join(" ")}" data-base-x="${x.toFixed(1)}" data-card-half="${cardHalf}" style="left:calc(50% + ${(x - handScrollOffset).toFixed(1)}px - ${cardHalf}px); --fan-y:${arcDrop.toFixed(1)}px; --fan-rot:${angle.toFixed(1)}deg; z-index:${idx + 1};">
          ${orderBadgeHtml}
          ${cardHtml}
        </div>
      `;
    })
    .join("");

  const slideButtonsMarkup =
    handMaxScroll > 0
      ? `<button type="button" class="hand-slide-btn is-left" data-hand-slide="-1" aria-label="왼쪽으로 슬라이드" ${
          handScrollOffset <= -handMaxScroll + 0.5 ? "disabled" : ""
        }>‹</button>
         <button type="button" class="hand-slide-btn is-right" data-hand-slide="1" aria-label="오른쪽으로 슬라이드" ${
           handScrollOffset >= handMaxScroll - 0.5 ? "disabled" : ""
         }>›</button>`
      : "";

  el.playerHandFan.innerHTML = `${cardsMarkup}${slideButtonsMarkup}`;
}

function renderActionBar(view, viewerSeat, isHumanViewer) {
  const canHumanPlay =
    isHumanViewer &&
    !view.isSpectator &&
    view.phase === PHASES.PLAYING &&
    viewerSeat &&
    !viewerSeat.busted &&
    view.activeSeats.includes(viewerSeat.id) &&
    viewerSeat.effectiveController === "human";

  const canActOnTurn = canHumanPlay && view.isViewerTurn;
  el.btnComboMode.disabled = !canActOnTurn;
  el.btnComboMode.classList.toggle("is-active", comboMode && canActOnTurn);
  el.btnComboMode.textContent = comboMode && canActOnTurn ? "연타 취소" : "연타 선택";

  const showComboSubmit = comboMode && canActOnTurn && selectedComboIds.length > 0;
  const focusedPlayable =
    !comboMode &&
    canActOnTurn &&
    touchFocusedCardId !== null &&
    Array.isArray(view.playableCardIds) &&
    view.playableCardIds.includes(touchFocusedCardId);
  const showSubmit = showComboSubmit || focusedPlayable;
  el.btnComboSubmit.classList.toggle("is-hidden", !showSubmit);
  el.btnComboSubmit.disabled = !showSubmit;
  el.btnComboSubmit.textContent = showComboSubmit
    ? `제출 (${selectedComboIds.length})`
    : "카드 내기";

  // One Card Button (always static visually and clickable while playing; no-op outside valid One Card situations)
  el.btnOneCard.className = "action-btn btn-onecard";
  el.btnOneCard.textContent = "ONE CARD!";
  el.btnOneCard.disabled = !canHumanPlay;

  // Draw Button
  const canDraw = canHumanPlay && view.isViewerTurn;
  el.btnDrawAction.disabled = !canDraw;
  el.btnDrawAction.className = "action-btn btn-draw";
  if (view.attackStack > 0 && canDraw) {
    el.btnDrawAction.textContent = `공격 받기 (+${view.attackStack}장)`;
    el.btnDrawAction.classList.add("is-attack-draw");
  } else {
    el.btnDrawAction.textContent = "드로우 (1장)";
  }

  // Forfeit Button
  const canForfeit =
    isHumanViewer &&
    (view.phase === PHASES.PLAYING || view.phase === PHASES.AWAITING_SUIT);
  el.btnForfeit.disabled = !canForfeit;
}

function renderLedgerAndEvents(view) {
  const activeSeatRows = view.activeSeats
    .map((id) => view.seats[id])
    .filter(Boolean)
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.name)}</td>
        <td>${(s.totalBuyIn ?? s.chips).toLocaleString()}</td>
        <td>${s.chips.toLocaleString()}</td>
        <td>${formatNetProfitHtml(s.netProfit ?? 0)}</td>
      </tr>`
    )
    .join("");

  const summaryHeaderHtml = activeSeatRows
    ? `<div class="ledger-summary-wrap">
        <table class="ledger-summary-table">
          <thead>
            <tr>
              <th>좌석</th>
              <th>누적 투입</th>
              <th>현재 칩</th>
              <th>순손익</th>
            </tr>
          </thead>
          <tbody>${activeSeatRows}</tbody>
        </table>
      </div>`
    : "";

  if (view.ledger.length === 0) {
    el.ledgerList.innerHTML = `${summaryHeaderHtml}<div class="empty-note">기록된 칩 변동이 없습니다.</div>`;
  } else {
    el.ledgerList.innerHTML =
      summaryHeaderHtml +
      view.ledger
        .slice()
        .reverse()
        .map((entry) => {
        const seatName = view.seats[entry.seatId]?.name || `Seat ${entry.seatId + 1}`;
        const counterText =
          typeof entry.counterparty === "number"
            ? view.seats[entry.counterparty]?.name || `Seat ${entry.counterparty + 1}`
            : entry.counterparty === "pot"
            ? "POT"
            : "HOUSE";
        const deltaClass =
          entry.delta > 0
            ? "ledger-delta-pos"
            : entry.delta < 0
            ? "ledger-delta-neg"
            : "ledger-delta-zero";
        const deltaText =
          entry.delta > 0
            ? `+${entry.delta}`
            : entry.delta < 0
            ? `${entry.delta}`
            : `0 (소멸 ${entry.amount})`;
        return `
          <div class="ledger-entry">
            <div class="ledger-entry-top">
              <span>
                <span class="ledger-type ledger-type-${entry.type}">${LEDGER_LABELS[entry.type] || entry.type}</span>
                <strong>${escapeHtml(seatName)}</strong>
                <small style="color:var(--text-muted)">→ ${escapeHtml(counterText)}</small>
              </span>
              <span class="${deltaClass}">${deltaText}</span>
            </div>
            <div style="display:flex;justify-content:space-between;color:var(--text-muted);font-size:11px;">
              <span>R${entry.round}${entry.meta?.reason ? ` · ${escapeHtml(entry.meta.reason)}` : ""}</span>
              <span>잔액 ${entry.balanceAfter.toLocaleString()}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  if (view.eventLog.length === 0) {
    el.eventsList.innerHTML = `<div class="empty-note">아직 게임 로그가 없습니다.</div>`;
  } else {
    el.eventsList.innerHTML = view.eventLog
      .slice()
      .reverse()
      .map((evt) => `<div class="event-log-item">${escapeHtml(evt.message)}</div>`)
      .join("");
  }
}

function isRoomGuest() {
  if (typeof transport.getRoomInfo !== "function") return false;
  const info = transport.getRoomInfo();
  return Boolean(info.roomCode) && !info.isHost;
}

function updateRoomUi() {
  if (!el.hudRoomBadge || typeof transport.getRoomInfo !== "function") return;
  const info = transport.getRoomInfo();
  if (info.roomCode) {
    el.hudRoomBadge.classList.remove("is-hidden");
    el.hudRoomBadge.textContent = `ROOM ${info.roomCode}${info.connected ? "" : " (재연결 중...)"}`;
    if (el.lobbyRoomStatus) {
      const roleLabel = info.isHost ? "방장" : info.seatId === null ? "관전자" : "참가자";
      el.lobbyRoomStatus.classList.remove("is-hidden");
      el.lobbyRoomStatus.textContent = `${info.roomCode} · ${roleLabel} · ${info.members.filter((m) => m.connected).length}명 접속 (초대 복사)`;
    }
    if (el.inputRoomCode && !el.inputRoomCode.value) {
      el.inputRoomCode.value = info.roomCode;
    }
  } else {
    el.hudRoomBadge.classList.add("is-hidden");
    if (el.lobbyRoomStatus) {
      el.lobbyRoomStatus.classList.add("is-hidden");
    }
  }
  const guest = isRoomGuest();
  if (el.chkFillEmptyAI) el.chkFillEmptyAI.disabled = guest;
  if (el.inputStartingChips) el.inputStartingChips.disabled = guest;
  if (el.inputRoundStake) el.inputRoundStake.disabled = guest;
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.disabled = guest;
  });
}

async function copyInviteLink() {
  if (typeof transport.getRoomInfo !== "function") return;
  const info = transport.getRoomInfo();
  if (!info.roomCode) return;
  const inviteUrl = `${window.location.origin}/?room=${info.roomCode}`;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(inviteUrl);
      showToast(`초대 링크 복사됨: ${info.roomCode}`, "normal");
      return;
    }
  } catch {
    // fallback below
  }
  showToast(`방 코드: ${info.roomCode}`, "normal");
}

function renderSummaryModal(view) {
  const shouldShow = view.phase === PHASES.ROUND_OVER && view.lastRoundSummary;
  if (!shouldShow) {
    el.summaryModal.classList.add("is-hidden");
    return;
  }

  const s = view.lastRoundSummary;
  el.summaryModal.classList.remove("is-hidden");
  if (s.isGameOver) {
    el.summaryTitle.textContent =
      s.gameOverReason === "human_busted"
        ? "게임 종료 — 파산!"
        : s.winnerName
        ? `게임 종료 — ${s.winnerName} 최종 우승!`
        : "게임 종료";
  } else {
    el.summaryTitle.textContent = s.winnerName
      ? `라운드 #${s.round} — ${s.winnerName} 승리!`
      : `라운드 #${s.round} 종료`;
  }
  el.summarySubtitle.textContent = REASON_LABELS[s.reason] || s.reason;

  if (s.isSolo) {
    if (s.winnerSeatId !== null) {
      el.summaryPotBanner.innerHTML = `
        <span>솔로 클리어! 팟 회수 <strong>+${s.potAwarded}</strong></span>
        <span>클리어 보너스 <strong>+${s.clearBonus}</strong></span>
      `;
    } else {
      el.summaryPotBanner.innerHTML = `
        <span>솔로 실패 — 판돈 소멸</span>
        <strong style="color:#fca5a5;">-${s.forfeitedPot} (하우스 귀속)</strong>
      `;
    }
  } else {
    el.summaryPotBanner.innerHTML = `
      <span>우승자 팟 독식: <strong>+${s.potAwarded}칩</strong></span>
      <span>판돈: <strong>${view.config.roundStake}칩</strong></span>
    `;
  }

  const stake = view.config.roundStake;
  const rowsHtml = s.seatSnapshots
    .map((snap) => {
      const seat = view.seats[snap.seatId];
      let statusCell;
      if (seat.chips <= 0 || seat.chips < stake) {
        statusCell = `<span class="summary-bust-label">${s.isGameOver ? "파산" : "파산 · 관전"}</span>`;
      } else if (snap.isWinner) {
        statusCell = "🏆 승리";
      } else {
        statusCell = "정상";
      }
      return `
        <tr class="${snap.isWinner ? "summary-row-winner" : ""}">
          <td>${escapeHtml(seat.name)}</td>
          <td>${snap.cardCount}장</td>
          <td>${(seat.totalBuyIn ?? seat.chips).toLocaleString()}</td>
          <td>${seat.chips.toLocaleString()}</td>
          <td>${formatNetProfitHtml(seat.netProfit ?? 0)}</td>
          <td>${statusCell}</td>
        </tr>
      `;
    })
    .join("");

  el.summaryTableWrap.innerHTML = `
    <table class="summary-table">
      <thead>
        <tr>
          <th>좌석</th>
          <th>잔여 패</th>
          <th>누적 투입</th>
          <th>현재 칩</th>
          <th>순손익</th>
          <th>상태</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  const guest = isRoomGuest();
  el.btnSummaryNextRound.disabled = guest;
  if (guest) {
    el.btnSummaryNextRound.textContent = "방장 대기 중...";
    el.btnSummaryNextRound.dataset.mode = "wait";
  } else if (s.isGameOver) {
    el.btnSummaryNextRound.textContent = "새 게임 시작";
    el.btnSummaryNextRound.dataset.mode = "new_game";
  } else {
    el.btnSummaryNextRound.textContent = "다음 라운드";
    el.btnSummaryNextRound.dataset.mode = "next_round";
  }
}

function renderLobbySeats() {
  const effectiveList = draftLobbySeats.map((s) => ({
    ...s,
    effective: s.controller === "empty" && draftFillEmptyWithAI ? "ai" : s.controller,
  }));
  const activeCount = effectiveList.filter((s) => s.effective !== "empty").length;
  const guest = isRoomGuest();

  el.chkFillEmptyAI.checked = draftFillEmptyWithAI;
  el.chkFillEmptyAI.disabled = guest;
  el.lobbyActiveCountBadge.textContent = `활성 좌석 ${activeCount} / 4`;
  el.btnLobbyStart.disabled = guest || activeCount < 1;
  el.btnLobbyStart.textContent = guest ? "방장 시작 대기 중..." : "라운드 시작";

  el.lobbySeatGrid.innerHTML = effectiveList
    .map((seat) => {
      const isFilledAI = seat.controller === "empty" && draftFillEmptyWithAI;
      return `
        <div class="lobby-seat-card ${isFilledAI ? "is-filled-ai" : ""}">
          <div class="lobby-seat-top">
            <span class="lobby-seat-index">SEAT ${seat.id + 1}${isFilledAI ? " · AUTO AI" : ""}</span>
            <input class="lobby-seat-name-input" type="text" maxlength="14" value="${escapeHtml(seat.name)}" data-seat-name="${seat.id}" ${guest ? "disabled" : ""} />
          </div>
          <div class="ctrl-seg-group">
            ${["human", "ai", "empty"]
              .map(
                (ctrl) => `
                <button
                  class="ctrl-seg-btn ${seat.controller === ctrl ? "is-active" : ""}"
                  type="button"
                  data-seat-ctrl="${seat.id}"
                  data-ctrl="${ctrl}"
                  ${guest ? "disabled" : ""}
                >${ctrl === "human" ? "Human" : ctrl === "ai" ? "AI" : "Empty"}</button>`
              )
              .join("")}
          </div>
        </div>
      `;
    })
    .join("");
}

function openLobby() {
  const view = transport.getView(0);
  draftLobbySeats = view.seats.map((s) => ({
    id: s.id,
    name: s.name,
    controller: s.controller,
  }));
  draftFillEmptyWithAI = view.config.fillEmptyWithAI;
  el.inputStartingChips.value = view.config.startingChips;
  el.inputRoundStake.value = view.config.roundStake;
  el.lobbyErrorMsg.classList.add("is-hidden");
  renderLobbySeats();
  deferSummaryModal = false;
  deferSuitModal = false;
  el.lobbyModal.classList.remove("is-hidden");
}

motion = createMotionController(
  {
    appShell: el.appShell,
    casinoTable: el.casinoTable,
    tableFelt: el.tableFelt,
    overlayLayer: el.motionOverlayLayer,
    calloutSlot: el.calloutSlot,
    discardPileView: document.getElementById("discardPileView"),
    drawPileBtn: el.drawPileBtn,
    drawPileStack: document.getElementById("drawPileStack"),
    directionBadge: el.directionRing,
    playerHandFan: document.getElementById("playerHandFan"),
    attackBanner: document.getElementById("attackBanner"),
  },
  {
    initialSpeedMultiplier: currentSpeedMultiplier,
    onLockChange: (locked) => {
      transport.setPlaybackBusy(locked);
    },
  }
);

function updateSeatBadgeInPlace(seatId, count) {
  seatCountOverrides[seatId] = count;
  const seatEl = motion.getSeatElement(seatId);
  if (!seatEl) return;
  const badge = seatEl.querySelector(".seat-cards-badge");
  const widget = seatEl.querySelector(".seat-cards-widget");
  const fan = seatEl.querySelector(".seat-card-fan");
  if (fan) {
    fan.innerHTML = renderMiniCardFanHtml(count);
  }
  if (badge) {
    badge.textContent = count === 1 ? "1!" : String(count);
    badge.classList.toggle("is-one", count === 1);
  }
  if (widget) {
    widget.classList.toggle("is-one-card", count === 1);
    widget.classList.toggle("is-high-count", count >= 12);
    widget.title = `보유 카드 ${count}장`;
  }
  motion.pulseSeatCardBadge(seatId);
}

function renderDiscardPile() {
  const parts = [];
  if (visualDiscard.prevCard) {
    parts.push(
      `<div class="discard-card-layer is-under" style="--land-angle:${visualDiscard.prevAngle}deg;">${renderCardHtml(
        visualDiscard.prevCard,
        { size: "normal" }
      )}</div>`
    );
  }
  if (visualDiscard.topCard) {
    parts.push(
      `<div class="discard-card-layer" style="--land-angle:${visualDiscard.topAngle}deg;">${renderCardHtml(
        visualDiscard.topCard,
        { size: "normal" }
      )}</div>`
    );
  }
  el.discardPileView.innerHTML = parts.join("");
}

function commitVisualDiscardCard(card, angle) {
  if (!card) return;
  visualDiscard.prevCard = visualDiscard.topCard;
  visualDiscard.prevAngle = visualDiscard.topAngle;
  visualDiscard.topCard = card;
  visualDiscard.topAngle = angle;
  renderDiscardPile();
}

function handleFeedback(events) {
  if (!events || events.length === 0) return;
  const viewSnapshot = transport.getView(getViewerSeatId(transport.getView(null)));
  const viewerSeatId = viewSnapshot.viewerSeatId;
  const nextTurnSeat =
    viewSnapshot.phase === PHASES.PLAYING && viewSnapshot.currentSeatId !== null
      ? viewSnapshot.seats[viewSnapshot.currentSeatId]
      : null;
  const nextTurnText = nextTurnSeat ? `${nextTurnSeat.name} 차례` : "";
  const withNextTurn = (base) =>
    nextTurnText ? (base ? `${base} · ${nextTurnText}` : nextTurnText) : base;

  const hasCardPlayEvent = (evt) =>
    evt.type === "play_card" ||
    evt.type === "attack" ||
    evt.type === "shield" ||
    evt.type === "skip" ||
    evt.type === "reverse" ||
    evt.type === "awaiting_suit" ||
    (evt.type === "round_over" && Boolean(evt.cards || evt.card));

  const playEvents = events.filter(hasCardPlayEvent);
  const drawEvents = events.filter(
    (evt) =>
      evt.type === "draw_card" ||
      evt.type === "draw_attack" ||
      evt.type === "one_card_penalty"
  );
  const roundStartEvt = events.find((evt) => evt.type === "round_start");
  const roundOverEvt = events.find((evt) => evt.type === "round_over");
  const awaitingSuitEvt = events.find((evt) => evt.type === "awaiting_suit");
  const selectSuitEvt = events.find((evt) => evt.type === "select_suit");
  const oneCardEvt = events.find(
    (evt) => evt.type === "one_card_called" || evt.type === "one_card_vulnerable"
  );

  // Record per-seat recent action & instant toast feedback
  for (const evt of events) {
    const cardsList = Array.isArray(evt.cards) && evt.cards.length > 0
      ? evt.cards
      : evt.card
      ? [evt.card]
      : [];
    const cardsLabel = cardsList.map(formatCardLabel).join("+");

    if (typeof evt.seatId === "number") {
      if (evt.type === "play_card") {
        seatLastActions[evt.seatId] = {
          text: cardsList.length > 1 ? `${cardsLabel} 연타` : `${cardsLabel} 제출`,
          kind: "normal",
        };
      } else if (evt.type === "attack") {
        seatLastActions[evt.seatId] = {
          text: `${cardsLabel} 공격 (+${evt.attackStack})`,
          kind: "attack",
        };
      } else if (evt.type === "shield") {
        seatLastActions[evt.seatId] = { text: `${cardsLabel} 방어!`, kind: "shield" };
      } else if (evt.type === "skip") {
        seatLastActions[evt.seatId] = { text: `${cardsLabel} ${evt.steps}칸 점프`, kind: "good" };
      } else if (evt.type === "reverse") {
        seatLastActions[evt.seatId] = { text: `${cardsLabel} 리버스`, kind: "good" };
      } else if (evt.type === "awaiting_suit") {
        seatLastActions[evt.seatId] = { text: `${cardsLabel} 문양 선택`, kind: "good" };
      } else if (evt.type === "select_suit" && SUIT_META[evt.suit]) {
        seatLastActions[evt.seatId] = {
          text: `${SUIT_META[evt.suit].symbol} ${SUIT_META[evt.suit].label} 변경`,
          kind: "good",
        };
      } else if (evt.type === "draw_card") {
        seatLastActions[evt.seatId] = { text: `${evt.drawnCount || 1}장 드로우`, kind: "normal" };
      } else if (evt.type === "draw_attack") {
        seatLastActions[evt.seatId] = { text: `공격 피격 +${evt.drawnCount}장`, kind: "alert" };
      } else if (evt.type === "one_card_called") {
        seatLastActions[evt.seatId] = { text: "ONE CARD 선언!", kind: "good" };
      } else if (evt.type === "one_card_penalty") {
        seatLastActions[evt.seatId] = { text: "미선언 +1장", kind: "alert" };
      }
    }

    if (evt.type === "select_suit" && SUIT_META[evt.suit]) {
      const meta = SUIT_META[evt.suit];
      motion.showCallout({
        variant: meta.color === "red" ? "suit-red" : "suit-black",
        icon: meta.symbol,
        title: meta.label,
        subtitle: withNextTurn("문양 변경"),
      });
    } else if (evt.type === "one_card_penalty") {
      motion.showCallout({
        variant: "alert",
        title: "미선언 페널티 +1장",
      });
    }
  }

  if (oneCardEvt) {
    playOneCardAlert();
  }
  if (selectSuitEvt) {
    playCardSnap();
  }

  // Round start: reset visual discard + staged turn + last actions + slide ante chip stacks to pot
  if (roundStartEvt) {
    motion.clear();
    deferSummaryModal = false;
    deferSuitModal = false;
    stagedTurnSeatId = null;
    seatCountOverrides = {};
    seatLastActions = {};
    visualDiscard.prevCard = null;
    visualDiscard.prevAngle = 0;
    visualDiscard.topCard = roundStartEvt.starterCard || viewSnapshot.topCard;
    visualDiscard.topAngle = motion.randomLandingAngle();
    render();
    playChipClink();
    motion.enqueue(async () => {
      await Promise.all(
        viewSnapshot.activeSeats.map((seatId, idx) =>
          motion.slideChipStack({
            fromEl: motion.getSeatElement(seatId),
            toEl: el.potZone,
            amount: viewSnapshot.config.roundStake,
            delay: idx * 45,
          })
        )
      );
      playChipClink();
    });
    return;
  }

  if (awaitingSuitEvt) {
    deferSuitModal = true;
  }
  if (roundOverEvt) {
    deferSummaryModal = true;
  }

  const capturedRects = pendingHumanCardRects;
  pendingHumanCardRects = null;

  const needsQueue =
    playEvents.length > 0 ||
    drawEvents.length > 0 ||
    Boolean(roundOverEvt);

  if (!needsQueue) {
    render();
    return;
  }

  // Stage turn highlight & starting counts so queue finishes before visual turn handoff
  const prevCountsSnapshot = { ...lastRenderedSeatCounts };
  const primaryActorEvt = playEvents[0] || drawEvents[0] || null;
  if (primaryActorEvt && typeof primaryActorEvt.seatId === "number") {
    stagedTurnSeatId = primaryActorEvt.seatId;
  }
  seatCountOverrides = { ...prevCountsSnapshot };

  // Render hand/table counts cleanly while keeping discard pile & deferred modals staged
  render();

  motion.enqueue(async (isCancelled) => {
    const workingCounts = { ...prevCountsSnapshot };

    // 1. Draw / penalty card flights (420ms ease-out, 180ms stagger)
    for (const evt of drawEvents) {
      if (isCancelled()) return;
      const isAttackDraw = evt.type === "draw_attack";
      if (evt.type === "one_card_penalty") {
        playOneCardAlert();
      }
      const seatId = evt.seatId;
      const actualFinal = viewSnapshot.seats[seatId]?.cardCount ?? (workingCounts[seatId] || 0);
      const startCount = workingCounts[seatId] ?? Math.max(0, actualFinal - (evt.drawnCount || 1));
      let runningCount = startCount;

      await motion.flyDrawCards({
        count: evt.drawnCount || 1,
        seatId,
        viewerSeatId,
        isAttackDraw,
        onEachLaunch: () => playCardSnap(),
        onEachLand: () => {
          playFeltLand();
          runningCount = Math.min(actualFinal, runningCount + 1);
          workingCounts[seatId] = runningCount;
          updateSeatBadgeInPlace(seatId, runningCount);
        },
      });

      if (workingCounts[seatId] !== actualFinal) {
        workingCounts[seatId] = actualFinal;
        updateSeatBadgeInPlace(seatId, actualFinal);
      }

      if (isCancelled()) return;
      await motion.holdAfterLand(isAttackDraw);
    }

    // 2. Played card(s) FLIP flight (480ms ease-out, 600ms combo interval)
    for (const evt of playEvents) {
      if (isCancelled()) return;
      const cards =
        Array.isArray(evt.cards) && evt.cards.length > 0
          ? evt.cards
          : evt.card
          ? [evt.card]
          : [];
      const angles = cards.map(() => motion.randomLandingAngle());
      const seatId = evt.seatId;
      let runningCount = workingCounts[seatId] ?? viewSnapshot.seats[seatId]?.cardCount ?? 0;

      await motion.flyCardsToDiscard({
        cards,
        seatId,
        sourceRects: evt === playEvents[0] && capturedRects ? capturedRects : [],
        landingAngles: angles,
        onEachLaunch: () => {
          playCardSnap();
          runningCount = Math.max(0, runningCount - 1);
          workingCounts[seatId] = runningCount;
          updateSeatBadgeInPlace(seatId, runningCount);
        },
        onEachLand: (idx) => {
          playFeltLand();
          commitVisualDiscardCard(cards[idx], angles[idx]);
        },
      });

      if (isCancelled()) return;

      if (evt.type === "attack") {
        const tier = Math.max(1, ...cards.map((c) => c.attackTier || 1));
        const added = evt.addedDamage || evt.card?.attackDamage || 3;
        const isCounter = Boolean(evt.isJokerCounter);
        const attackLabel =
          evt.card?.rank === "JOKER_COLOR"
            ? "색 조커 공격"
            : evt.card?.rank === "JOKER_BW"
            ? "흑 조커 공격"
            : "A 공격";
        motion.showCallout({
          variant: isCounter ? "counter" : "attack",
          badge: isCounter ? "COUNTER!" : evt.prevAttackStack > 0 ? "STACK!" : "",
          icon: evt.card?.isJoker ? "🃏" : "⚔️",
          title: `+${added}`,
          subtitle: withNextTurn(
            evt.attackStack > added ? `누적 +${evt.attackStack}장` : attackLabel
          ),
        });
        playAttackHit(tier);
        await motion.triggerImpactEffect({ kind: "attack", tier, eventType: evt.type });
      } else if (evt.type === "shield") {
        motion.showCallout({
          variant: "defense",
          icon: "🛡️",
          title: "DEFENSE!",
          subtitle: withNextTurn(`+${evt.blockedAmount}장 방어`),
        });
        playShieldDing();
        await motion.triggerImpactEffect({ kind: "shield", eventType: evt.type });
      } else if (evt.type === "reverse") {
        const isCcw = evt.direction === -1;
        motion.showCallout({
          variant: "reverse",
          icon: isCcw ? "↺" : "↻",
          title: "REVERSE",
          subtitle: withNextTurn(isCcw ? "반시계 방향" : "시계 방향"),
        });
        await motion.triggerImpactEffect({ kind: "special", eventType: evt.type });
      } else if (evt.type === "skip") {
        motion.showCallout({
          variant: "skip",
          icon: "⏭",
          title: `SKIP ×${evt.steps || 2}`,
          subtitle: withNextTurn(evt.nextSeatId === evt.seatId ? "턴 유지!" : "턴 건너뛰기"),
        });
        await motion.triggerImpactEffect({ kind: "special", eventType: evt.type });
      } else {
        motion.triggerFeltRebound();
        await motion.holdAfterLand(false);
      }
    }

    if (isCancelled()) return;

    // Reveal Wild 7 Suit Picker right after card lands & hold completes
    if (awaitingSuitEvt) {
      deferSuitModal = false;
    }

    // 3. Round Over: slide center pot stack to winner, then reveal summary modal
    if (roundOverEvt) {
      playWinFanfare();
      const summary = roundOverEvt.summary;
      if (summary && summary.winnerSeatId !== null && summary.potAwarded > 0) {
        const winnerEl = motion.getSeatElement(summary.winnerSeatId);
        playChipClink();
        await motion.slideChipStack({
          fromEl: el.potZone,
          toEl: winnerEl,
          amount: summary.potAwarded,
        });
        playChipClink();
      }
      deferSummaryModal = false;
    }

    // Release turn staging & sync final counts cleanly before unlocking next AI turn
    stagedTurnSeatId = null;
    seatCountOverrides = {};
    render();
  });
}

function render() {
  const baseView = transport.getView(null);
  const viewerSeatId = getViewerSeatId(baseView);
  const view = transport.getView(viewerSeatId);
  const viewerSeat = view.seats[viewerSeatId] || null;
  const isHumanViewer = viewerSeat?.effectiveController === "human";

  const turnKey = `${view.roundNumber}:${view.phase}:${view.currentSeatId}:${view.discardCount}`;
  if (turnKey !== lastTurnKey) {
    lastTurnKey = turnKey;
    comboMode = false;
    selectedComboIds = [];
    touchFocusedCardId = null;
    handExpanded = false;
    touchExpandJustOpened = false;
  }

  el.hudRoundBadge.textContent =
    view.phase === PHASES.LOBBY ? "대기실" : `라운드 #${view.roundNumber}`;
  el.hudStakesBadge.textContent = `판돈 ${view.config.roundStake}`;

  // Table felt orbital direction arrows (CW default, flipped CCW on Reverse Q)
  if (el.directionRing) {
    const isCcw = view.direction === -1;
    el.directionRing.classList.toggle("is-ccw", isCcw);
    el.directionRing.setAttribute("aria-label", isCcw ? "반시계 방향" : "시계 방향");
  }

  // Attack banner
  if (view.attackStack > 0) {
    el.attackBanner.classList.remove("is-hidden");
    el.attackBannerValue.textContent = `+${view.attackStack}장`;
  } else {
    el.attackBanner.classList.add("is-hidden");
  }

  // Pot chips
  el.potChipStack.innerHTML = renderChipStackHtml(view.pot, {
    size: "normal",
    maxPerColumn: 5,
    maxColumns: 5,
    showZero: false,
  });
  el.potAmountValue.textContent = view.pot.toLocaleString();

  // Seats
  for (const seat of view.seats) {
    renderSeat(seat, view);
  }
  if (stagedTurnSeatId === null) {
    const nextCounts = {};
    for (const seat of view.seats) {
      nextCounts[seat.id] = seat.cardCount;
    }
    lastRenderedSeatCounts = nextCounts;
  }

  // Piles & Hand & Actions
  renderDrawAndDiscard(view, isHumanViewer && view.isViewerTurn && view.phase === PHASES.PLAYING);
  renderPlayerHand(view, viewerSeat, isHumanViewer);
  renderActionBar(view, viewerSeat, isHumanViewer);
  renderLedgerAndEvents(view);

  // Wild 7 Suit Picker (only show for human pending seat)
  const pendingSeat =
    view.pendingSuitSeatId !== null ? view.seats[view.pendingSuitSeatId] : null;
  if (
    !deferSuitModal &&
    view.phase === PHASES.AWAITING_SUIT &&
    pendingSeat &&
    pendingSeat.effectiveController === "human"
  ) {
    el.suitModal.classList.remove("is-hidden");
  } else {
    el.suitModal.classList.add("is-hidden");
  }

  // Hide lobby modal during active play
  if (view.phase === PHASES.PLAYING || view.phase === PHASES.AWAITING_SUIT) {
    el.lobbyModal.classList.add("is-hidden");
  }

  if (!deferSummaryModal) {
    renderSummaryModal(view);
  } else {
    el.summaryModal.classList.add("is-hidden");
  }
}

function getCurrentHumanActor() {
  const baseView = transport.getView(null);
  return getViewerSeatId(baseView);
}

function bindEvents() {
  el.chipLegendBar.innerHTML = renderChipLegendHtml();

  function isTouchInteraction() {
    if (lastPointerType === "touch" || lastPointerType === "pen") return true;
    if (typeof window !== "undefined" && window.matchMedia) {
      return window.matchMedia("(hover: none), (pointer: coarse)").matches;
    }
    return false;
  }

  function setHandExpanded(expanded) {
    handExpanded = Boolean(expanded);
    el.playerHandFan.classList.toggle("expanded", handExpanded);
  }

  function highlightCardUnderPoint(clientX, clientY) {
    const hit = document.elementFromPoint(clientX, clientY);
    const btn = hit && hit.closest ? hit.closest("#playerHandFan [data-card-id]") : null;
    if (!btn) return;
    const cardId = btn.getAttribute("data-card-id");
    if (cardId && cardId !== touchFocusedCardId) {
      touchFocusedCardId = cardId;
      el.playerHandFan.querySelectorAll(".fan-card-slot").forEach((slot) => {
        const cardBtn = slot.querySelector("[data-card-id]");
        const match = cardBtn && cardBtn.getAttribute("data-card-id") === cardId;
        slot.classList.toggle("is-touch-focused", Boolean(match));
        if (cardBtn) cardBtn.classList.toggle("is-selected", Boolean(match));
      });
    }
  }

  function collapseHandIfOutside(target) {
    if (!target || !target.closest) return;
    const isProtected = Boolean(
      target.closest("#playerHandFan") ||
      target.closest(".action-bar") ||
      target.closest(".top-hud") ||
      target.closest(".modal-backdrop") ||
      target.closest(".ledger-drawer")
    );
    if ((touchFocusedCardId !== null || handExpanded) && !isProtected) {
      touchFocusedCardId = null;
      touchExpandJustOpened = false;
      touchDidSlide = false;
      setHandExpanded(false);
      render();
    }
  }

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType) {
        lastPointerType = e.pointerType;
      }
      const inHand = Boolean(e.target.closest("#playerHandFan"));
      if (isTouchInteraction() && inHand) {
        if (!handExpanded) {
          setHandExpanded(true);
          touchExpandJustOpened = true;
        }
        return;
      }
      collapseHandIfOutside(e.target);
    },
    true
  );

  document.addEventListener(
    "touchstart",
    (e) => {
      lastPointerType = "touch";
      collapseHandIfOutside(e.target);
    },
    { passive: true, capture: true }
  );

  el.playerHandFan.addEventListener(
    "touchstart",
    (e) => {
      lastPointerType = "touch";
      if (e.touches && e.touches.length > 0) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
      handScrollStartOffset = handScrollOffset;
      handDraggingScroll = false;
      touchDidSlide = false;
      if (!handExpanded) {
        setHandExpanded(true);
        touchExpandJustOpened = true;
      }
    },
    { passive: true }
  );

  el.playerHandFan.addEventListener(
    "touchmove",
    (e) => {
      if (!e.touches || e.touches.length === 0) return;
      lastPointerType = "touch";
      const t = e.touches[0];
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (handMaxScroll > 0 && Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.7) {
        handDraggingScroll = true;
        touchDidSlide = true;
        e.preventDefault();
        handScrollOffset = handScrollStartOffset - dx;
        applyHandScrollPositions();
        return;
      }
      const movedDist = Math.hypot(dx, dy);
      if (movedDist > 10) {
        touchDidSlide = true;
        e.preventDefault();
      }
      if (!handExpanded) {
        setHandExpanded(true);
      }
      if (touchDidSlide) {
        highlightCardUnderPoint(t.clientX, t.clientY);
      }
    },
    { passive: false }
  );

  el.playerHandFan.addEventListener(
    "touchend",
    () => {
      if (touchDidSlide || handDraggingScroll) {
        suppressClickUntil = Date.now() + 360;
        touchDidSlide = false;
        handDraggingScroll = false;
        touchExpandJustOpened = false;
        render();
      }
    },
    { passive: true }
  );

  el.playerHandFan.addEventListener(
    "wheel",
    (e) => {
      if (handMaxScroll <= 0) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      handScrollOffset += delta * 0.6;
      applyHandScrollPositions();
    },
    { passive: false }
  );

  el.playerHandFan.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || e.pointerType === "pen") {
      if (handDraggingScroll) return;
      if (!handExpanded) {
        setHandExpanded(true);
      }
      highlightCardUnderPoint(e.clientX, e.clientY);
    }
  });

  // Play card via event delegation (supports desktop whole-hand hover + click, combo multi-select, horizontal slide, and touch expand + tap)
  el.playerHandFan.addEventListener("click", (e) => {
    const slideBtn = e.target.closest("[data-hand-slide]");
    if (slideBtn) {
      e.stopPropagation();
      const dir = Number(slideBtn.getAttribute("data-hand-slide")) || 0;
      handScrollOffset += dir * 160;
      applyHandScrollPositions();
      return;
    }
    if (Date.now() < suppressClickUntil) {
      e.preventDefault();
      return;
    }
    const btn = e.target.closest("[data-card-id]");
    if (!btn) return;
    const cardId = btn.getAttribute("data-card-id");
    const seatId = getCurrentHumanActor();
    const view = transport.getView(seatId);
    const hand = view.seats[seatId]?.hand || [];
    const clickedCard = hand.find((c) => c.id === cardId);
    if (!clickedCard) return;

    const canActNow =
      !motion.isLocked() &&
      view.phase === PHASES.PLAYING &&
      view.isViewerTurn &&
      view.seats[seatId]?.effectiveController === "human";

    if (isTouchInteraction() && touchExpandJustOpened) {
      touchExpandJustOpened = false;
      touchFocusedCardId = cardId;
      render();
      return;
    }

    if (!canActNow) {
      if (isTouchInteraction()) {
        setHandExpanded(true);
        touchFocusedCardId = touchFocusedCardId === cardId ? null : cardId;
        render();
      }
      return;
    }

    if (comboMode) {
      touchFocusedCardId = null;
      const existingIdx = selectedComboIds.indexOf(cardId);
      if (existingIdx !== -1) {
        selectedComboIds.splice(existingIdx, 1);
      } else if (selectedComboIds.length === 0) {
        if (!view.playableCardIds.includes(cardId)) {
          showToast("첫 번째 카드는 현재 낼 수 있는 카드여야 합니다.", "alert");
          render();
          return;
        }
        selectedComboIds.push(cardId);
      } else {
        const firstCard = hand.find((c) => c.id === selectedComboIds[0]);
        const matchesCombo =
          firstCard &&
          (firstCard.isJoker
            ? clickedCard.isJoker
            : !clickedCard.isJoker && firstCard.rank === clickedCard.rank);
        if (!matchesCombo) {
          showToast(
            firstCard?.isJoker || clickedCard.isJoker
              ? "조커는 조커끼리만 연타할 수 있어요"
              : "같은 숫자만 연타할 수 있어요",
            "alert"
          );
          render();
          return;
        }
        selectedComboIds.push(cardId);
      }
      render();
      return;
    }

    touchFocusedCardId = null;
    pendingHumanCardRects = motion.captureCardRects([cardId]);
    const res = transport.dispatch({ type: "playCard", seatId, cardId });
    if (!res.ok) {
      pendingHumanCardRects = null;
      showToast(res.error || "낼 수 없는 카드입니다.", "alert");
      render();
      return;
    }
    setHandExpanded(false);
  });

  // Combo mode controls
  el.btnComboMode.addEventListener("click", () => {
    if (motion.isLocked()) return;
    comboMode = !comboMode;
    selectedComboIds = [];
    touchFocusedCardId = null;
    if (comboMode && isTouchInteraction()) {
      setHandExpanded(true);
    }
    render();
  });

  el.btnComboSubmit.addEventListener("click", () => {
    if (motion.isLocked()) return;
    const seatId = getCurrentHumanActor();
    if (!comboMode && touchFocusedCardId !== null) {
      const cardId = touchFocusedCardId;
      touchFocusedCardId = null;
      pendingHumanCardRects = motion.captureCardRects([cardId]);
      const res = transport.dispatch({ type: "playCard", seatId, cardId });
      if (!res.ok) {
        pendingHumanCardRects = null;
        showToast(res.error || "낼 수 없는 카드입니다.", "alert");
        render();
        return;
      }
      setHandExpanded(false);
      return;
    }
    if (selectedComboIds.length === 0) return;
    const cardIds = selectedComboIds.slice();
    pendingHumanCardRects = motion.captureCardRects(cardIds);
    const res = transport.dispatch({ type: "playCard", seatId, cardIds });
    if (!res.ok) {
      pendingHumanCardRects = null;
      showToast(res.error || "연타 제출에 실패했습니다.", "alert");
      render();
      return;
    }
    comboMode = false;
    selectedComboIds = [];
    setHandExpanded(false);
  });

  // Draw via button or pile click
  const triggerDraw = () => {
    if (motion.isLocked()) return;
    setHandExpanded(false);
    touchFocusedCardId = null;
    const seatId = getCurrentHumanActor();
    const res = transport.dispatch({ type: "drawCard", seatId });
    if (!res.ok) {
      showToast(res.error || "드로우할 수 없습니다.", "alert");
      render();
    }
  };
  el.btnDrawAction.addEventListener("click", triggerDraw);
  el.drawPileBtn.addEventListener("click", triggerDraw);

  // One Card button
  el.btnOneCard.addEventListener("click", () => {
    const seatId = getCurrentHumanActor();
    const view = transport.getView(seatId);
    const action = { type: "callOneCard", seatId };
    if (view.oneCardActionMode === "catch" && view.catchTargetSeatIds.length > 0) {
      action.targetSeatId = view.catchTargetSeatIds[0];
    }
    const res = transport.dispatch(action);
    if (!res.ok) return;
    setHandExpanded(false);
    touchFocusedCardId = null;
  });

  // Forfeit
  el.btnForfeit.addEventListener("click", () => {
    setHandExpanded(false);
    touchFocusedCardId = null;
    const seatId = getCurrentHumanActor();
    transport.dispatch({ type: "forfeitRound", seatId });
  });

  // Suit Picker
  el.suitModal.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-suit]");
    if (!btn) return;
    const suit = btn.getAttribute("data-suit");
    const view = transport.getView(null);
    if (view.pendingSuitSeatId === null) return;
    transport.dispatch({
      type: "selectSuit",
      seatId: view.pendingSuitSeatId,
      suit,
    });
  });

  // Lobby Controls
  if (el.hudRoomBadge) {
    el.hudRoomBadge.addEventListener("click", copyInviteLink);
  }
  if (el.lobbyRoomStatus) {
    el.lobbyRoomStatus.addEventListener("click", copyInviteLink);
  }
  if (el.btnCreateRoom) {
    el.btnCreateRoom.addEventListener("click", async () => {
      if (typeof transport.createRoom !== "function") return;
      el.lobbyErrorMsg.classList.add("is-hidden");
      const playerName = (el.inputPlayerName?.value || "You").trim() || "You";
      const startingChips = Number(el.inputStartingChips.value) || 500;
      const res = await transport.createRoom({
        playerName,
        config: {
          fillEmptyWithAI: draftFillEmptyWithAI,
          startingChips,
          roundStake: Number(el.inputRoundStake.value) || 25,
        },
        seats: draftLobbySeats,
      });
      if (!res.ok) {
        el.lobbyErrorMsg.textContent = res.error || "방 생성에 실패했습니다.";
        el.lobbyErrorMsg.classList.remove("is-hidden");
        return;
      }
      openLobby();
      copyInviteLink();
    });
  }
  if (el.btnJoinRoom) {
    el.btnJoinRoom.addEventListener("click", async () => {
      if (typeof transport.joinRoom !== "function") return;
      el.lobbyErrorMsg.classList.add("is-hidden");
      const roomCode = (el.inputRoomCode?.value || "").trim().toUpperCase();
      if (!roomCode) {
        el.lobbyErrorMsg.textContent = "입장할 방 코드를 입력해주세요.";
        el.lobbyErrorMsg.classList.remove("is-hidden");
        return;
      }
      const playerName = (el.inputPlayerName?.value || "Player").trim() || "Player";
      const res = await transport.joinRoom({ roomCode, playerName });
      if (!res.ok) {
        el.lobbyErrorMsg.textContent = res.error || "방 입장에 실패했습니다.";
        el.lobbyErrorMsg.classList.remove("is-hidden");
        return;
      }
      if (res.view?.phase && res.view.phase !== PHASES.LOBBY) {
        el.lobbyModal.classList.add("is-hidden");
      } else {
        openLobby();
      }
    });
  }

  el.btnOpenLobby.addEventListener("click", openLobby);
  el.btnCloseLobby.addEventListener("click", () => {
    el.lobbyModal.classList.add("is-hidden");
  });

  el.chkFillEmptyAI.addEventListener("change", () => {
    draftFillEmptyWithAI = el.chkFillEmptyAI.checked;
    renderLobbySeats();
  });

  el.lobbySeatGrid.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-seat-ctrl]");
    if (!btn) return;
    const seatId = Number(btn.getAttribute("data-seat-ctrl"));
    const ctrl = btn.getAttribute("data-ctrl");
    const target = draftLobbySeats.find((s) => s.id === seatId);
    if (target) {
      target.controller = ctrl;
      renderLobbySeats();
    }
  });

  el.lobbySeatGrid.addEventListener("input", (e) => {
    const input = e.target.closest("[data-seat-name]");
    if (!input) return;
    const seatId = Number(input.getAttribute("data-seat-name"));
    const target = draftLobbySeats.find((s) => s.id === seatId);
    if (target) {
      target.name = input.value;
    }
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = STAKES_PRESETS[btn.getAttribute("data-preset")];
      if (!p) return;
      el.inputStartingChips.value = p.startingChips;
      el.inputRoundStake.value = p.roundStake;
    });
  });

  el.btnLobbyStart.addEventListener("click", async () => {
    el.lobbyErrorMsg.classList.add("is-hidden");
    const startingChips = Number(el.inputStartingChips.value) || 500;
    const config = {
      fillEmptyWithAI: draftFillEmptyWithAI,
      startingChips,
      roundStake: Number(el.inputRoundStake.value) || 25,
    };

    if (typeof transport.createRoom === "function") {
      const info = transport.getRoomInfo();
      if (!info.roomCode) {
        const playerName = (el.inputPlayerName?.value || draftLobbySeats[0]?.name || "You").trim() || "You";
        const createRes = await transport.createRoom({
          playerName,
          config,
          seats: draftLobbySeats,
        });
        if (!createRes.ok) {
          el.lobbyErrorMsg.textContent = createRes.error || "방 생성에 실패했습니다.";
          el.lobbyErrorMsg.classList.remove("is-hidden");
          return;
        }
        const startRes = transport.dispatch({ type: "startRound" });
        if (!startRes.ok) {
          el.lobbyErrorMsg.textContent = startRes.error;
          el.lobbyErrorMsg.classList.remove("is-hidden");
          return;
        }
        el.lobbyModal.classList.add("is-hidden");
        return;
      }
      if (!info.isHost) {
        el.lobbyErrorMsg.textContent = "방장만 라운드를 시작할 수 있습니다.";
        el.lobbyErrorMsg.classList.remove("is-hidden");
        return;
      }
    }

    const isRestartingFromGameOver = Boolean(transport.getView(null).lastRoundSummary?.isGameOver);
    const cfgRes = transport.dispatch({
      type: "configureTable",
      fillEmptyWithAI: draftFillEmptyWithAI,
      resetChips: isRestartingFromGameOver,
      config,
      seats: draftLobbySeats,
    });
    if (!cfgRes.ok) {
      el.lobbyErrorMsg.textContent = cfgRes.error;
      el.lobbyErrorMsg.classList.remove("is-hidden");
      return;
    }
    const startRes = transport.dispatch({ type: "startRound" });
    if (!startRes.ok) {
      el.lobbyErrorMsg.textContent = startRes.error;
      el.lobbyErrorMsg.classList.remove("is-hidden");
      return;
    }
    el.lobbyModal.classList.add("is-hidden");
  });

  // Summary Modal
  el.btnSummaryLobby.addEventListener("click", () => {
    el.summaryModal.classList.add("is-hidden");
    openLobby();
  });

  el.btnSummaryNextRound.addEventListener("click", () => {
    if (el.btnSummaryNextRound.dataset.mode === "new_game") {
      transport.dispatch({ type: "configureTable", resetChips: true });
    }
    const res = transport.dispatch({ type: "startRound" });
    if (!res.ok) {
      showToast(res.error || "다음 라운드를 시작할 수 없습니다.", "alert");
      render();
    }
  });

  // Rules Modal
  el.btnOpenRules.addEventListener("click", () => el.rulesModal.classList.remove("is-hidden"));
  el.btnCloseRules.addEventListener("click", () => el.rulesModal.classList.add("is-hidden"));

  // Ledger Drawer
  el.btnOpenLedger.addEventListener("click", () => el.ledgerDrawer.classList.add("is-open"));
  el.btnCloseLedger.addEventListener("click", () => el.ledgerDrawer.classList.remove("is-open"));

  document.querySelectorAll(".drawer-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeDrawerTab = tab.getAttribute("data-tab");
      document.querySelectorAll(".drawer-tab").forEach((t) => {
        t.classList.toggle("is-active", t === tab);
      });
      el.ledgerList.classList.toggle("is-hidden", activeDrawerTab !== "ledger");
      el.eventsList.classList.toggle("is-hidden", activeDrawerTab !== "events");
    });
  });

  // Sound mute toggle
  el.btnToggleMute.addEventListener("click", () => {
    const muted = toggleMute();
    el.btnToggleMute.textContent = muted ? "🔇" : "🔊";
  });

  // Close rules/lobby via ESC
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      el.rulesModal.classList.add("is-hidden");
      el.ledgerDrawer.classList.remove("is-open");
    }
  });

  window.addEventListener("resize", () => render());
}

transport.subscribe(({ events }) => {
  const view = transport.getView(null);
  if (typeof transport.getRoomInfo === "function" && transport.getRoomInfo().roomCode) {
    if (view.phase !== PHASES.LOBBY && !el.lobbyModal.classList.contains("is-hidden")) {
      el.lobbyModal.classList.add("is-hidden");
    } else if (
      view.phase === PHASES.LOBBY &&
      !el.lobbyModal.classList.contains("is-hidden") &&
      !document.activeElement?.classList?.contains("lobby-seat-name-input")
    ) {
      draftLobbySeats = view.seats.map((s) => ({
        id: s.id,
        name: s.name,
        controller: s.controller,
      }));
      draftFillEmptyWithAI = Boolean(view.config?.fillEmptyWithAI);
      renderLobbySeats();
    }
    updateRoomUi();
  }
  handleFeedback(events);
});

bindEvents();
renderLobbySeats();
updateRoomUi();
render();

// Auto-join room from URL (?room=CODE) in online mode
if (typeof transport.joinRoom === "function") {
  const urlRoom = new URLSearchParams(window.location.search).get("room");
  if (urlRoom) {
    const cleanCode = urlRoom.trim().toUpperCase();
    if (el.inputRoomCode) el.inputRoomCode.value = cleanCode;
    const savedName = (() => {
      try {
        return localStorage.getItem("onecard_player_name") || "Player";
      } catch {
        return "Player";
      }
    })();
    if (el.inputPlayerName) el.inputPlayerName.value = savedName;
    transport.joinRoom({ roomCode: cleanCode, playerName: savedName }).then((res) => {
      if (res?.ok) {
        if (res.view?.phase && res.view.phase !== PHASES.LOBBY) {
          el.lobbyModal.classList.add("is-hidden");
        } else {
          openLobby();
        }
      } else if (res?.error) {
        el.lobbyErrorMsg.textContent = res.error;
        el.lobbyErrorMsg.classList.remove("is-hidden");
      }
    });
  }
}
