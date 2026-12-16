/** `readOption`, the one way `botdepot` subcommands read `--name value` and `--name=value`. */

/**
 * The value of option `name` at `argv[i]` and the index after it, or undefined when `argv[i]` is
 * not that option. Throws `Missing value for --name` on a missing or blank value.
 */
export function readOption(
  argv: string[],
  i: number,
  name: string,
): { value: string; next: number } | undefined {
  const flag = `--${name}`;
  const arg = argv[i];
  let value: string | undefined;
  let next = i + 1;
  if (arg === flag) {
    value = argv[i + 1];
    next = i + 2;
  } else if (arg?.startsWith(`${flag}=`)) {
    value = arg.slice(flag.length + 1);
  } else {
    return undefined;
  }
  if (!value?.trim()) throw new Error(`Missing value for ${flag}`);
  return { value, next };
}
