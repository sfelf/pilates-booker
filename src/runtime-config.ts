import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

import configSchema from "../schemas/config.schema.json" with { type: "json" };
import { hasDistinctPackageNames } from "./package-selection.js";
import { resolveRuntimePaths } from "./runtime-paths.js";
import { validateCalendarPageUrl } from "./url-policy.js";

const require = createRequire(import.meta.url);
const Ajv = require("ajv").default;
const matchesConfigSchema = new Ajv({ allErrors: true, strict: true }).compile(
  configSchema
);

export type EmailSender = string | Readonly<{ name: string; address: string }>;

export type EmailSettings = Readonly<{
  from: EmailSender;
  to: readonly [string, ...string[]];
  dry_runs?: boolean;
  successes?: boolean;
  smtp: Readonly<{
    host: string;
    port: number;
    username: string;
    password: string;
  }>;
}>;

export type RuntimeConfig = Readonly<{
  calendar_url?: string;
  allowed_packages?: readonly [string, ...string[]];
  email?: EmailSettings;
}>;

export type RuntimeConfigLoad =
  | Readonly<{ status: "absent" }>
  | Readonly<{ status: "valid"; config: RuntimeConfig }>
  | Readonly<{ status: "invalid" }>;

const ABSENT: RuntimeConfigLoad = Object.freeze({ status: "absent" });
const INVALID: RuntimeConfigLoad = Object.freeze({ status: "invalid" });

// One plain `name@host` address. Separators and brackets are excluded so a
// value can never be read as a display name or as more than one address.
const PLAIN_ADDRESS = /^[^\s\p{C}@<>()[\]\\,;:"]+@[^\s\p{C}@<>()[\]\\,;:"]+$/u;
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u;
const LINE_OR_CONTROL_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}]/u;

function hasUsableAddresses({ from, to }: EmailSettings): boolean {
  const sender = typeof from === "string" ? from : from.address;
  return (
    [sender, ...to].every((address) => PLAIN_ADDRESS.test(address)) &&
    (typeof from === "string" ||
      (VISIBLE_CHARACTER.test(from.name) &&
        !LINE_OR_CONTROL_CHARACTER.test(from.name)))
  );
}

/**
 * Validates the complete configuration document. Every value is checked
 * even when a command-line option will replace it, so a file that is
 * present but wrong never goes unnoticed.
 */
export function parseRuntimeConfig(text: string): RuntimeConfig | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!(matchesConfigSchema(value) as boolean)) return undefined;

  const config = value as RuntimeConfig;
  if (config.calendar_url !== undefined) {
    try {
      validateCalendarPageUrl(config.calendar_url);
    } catch {
      return undefined;
    }
  }
  if (
    config.allowed_packages !== undefined &&
    !hasDistinctPackageNames(config.allowed_packages)
  ) {
    return undefined;
  }
  if (config.email !== undefined && !hasUsableAddresses(config.email)) {
    return undefined;
  }
  return config;
}

/**
 * Reads the optional `config.json` of one runtime. Only a missing file or
 * runtime directory is "absent"; any other read failure is "invalid". The
 * outcome never carries the path, the content, or the underlying error.
 */
export async function loadRuntimeConfig(
  runtimeDir: string
): Promise<RuntimeConfigLoad> {
  let text: string;
  try {
    text = await readFile(resolveRuntimePaths(runtimeDir).configFile, "utf8");
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === "ENOENT"
      ? ABSENT
      : INVALID;
  }
  const config = parseRuntimeConfig(text);
  return config === undefined ? INVALID : { status: "valid", config };
}
