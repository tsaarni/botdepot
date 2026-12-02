/**
 * The small botdepot mark: a robot peeking out of a box, as a line icon in `currentColor`. The
 * favicon in `index.html` is the same drawing; change both together.
 */

/** The mark at `size` pixels; it takes its color from the surrounding text color. */
export function LogoMark({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 11.6V6.6A2.6 2.6 0 0 1 9.6 4h4.8A2.6 2.6 0 0 1 17 6.6v5" />
      <path d="M12 4V2.2" />
      <path d="M10 7.6v.9M14 7.6v.9" />
      <path d="M3 11l9 2 9-2v8l-9 3-9-3z" />
      <path d="M12 13v9" />
    </svg>
  );
}
