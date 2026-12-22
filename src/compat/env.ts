import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { loadEnv, type ResolvedConfig } from "vite";

const envFileNames = (mode: string) => [
  ".env",
  ".env.local",
  `.env.${mode}`,
  `.env.${mode}.local`,
];

/** Searches upwards like vite-plugin-html, but never above the working directory. */
const findEnvDirectory = (start: string, mode: string): string | undefined => {
  const hasEnvFile = envFileNames(mode).some((name) =>
    existsSync(path.join(start, name))
  );
  if (hasEnvFile) return start;
  const parent = path.dirname(start);
  const fromWorkingDirectory = path.relative(process.cwd(), parent);
  const isAbove =
    fromWorkingDirectory.startsWith("..") ||
    path.isAbsolute(fromWorkingDirectory);
  return parent === start || isAbove
    ? undefined
    : findEnvDirectory(parent, mode);
};

/** Reads every variable that is written in the `.env` files, whatever its prefix. */
export const readEnvFiles = ({
  envDir,
  root,
  mode,
}: Pick<ResolvedConfig, "envDir" | "root" | "mode">) => {
  if (envDir === false) return {};
  const directory = findEnvDirectory(path.resolve(envDir || root), mode);
  if (directory === undefined) return {};
  const keys = new Set(
    envFileNames(mode)
      .map((name) => path.join(directory, name))
      .filter((file) => existsSync(file))
      .flatMap((file) => Object.keys(parseEnv(readFileSync(file, "utf8"))))
  );
  // loadEnv expands references, but with an empty prefix it also returns all of process.env.
  const values = loadEnv(mode, directory, "");
  return Object.fromEntries(
    [...keys]
      .filter((key) => values[key] !== undefined)
      .map((key) => [key, values[key]])
  );
};

export const listPrivateKeys = (
  env: Readonly<Record<string, string>>,
  envPrefix: ResolvedConfig["envPrefix"]
) => {
  const prefixes = [envPrefix ?? "VITE_"].flat();
  return Object.keys(env)
    .filter((key) => !prefixes.some((prefix) => key.startsWith(prefix)))
    .sort();
};
