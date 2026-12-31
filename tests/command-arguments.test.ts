import { win32 } from "node:path";

import { describe, expect, test } from "vitest";

import {
  buildCommandArguments,
  parseCommandArguments,
  scanCommandArguments
} from "../src/command-arguments.js";
import type { RuntimeConfig } from "../src/runtime-config.js";

const checkoutUrl =
  "https://app.arketa.co/iframe/example/calendar/checkout/FAKE_CHECKOUT_ID";
const calendarUrl = "https://app.arketa.co/iframe/example/calendar";
const runtimeDir = "/private/pilates-runtime";
const environment = {
  platform: "darwin",
  home: "/Users/synthetic"
} as const;

describe("parseCommandArguments", () => {
  test("preserves package preference order and explicit options", () => {
    expect(
      parseCommandArguments(
        [
          "--booking-url",
          checkoutUrl,
          "--allow-package",
          "Synthetic 10 Class Pack",
          "--allow-package",
          "Synthetic 5 Class Pack",
          "--book-only",
          "--dry-run",
          "--runtime",
          runtimeDir,
          "--debug"
        ],
        environment
      )
    ).toEqual({
      input: {
        entry_mode: "checkout",
        booking_url: checkoutUrl,
        allowed_packages: ["Synthetic 10 Class Pack", "Synthetic 5 Class Pack"],
        permitted_actions: ["book"],
        dry_run: true
      },
      runtimeDir,
      debug: true
    });
  });

  test("defaults to live booking and waitlisting in the platform runtime", () => {
    expect(
      parseCommandArguments(
        [
          "--booking-url",
          checkoutUrl,
          "--allow-package",
          "Synthetic 10 Class Pack"
        ],
        environment
      )
    ).toEqual({
      input: {
        entry_mode: "checkout",
        booking_url: checkoutUrl,
        allowed_packages: ["Synthetic 10 Class Pack"],
        permitted_actions: ["book", "waitlist"],
        dry_run: false
      },
      runtimeDir: "/Users/synthetic/Library/Application Support/Pilates Booker",
      debug: false
    });
  });

  test("accepts an absolute Windows runtime on every host", () => {
    const windowsRuntime = win32.join(
      "C:\\",
      "Users",
      "Synthetic",
      "Pilates Booker"
    );
    expect(
      parseCommandArguments(
        [
          "--booking-url",
          checkoutUrl,
          "--allow-package",
          "Synthetic Pack",
          "--runtime",
          windowsRuntime
        ],
        environment
      )?.runtimeDir
    ).toBe(windowsRuntime);
  });

  test("accepts the complete calendar discovery mode", () => {
    expect(
      parseCommandArguments(
        [
          "--calendar-url",
          calendarUrl,
          "--class-name",
          "Synthetic Reformer",
          "--class-date",
          "2026-09-30",
          "--class-time",
          "16:30",
          "--allow-package",
          "Synthetic Pack",
          "--book-only",
          "--dry-run",
          "--runtime",
          runtimeDir,
          "--debug"
        ],
        environment
      )
    ).toEqual({
      input: {
        entry_mode: "calendar",
        calendar_url: calendarUrl,
        class_name: "Synthetic Reformer",
        class_date: "2026-09-30",
        class_time: "16:30",
        allowed_packages: ["Synthetic Pack"],
        permitted_actions: ["book"],
        dry_run: true
      },
      runtimeDir,
      debug: true
    });
  });

  test("preserves printable class-name text for later comparison", () => {
    expect(
      parseCommandArguments(
        [
          "--calendar-url",
          calendarUrl,
          "--class-name",
          "  ⭐ Synthetic Reformer ⭐  ",
          "--class-date",
          "2026-09-30",
          "--class-time",
          "16:30",
          "--allow-package",
          "Synthetic Pack"
        ],
        environment
      )?.input
    ).toMatchObject({
      entry_mode: "calendar",
      class_name: "  ⭐ Synthetic Reformer ⭐  "
    });
  });

  test.each([
    ["missing booking URL", ["--allow-package", "Synthetic Pack"]],
    [
      "missing discovery mode",
      ["--calendar-url", calendarUrl, "--allow-package", "Synthetic Pack"]
    ],
    [
      "partial discovery mode",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "discovery fields without calendar URL",
      [
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "mixed entry modes",
      [
        "--booking-url",
        checkoutUrl,
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "repeated calendar URL",
      [
        "--calendar-url",
        calendarUrl,
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "repeated class name",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "repeated class date",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "repeated class time",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "repeated booking URL",
      [
        "--booking-url",
        checkoutUrl,
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    ["missing package", ["--booking-url", checkoutUrl]],
    ["empty package", ["--booking-url", checkoutUrl, "--allow-package", ""]],
    [
      "normalized-empty package",
      ["--booking-url", checkoutUrl, "--allow-package", " ⭐ "]
    ],
    [
      "duplicate package",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "normalized duplicate package",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--allow-package",
        " ⭐ Synthetic   Pack ⭐ "
      ]
    ],
    [
      "repeated book-only",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--book-only",
        "--book-only"
      ]
    ],
    [
      "repeated dry-run",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--dry-run",
        "--dry-run"
      ]
    ],
    [
      "repeated debug",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--debug",
        "--debug"
      ]
    ],
    [
      "relative runtime",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--runtime",
        "runtime"
      ]
    ],
    ["missing option value", ["--booking-url", checkoutUrl, "--allow-package"]],
    [
      "unknown option",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "--unknown"
      ]
    ],
    [
      "positional argument",
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "Synthetic Pack",
        "request.json"
      ]
    ],
    [
      "unsafe checkout URL",
      [
        "--booking-url",
        `${checkoutUrl}?token=private`,
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "invalid calendar URL",
      [
        "--calendar-url",
        "https://evil.example/iframe/synthetic/calendar",
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "impossible class date",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-02-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "noncanonical class date",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-9-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "noncanonical class time",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "4:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "normalized-empty class name",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        " ⭐ ",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "empty class name",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ],
    [
      "unsafe class name",
      [
        "--calendar-url",
        calendarUrl,
        "--class-name",
        "Synthetic\nReformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ]
    ]
  ] as const)("rejects %s", (_name, argv) => {
    expect(parseCommandArguments(argv, environment)).toBeUndefined();
  });
});

describe("runtime configuration precedence", () => {
  const configuredCalendarUrl =
    "https://app.arketa.co/iframe/configured/calendar";
  const config: RuntimeConfig = {
    calendar_url: configuredCalendarUrl,
    allowed_packages: ["Configured First Pack", "Configured Second Pack"]
  };
  const classIdentity = [
    "--class-name",
    "Synthetic Reformer",
    "--class-date",
    "2026-09-30",
    "--class-time",
    "16:30"
  ] as const;

  function resolve(argv: readonly string[], selected?: RuntimeConfig) {
    const scanned = scanCommandArguments(argv, environment);
    return scanned === undefined
      ? undefined
      : buildCommandArguments(scanned, selected);
  }

  test("takes the calendar URL and ordered packages from the file", () => {
    expect(resolve(classIdentity, config)?.input).toEqual({
      entry_mode: "calendar",
      calendar_url: configuredCalendarUrl,
      class_name: "Synthetic Reformer",
      class_date: "2026-09-30",
      class_time: "16:30",
      allowed_packages: ["Configured First Pack", "Configured Second Pack"],
      permitted_actions: ["book", "waitlist"],
      dry_run: false
    });
  });

  test("matches the equivalent fully specified command", () => {
    const flags = ["--dry-run", "--book-only", "--debug"] as const;
    expect(resolve([...classIdentity, ...flags], config)).toEqual(
      parseCommandArguments(
        [
          "--calendar-url",
          configuredCalendarUrl,
          ...classIdentity,
          "--allow-package",
          "Configured First Pack",
          "--allow-package",
          "Configured Second Pack",
          ...flags
        ],
        environment
      )
    );
  });

  test("replaces the configured packages without merging", () => {
    expect(
      resolve([...classIdentity, "--allow-package", "Synthetic Pack"], config)
        ?.input.allowed_packages
    ).toEqual(["Synthetic Pack"]);
  });

  test("accepts a command-line package that repeats a configured one", () => {
    expect(
      resolve(
        [...classIdentity, "--allow-package", "Configured Second Pack"],
        config
      )?.input.allowed_packages
    ).toEqual(["Configured Second Pack"]);
  });

  test("replaces the configured calendar URL", () => {
    expect(
      resolve(["--calendar-url", calendarUrl, ...classIdentity], config)?.input
    ).toMatchObject({
      entry_mode: "calendar",
      calendar_url: calendarUrl,
      allowed_packages: ["Configured First Pack", "Configured Second Pack"]
    });
  });

  test("uses each configured value independently", () => {
    expect(
      resolve([...classIdentity, "--allow-package", "Synthetic Pack"], {
        calendar_url: configuredCalendarUrl
      })?.input
    ).toMatchObject({
      calendar_url: configuredCalendarUrl,
      allowed_packages: ["Synthetic Pack"]
    });
    expect(
      resolve(["--calendar-url", calendarUrl, ...classIdentity], {
        allowed_packages: ["Configured First Pack"]
      })?.input
    ).toMatchObject({
      calendar_url: calendarUrl,
      allowed_packages: ["Configured First Pack"]
    });
  });

  test("ignores the configured calendar URL in direct checkout mode", () => {
    expect(
      resolve(
        ["--booking-url", checkoutUrl, "--allow-package", "Synthetic Pack"],
        config
      )?.input
    ).toEqual({
      entry_mode: "checkout",
      booking_url: checkoutUrl,
      allowed_packages: ["Synthetic Pack"],
      permitted_actions: ["book", "waitlist"],
      dry_run: false
    });
    expect(resolve(["--booking-url", checkoutUrl], config)?.input).toEqual({
      entry_mode: "checkout",
      booking_url: checkoutUrl,
      allowed_packages: ["Configured First Pack", "Configured Second Pack"],
      permitted_actions: ["book", "waitlist"],
      dry_run: false
    });
  });

  test.each([
    [
      "no package in either source",
      classIdentity,
      { calendar_url: calendarUrl }
    ],
    ["no package and no file", ["--booking-url", checkoutUrl], undefined],
    [
      "an incomplete class identity",
      ["--class-name", "Synthetic Reformer", "--class-date", "2026-09-30"],
      config
    ],
    ["a configured URL with no class options", [], config],
    [
      "no calendar URL in either source",
      classIdentity,
      { allowed_packages: ["Configured First Pack"] }
    ],
    [
      "a booking URL mixed with a class option",
      ["--booking-url", checkoutUrl, "--class-name", "Synthetic Reformer"],
      config
    ]
  ] as const)("rejects %s", (_name, argv, selected) => {
    expect(resolve(argv, selected)).toBeUndefined();
  });

  test("keeps the scanned runtime and debug choices", () => {
    expect(
      resolve([...classIdentity, "--runtime", runtimeDir, "--debug"], config)
    ).toMatchObject({ runtimeDir, debug: true });
  });
});

test("carries configured email settings beside an unchanged booking request", () => {
  const email = {
    from: "sender@example.com",
    to: ["recipient@example.com"] as const,
    smtp: {
      host: "smtp.example.com",
      port: 465,
      username: "synthetic-user",
      password: "synthetic-app-password"
    }
  };
  const scanned = scanCommandArguments([
    "--booking-url",
    "https://app.arketa.co/iframe/synthetic/calendar/checkout/email",
    "--allow-package",
    "Synthetic Pack",
    "--runtime",
    "/private/runtime"
  ])!;
  const without = buildCommandArguments(scanned);

  expect(without).toBeDefined();
  expect(without).not.toHaveProperty("email");
  expect(buildCommandArguments(scanned, { email })).toEqual({
    ...without,
    email
  });
});
