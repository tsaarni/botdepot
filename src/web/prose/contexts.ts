/** Minimal prose contexts shim for vendored `yapparatus` components. */
import { createContext } from "react";

/** Inside a figure, which already draws the frame, so content inside draws none of its own. */
export const InFigureContext = createContext(false);
