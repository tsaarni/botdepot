/** Whether the message around a component is still streaming. */
import { createContext } from "react";

/**
 * True while the message is still streaming, so a component can wait, such as for an artifact the
 * agent has not submitted yet.
 */
export const StreamingContext = createContext(false);
