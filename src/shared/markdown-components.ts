/** The components a message's Markdown may use; the server keeps only these, the browser draws them. */
export const markdownComponentNames = [
  "Icon",
  "SessionStatus",
  "Diagram",
  "Animation",
  "Excerpt",
  "FileTree",
  "Columns",
  "Panel",
] as const;

export type MarkdownComponentName = (typeof markdownComponentNames)[number];
