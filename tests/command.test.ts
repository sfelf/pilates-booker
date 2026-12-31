import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "../src/cli.js";
import {
  COMMAND_CONFIGURATION_DIAGNOSTIC,
  COMMAND_FAILURE_DIAGNOSTIC,
  reportCommandDiagnostic,
  runCommand
} from "../src/command.js";

vi.mock("../src/cli.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/cli.js")>();
  return { ...actual, runCli: vi.fn(actual.runCli) };
});

const checkoutUrl =
  "https://app.arketa.co/iframe/synthetic/calendar/checkout/command";

const validArguments = [
  "--booking-url",
  checkoutUrl,
  "--allow-package",
  "Synthetic Package",
  "--dry-run"
] as const;

// Commands without `--runtime` resolve the platform default from the
// environment. Point it at an empty directory so no test reads a real
// runtime's configuration file.
let isolatedHome: string;

beforeEach(async () => {
  isolatedHome = await mkdtemp(join(tmpdir(), "pilates-command-home-"));
  vi.stubEnv("HOME", isolatedHome);
  vi.stubEnv("XDG_STATE_HOME", isolatedHome);
  vi.stubEnv("LOCALAPPDATA", isolatedHome);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(isolatedHome, { recursive: true, force: true });
});

it("builds the public executable before the test suite", async () => {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8")
  ) as { scripts?: Record<string, string> };
  expect(packageJson.scripts?.pretest).toBe("npm run build");
});

it("reports the authoritative version for the exact standalone command", async () => {
  const packageJson = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8")
  ) as { version: string };
  let completeEmission: (() => void) | undefined;
  const emitVersion = vi.fn(
    (bytes: string) =>
      new Promise<void>((resolve) => {
        completeEmission = resolve;
        expect(bytes).toBe(`pilates-booker ${packageJson.version}\n`);
      })
  );
  const acquireLock = vi.fn();
  const execute = vi.fn();

  let commandSettled = false;
  const invocation = runCommand(["--version"], {
    emitVersion,
    acquireLock,
    execute
  }).finally(() => {
    commandSettled = true;
  });

  await Promise.resolve();
  expect(commandSettled).toBe(false);
  expect(emitVersion).toHaveBeenCalledOnce();
  expect(emitVersion).toHaveBeenCalledWith(
    `pilates-booker ${packageJson.version}\n`
  );
  expect(runCli).not.toHaveBeenCalled();
  expect(acquireLock).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();

  completeEmission?.();
  await expect(invocation).resolves.toBe(0);
});

it("converts an asynchronous version output failure to the fixed diagnostic", async () => {
  const privateFailure = "synthetic private asynchronous stdout failure";
  let failEmission: ((error: Error) => void) | undefined;
  const emitVersion = vi.fn(
    () =>
      new Promise<void>((_resolve, reject) => {
        failEmission = reject;
      })
  );
  const acquireLock = vi.fn();
  const execute = vi.fn();
  const reportDiagnostic = vi.fn();

  let commandSettled = false;
  const invocation = runCommand(["--version"], {
    emitVersion,
    acquireLock,
    execute,
    reportDiagnostic
  }).finally(() => {
    commandSettled = true;
  });

  await Promise.resolve();
  expect(commandSettled).toBe(false);
  expect(reportDiagnostic).not.toHaveBeenCalled();

  failEmission?.(new Error(privateFailure));
  await expect(invocation).resolves.toBe(30);
  expect(emitVersion).toHaveBeenCalledOnce();
  expect(reportDiagnostic).toHaveBeenCalledOnce();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
  expect(reportDiagnostic.mock.calls.flat().join("\n")).not.toContain(
    privateFailure
  );
  expect(runCli).not.toHaveBeenCalled();
  expect(acquireLock).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

it.each([
  ["duplicate", ["--version", "--version"]],
  ["booking options", ["--version", ...validArguments]],
  [
    "discovery options",
    [
      "--version",
      "--calendar-url",
      "https://app.arketa.co/iframe/synthetic/calendar",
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
  ["extra value", ["--version", "synthetic-extra"]]
])(
  "rejects the %s version form before workflow execution",
  async (_description, argv) => {
    const emitVersion = vi.fn();
    const acquireLock = vi.fn();
    const execute = vi.fn();
    const reportDiagnostic = vi.fn();

    expect(
      await runCommand(argv, {
        emitVersion,
        acquireLock,
        execute,
        reportDiagnostic
      })
    ).toBe(30);
    expect(emitVersion).not.toHaveBeenCalled();
    expect(runCli).not.toHaveBeenCalled();
    expect(acquireLock).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(reportDiagnostic).toHaveBeenCalledOnce();
    expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
  }
);

it("passes the validated public arguments to one workflow invocation", async () => {
  const execute = vi.fn(
    async (context: { advance(stage: "VALIDATED"): Promise<void> }) => {
      await context.advance("VALIDATED");
      return {
        outcome: "SAFE_STOP" as const,
        exit_code: 20 as const,
        action_submitted: false as const,
        confirmation_verified: false as const,
        safety_checks: {
          approved_package_verified: false as const,
          no_charge: false as const,
          cancellation_policy_accepted: false as const
        },
        details: "Booking stopped safely." as const
      };
    }
  );
  const emitResult = vi.fn(async () => undefined);
  const acquireLock = vi.fn(async () => ({
    release: async () => ({ released: true as const })
  }));

  expect(
    await runCommand(
      [
        "--booking-url",
        checkoutUrl,
        "--allow-package",
        "First Pack",
        "--allow-package",
        "Second Pack",
        "--runtime",
        "/private/runtime",
        "--book-only"
      ],
      { execute, emitResult, acquireLock }
    )
  ).toBe(20);
  expect(execute).toHaveBeenCalledOnce();
  const calls = execute.mock.calls as unknown as readonly [
    readonly [{ input: unknown }]
  ];
  expect(calls[0][0].input).toEqual({
    entry_mode: "checkout",
    booking_url: checkoutUrl,
    allowed_packages: ["First Pack", "Second Pack"],
    permitted_actions: ["book"],
    dry_run: false
  });
});

it("passes a validated calendar discovery request to one workflow invocation", async () => {
  const execute = vi.fn(
    async (context: { advance(stage: "VALIDATED"): Promise<void> }) => {
      await context.advance("VALIDATED");
      return {
        outcome: "SAFE_STOP" as const,
        exit_code: 20 as const,
        action_submitted: false as const,
        confirmation_verified: false as const,
        safety_checks: {
          approved_package_verified: false as const,
          no_charge: false as const,
          cancellation_policy_accepted: false as const
        },
        details: "Booking stopped safely." as const
      };
    }
  );
  const emitResult = vi.fn(async () => undefined);
  const acquireLock = vi.fn(async () => ({
    release: async () => ({ released: true as const })
  }));

  expect(
    await runCommand(
      [
        "--calendar-url",
        "https://app.arketa.co/iframe/synthetic/calendar",
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ],
      { execute, emitResult, acquireLock }
    )
  ).toBe(20);

  expect(execute).toHaveBeenCalledOnce();
  const calls = execute.mock.calls as unknown as readonly [
    readonly [{ input: unknown }]
  ];
  expect(calls[0][0].input).toEqual({
    entry_mode: "calendar",
    calendar_url: "https://app.arketa.co/iframe/synthetic/calendar",
    class_name: "Synthetic Reformer",
    class_date: "2026-09-30",
    class_time: "16:30",
    allowed_packages: ["Synthetic Pack"],
    permitted_actions: ["book", "waitlist"],
    dry_run: false
  });
});

it("rejects invalid arguments before acquiring the runtime lock", async () => {
  const acquireLock = vi.fn();
  const reportDiagnostic = vi.fn();
  expect(
    await runCommand(["--unknown"], { acquireLock, reportDiagnostic })
  ).toBe(30);
  expect(acquireLock).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
});

it("rejects invalid discovery arguments before any browser-facing dependency", async () => {
  const acquireLock = vi.fn();
  const execute = vi.fn();
  const reportDiagnostic = vi.fn();

  expect(
    await runCommand(
      [
        "--calendar-url",
        "https://app.arketa.co/iframe/synthetic/calendar",
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-02-30",
        "--class-time",
        "16:30",
        "--allow-package",
        "Synthetic Pack"
      ],
      { acquireLock, execute, reportDiagnostic }
    )
  ).toBe(30);
  expect(acquireLock).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
});

it("projects the fixed command diagnostic through console error", () => {
  const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);

  reportCommandDiagnostic(COMMAND_FAILURE_DIAGNOSTIC);

  expect(stderr).toHaveBeenCalledOnce();
  expect(stderr).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
});

it("swallows a throwing diagnostic transport after argument rejection", async () => {
  const privateFailure = "synthetic private diagnostic transport stack";
  const stdout = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const acquireLock = vi.fn();
  const reportDiagnostic = vi.fn(() => {
    throw new Error(privateFailure);
  });

  await expect(
    runCommand(["--unknown"], { acquireLock, reportDiagnostic })
  ).resolves.toBe(30);

  expect(acquireLock).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledOnce();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).not.toHaveBeenCalled();
});

it("converts an unexpected CLI rejection to the fixed diagnostic", async () => {
  const privateFailure = "synthetic private runCli stack";
  const stdout = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(runCli).mockRejectedValueOnce(new Error(privateFailure));

  await expect(runCommand(validArguments)).resolves.toBe(30);

  expect(runCli).toHaveBeenCalledOnce();
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).toHaveBeenCalledOnce();
  expect(stderr).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
  expect(stderr.mock.calls.flat().join("\n")).not.toContain(privateFailure);
});

const configuredCalendarUrl =
  "https://app.arketa.co/iframe/configured/calendar";

const safeStop = {
  outcome: "SAFE_STOP" as const,
  exit_code: 20 as const,
  action_submitted: false as const,
  confirmation_verified: false as const,
  safety_checks: {
    approved_package_verified: false as const,
    no_charge: false as const,
    cancellation_policy_accepted: false as const
  },
  details: "Booking stopped safely." as const
};

function stoppingWorkflow() {
  const execute = vi.fn(
    async (context: { advance(stage: "VALIDATED"): Promise<void> }) => {
      await context.advance("VALIDATED");
      return safeStop;
    }
  );
  const emitResult = vi.fn(async () => undefined);
  const acquireLock = vi.fn(async () => ({
    release: async () => ({ released: true as const })
  }));
  return { execute, emitResult, acquireLock };
}

function executedInput(execute: { mock: { calls: unknown[][] } }): unknown {
  return (execute.mock.calls[0]?.[0] as { input: unknown }).input;
}

it("fills omitted options from the runtime configuration file", async () => {
  await writeFile(
    join(isolatedHome, "config.json"),
    JSON.stringify({
      calendar_url: configuredCalendarUrl,
      allowed_packages: ["Configured First Pack", "Configured Second Pack"]
    })
  );
  const { execute, emitResult, acquireLock } = stoppingWorkflow();

  expect(
    await runCommand(
      [
        "--class-name",
        "Synthetic Reformer",
        "--class-date",
        "2026-09-30",
        "--class-time",
        "16:30",
        "--runtime",
        isolatedHome
      ],
      { execute, emitResult, acquireLock }
    )
  ).toBe(20);

  expect(executedInput(execute)).toEqual({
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

it("reads the configuration file of the selected runtime only", async () => {
  const loadConfig = vi.fn(async () => ({
    status: "valid" as const,
    config: { allowed_packages: ["Configured First Pack"] as const }
  }));
  const { execute, emitResult, acquireLock } = stoppingWorkflow();

  expect(
    await runCommand(
      ["--booking-url", checkoutUrl, "--runtime", "/private/runtime"],
      { execute, emitResult, acquireLock, loadConfig }
    )
  ).toBe(20);

  expect(loadConfig).toHaveBeenCalledOnce();
  expect(loadConfig).toHaveBeenCalledWith("/private/runtime");
  expect(executedInput(execute)).toMatchObject({
    entry_mode: "checkout",
    allowed_packages: ["Configured First Pack"]
  });
});

it("lets command-line values replace the configured values", async () => {
  const loadConfig = vi.fn(async () => ({
    status: "valid" as const,
    config: {
      calendar_url: configuredCalendarUrl,
      allowed_packages: ["Configured First Pack"] as const
    }
  }));
  const { execute, emitResult, acquireLock } = stoppingWorkflow();

  expect(
    await runCommand([...validArguments], {
      execute,
      emitResult,
      acquireLock,
      loadConfig
    })
  ).toBe(20);

  expect(executedInput(execute)).toEqual({
    entry_mode: "checkout",
    booking_url: checkoutUrl,
    allowed_packages: ["Synthetic Package"],
    permitted_actions: ["book", "waitlist"],
    dry_run: true
  });
});

it.each([
  ["a command that needs the file", ["--booking-url", checkoutUrl]],
  ["a complete command line", [...validArguments]]
])(
  "stops on an invalid configuration file for %s",
  async (_description, argv) => {
    await writeFile(join(isolatedHome, "config.json"), "{ not json");
    const acquireLock = vi.fn();
    const execute = vi.fn();
    const emitResult = vi.fn();
    const reportDiagnostic = vi.fn();

    expect(
      await runCommand([...argv, "--runtime", isolatedHome], {
        acquireLock,
        execute,
        emitResult,
        reportDiagnostic
      })
    ).toBe(30);

    expect(runCli).not.toHaveBeenCalled();
    expect(acquireLock).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(emitResult).not.toHaveBeenCalled();
    expect(reportDiagnostic).toHaveBeenCalledOnce();
    expect(reportDiagnostic).toHaveBeenCalledWith(
      COMMAND_CONFIGURATION_DIAGNOSTIC
    );
  }
);

it("uses a configuration diagnostic distinct from the command diagnostic", () => {
  expect(COMMAND_CONFIGURATION_DIAGNOSTIC).toBe(
    "Configuration file is invalid."
  );
  expect(COMMAND_CONFIGURATION_DIAGNOSTIC).not.toBe(COMMAND_FAILURE_DIAGNOSTIC);
});

it("treats a failing configuration reader as an invalid file", async () => {
  const privateFailure = "synthetic private configuration read failure";
  const acquireLock = vi.fn();
  const reportDiagnostic = vi.fn();

  expect(
    await runCommand([...validArguments], {
      acquireLock,
      reportDiagnostic,
      loadConfig: async () => {
        throw new Error(privateFailure);
      }
    })
  ).toBe(30);

  expect(acquireLock).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledOnce();
  expect(reportDiagnostic).toHaveBeenCalledWith(
    COMMAND_CONFIGURATION_DIAGNOSTIC
  );
});

it("keeps the command diagnostic for option errors without reading the file", async () => {
  const loadConfig = vi.fn(async () => ({ status: "invalid" as const }));
  const reportDiagnostic = vi.fn();

  expect(
    await runCommand(["--unknown"], { loadConfig, reportDiagnostic })
  ).toBe(30);

  expect(loadConfig).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledOnce();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
});

it("keeps the command diagnostic when a valid file leaves the request incomplete", async () => {
  const acquireLock = vi.fn();
  const reportDiagnostic = vi.fn();

  expect(
    await runCommand(["--class-name", "Synthetic Reformer"], {
      acquireLock,
      reportDiagnostic,
      loadConfig: async () => ({
        status: "valid" as const,
        config: {
          calendar_url: configuredCalendarUrl,
          allowed_packages: ["Configured First Pack"] as const
        }
      })
    })
  ).toBe(30);

  expect(acquireLock).not.toHaveBeenCalled();
  expect(reportDiagnostic).toHaveBeenCalledWith(COMMAND_FAILURE_DIAGNOSTIC);
});

it("prints the version without reading the configuration file", async () => {
  const loadConfig = vi.fn(async () => ({ status: "invalid" as const }));
  const emitVersion = vi.fn(async () => undefined);

  expect(await runCommand(["--version"], { emitVersion, loadConfig })).toBe(0);

  expect(emitVersion).toHaveBeenCalledOnce();
  expect(loadConfig).not.toHaveBeenCalled();
});

it("discloses neither the configuration path nor a rejected value", async () => {
  const rejectedValue = "synthetic-rejected-configuration-value";
  await writeFile(
    join(isolatedHome, "config.json"),
    JSON.stringify({ calendar_url: rejectedValue })
  );
  const stdout = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const emitResult = vi.fn();

  expect(
    await runCommand([...validArguments, "--runtime", isolatedHome], {
      emitResult
    })
  ).toBe(30);

  expect(emitResult).not.toHaveBeenCalled();
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).toHaveBeenCalledOnce();
  expect(stderr).toHaveBeenCalledWith(COMMAND_CONFIGURATION_DIAGNOSTIC);
  const written = stderr.mock.calls.flat().join("\n");
  expect(written).not.toContain(rejectedValue);
  expect(written).not.toContain(isolatedHome);
});

const configuredEmail = {
  from: "sender@example.com",
  to: ["recipient@example.com"] as const,
  smtp: {
    host: "smtp.example.com",
    port: 465,
    username: "synthetic-user",
    password: "synthetic-app-password"
  }
};

it("emails the result with settings from the configuration file", async () => {
  await writeFile(
    join(isolatedHome, "config.json"),
    JSON.stringify({ email: configuredEmail })
  );
  const { execute, emitResult, acquireLock } = stoppingWorkflow();
  const sendEmail = vi.fn(async () => undefined);

  expect(
    await runCommand([...validArguments, "--runtime", isolatedHome], {
      execute,
      emitResult,
      acquireLock,
      sendEmail
    })
  ).toBe(20);

  expect(sendEmail).toHaveBeenCalledOnce();
  expect(sendEmail).toHaveBeenCalledWith(
    configuredEmail,
    expect.objectContaining({ subject: "SAFE_STOP" })
  );
});

it.each([
  ["the version", ["--version"], { email: configuredEmail }, 0],
  ["invalid arguments", ["--help"], { email: configuredEmail }, 30],
  [
    "an invalid email section",
    [...validArguments],
    { email: { ...configuredEmail, dry_runs: false, to: [] } },
    30
  ]
])("sends no email for %s", async (_name, argv, config, exitCode) => {
  await writeFile(join(isolatedHome, "config.json"), JSON.stringify(config));
  const sendEmail = vi.fn();
  const acquireLock = vi.fn();

  expect(
    await runCommand(
      argv[0] === "--version" ? argv : [...argv, "--runtime", isolatedHome],
      {
        acquireLock,
        sendEmail,
        emitVersion: async () => undefined,
        reportDiagnostic: () => undefined
      }
    )
  ).toBe(exitCode);

  expect(acquireLock).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
});
