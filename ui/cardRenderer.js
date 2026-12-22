import { SUIT_META } from "../engine/constants.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getCardEffectHint(card) {
  if (card.rank === "JOKER_COLOR") return "+7";
  if (card.rank === "JOKER_BW") return "+5";
  if (card.rank === "A") return "+3";
  if (card.rank === "2") return "방어";
  if (card.rank === "7") return "와일드";
  if (card.rank === "J") return "2칸";
  if (card.rank === "K") return "3칸";
  if (card.rank === "Q") return "리버스";
  return "";
}

function getSuitColorHex(suit) {
  return suit === "hearts" || suit === "diamonds" ? "#cc1616" : "#111111";
}

// Sculpted classic French-deck suit paths centered in a -50..50 coordinate box
const SUIT_PATHS = {
  spades:
    "M 0 -46 C 4 -30 34 -12 34 11 C 34 26 22 33 12 33 C 7 33 4 30 3 26 L 6 44 L -6 44 L -3 26 C -4 30 -7 33 -12 33 C -22 33 -34 26 -34 11 C -34 -12 -4 -30 0 -46 Z",
  hearts:
    "M 0 43 C -4 36 -38 14 -38 -11 C -38 -27 -27 -37 -14 -37 C -7 -37 -2 -32 0 -24 C 2 -32 7 -37 14 -37 C 27 -37 38 -27 38 -11 C 38 14 4 36 0 43 Z",
  diamonds:
    "M 0 -47 C 8 -26 20 -11 34 0 C 20 11 8 26 0 47 C -8 26 -20 11 -34 0 C -20 -11 -8 -26 0 -47 Z",
  clubs:
    "M 0 -44 C 12 -44 21 -35 21 -23 C 21 -16 17 -10 12 -7 C 15 -9 18 -10 22 -10 C 33 -10 41 -1 41 10 C 41 21 32 30 21 30 C 13 30 7 25 4 19 L 7 44 L -7 44 L -4 19 C -7 25 -13 30 -21 30 C -32 30 -41 21 -41 10 C -41 -1 -33 -10 -22 -10 C -18 -10 -15 -9 -12 -7 C -17 -10 -21 -16 -21 -23 C -21 -35 -12 -44 0 -44 Z",
};

function renderSuitGlyph(suit, cx, cy, size, fill = null, inverted = false) {
  const path = SUIT_PATHS[suit] || SUIT_PATHS.spades;
  const color = fill || getSuitColorHex(suit);
  const scale = (size / 94).toFixed(4);
  const rot = inverted ? " rotate(180)" : "";
  return `<path d="${path}" fill="${color}" transform="translate(${cx} ${cy})${rot} scale(${scale})" />`;
}

// Standard classic French-deck pip layouts inside x=28..112, y=20..180
const PIP_LAYOUTS = {
  "2": [
    [70, 44, false],
    [70, 156, true],
  ],
  "3": [
    [70, 44, false],
    [70, 100, false],
    [70, 156, true],
  ],
  "4": [
    [47, 44, false],
    [93, 44, false],
    [47, 156, true],
    [93, 156, true],
  ],
  "5": [
    [47, 44, false],
    [93, 44, false],
    [70, 100, false],
    [47, 156, true],
    [93, 156, true],
  ],
  "6": [
    [47, 44, false],
    [93, 44, false],
    [47, 100, false],
    [93, 100, false],
    [47, 156, true],
    [93, 156, true],
  ],
  "7": [
    [47, 44, false],
    [93, 44, false],
    [70, 72, false],
    [47, 100, false],
    [93, 100, false],
    [47, 156, true],
    [93, 156, true],
  ],
  "8": [
    [47, 44, false],
    [93, 44, false],
    [70, 72, false],
    [47, 100, false],
    [93, 100, false],
    [70, 128, true],
    [47, 156, true],
    [93, 156, true],
  ],
  "9": [
    [47, 40, false],
    [93, 40, false],
    [47, 80, false],
    [93, 80, false],
    [70, 100, false],
    [47, 120, true],
    [93, 120, true],
    [47, 160, true],
    [93, 160, true],
  ],
  "10": [
    [47, 40, false],
    [93, 40, false],
    [70, 60, false],
    [47, 80, false],
    [93, 80, false],
    [47, 120, true],
    [93, 120, true],
    [70, 140, true],
    [47, 160, true],
    [93, 160, true],
  ],
};

function renderCornerIndex(rank, suit, color) {
  const isTen = rank === "10";
  const fontSize = isTen ? 20 : 25;
  const rankY = isTen ? 28 : 30;
  return `
    <g>
      <text x="14" y="${rankY}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="900" font-size="${fontSize}" letter-spacing="${isTen ? "-1.5" : "0"}" fill="${color}">${escapeHtml(rank)}</text>
      ${renderSuitGlyph(suit, 14, 49, 19, color, false)}
    </g>
    <g transform="rotate(180 70 100)">
      <text x="14" y="${rankY}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-weight="900" font-size="${fontSize}" letter-spacing="${isTen ? "-1.5" : "0"}" fill="${color}">${escapeHtml(rank)}</text>
      ${renderSuitGlyph(suit, 14, 49, 19, color, false)}
    </g>
  `;
}

function renderAceCenter(suit, color) {
  if (suit === "spades") {
    return `
      <g>
        <circle cx="70" cy="96" r="42" fill="none" stroke="#c89d3c" stroke-width="1.5" stroke-dasharray="3 2.5" opacity="0.7" />
        ${renderSuitGlyph("spades", 70, 96, 70, "#111111", false)}
        <path d="M 70 72 C 74 82 84 90 84 100 C 84 106 78 110 70 110 C 62 110 56 106 56 100 C 56 90 66 82 70 72 Z" fill="none" stroke="#e5b84b" stroke-width="1.8" />
        <circle cx="70" cy="96" r="4" fill="#e5b84b" />
        <rect x="44" y="138" width="52" height="3" rx="1.5" fill="#c89d3c" />
      </g>
    `;
  }
  return `
    <g>
      ${renderSuitGlyph(suit, 70, 100, 68, color, false)}
    </g>
  `;
}

function renderCourtHalf(rank, suit, color) {
  const red = "#c81e1e";
  const gold = "#f4b400";
  const black = "#111111";
  const skin = "#f9f1e7";
  const blue = "#1d4ed8";

  // Classic royal tunic base (strictly inside frame x=28..112, y=20..100)
  const tunic = `
    <path d="M 28 100 L 28 74 C 36 62 52 57 70 57 C 88 57 104 62 112 74 L 112 100 Z" fill="${black}" stroke="${black}" stroke-width="1.6" />
    <path d="M 28 100 L 28 82 L 50 62 L 64 100 Z" fill="${red}" stroke="${black}" stroke-width="1.3" />
    <path d="M 112 100 L 112 82 L 90 62 L 76 100 Z" fill="${red}" stroke="${black}" stroke-width="1.3" />
    <path d="M 52 60 L 88 100 L 74 100 L 42 64 Z" fill="${gold}" stroke="${black}" stroke-width="1.2" />
    <path d="M 88 60 L 52 100 L 66 100 L 98 64 Z" fill="${blue}" stroke="${black}" stroke-width="1.2" opacity="0.9" />
    <line x1="28" y1="90" x2="112" y2="90" stroke="#ffffff" stroke-width="2.2" stroke-dasharray="5 3" />
    <line x1="28" y1="94" x2="112" y2="94" stroke="${gold}" stroke-width="2" stroke-dasharray="4 4" />
    <circle cx="46" cy="76" r="2.6" fill="${gold}" />
    <circle cx="52" cy="82" r="2.6" fill="${gold}" />
    <circle cx="94" cy="76" r="2.6" fill="${gold}" />
    <circle cx="88" cy="82" r="2.6" fill="${gold}" />
  `;

  if (rank === "J") {
    return `
      <g>
        <!-- Inner large suit pip matching classic Jack reference -->
        ${renderSuitGlyph(suit, 43, 44, 24, color, false)}
        ${tunic}
        <!-- Golden curled hair -->
        <path d="M 58 31 C 50 38 50 54 58 59 C 64 62 72 60 72 54 L 68 33 Z" fill="${gold}" stroke="${black}" stroke-width="1.4" />
        <path d="M 56 38 C 53 41 55 46 59 44" fill="none" stroke="${black}" stroke-width="1.1" />
        <path d="M 55 46 C 52 50 55 55 60 52" fill="none" stroke="${black}" stroke-width="1.1" />
        <!-- Profile face -->
        <path d="M 67 28 C 80 28 86 35 86 43 C 86 45 89 47 87 49 L 85 50 C 84 55 80 58 72 58 L 66 56 L 66 31 Z" fill="${skin}" stroke="${black}" stroke-width="1.4" />
        <path d="M 76 41 Q 80 39 83 41" fill="none" stroke="${black}" stroke-width="1.2" />
        <circle cx="80" cy="43.5" r="1.4" fill="${black}" />
        <path d="M 77 52 Q 81 51 84 53" fill="none" stroke="${black}" stroke-width="1.3" stroke-linecap="round" />
        <!-- Classic red/gold Jack cap -->
        <path d="M 57 32 L 54 20 L 90 20 L 84 31 Z" fill="${red}" stroke="${black}" stroke-width="1.5" />
        <path d="M 56 32 Q 71 29 85 31" fill="none" stroke="${gold}" stroke-width="3" />
        <!-- Twisted golden halberd/staff on right -->
        <rect x="97" y="23" width="6" height="44" rx="3" fill="${gold}" stroke="${black}" stroke-width="1.3" />
        <path d="M 97 30 L 103 34 M 97 38 L 103 42 M 97 46 L 103 50 M 97 54 L 103 58" stroke="${black}" stroke-width="1.1" />
        <circle cx="100" cy="24" r="3.4" fill="${gold}" stroke="${black}" stroke-width="1.3" />
        <!-- Small white hand gripping staff -->
        <rect x="93" y="55" width="11" height="8" rx="3" fill="${skin}" stroke="${black}" stroke-width="1.2" />
      </g>
    `;
  }

  if (rank === "Q") {
    return `
      <g>
        ${renderSuitGlyph(suit, 43, 44, 24, color, false)}
        ${tunic}
        <!-- Flowing crimson veil & golden hair -->
        <path d="M 54 26 C 48 36 48 56 58 61 L 68 58 L 64 26 Z" fill="${red}" stroke="${black}" stroke-width="1.4" />
        <path d="M 59 30 C 54 38 54 54 62 58 L 69 56 L 68 30 Z" fill="${gold}" stroke="${black}" stroke-width="1.3" />
        <!-- Graceful face -->
        <path d="M 67 28 C 79 28 85 35 85 43 C 85 46 87 47 85 49 C 84 54 79 58 72 58 L 66 56 L 66 31 Z" fill="${skin}" stroke="${black}" stroke-width="1.4" />
        <circle cx="79" cy="43" r="1.4" fill="${black}" />
        <path d="M 76 51 Q 80 53 83 51" fill="none" stroke="${red}" stroke-width="1.4" stroke-linecap="round" />
        <!-- Gold Queen coronet -->
        <path d="M 58 31 L 56 21 L 64 25 L 70 20 L 76 25 L 84 21 L 82 31 Z" fill="${gold}" stroke="${black}" stroke-width="1.4" />
        <circle cx="70" cy="26" r="2" fill="${red}" />
        <!-- Royal rose prop -->
        <line x1="99" y1="62" x2="99" y2="39" stroke="#15803d" stroke-width="2.2" />
        <circle cx="99" cy="36" r="6" fill="${red}" stroke="${black}" stroke-width="1.2" />
        <circle cx="99" cy="36" r="2.2" fill="${gold}" />
        <rect x="93" y="56" width="11" height="8" rx="3" fill="${skin}" stroke="${black}" stroke-width="1.2" />
      </g>
    `;
  }

  // King (K)
  return `
    <g>
      ${renderSuitGlyph(suit, 43, 44, 24, color, false)}
      ${tunic}
      <!-- Curly hair & full royal beard -->
      <path d="M 56 31 C 49 38 50 56 60 61 L 72 58 L 68 31 Z" fill="${gold}" stroke="${black}" stroke-width="1.4" />
      <path d="M 67 28 C 80 28 86 35 86 43 C 86 46 89 47 86 50 L 84 56 C 78 61 68 61 64 55 L 66 31 Z" fill="${skin}" stroke="${black}" stroke-width="1.4" />
      <path d="M 66 49 C 68 58 76 62 84 56 C 85 52 83 49 79 50 C 75 51 71 50 66 49 Z" fill="${gold}" stroke="${black}" stroke-width="1.2" />
      <circle cx="80" cy="42.5" r="1.4" fill="${black}" />
      <path d="M 75 39.5 Q 80 37.5 84 40" fill="none" stroke="${black}" stroke-width="1.2" />
      <!-- Tall jeweled King crown -->
      <path d="M 57 32 L 54 20 L 63 26 L 70 20 L 77 26 L 86 20 L 83 32 Z" fill="${gold}" stroke="${black}" stroke-width="1.5" />
      <rect x="57" y="29" width="26" height="4" fill="${red}" stroke="${black}" stroke-width="1.1" />
      <circle cx="70" cy="24.5" r="2.2" fill="${blue}" />
      <!-- Upright royal sword/scepter -->
      <polygon points="100,21 103,28 101.5,58 98.5,58 97,28" fill="#cbd5e1" stroke="${black}" stroke-width="1.2" />
      <rect x="93" y="54" width="14" height="3.5" rx="1.5" fill="${gold}" stroke="${black}" stroke-width="1.1" />
      <rect x="94" y="57" width="11" height="7" rx="3" fill="${skin}" stroke="${black}" stroke-width="1.2" />
    </g>
  `;
}

function renderCourtCardSvg(rank, suit, color) {
  return `
    <svg class="card-face-svg" viewBox="0 0 140 200" aria-hidden="true">
      <rect x="0" y="0" width="140" height="200" fill="#ffffff" />
      ${renderCornerIndex(rank, suit, color)}
      <rect x="28" y="20" width="84" height="160" fill="#ffffff" stroke="#111111" stroke-width="1.8" />
      ${renderCourtHalf(rank, suit, color)}
      <g transform="rotate(180 70 100)">
        ${renderCourtHalf(rank, suit, color)}
      </g>
      <line x1="28" y1="100" x2="112" y2="100" stroke="#111111" stroke-width="1.2" opacity="0.65" />
    </svg>
  `;
}

function renderNumberOrAceSvg(rank, suit, color) {
  let centerHtml = "";
  if (rank === "A") {
    centerHtml = renderAceCenter(suit, color);
  } else {
    const layout = PIP_LAYOUTS[rank] || [];
    const pipSize = rank === "9" || rank === "10" ? 23 : 26;
    centerHtml = layout
      .map(([cx, cy, inv]) => renderSuitGlyph(suit, cx, cy, pipSize, color, inv))
      .join("");
  }

  return `
    <svg class="card-face-svg" viewBox="0 0 140 200" aria-hidden="true">
      <rect x="0" y="0" width="140" height="200" fill="#ffffff" />
      ${renderCornerIndex(rank, suit, color)}
      ${centerHtml}
    </svg>
  `;
}

function renderJokerCardSvg(isColor) {
  const c1 = isColor ? "#dc2626" : "#1e293b";
  const c2 = isColor ? "#f4b400" : "#94a3b8";
  const c3 = isColor ? "#2563eb" : "#475569";
  const c4 = isColor ? "#7c3aed" : "#64748b";
  const frameStroke = isColor ? "#b45309" : "#1e293b";
  const textColor = isColor ? "#c81e1e" : "#111111";

  const verticalText = `
    <text x="14" y="32" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="13" fill="${textColor}">J</text>
    <text x="14" y="45" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="13" fill="${textColor}">O</text>
    <text x="14" y="58" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="13" fill="${textColor}">K</text>
    <text x="14" y="71" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="13" fill="${textColor}">E</text>
    <text x="14" y="84" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="13" fill="${textColor}">R</text>
  `;

  return `
    <svg class="card-face-svg" viewBox="0 0 140 200" aria-hidden="true">
      <rect x="0" y="0" width="140" height="200" fill="${isColor ? "#fffdf5" : "#f8fafc"}" />
      ${verticalText}
      <g transform="rotate(180 70 100)">${verticalText}</g>
      <rect x="27" y="20" width="86" height="160" fill="${isColor ? "#fffbeb" : "#f1f5f9"}" stroke="${frameStroke}" stroke-width="2" />
      <!-- Decorative inner corner stars -->
      <circle cx="38" cy="32" r="4" fill="${c2}" stroke="#111" stroke-width="1" />
      <circle cx="102" cy="168" r="4" fill="${c2}" stroke="#111" stroke-width="1" />
      <!-- Classic Jester figure -->
      <path d="M 38 96 C 40 70 52 52 70 52 C 88 52 100 70 102 96 Z" fill="${c1}" stroke="#111" stroke-width="1.8" />
      <path d="M 40 94 L 54 64 L 70 84 L 86 64 L 100 94" fill="none" stroke="${c2}" stroke-width="3" />
      <path d="M 38 80 L 42 50 L 58 72 Z" fill="${c3}" stroke="#111" stroke-width="1.6" />
      <path d="M 102 80 L 98 50 L 82 72 Z" fill="${c4}" stroke="#111" stroke-width="1.6" />
      <path d="M 60 66 L 70 40 L 80 66 Z" fill="${c2}" stroke="#111" stroke-width="1.6" />
      <circle cx="42" cy="48" r="5" fill="${c2}" stroke="#111" stroke-width="1.4" />
      <circle cx="70" cy="38" r="5.5" fill="${c1}" stroke="#111" stroke-width="1.4" />
      <circle cx="98" cy="48" r="5" fill="${c2}" stroke="#111" stroke-width="1.4" />
      <!-- Face & grin -->
      <circle cx="70" cy="108" r="20" fill="#f9f1e7" stroke="#111" stroke-width="1.8" />
      <circle cx="62" cy="104" r="2.4" fill="#111" />
      <circle cx="78" cy="104" r="2.4" fill="#111" />
      <circle cx="70" cy="110" r="3" fill="${c1}" />
      <path d="M 59 116 Q 70 126 81 116" fill="none" stroke="#111" stroke-width="2" stroke-linecap="round" />
      <!-- Ruffled collar & tunic -->
      <path d="M 38 130 L 49 124 L 60 134 L 70 124 L 80 134 L 91 124 L 102 130 L 96 146 L 44 146 Z" fill="${c2}" stroke="#111" stroke-width="1.6" />
      <polygon points="44,146 70,146 56,174" fill="${c1}" stroke="#111" stroke-width="1.4" />
      <polygon points="96,146 70,146 84,174" fill="${c3}" stroke="#111" stroke-width="1.4" />
      <polygon points="70,146 56,174 84,174" fill="${c4}" stroke="#111" stroke-width="1.4" />
    </svg>
  `;
}

export function renderCardHtml(card, options = {}) {
  const {
    playable = false,
    disabled = false,
    selected = false,
    interactive = false,
    size = "normal",
    extraClass = "",
  } = options;

  if (!card) return "";

  const classes = ["playing-card", `card-${size}`];
  if (playable) classes.push("is-playable");
  if (disabled) classes.push("is-disabled");
  if (selected) classes.push("is-selected");
  if (interactive) classes.push("is-interactive");
  if (extraClass) classes.push(extraClass);

  const hint = getCardEffectHint(card);
  const tag = interactive ? "button" : "div";
  const attrs = interactive
    ? `type="button" data-card-id="${escapeHtml(card.id)}" ${disabled ? 'aria-disabled="true"' : ""}`
    : "";

  if (card.isJoker) {
    const isColor = card.rank === "JOKER_COLOR";
    classes.push(isColor ? "card-joker-color" : "card-joker-bw");
    return `
      <${tag} class="${classes.join(" ")}" ${attrs} aria-label="${isColor ? "컬러 조커" : "흑백 조커"}">
        ${renderJokerCardSvg(isColor)}
        ${hint ? `<span class="card-effect-badge is-attack">${escapeHtml(hint)}</span>` : ""}
      </${tag}>
    `;
  }

  const meta = SUIT_META[card.suit] || { symbol: "?", color: "black" };
  const colorHex = getSuitColorHex(card.suit);
  classes.push(meta.color === "red" ? "suit-red" : "suit-black");
  if (card.attackDamage > 0) classes.push("has-attack");
  if (card.rank === "2") classes.push("has-shield");
  if (card.rank === "7") classes.push("has-wild");

  const badgeClass =
    card.attackDamage > 0
      ? "is-attack"
      : card.rank === "2"
      ? "is-shield"
      : card.rank === "7"
      ? "is-wild"
      : "is-action";

  const isCourt = card.rank === "J" || card.rank === "Q" || card.rank === "K";
  const faceSvg = isCourt
    ? renderCourtCardSvg(card.rank, card.suit, colorHex)
    : renderNumberOrAceSvg(card.rank, card.suit, colorHex);

  return `
    <${tag} class="${classes.join(" ")}" ${attrs} aria-label="${escapeHtml(meta.label)} ${escapeHtml(card.rank)}">
      ${faceSvg}
      ${hint ? `<span class="card-effect-badge ${badgeClass}">${escapeHtml(hint)}</span>` : ""}
    </${tag}>
  `;
}

export function renderCardBackHtml(options = {}) {
  const { size = "normal", extraClass = "" } = options;
  return `
    <div class="playing-card card-back card-${size} ${extraClass}" aria-hidden="true">
      <div class="card-back-pattern">
        <span class="card-back-diamond">◆</span>
      </div>
    </div>
  `;
}
