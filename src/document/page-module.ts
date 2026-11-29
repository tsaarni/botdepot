/** Pure data shapes shared between the MDX compiler and vendored `yapparatus` web components. */

/** One entry of a `<FileTree>`, parsed from its Markdown list at compile time. */
export interface FileTreeEntry {
  name: string;
  kind: "directory" | "file" | "more";
  /** Words after the name, shown beside it. */
  comment?: string;
  /** Written in bold: the entry the text is about. */
  highlight?: boolean;
  children?: FileTreeEntry[];
}

/** The kinds of GitHub alert, as `> [!NOTE]` writes them. */
export const alertKinds = ["note", "tip", "important", "warning", "caution"] as const;

/** One of `alertKinds`. */
export type AlertKind = (typeof alertKinds)[number];
