import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Layers,
  ListChecks,
  MapPin,
  Minus,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import type { UiLang } from "../i18n";
import { askTutorialAssistant } from "../services/api";
import { answerLocalTutorialQuestion } from "../tutorial/localQaFallback";
import type { TutorialPortal } from "../tutorial/tutorialConfig";
import type { TutorialController } from "../tutorial/useTutorialController";
import { PhaoBahaMascot } from "./PhaoBahaMascot";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  source?: "gemini" | "fallback" | "local";
}

interface Props {
  portal: TutorialPortal;
  uiLang: UiLang;
  controller: TutorialController;
  targetRect: DOMRect | null;
  suppressed?: boolean;
  hasBottomDock?: boolean;
  avoidBottomDrawer?: boolean;
  liveModeLabel: string;
  uiContextSummary: string;
}

type CornerSlot = "bottom-right" | "top-right" | "bottom-left" | "top-left";

function overlapArea(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number }
): number {
  const w = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return w * h;
}

const TRANSFORM_ORIGINS: Record<CornerSlot, string> = {
  "bottom-right": "95% 100%",
  "top-right": "95% 0%",
  "bottom-left": "5% 100%",
  "top-left": "5% 0%",
};

export function TutorialChatbot({
  portal,
  uiLang,
  controller,
  targetRect,
  suppressed = false,
  hasBottomDock = false,
  avoidBottomDrawer = false,
  liveModeLabel,
  uiContextSummary,
}: Props) {
  const isEn = uiLang === "en";
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [suggestedFollowups, setSuggestedFollowups] = useState<string[]>([]);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, controller.phase, controller.groupIndex, controller.stepIndex, controller.hubOpen, pickerOpen, sending]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const isMobile = viewport.w < 640;
  const bottomOffset = hasBottomDock ? 68 : 16;
  const topOffset = 76;
  const cardOpen =
    !suppressed &&
    (controller.hubOpen ||
      controller.phase === "prompt" ||
      controller.phase === "active" ||
      controller.phase === "group_complete");

  useEffect(() => {
    if (!cardOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.target instanceof Element && e.target.closest("dialog")) return;
      e.preventDefault();
      if (controller.hubOpen) controller.closeHub();
      else controller.closeTutorial();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cardOpen, controller.hubOpen, controller.closeHub, controller.closeTutorial]);

  const placementStyle = useMemo<React.CSSProperties>(() => {
    if (isMobile) {
      const targetIsLow =
        controller.phase === "active" &&
        targetRect != null &&
        !(targetRect.width > viewport.w * 0.75 && targetRect.height > viewport.h * 0.65) &&
        targetRect.top > viewport.h * 0.52;
      if (targetIsLow) {
        return { top: `${topOffset}px`, left: "12px", right: "12px", transformOrigin: "50% 0%" };
      }
      return { bottom: `${hasBottomDock ? 62 : 12}px`, left: "12px", right: "12px", transformOrigin: "90% 100%" };
    }

    const cardW = 382;
    const cardH = 470;
    const isFullStageTarget =
      targetRect != null && targetRect.width > viewport.w * 0.75 && targetRect.height > viewport.h * 0.65;

    let best: CornerSlot = avoidBottomDrawer ? "top-right" : "bottom-right";

    if (controller.phase === "active" && targetRect && !isFullStageTarget) {
      const tBox = {
        left: targetRect.left - 8,
        top: targetRect.top - 8,
        right: targetRect.right + 8,
        bottom: targetRect.bottom + 8,
      };
      const order: CornerSlot[] = avoidBottomDrawer
        ? ["top-right", "top-left", "bottom-right", "bottom-left"]
        : ["bottom-right", "top-right", "bottom-left", "top-left"];
      const slotRects: Record<CornerSlot, { left: number; top: number; right: number; bottom: number }> = {
        "bottom-right": {
          left: viewport.w - 16 - cardW,
          right: viewport.w - 16,
          top: viewport.h - bottomOffset - cardH,
          bottom: viewport.h - bottomOffset,
        },
        "top-right": {
          left: viewport.w - 16 - cardW,
          right: viewport.w - 16,
          top: topOffset,
          bottom: topOffset + cardH,
        },
        "bottom-left": {
          left: 16,
          right: 16 + cardW,
          top: viewport.h - bottomOffset - cardH,
          bottom: viewport.h - bottomOffset,
        },
        "top-left": {
          left: 16,
          right: 16 + cardW,
          top: topOffset,
          bottom: topOffset + cardH,
        },
      };

      let bestArea = Infinity;
      for (const slot of order) {
        const area = overlapArea(slotRects[slot], tBox);
        if (area < bestArea) {
          bestArea = area;
          best = slot;
        }
        if (area === 0) break;
      }
    }

    const origin = TRANSFORM_ORIGINS[best];
    switch (best) {
      case "top-right":
        return { top: `${topOffset}px`, right: "16px", transformOrigin: origin };
      case "bottom-left":
        return { bottom: `${bottomOffset}px`, left: "16px", transformOrigin: origin };
      case "top-left":
        return { top: `${topOffset}px`, left: "16px", transformOrigin: origin };
      default:
        return { bottom: `${bottomOffset}px`, right: "16px", transformOrigin: origin };
    }
  }, [isMobile, controller.phase, targetRect, viewport.w, viewport.h, bottomOffset, topOffset, avoidBottomDrawer, hasBottomDock]);

  if (suppressed) return null;

  const currentGroup = controller.currentGroup;
  const currentStep = controller.currentStep;
  const totalGroups = controller.groups.length;
  const totalSteps = currentGroup?.steps.length ?? 0;
  const nextGroup = controller.groups[controller.groupIndex + 1] ?? null;

  const sendQuestion = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || sending) return;
    setInput("");
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: clean,
    };
    setMessages((prev) => [...prev.slice(-12), userMsg]);
    setSending(true);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const history = messages.slice(-5).map((m) => ({ role: m.role, text: m.text.slice(0, 600) }));

    try {
      const res = await askTutorialAssistant(
        {
          message: clean,
          portal,
          lang: uiLang,
          group_title: currentGroup?.title[uiLang],
          step_title: currentStep?.title[uiLang],
          step_summary: currentStep?.body[uiLang].slice(0, 380),
          live_mode: liveModeLabel,
          ui_context: uiContextSummary.slice(0, 380),
          history,
        },
        ctrl.signal
      );
      if (ctrl.signal.aborted) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "assistant",
          text: res.reply,
          source: res.source,
        },
      ]);
      setSuggestedFollowups(res.suggested_followups ?? []);
    } catch {
      if (ctrl.signal.aborted) return;
      const local = answerLocalTutorialQuestion(clean, {
        portal,
        lang: uiLang,
        stepTitle: currentStep?.title[uiLang],
        liveMode: liveModeLabel,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "assistant",
          text: local.reply,
          source: "local",
        },
      ]);
      setSuggestedFollowups(local.suggestedFollowups);
    } finally {
      if (!ctrl.signal.aborted) setSending(false);
    }
  };

  const isFirstStepOfAll = controller.groupIndex === 0 && controller.stepIndex === 0;
  const isPrompt = !controller.hubOpen && controller.phase === "prompt";
  const isActive = !controller.hubOpen && controller.phase === "active" && currentStep != null;
  const isGroupComplete = !controller.hubOpen && controller.phase === "group_complete";
  const isHub = controller.hubOpen || (!isPrompt && !isActive && !isGroupComplete);

  const progressPct =
    isGroupComplete
      ? 100
      : totalSteps > 0
        ? Math.min(100, Math.round(((controller.stepIndex + 1) / totalSteps) * 100))
        : 0;

  const portalSubtitle =
    portal === "dss"
      ? isEn ? "Map Assistant · Expert Portal" : "Trợ lý bản đồ · Cổng Chuyên gia"
      : isEn ? "Map Assistant · Citizen Portal" : "Trợ lý bản đồ · Cổng Người dân";

  return (
    <>
      {/* Main Phao BaHa Chat Panel (stays mounted while unsuppressed so open & close animate smoothly) */}
      <section
        aria-label={isEn ? "Phao BaHa Guide Assistant" : "Phao BaHa — Trợ lý hướng dẫn"}
        aria-hidden={!cardOpen}
        inert={!cardOpen}
        className={`phao-panel no-print text-xs ${cardOpen ? "is-open" : "is-closed"}`}
        style={placementStyle}
      >
        {/* Header */}
        <div className="phao-top">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={`phao-seal ${sending ? "is-thinking" : ""}`}>
              <PhaoBahaMascot calm={!sending} thinking={sending} className="h-[42px] w-[42px]" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[17px] font-semibold leading-tight tracking-tight text-white">
                Phao BaHa
              </h2>
              <div className="phao-status truncate">{portalSubtitle}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={controller.hubOpen ? controller.closeHub : controller.closeTutorial}
            title={isEn ? "Collapse assistant" : "Thu gọn trợ lý"}
            aria-label={isEn ? "Collapse assistant" : "Thu gọn trợ lý"}
            className="phao-collapse"
          >
            <Minus className="h-5 w-5" />
          </button>

          {(isActive || isGroupComplete) && (
            <div className="phao-progress-track" aria-hidden="true">
              <div className="phao-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>

        {/* Body */}
        <div className="phao-body space-y-3">
          <div className="phao-location">
            <MapPin className="h-3.5 w-3.5 shrink-0" />
            <span className="shrink-0">
              {isEn ? "Lower Ba River" : "Hạ lưu sông Ba"}
            </span>
            {(isActive || isGroupComplete) && (
              <span className="shrink-0 font-mono text-[10.5px] font-semibold opacity-90">
                · {isEn
                  ? `G${controller.groupIndex + 1}/${totalGroups} · S${controller.stepIndex + 1}/${totalSteps}`
                  : `Nhóm ${controller.groupIndex + 1}/${totalGroups} · Bước ${controller.stepIndex + 1}/${totalSteps}`}
              </span>
            )}
          </div>

          {isPrompt && (
            <div className="phao-step-enter space-y-3">
              <div>
                <h3 className="text-[20px] font-semibold leading-snug tracking-tight">
                  {isEn ? "Need a quick guide?" : "Bạn muốn xem hướng dẫn?"}
                </h3>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--phao-quiet)]">
                  {portal === "dss"
                    ? isEn
                      ? "I can walk you step-by-step through each Expert DSS tool group. Pause anytime to try things freely."
                      : "Mình có thể hướng dẫn từng bước theo từng nhóm công cụ chuyên gia. Bạn tạm dừng tự trải nghiệm bất cứ lúc nào."
                    : isEn
                      ? "I can walk you step-by-step through checking flood safety near home. Pause anytime to explore freely."
                      : "Mình có thể hướng dẫn từng bước cách tra cứu an toàn lũ quanh nhà. Bạn tạm dừng tự trải nghiệm bất cứ lúc nào."}
                </p>
              </div>
              <div className="grid gap-1.5">
                <button
                  type="button"
                  onClick={controller.acceptPrompt}
                  className="phao-suggest phao-suggest-primary"
                >
                  <Compass className="h-4 w-4 shrink-0" />
                  <span>{isEn ? "Yes, guide me" : "Có, hướng dẫn tôi"}</span>
                  <ChevronRight className="phao-suggest-tail h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={controller.declinePrompt}
                  className="phao-suggest"
                >
                  <Layers className="h-4 w-4 shrink-0 text-[var(--phao-quiet)]" />
                  <span>{isEn ? "Maybe later" : "Để sau"}</span>
                  <ChevronRight className="phao-suggest-tail h-4 w-4 text-[var(--phao-quiet)]" />
                </button>
              </div>
            </div>
          )}

          {isActive && currentGroup && currentStep && (
            <div key={`${currentGroup.id}-${currentStep.id}`} className="phao-step-card phao-step-enter">
              <div className="text-[11px] font-semibold text-[var(--phao-quiet)]">
                {currentGroup.title[uiLang]}
              </div>
              <div className="mt-0.5 text-[14.5px] font-semibold leading-snug">
                {currentStep.title[uiLang]}
              </div>
              <p className="mt-1.5 text-[13px] opacity-95">{currentStep.body[uiLang]}</p>
              {currentStep.tip && (
                <p className="mt-2 rounded-lg border border-[var(--phao-line)] bg-[var(--phao-paper)] px-2.5 py-1.5 text-[11.5px] text-[var(--phao-quiet)]">
                  {currentStep.tip[uiLang]}
                </p>
              )}
            </div>
          )}

          {isGroupComplete && currentGroup && (
            <div key={`done-${currentGroup.id}`} className="phao-step-enter space-y-2.5">
              <div className="phao-step-card">
                <div className="text-[14px] font-semibold leading-snug">
                  {isEn
                    ? `Finished Group ${controller.groupIndex + 1}: ${currentGroup.title.en}`
                    : `Đã xong Nhóm ${controller.groupIndex + 1}: ${currentGroup.title.vi}`}
                </div>
                <p className="mt-1 text-[12.5px] text-[var(--phao-quiet)]">
                  {nextGroup
                    ? isEn
                      ? `Next up: Group ${controller.groupIndex + 2} — ${nextGroup.title.en}. Continue or explore on your own?`
                      : `Tiếp theo là Nhóm ${controller.groupIndex + 2} — ${nextGroup.title.vi}. Bạn muốn học tiếp hay tự trải nghiệm?`
                    : isEn
                      ? "You completed all feature groups in this portal. Reopen Phao BaHa anytime to replay or ask questions."
                      : "Bạn đã hoàn thành tất cả các nhóm tính năng của cổng này. Có thể mở lại Phao BaHa bất cứ lúc nào để xem lại hoặc hỏi thêm."}
                </p>
              </div>
              <div className="grid gap-1.5">
                {nextGroup ? (
                  <button
                    type="button"
                    onClick={controller.continueNextGroup}
                    className="phao-suggest phao-suggest-primary"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>
                      {isEn
                        ? `Next: Group ${controller.groupIndex + 2}`
                        : `Học tiếp: Nhóm ${controller.groupIndex + 2}`}
                    </span>
                    <ChevronRight className="phao-suggest-tail h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={controller.restartAll}
                    className="phao-suggest phao-suggest-primary"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                    <span>{isEn ? "Replay from Group 1" : "Học lại từ đầu"}</span>
                    <ChevronRight className="phao-suggest-tail h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={controller.declinePrompt}
                  className="phao-suggest"
                >
                  <Pause className="h-3.5 w-3.5 shrink-0 text-[var(--phao-quiet)]" />
                  <span>{isEn ? "Explore on my own" : "Nghỉ / Tự trải nghiệm"}</span>
                  <ChevronRight className="phao-suggest-tail h-4 w-4 text-[var(--phao-quiet)]" />
                </button>
              </div>
            </div>
          )}

          {isHub && (
            <div className="phao-step-enter space-y-2.5">
              <div>
                <h3 className="text-[19px] font-semibold leading-snug tracking-tight">
                  {isEn ? "What would you like to view?" : "Bạn muốn xem gì?"}
                </h3>
                <p className="mt-1 text-[12.5px] text-[var(--phao-quiet)]">
                  {isEn
                    ? "Pick a guide shortcut below or ask anything about this map."
                    : "Chọn nhanh một mục hướng dẫn bên dưới hoặc hỏi mình về bản đồ này."}
                </p>
              </div>
              <div className="grid gap-1.5">
                {controller.hasUnfinishedProgress && (
                  <button
                    type="button"
                    onClick={controller.resumeTutorial}
                    className="phao-suggest phao-suggest-primary"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>{isEn ? "Resume current guide" : "Học tiếp hướng dẫn"}</span>
                    <ChevronRight className="phao-suggest-tail h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded={pickerOpen}
                  onClick={() => setPickerOpen((v) => !v)}
                  className="phao-suggest"
                >
                  <ListChecks className="h-4 w-4 shrink-0 text-[var(--phao-quiet)]" />
                  <span>{isEn ? "Pick a feature group" : "Chọn lại 1 nhóm để xem"}</span>
                  <ChevronRight
                    className={`phao-suggest-tail h-4 w-4 text-[var(--phao-quiet)] transition-transform ${
                      pickerOpen ? "rotate-90" : ""
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={controller.restartAll}
                  className="phao-suggest"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0 text-[var(--phao-quiet)]" />
                  <span>{isEn ? "Restart from Group 1" : "Học lại từ đầu"}</span>
                  <ChevronRight className="phao-suggest-tail h-4 w-4 text-[var(--phao-quiet)]" />
                </button>
              </div>

              {pickerOpen && (
                <div className="phao-step-enter space-y-1 rounded-xl border border-[var(--phao-line)] bg-[var(--phao-suggest-bg)] p-1.5">
                  {controller.groups.map((grp, idx) => {
                    const done = controller.completedGroupIds.includes(grp.id);
                    return (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => controller.startGroup(idx)}
                        className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--phao-suggest-hover)]"
                      >
                        <span
                          className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            done
                              ? "bg-emerald-600 text-white"
                              : "border border-[var(--phao-border)] text-[var(--phao-quiet)]"
                          }`}
                        >
                          {done ? <Check className="h-2.5 w-2.5" /> : idx + 1}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[12px] font-semibold">{grp.title[uiLang]}</span>
                          <span className="block text-[11px] text-[var(--phao-quiet)]">{grp.shortDesc[uiLang]}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Free-text Q&A transcript */}
          {messages.length > 0 && (
            <div className="space-y-2 pt-1" role="log" aria-live="polite">
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`phao-msg ${m.role === "user" ? "is-user" : ""}`}>
                    <div className="whitespace-pre-wrap text-[12.5px]">{m.text}</div>
                    {m.role === "assistant" && m.source && (
                      <div className="mt-1 text-[10px] text-[var(--phao-quiet)]">
                        {m.source === "gemini"
                          ? "AI · Gemini"
                          : isEn
                            ? "Built-in quick help"
                            : "Trợ giúp sẵn trên máy"}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {sending && (
            <div className="phao-typing" role="status">
              <span className="sr-only">{isEn ? "Phao BaHa is typing" : "Phao BaHa đang soạn tin"}</span>
              <i />
              <i />
              <i />
            </div>
          )}

          {suggestedFollowups.length > 0 && !sending && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {suggestedFollowups.slice(0, 3).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => sendQuestion(q)}
                  className="rounded-full border border-[var(--phao-suggest-border)] bg-[var(--phao-suggest-bg)] px-2.5 py-0.5 text-[11px] text-[var(--phao-quiet)] transition-colors hover:bg-[var(--phao-suggest-hover)] hover:text-[var(--phao-ink)]"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Step Controls */}
        {isActive && (
          <div className="phao-controls">
            <button
              type="button"
              disabled={isFirstStepOfAll}
              onClick={controller.prevStep}
              className="phao-ctrl-btn"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>{isEn ? "Back" : "Quay lại"}</span>
            </button>
            <button
              type="button"
              onClick={controller.nextStep}
              className="phao-ctrl-btn is-primary"
            >
              <span>{isEn ? "Next" : "Tiếp theo"}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={controller.pauseTutorial}
              className="phao-ctrl-btn"
            >
              <Pause className="h-3 w-3" />
              <span>{isEn ? "Pause" : "Tạm dừng"}</span>
            </button>
            <button
              type="button"
              onClick={controller.closeTutorial}
              className="phao-ctrl-btn"
            >
              <X className="h-3 w-3" />
              <span>{isEn ? "Close" : "Đóng"}</span>
            </button>
          </div>
        )}

        {/* Composer Footer */}
        <div className="phao-foot">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="phao-composer"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              maxLength={400}
              aria-label={isEn ? "Ask about this map" : "Hỏi về bản đồ hoặc cách dùng"}
              placeholder={isEn ? "Ask about the map..." : "Hỏi về bản đồ..."}
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label={isEn ? "Send question" : "Gửi câu hỏi"}
              className="phao-send"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </form>
          <small className="mt-1.5 block text-center text-[10px] text-[var(--phao-quiet)]">
            {isEn ? "Phao BaHa · Interactive Guide" : "Phao BaHa · Trợ lý hướng dẫn"}
          </small>
        </div>
      </section>

      {/* Collapsed State 1: Paused Resume Pill */}
      {!cardOpen && controller.phase === "paused" && (
        <div
          className="phao-resume-pill no-print text-xs"
          style={{ bottom: `${bottomOffset}px`, right: "16px" }}
        >
          <PhaoBahaMascot calm className="h-7 w-7 shrink-0" />
          <button
            type="button"
            onClick={controller.resumeTutorial}
            className="inline-flex items-center gap-1.5 font-semibold text-[var(--phao-ink)] hover:underline"
          >
            <Play className="h-3.5 w-3.5 fill-current text-[var(--phao-deep)] dark:text-[var(--phao-aqua)]" />
            <span>
              {isEn
                ? `Resume guide · G${controller.groupIndex + 1} · ${controller.stepIndex + 1}/${totalSteps}`
                : `Tiếp tục hướng dẫn · Nhóm ${controller.groupIndex + 1} · Bước ${controller.stepIndex + 1}/${totalSteps}`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPickerOpen(false);
              controller.openChatbot();
            }}
            title={isEn ? "Open Phao BaHa chat" : "Mở khung chat Phao BaHa"}
            aria-label={isEn ? "Open Phao BaHa chat" : "Mở khung chat Phao BaHa"}
            className="rounded-lg p-1 text-[var(--phao-quiet)] hover:bg-[var(--phao-suggest-hover)] hover:text-[var(--phao-ink)]"
          >
            <Compass className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={controller.declinePrompt}
            title={isEn ? "Hide pill" : "Ẩn thanh này"}
            aria-label={isEn ? "Hide pill" : "Ẩn thanh này"}
            className="rounded-lg p-1 text-[var(--phao-quiet)] hover:bg-[var(--phao-suggest-hover)] hover:text-[var(--phao-ink)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Collapsed State 2: Idle Floating Phao BaHa Launcher */}
      {!cardOpen && controller.phase !== "paused" && (
        <button
          type="button"
          onClick={() => {
            setPickerOpen(false);
            controller.openChatbot();
          }}
          title={isEn ? "Open Phao BaHa Assistant" : "Mở trợ lý Phao BaHa"}
          aria-label={isEn ? "Open Phao BaHa Assistant" : "Mở trợ lý Phao BaHa"}
          aria-expanded={cardOpen}
          className="phao-launcher no-print"
          style={{ bottom: `${bottomOffset}px`, right: "16px" }}
        >
          <PhaoBahaMascot className="h-11 w-11" />
          {!controller.allCompleted && (
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border border-white bg-[#f08a53]"
            />
          )}
        </button>
      )}
    </>
  );
}
