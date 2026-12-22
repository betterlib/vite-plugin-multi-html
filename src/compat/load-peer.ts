import { pluginError } from "../messages";

const isMissing = (error: unknown, name: string) =>
  error instanceof Error &&
  "code" in error &&
  ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(String(error.code)) &&
  error.message.includes(`'${name}'`);

/** Returns undefined only if the package itself is not installed. */
export const loadOptionalPeer = async <Module>(
  name: string,
  load: () => Promise<Module>
) => {
  try {
    return await load();
  } catch (error) {
    if (isMissing(error, name)) return undefined;
    throw pluginError(`${name} could not be loaded.`, error);
  }
};
