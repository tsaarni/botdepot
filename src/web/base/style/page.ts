/** The fonts, global styles, and root typography that the app and exported documents share. */
import "@fontsource-variable/inter/standard.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "temml/dist/Temml-Local.css";
import "./styles.css";
import * as stylex from "@stylexjs/stylex";
import { fontSize, lineHeight, theme } from "./theme.stylex.ts";

/** Goes on the `<html>` element. */
export const page = stylex.create({
  root: {
    colorScheme: theme.colorScheme,
    backgroundColor: theme.canvas,
    color: theme.textBody,
    fontFamily: theme.sans,
    fontSize: fontSize.base,
    lineHeight: lineHeight.normal,
    fontSynthesis: "none",
    fontOpticalSizing: "auto",
    fontVariantLigatures: "none",
    textRendering: "optimizeLegibility",
    WebkitFontSmoothing: "antialiased",
    accentColor: theme.accent,
    scrollbarColor: `${theme.borderStrong} ${theme.canvas}`,
    "::selection": {
      color: theme.text,
      backgroundColor: `color-mix(in srgb, ${theme.accent} 35%, ${theme.canvas})`,
    },
  },
});
