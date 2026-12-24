/** Whether the page is static HTML: rendered once in Node, with no script to run its controls. */
import { createContext } from "react";

/**
 * True in an exported document. Components then leave out what only a script can work, such as
 * buttons, and show at once what a reader would otherwise open. The app never sets it.
 */
export const StaticPageContext = createContext(false);
