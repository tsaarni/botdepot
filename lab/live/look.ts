/** Prints what matters about a page, an element, a session, or a reply, in a few lines. */
import type { Locator, Page } from "@playwright/test";
import type { TimelineItem } from "../../src/protocol/ws-ui.ts";
import { isPage, outlineOf, settle } from "./browser.ts";
import { type Cost, type Reply, Session } from "./session.ts";

/**
 * Prints the outline of a page, the place and size of each element that a locator matches with the
 * CSS `styles` named, or a line for each step of a session or a reply. Fails when a locator matches
 * nothing.
 */
export async function look(
  what: Page | Locator | Session | Reply,
  styles: string[] = [],
): Promise<void> {
  if (what instanceof Session) {
    printItems(what.items);
    console.log([`@${what.name} is ${what.status}`, ...costOf(what)].join(", "));
  } else if ("stopped" in what) {
    printItems(what.items);
    console.log([what.stopped, `${what.seconds.toFixed(1)} s`, ...costOf(what)].join(", "));
  } else if (isPage(what)) {
    await settle(what);
    console.log(await outlineOf(what));
  } else await lookAtElements(what, styles);
}

export const amountOf = ({ amount, unit }: Cost) => `${+amount.toFixed(4)} ${unit}`;
const costOf = ({ cost }: { cost?: Cost }) => (cost ? [amountOf(cost)] : []);

function printItems(items: readonly TimelineItem[]): void {
  const most = 160;
  const print = (name: string, text: string) => {
    const line = text.trim().replace(/\s+/g, " ");
    console.log(`${name}: ${line.length > most ? `${line.slice(0, most)}…` : line}`);
  };
  for (const item of items) {
    if (item.kind === "user_message") print("user", item.text);
    if (item.kind === "agent_thought") print("thought", item.text);
    if (item.kind === "agent_message")
      print(item.from?.to ? `${item.from.name} to ${item.from.to}` : "agent", item.text);
    if (item.kind === "tool_call") print(`tool (${item.toolCall.status})`, item.toolCall.title);
    if (item.kind === "notice") print("notice", item.message);
  }
}

async function lookAtElements(locator: Locator, styles: string[]): Promise<void> {
  await settle(locator.page());
  const found = await locator.evaluateAll(
    (elements, names) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        const css = getComputedStyle(element);
        const [x, y, w, h] = [box.x, box.y, box.width, box.height].map((v) => +v.toFixed(1));
        const values = names.map((name) => `${name}: ${css.getPropertyValue(name) || "unknown"}`);
        const size = w || h ? `${w}×${h} at ${x},${y}` : "not shown";
        return [size, ...values].join("; ");
      }),
    styles.map((name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)),
  );
  const most = 8;
  if (!found.length) throw new Error(`look: nothing matches ${locator}`);
  for (const line of found.slice(0, most)) console.log(`${locator}: ${line}`);
  if (found.length > most) console.log(`${locator}: and ${found.length - most} more`);
}
