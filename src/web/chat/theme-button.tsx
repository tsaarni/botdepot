/** Header button that cycles the theme between System, Light, and Dark. */
import { type ThemeChoice, useThemeChoice } from "../appearance.ts";
import { AppIcon } from "../controls/app-icon.tsx";
import { Button } from "../controls/button.tsx";

const themeNames: Record<ThemeChoice, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

const nextTheme: Record<ThemeChoice, ThemeChoice> = {
  system: "light",
  light: "dark",
  dark: "system",
};

/** Cycles between System, Light, and Dark appearance. */
export function ThemeButton() {
  const [choice, setChoice] = useThemeChoice();
  const label = `Theme: ${themeNames[choice]}. Switch to ${themeNames[nextTheme[choice]]}`;
  return (
    <Button
      className="theme-switch"
      variant="icon"
      size="small"
      aria-label={label}
      title={label}
      onClick={() => setChoice(nextTheme[choice])}
    >
      <AppIcon name={choice} size={16} />
    </Button>
  );
}
