import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  TUTORIAL_GROUPS,
  type TutorialGroup,
  type TutorialPanelAction,
  type TutorialPortal,
  type TutorialStep,
} from "./tutorialConfig";

const STORAGE_KEY = "baha_tutorial_state_v1";

export type TutorialPhase = "prompt" | "active" | "group_complete" | "paused" | "idle";

interface PersistedPortalState {
  promptSeen: boolean;
  phase: TutorialPhase;
  groupIndex: number;
  stepIndex: number;
  completedGroupIds: string[];
}

type PersistedMap = Partial<Record<TutorialPortal, PersistedPortalState>>;

function readAllState(): PersistedMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as PersistedMap) : {};
  } catch {
    return {};
  }
}

function writePortalState(portal: TutorialPortal, state: PersistedPortalState) {
  try {
    const all = readAllState();
    all[portal] = state;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage errors
  }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function loadInitialPortalState(portal: TutorialPortal, groups: TutorialGroup[]): PersistedPortalState {
  const saved = readAllState()[portal];
  if (!saved) {
    return {
      promptSeen: false,
      phase: "idle",
      groupIndex: 0,
      stepIndex: 0,
      completedGroupIds: [],
    };
  }
  const safeGroup = clamp(Number.isFinite(saved.groupIndex) ? saved.groupIndex : 0, 0, Math.max(0, groups.length - 1));
  const maxStep = Math.max(0, (groups[safeGroup]?.steps.length ?? 1) - 1);
  const safeStep = clamp(Number.isFinite(saved.stepIndex) ? saved.stepIndex : 0, 0, maxStep);
  const validPhase: TutorialPhase =
    saved.phase === "active"
      ? "paused"
      : saved.phase === "group_complete" || saved.phase === "paused"
        ? "paused"
        : "idle";
  return {
    promptSeen: Boolean(saved.promptSeen),
    phase: validPhase,
    groupIndex: safeGroup,
    stepIndex: safeStep,
    completedGroupIds: Array.isArray(saved.completedGroupIds) ? saved.completedGroupIds.filter((id) => typeof id === "string") : [],
  };
}

export interface TutorialController {
  portal: TutorialPortal;
  groups: TutorialGroup[];
  phase: TutorialPhase;
  hubOpen: boolean;
  groupIndex: number;
  stepIndex: number;
  currentGroup: TutorialGroup | null;
  currentStep: TutorialStep | null;
  completedGroupIds: string[];
  allCompleted: boolean;
  hasUnfinishedProgress: boolean;
  acceptPrompt: () => void;
  declinePrompt: () => void;
  nextStep: () => void;
  prevStep: () => void;
  pauseTutorial: () => void;
  resumeTutorial: () => void;
  closeTutorial: () => void;
  openChatbot: () => void;
  closeHub: () => void;
  startGroup: (idx: number) => void;
  continueNextGroup: () => void;
  restartAll: () => void;
}

export function useTutorialController(
  portal: TutorialPortal,
  onPanelAction: (action: TutorialPanelAction) => void
): TutorialController {
  const groups = useMemo(() => TUTORIAL_GROUPS[portal], [portal]);
  const [state, setState] = useState<PersistedPortalState>(() => loadInitialPortalState(portal, groups));
  const [hubOpen, setHubOpen] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const onPanelActionRef = useRef(onPanelAction);
  onPanelActionRef.current = onPanelAction;

  // Persist changes
  useEffect(() => {
    writePortalState(portal, state);
  }, [portal, state]);

  // If user switches portal while active, pause gracefully so returning shows Resume pill.
  useEffect(() => {
    return () => {
      if (stateRef.current.phase === "active") {
        writePortalState(portal, { ...stateRef.current, phase: "paused" });
      }
    };
  }, [portal]);

  const currentGroup = groups[state.groupIndex] ?? null;
  const currentStep = currentGroup?.steps[state.stepIndex] ?? null;

  // Trigger panel action whenever an active step is entered/resumed.
  useEffect(() => {
    if (state.phase === "active" && currentStep?.panelAction) {
      onPanelActionRef.current(currentStep.panelAction);
    }
  }, [state.phase, state.groupIndex, state.stepIndex, currentStep]);

  const allCompleted = useMemo(
    () => groups.length > 0 && groups.every((g) => state.completedGroupIds.includes(g.id)),
    [groups, state.completedGroupIds]
  );

  const hasUnfinishedProgress = !allCompleted && (state.phase === "paused" || state.phase === "group_complete" || state.completedGroupIds.length > 0);

  const acceptPrompt = useCallback(() => {
    setHubOpen(false);
    setState((prev) => ({
      ...prev,
      promptSeen: true,
      phase: "active",
      groupIndex: 0,
      stepIndex: 0,
    }));
  }, []);

  const declinePrompt = useCallback(() => {
    setHubOpen(false);
    setState((prev) => ({
      ...prev,
      promptSeen: true,
      phase: "idle",
    }));
  }, []);

  const nextStep = useCallback(() => {
    setState((prev) => {
      const grp = groups[prev.groupIndex];
      if (!grp) return { ...prev, phase: "idle" };
      if (prev.stepIndex < grp.steps.length - 1) {
        return { ...prev, phase: "active", stepIndex: prev.stepIndex + 1 };
      }
      const completed = prev.completedGroupIds.includes(grp.id)
        ? prev.completedGroupIds
        : [...prev.completedGroupIds, grp.id];
      return {
        ...prev,
        phase: "group_complete",
        completedGroupIds: completed,
      };
    });
  }, [groups]);

  const prevStep = useCallback(() => {
    setState((prev) => {
      if (prev.stepIndex > 0) {
        return { ...prev, phase: "active", stepIndex: prev.stepIndex - 1 };
      }
      if (prev.groupIndex > 0) {
        const prevGrp = groups[prev.groupIndex - 1];
        return {
          ...prev,
          phase: "active",
          groupIndex: prev.groupIndex - 1,
          stepIndex: Math.max(0, (prevGrp?.steps.length ?? 1) - 1),
        };
      }
      return prev;
    });
  }, [groups]);

  const pauseTutorial = useCallback(() => {
    setHubOpen(false);
    setState((prev) => ({
      ...prev,
      promptSeen: true,
      phase: "paused",
    }));
  }, []);

  const resumeTutorial = useCallback(() => {
    setHubOpen(false);
    setState((prev) => {
      if (prev.phase === "group_complete") {
        const nextIdx = groups.findIndex((g) => !prev.completedGroupIds.includes(g.id));
        if (nextIdx >= 0) {
          return { ...prev, promptSeen: true, phase: "active", groupIndex: nextIdx, stepIndex: 0 };
        }
        return { ...prev, promptSeen: true, phase: "active", groupIndex: 0, stepIndex: 0 };
      }
      return { ...prev, promptSeen: true, phase: "active" };
    });
  }, [groups]);

  const closeTutorial = useCallback(() => {
    setHubOpen(false);
    setState((prev) => ({
      ...prev,
      promptSeen: true,
      phase: prev.phase === "active" ? "paused" : "idle",
    }));
  }, []);

  const openChatbot = useCallback(() => {
    if (!stateRef.current.promptSeen) {
      setState((prev) => ({ ...prev, phase: "prompt" }));
      return;
    }
    setHubOpen(true);
  }, []);

  const closeHub = useCallback(() => {
    setHubOpen(false);
  }, []);

  const startGroup = useCallback(
    (idx: number) => {
      const safeIdx = clamp(idx, 0, Math.max(0, groups.length - 1));
      setHubOpen(false);
      setState((prev) => ({
        ...prev,
        promptSeen: true,
        phase: "active",
        groupIndex: safeIdx,
        stepIndex: 0,
      }));
    },
    [groups.length]
  );

  const continueNextGroup = useCallback(() => {
    setHubOpen(false);
    setState((prev) => {
      const nextIdx = prev.groupIndex + 1;
      if (nextIdx < groups.length) {
        return { ...prev, promptSeen: true, phase: "active", groupIndex: nextIdx, stepIndex: 0 };
      }
      return { ...prev, promptSeen: true, phase: "idle" };
    });
  }, [groups.length]);

  const restartAll = useCallback(() => {
    setHubOpen(false);
    setState({
      promptSeen: true,
      phase: "active",
      groupIndex: 0,
      stepIndex: 0,
      completedGroupIds: [],
    });
  }, []);

  return {
    portal,
    groups,
    phase: state.phase,
    hubOpen,
    groupIndex: state.groupIndex,
    stepIndex: state.stepIndex,
    currentGroup,
    currentStep,
    completedGroupIds: state.completedGroupIds,
    allCompleted,
    hasUnfinishedProgress,
    acceptPrompt,
    declinePrompt,
    nextStep,
    prevStep,
    pauseTutorial,
    resumeTutorial,
    closeTutorial,
    openChatbot,
    closeHub,
    startGroup,
    continueNextGroup,
    restartAll,
  };
}
