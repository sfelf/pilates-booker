import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  loadRuntimeConfig,
  parseRuntimeConfig
} from "../src/runtime-config.js";

const calendarUrl = "https://app.arketa.co/iframe/example/calendar";

let runtimeDir: string;

beforeEach(async () => {
  runtimeDir = await mkdtemp(join(tmpdir(), "pilates-booker-config-"));
});

afterEach(async () => {
  await rm(runtimeDir, { recursive: true, force: true });
});

function writeConfig(content: string): Promise<void> {
  return writeFile(join(runtimeDir, "config.json"), content);
}

describe("parseRuntimeConfig", () => {
  test.each([
    ["an empty object", {}],
    ["only a calendar URL", { calendar_url: calendarUrl }],
    ["only packages", { allowed_packages: ["Synthetic 10 Class Pack"] }],
    [
      "both keys in preference order",
      {
        calendar_url: calendarUrl,
        allowed_packages: ["Synthetic 10 Class Pack", "Synthetic 5 Class Pack"]
      }
    ]
  ])("accepts %s", (_name, document) => {
    expect(parseRuntimeConfig(JSON.stringify(document))).toEqual(document);
  });

  test.each([
    ["invalid JSON", "{ calendar_url: "],
    ["an empty document", ""],
    ["an array document", "[]"],
    ["a string document", '"synthetic"'],
    ["a null document", "null"],
    ["an unknown key", JSON.stringify({ dry_run: true })],
    [
      "an unknown key beside valid keys",
      JSON.stringify({ calendar_url: calendarUrl, runtime: "/private" })
    ],
    ["a non-string calendar URL", JSON.stringify({ calendar_url: 7 })],
    [
      "non-array packages",
      JSON.stringify({ allowed_packages: "Synthetic Pack" })
    ],
    ["an empty package list", JSON.stringify({ allowed_packages: [] })],
    [
      "a non-string package",
      JSON.stringify({ allowed_packages: ["Synthetic Pack", 5] })
    ],
    ["an empty package name", JSON.stringify({ allowed_packages: [""] })],
    [
      "a decoration-only package name",
      JSON.stringify({ allowed_packages: [" ⭐ "] })
    ],
    [
      "packages that normalize alike",
      JSON.stringify({
        allowed_packages: ["Synthetic Pack", " ⭐ Synthetic  Pack"]
      })
    ],
    [
      "a checkout URL as the calendar URL",
      JSON.stringify({
        calendar_url:
          "https://app.arketa.co/iframe/example/calendar/checkout/FAKE_ID"
      })
    ],
    [
      "a calendar URL on another host",
      JSON.stringify({ calendar_url: "https://example.test/iframe/x/calendar" })
    ]
  ])("rejects %s", (_name, text) => {
    expect(parseRuntimeConfig(text)).toBeUndefined();
  });
});

test("accepts the configuration example documented in the README", async () => {
  const readme = await readFile(
    new URL("../README.md", import.meta.url),
    "utf8"
  );
  const example = /```json\n(\{\n {2}"calendar_url"[^`]*)```/u.exec(
    readme
  )?.[1];

  expect(example).toBeDefined();
  expect(parseRuntimeConfig(example ?? "")).toEqual({
    calendar_url: "https://app.arketa.co/iframe/STUDIO/calendar",
    allowed_packages: ["10-Class Pack", "5-Class Pack"]
  });
});

describe("loadRuntimeConfig", () => {
  test("reports a missing file as absent", async () => {
    expect(await loadRuntimeConfig(runtimeDir)).toEqual({ status: "absent" });
  });

  test("reports a missing runtime directory as absent", async () => {
    expect(await loadRuntimeConfig(join(runtimeDir, "not-created"))).toEqual({
      status: "absent"
    });
  });

  test("returns the values of a valid file", async () => {
    const document = {
      calendar_url: calendarUrl,
      allowed_packages: ["Synthetic 10 Class Pack", "Synthetic 5 Class Pack"]
    };
    await writeConfig(`${JSON.stringify(document, null, 2)}\n`);

    expect(await loadRuntimeConfig(runtimeDir)).toEqual({
      status: "valid",
      config: document
    });
  });

  test("reports a directory at the file path as invalid", async () => {
    await mkdir(join(runtimeDir, "config.json"));

    expect(await loadRuntimeConfig(runtimeDir)).toEqual({ status: "invalid" });
  });

  test("reports a runtime path that is a file as invalid", async () => {
    const filePath = join(runtimeDir, "not-a-directory");
    await writeFile(filePath, "synthetic");

    expect(await loadRuntimeConfig(filePath)).toEqual({ status: "invalid" });
  });

  test("reports a relative runtime as invalid", async () => {
    expect(await loadRuntimeConfig("relative/runtime")).toEqual({
      status: "invalid"
    });
  });

  test.each([
    ["invalid JSON", "{ not json"],
    ["an unknown key", JSON.stringify({ synthetic_secret_key: "value" })],
    [
      "a rejected value",
      JSON.stringify({ allowed_packages: ["synthetic-private-value", ""] })
    ]
  ])("discloses nothing about %s", async (_name, content) => {
    await writeConfig(content);

    const outcome = await loadRuntimeConfig(runtimeDir);

    expect(outcome).toEqual({ status: "invalid" });
    const serialized = JSON.stringify(outcome);
    expect(serialized).not.toContain(runtimeDir);
    expect(serialized).not.toContain("synthetic");
  });
});
