/** Header button that shows or folds every turn's work steps (thoughts and tool calls). */
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";
import { setStepsFolded, useStepsFolded } from "../step-folding.ts";

/** Toggles between showing each turn's work steps and folding them under one line. */
export function StepsButton() {
  const folded = useStepsFolded();
  const label = folded ? "Show work steps" : "Fold work steps";
  return (
    <Button
      className="steps-switch"
      variant="icon"
      size="small"
      aria-label={label}
      aria-pressed={folded}
      title={label}
      onClick={() => setStepsFolded(!folded)}
    >
      <AppIcon name={folded ? "stepsFolded" : "stepsShown"} size={16} />
    </Button>
  );
}
