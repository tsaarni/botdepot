/** Browser entry: installs root typography, theme, and mounts the React application. */
import "@fontsource-variable/inter/standard.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "temml/dist/Temml-Local.css";
import "../base/style/styles.css";
import * as stylex from "@stylexjs/stylex";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { fontSize, lineHeight, theme } from "../base/style/theme.stylex.ts";
import { installColorScheme } from "../data/state/appearance.ts";
import { App } from "./app.tsx";

const page = stylex.create({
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

const rootStyle = stylex.props(page.root);
if (rootStyle.className) {
  document.documentElement.classList.add(...rootStyle.className.split(" "));
}

installColorScheme();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
