/** Browser entry: installs root typography, theme, and mounts the React application. */
import * as stylex from "@stylexjs/stylex";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { page } from "../base/style/page.ts";
import { installColorScheme } from "../data/state/appearance.ts";
import { App } from "./app.tsx";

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
