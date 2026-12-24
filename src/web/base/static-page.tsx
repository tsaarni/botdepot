/** Whether the page is static HTML, rendered once in Node, and what then waits for its script. */
import { createContext, type ReactNode, useContext } from "react";

/**
 * True in an exported document. Components then show at once what a reader would otherwise open,
 * and leave out what only a script can work, or keep it in `ScriptOnly`. The app never sets it.
 */
export const StaticPageContext = createContext(false);

/**
 * Controls that need a script. A static page holds them in a `<template>`, which shows nothing,
 * and its script puts them in place.
 */
export function ScriptOnly({ children }: { children: ReactNode }) {
  return useContext(StaticPageContext) ? <template>{children}</template> : children;
}
