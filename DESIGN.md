# BaHa-FloodGuard WebGIS — Design System (`DESIGN.md`)

> **Aesthetic Thesis:** *Hydrologic Precision Command — Map-First Dual-Theme (Dark Default)*  
> Built for flood emergency operators, hydraulic engineers, and researchers monitoring the Song Ba Ha downstream floodplain (`EPSG:32649`, UTM Zone 49N).

---

## 1. Core Principles

1. **Map-First Canvas:** The interactive MapLibre GL canvas is the primary workspace. Sidebars, telemetry strips, and analytics drawers are compact, collapsible (`[` toggles the desktop sidebar), and automatically trigger map reflow (`ResizeObserver`).
2. **Semantic Restraint (No AI Slop):** No neon gradients, decorative shadows, or rainbow card borders. Neutral slate surfaces carry structure via `1px` hairlines; saturated color is reserved strictly for flood alert severity, threshold exceedances, active controls, and raster data scales.
3. **Tabular Telemetry Alignment:** All discharges, rainfall, tide levels, water depths (`h`), backwater head (`ΔH`), thrusts, coordinates, and Pareto tables use `JetBrains Mono` with `tabular-nums`.
4. **Full Dual-Theme Parity (Dark Default):** Dark mode (`[data-theme="dark"]`) is default on first load; Light mode (`[data-theme="light"]`) has full contrast parity (`WCAG AA >= 4.5:1`), including both operational modals, popups, charts, and print-safe A4 report exports.

---

## 2. Typography

- **UI & Vietnamese Headings:** `"Be Vietnam Pro", ui-sans-serif, system-ui, sans-serif` (complete Vietnamese diacritic clarity at `10px–18px`).
- **Telemetry, Coordinates & Code:** `"JetBrains Mono", ui-monospace, monospace` with `font-variant-numeric: tabular-nums`.

---

## 3. Color & Surface Tokens

| Role | Dark Mode (Default) | Light Mode |
| :--- | :--- | :--- |
| App Canvas | `#070d19` | `#f8fafc` |
| Primary Surface (Header, Sidebar, Drawer, Modals) | `#0b1220` | `#ffffff` |
| Elevated / Card Surface | `#0f172a` | `#f8fafc` |
| Recessed / Segmented Track | `#070d19` / `#090f1c` | `#f1f5f9` |
| Hairline Border | `#1e293b` | `#e2e8f0` / `#cbd5e1` |
| Primary Text | `#f1f5f9` | `#0f172a` |
| Muted Text | `#94a3b8` | `#475569` |

### 4-Level Flood Alert & Semantic Accents
- **Emergency (`LEVEL_4_EMERGENCY` / Road Impassable $\ge 15\%$ / Thrust $\ge 2.0$ kN/m):** Rose (`#f43f5e` / `#e11d48`)
- **Warning (`LEVEL_3_WARNING` / Backwater $\Delta H \ge 0.05$ m):** Amber (`#f59e0b` / `#d97706`)
- **Watch (`LEVEL_2_WATCH` / Active Hydrology Selection):** Sky (`#38bdf8` / `#0284c7`)
- **Normal (`LEVEL_1_NORMAL` / Solver Ready / Verified HWM):** Emerald (`#10b981` / `#059669`)

---

## 4. Layout Proportions & Keyboard Shortcuts

- **Header (`KpiHeaderBar`):** 2 compact zones — Command Bar (`min-h-[46px]`) + unified 6-column hairline-divided Telemetry Strip.
- **Left Control Panel (`ScenarioControlPanel`):** `316px` fixed width on desktop (`lg:`), collapsible via header toggle or `[` key.
- **Bottom Analytics (`AnalyticsDrawer`):** 3 explicit states — `Thu gọn` (`38px`), `Tiêu chuẩn` (`244px`), `Mở rộng` (`min(430px, 52vh)`).
- **Shortcuts:**
  - `[` — Toggle left Scenario Control Panel (when not typing in form fields)
  - `Esc` — Close open Report/Ops modal, or clear active Point Flood Inspector card

---

## 5. Print & Accessibility

- `:focus-visible` outlines (`2px solid #38bdf8`, `2px` offset) are enforced globally.
- Interactive chrome is tagged `.no-print`; report exports use `.print-only-sheet` so printed/PDF reports render crisp black-on-white A4 pages regardless of active UI theme.
