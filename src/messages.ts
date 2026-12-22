export const PLUGIN_NAME = "vite-plugin-multi-html";

export const prefixed = (message: string) => `[${PLUGIN_NAME}] ${message}`;

export const pluginError = (message: string, cause?: unknown) =>
  new Error(prefixed(message), cause === undefined ? undefined : { cause });

/** Unknown options are errors, because ignoring them would hide a typo or a setting that is not supported. */
export const assertKnownOptions = (
  label: string,
  options: object,
  known: readonly string[],
  hints: Readonly<Record<string, string>> = {}
) => {
  for (const key of Object.keys(options)) {
    if (known.includes(key)) continue;
    const hint = Object.hasOwn(hints, key)
      ? hints[key]
      : `Known options: ${known.join(", ")}.`;
    throw pluginError(`Unknown option "${key}" in ${label}. ${hint}`);
  }
};
