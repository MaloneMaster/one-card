import { decomposeChips } from "../engine/chips.js";

export function renderChipStackHtml(amount, options = {}) {
  const {
    maxPerColumn = 6,
    maxColumns = 5,
    size = "normal",
    showZero = false,
  } = options;

  const breakdown = decomposeChips(amount);
  if (breakdown.length === 0) {
    if (!showZero) return `<div class="chip-rack chip-rack-${size} is-empty"></div>`;
    return `<div class="chip-rack chip-rack-${size} is-empty"><span class="chip-zero-dot"></span></div>`;
  }

  const columns = [];
  for (const denom of breakdown) {
    const visibleCount = Math.min(denom.count, maxPerColumn);
    const chips = [];
    for (let i = 0; i < visibleCount; i += 1) {
      const offset = i * (size === "small" ? 3 : 4);
      const isTop = i === visibleCount - 1;
      chips.push(
        `<span class="casino-chip chip-${denom.name}" style="bottom:${offset}px; z-index:${i + 1};">${
          isTop ? `<span class="chip-label">${denom.label}</span>` : ""
        }</span>`
      );
    }
    const stackHeight = (visibleCount - 1) * (size === "small" ? 3 : 4) + (size === "small" ? 20 : 28);
    columns.push(
      `<div class="chip-column" title="${denom.label}칩 × ${denom.count}" style="height:${stackHeight}px;">
        ${chips.join("")}
        ${denom.count > 1 ? `<span class="chip-col-badge">×${denom.count}</span>` : ""}
      </div>`
    );
    if (columns.length >= maxColumns) break;
  }

  return `<div class="chip-rack chip-rack-${size}">${columns.join("")}</div>`;
}

export function renderChipLegendHtml() {
  const items = [
    { name: "white", label: "1" },
    { name: "red", label: "5" },
    { name: "green", label: "25" },
    { name: "black", label: "100" },
    { name: "purple", label: "500" },
  ];
  return items
    .map(
      (item) => `
      <span class="chip-legend-item">
        <span class="casino-chip chip-${item.name} chip-legend-dot"></span>
        <span>${item.label}</span>
      </span>`
    )
    .join("");
}

export function animateChipFlight(layerEl, fromEl, toEl, amount) {
  if (!layerEl || !fromEl || !toEl || amount <= 0) return;
  const fromRect = fromEl.getBoundingClientRect();
  const toRect = toEl.getBoundingClientRect();
  const layerRect = layerEl.getBoundingClientRect();

  const startX = fromRect.left + fromRect.width / 2 - layerRect.left;
  const startY = fromRect.top + fromRect.height / 2 - layerRect.top;
  const endX = toRect.left + toRect.width / 2 - layerRect.left;
  const endY = toRect.top + toRect.height / 2 - layerRect.top;

  const breakdown = decomposeChips(amount);
  const chipNames = [];
  for (const d of breakdown) {
    for (let i = 0; i < Math.min(d.count, 2); i += 1) {
      chipNames.push(d.name);
      if (chipNames.length >= 6) break;
    }
    if (chipNames.length >= 6) break;
  }
  if (chipNames.length === 0) chipNames.push("red");

  chipNames.forEach((name, idx) => {
    const token = document.createElement("span");
    token.className = `flying-chip casino-chip chip-${name}`;
    token.style.left = `${startX - 12}px`;
    token.style.top = `${startY - 12}px`;
    layerEl.appendChild(token);

    const dx = endX - startX;
    const dy = endY - startY;
    const spread = (idx - (chipNames.length - 1) / 2) * 14;
    const delay = idx * 45;

    token.animate(
      [
        { transform: "translate(0px, 0px) scale(0.9)", opacity: 0.95 },
        {
          transform: `translate(${dx * 0.5 + spread}px, ${dy * 0.5 - 32}px) scale(1.15)`,
          opacity: 1,
        },
        { transform: `translate(${dx}px, ${dy}px) scale(0.75)`, opacity: 0 },
      ],
      {
        duration: 520,
        delay,
        easing: "cubic-bezier(0.22, 0.85, 0.35, 1)",
        fill: "forwards",
      }
    ).onfinish = () => {
      token.remove();
    };
  });
}
