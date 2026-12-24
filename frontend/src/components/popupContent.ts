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
