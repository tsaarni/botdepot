/** The theme colors that the SVG of a figure reads, so that a theme switch needs no new drawing. */
import * as stylex from "@stylexjs/stylex";
import { theme } from "../../base/style/theme.stylex.ts";

const styles = stylex.create({
  colors: {
    "--diagram-text": theme.text,
    "--diagram-textBody": theme.textBody,
    "--diagram-textMuted": theme.textMuted,
    "--diagram-canvas": theme.canvas,
    "--diagram-surface": theme.surface,
    "--diagram-surfaceRaised": theme.surfaceRaised,
    "--diagram-surfaceHover": theme.surfaceHover,
    "--diagram-diagramShade": theme.diagramShade,
    "--diagram-borderControl": theme.borderControl,
    "--diagram-borderStrong": theme.borderStrong,
    "--diagram-border": theme.border,
    "--diagram-accent": theme.accent,
    "--diagram-accentSurface": theme.accentSurface,
    "--diagram-warning": theme.warning,
    "--diagram-warningSurface": theme.warningSurface,
    "--diagram-error": theme.error,
    "--diagram-errorSurface": theme.errorSurface,
    "--diagram-success": theme.success,
    "--diagram-category1": theme.category1,
    "--diagram-category1Surface": theme.category1Surface,
    "--diagram-category2": theme.category2,
    "--diagram-category2Surface": theme.category2Surface,
    "--diagram-category3": theme.category3,
    "--diagram-category3Surface": theme.category3Surface,
    "--diagram-category4": theme.category4,
    "--diagram-category4Surface": theme.category4Surface,
    "--diagram-codeText": theme.codeText,
    "--diagram-codeComment": theme.codeComment,
    "--diagram-codeKeyword": theme.codeKeyword,
    "--diagram-codeString": theme.codeString,
    "--diagram-codeFunction": theme.codeFunction,
    "--diagram-codeConstant": theme.codeConstant,
    "--diagram-codeType": theme.codeType,
    "--diagram-codeTag": theme.codeTag,
  },
});

/** For the element that hosts the SVG. */
export const diagramColors = styles.colors;
