/** Browser entry: installs root typography, theme, and mounts the React application. */
import "@fontsource-variable/inter/standard.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "temml/dist/Temml-Local.css";
import "./style/styles.css";
import * as stylex from "@stylexjs/stylex";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";
import { installColorScheme } from "./state/appearance.ts";
import { fontSize, lineHeight, theme } from "./style/theme.stylex.ts";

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
