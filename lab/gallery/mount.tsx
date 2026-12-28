/** `mount`: shows a component as a page with the app's fonts, root styles, and color scheme, and with sample sessions in its store. */
import * as stylex from "@stylexjs/stylex";
import { type ComponentType, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { page } from "../../src/web/base/style/page.ts";
import { applyColorScheme, installColorScheme } from "../../src/web/data/state/appearance.ts";
import { connectSampleServer } from "./sample-server.ts";

export function mount(Page: ComponentType): void {
  const classes = stylex.props(page.root).className ?? "";
  document.documentElement.classList.add(...classes.split(" ").filter(Boolean));
  // BotDepot opens a submitted page with its theme in the address.
  const asked = new URLSearchParams(location.search).get("theme");
  const scheme = asked === "light" || asked === "dark" ? asked : "system";
  installColorScheme();
  // Now, since the sample server tells it only after the first paint.
  applyColorScheme(scheme);
  connectSampleServer(scheme);
  const root = document.getElementById("root");
  if (!root) throw new Error("The page has no root element");
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>,
  );
}
