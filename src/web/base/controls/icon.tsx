/** The Icon component, which draws an imported icon at a size. */

import * as stylex from "@stylexjs/stylex";
import type { ComponentType, SVGProps } from "react";

const styles = stylex.create({
  icon: (size: number) => ({
    width: size,
    height: size,
    flexShrink: 0,
    display: "inline-block",
    verticalAlign: "-0.15em",
    color: "inherit",
  }),
});

export interface IconProps {
  /** An imported `~icons` component. */
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Width and height in px. Default: 20. */
  size?: number;
}

/** An icon as an inline SVG in the color of the text, hidden from screen readers. */
export function Icon({ icon: Svg, size = 20 }: IconProps) {
  return (
    <Svg
      {...stylex.props(styles.icon(size))}
      width={size}
      height={size}
      aria-hidden={true}
      focusable="false"
    />
  );
}
