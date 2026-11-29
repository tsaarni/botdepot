/** `copyTitle`, the name BotDepot gives a session copy; the user renames it from the title bar. */

/** A copy's name: "*title* (copy)", then "(copy 2)" and on, the first that no session has. */
export function copyTitle(title: string, taken: Set<string>): string {
  let name = `${title} (copy)`;
  for (let n = 2; taken.has(name); n++) name = `${title} (copy ${n})`;
  return name;
}
