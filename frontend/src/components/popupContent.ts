import type { UiLang } from "../i18n";
import type { HazardTier } from "../types/flood";

// All external content is text, including markup submitted in incident reports.
export function popupContent(rows: { text: string; className?: string }[]): HTMLElement {
  const root = document.createElement("div");
  root.className = "text-xs";
  for (const row of rows) {
    const line = document.createElement("div");
    line.className = row.className ?? "mt-1 baha-popup-text";
    line.textContent = row.text;
    root.appendChild(line);
  }
  return root;
}

export function formatHazardEverydayHint(tier: HazardTier, lang: UiLang): string {
  if (lang === "en") {
    switch (tier) {
      case "SAFE":
        return "Children: OK · Motorbikes: OK · Cars: OK";
      case "CAUTION_VEHICLES":
        return "Children: keep out · Motorbikes: stall risk · Cars: slow only";
      case "DANGER_PEDESTRIANS":
        return "Children: NO · Motorbikes: NO (swept away) · Cars: avoid";
      case "EXTREME_STRUCTURAL":
        return "Children: NO · Motorbikes: NO · Cars: NO (swept away)";
    }
  }
  switch (tier) {
    case "SAFE":
      return "Trẻ em: An toàn · Xe máy: Bình thường · Ô tô: Bình thường";
    case "CAUTION_VEHICLES":
      return "Trẻ em: Tránh lội nước · Xe máy: Dễ chết máy · Ô tô: Đi chậm";
    case "DANGER_PEDESTRIANS":
      return "Trẻ em: CẤM · Xe máy: CẤM (dễ cuốn trôi) · Ô tô: Tránh đi qua";
    case "EXTREME_STRUCTURAL":
      return "Trẻ em: CẤM · Xe máy: CẤM · Ô tô: CẤM (nguy cơ cuốn trôi)";
  }
}
