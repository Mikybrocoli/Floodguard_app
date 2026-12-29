import { useEffect, useState } from "react";

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface Props {
  active: boolean;
  suppressed?: boolean;
  targetId?: string;
  fallbackTargetId?: string;
  onTargetRectChange?: (rect: DOMRect | null) => void;
}

const PAD = 6;

function findVisibleTarget(targetId?: string, fallbackTargetId?: string): HTMLElement | null {
  const candidates = [targetId, fallbackTargetId].filter((v): v is string => Boolean(v));
  for (const id of candidates) {
    const el = document.querySelector<HTMLElement>(`[data-tour-id="${id}"]`);
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return el;
  }
  return null;
}

export function TutorialSpotlight({
  active,
  suppressed = false,
  targetId,
  fallbackTargetId,
  onTargetRectChange,
}: Props) {
  const [box, setBox] = useState<RectBox | null>(null);

  useEffect(() => {
    if (!active || suppressed || (!targetId && !fallbackTargetId)) {
      setBox(null);
      onTargetRectChange?.(null);
      return;
    }

    let cancelled = false;
    let scrolledEl: HTMLElement | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let observedEl: HTMLElement | null = null;
    let observedIsPrimary = false;
    let retryTimer: number | null = null;
    let rafId: number | null = null;
    let attempts = 0;

    const measure = () => {
      if (cancelled) return;
      const el = findVisibleTarget(targetId, fallbackTargetId);
      if (!el) {
        setBox(null);
        onTargetRectChange?.(null);
        observedEl = null;
        observedIsPrimary = false;
        if (attempts < 12) {
          attempts += 1;
          retryTimer = window.setTimeout(measure, 50);
        }
        return;
      }

      observedIsPrimary = Boolean(targetId && el.getAttribute("data-tour-id") === targetId);

      if (scrolledEl !== el) {
        scrolledEl = el;
        if (el.closest(".panel-body, .citizen-panel-body, .analytics")) {
          el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
        }
      }

      if (observedEl !== el) {
        resizeObserver?.disconnect();
        observedEl = el;
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(measure);
          resizeObserver.observe(el);
        }
      }

      const raw = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const top = Math.max(0, raw.top - PAD);
      const left = Math.max(0, raw.left - PAD);
      const right = Math.min(vw, raw.right + PAD);
      const bottom = Math.min(vh, raw.bottom + PAD);
      const next: RectBox = {
        top,
        left,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
      };
      setBox(next);
      onTargetRectChange?.(raw);

      // Re-measure a couple of times during panel/drawer entrance animations.
      if (attempts < 12) {
        attempts += 1;
        retryTimer = window.setTimeout(measure, 50);
      }
    };

    const scheduleMeasure = () => {
      if (cancelled || rafId != null) return;
      if (observedEl && observedEl.isConnected && observedIsPrimary) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    measure();
    if (typeof MutationObserver !== "undefined" && document.body) {
      mutationObserver = new MutationObserver(scheduleMeasure);
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);

    return () => {
      cancelled = true;
      if (retryTimer != null) window.clearTimeout(retryTimer);
      if (rafId != null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [active, suppressed, targetId, fallbackTargetId, onTargetRectChange]);

  if (!active || suppressed || !box) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const bottomTop = box.top + box.height;
  const rightLeft = box.left + box.width;
  const stripClass = "tutorial-spotlight-strip";

  return (
    <>
      <div
        className={stripClass}
        aria-hidden="true"
        style={{ top: 0, left: 0, width: vw, height: Math.max(0, box.top) }}
      />
      <div
        className={stripClass}
        aria-hidden="true"
        style={{ top: bottomTop, left: 0, width: vw, height: Math.max(0, vh - bottomTop) }}
      />
      <div
        className={stripClass}
        aria-hidden="true"
        style={{ top: box.top, left: 0, width: Math.max(0, box.left), height: box.height }}
      />
      <div
        className={stripClass}
        aria-hidden="true"
        style={{ top: box.top, left: rightLeft, width: Math.max(0, vw - rightLeft), height: box.height }}
      />
      <div
        className="tutorial-spotlight-ring"
        aria-hidden="true"
        style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
      />
    </>
  );
}
