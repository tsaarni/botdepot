/** Header button that cycles each turn's work steps: folded, steps (thoughts/narration), or tool cards. */
import { AppIcon, type AppIconName } from "../../base/controls/app-icon.tsx";
import { Button } from "../../base/controls/button.tsx";
import {
  nextStepsMode,
  type StepsMode,
  setStepsMode,
  useStepsMode,
} from "../../data/state/step-folding.ts";

const META: Record<StepsMode, { icon: AppIconName; label: string; title: string }> = {
  folded: {
    icon: "stepsFolded",
    label: "Show work steps",
    title: "Work steps folded — click to show steps",
  },
  steps: {
    icon: "stepsTree",
    label: "Show tool calls",
    title: "Work steps shown — click to show tool calls",
  },
  tools: {
    icon: "stepsShown",
    label: "Fold work steps",
    title: "Tool calls shown — click to fold work steps",
  },
};

/** Cycles between folding work steps, showing thoughts and narration, and showing tool call cards. */
export function StepsButton() {
  const mode = useStepsMode();
  const { icon, label, title } = META[mode];
  return (
    <Button
      className="steps-switch"
      data-ui-spot="steps-toggle"
      variant="icon"
      size="small"
      aria-label={label}
      title={title}
      onClick={() => setStepsMode(nextStepsMode(mode))}
    >
      <AppIcon name={icon} size={16} />
    </Button>
  );
}
