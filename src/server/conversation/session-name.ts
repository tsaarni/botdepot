/** `sessionName`, the `@name` a session goes by in team chats. */

/**
 * A session's name without the `@`: its title in lowercase, with each run of other characters as
 * `-`, so "Attach reconnect" is `attach-reconnect`. A title with no letters or digits is `session`.
 */
export function sessionName(title: string): string {
  const name = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name || "session";
}
