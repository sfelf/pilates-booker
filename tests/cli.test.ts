import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { runCli, type ExecutionContext } from "../src/cli.js";
import type { CommandArguments } from "../src/command-arguments.js";
import type {
  BookingResult,
  WorkflowResult,
  DirectBookingInput,
  ExecutionStage,
  Outcome
} from "../src/contracts.js";
import type { DebugEvent, DebugLogger } from "../src/debug-log.js";
import type { EmailTransport } from "../src/email-transport.js";
import { composeResultEmail } from "../src/result-email.js";
import type { EmailSettings } from "../src/runtime-config.js";
import { APPLICATION_VERSION } from "../src/version.js";
import {
  completedResult,
  syntheticStart,
  syntheticTimezone
} from "./fixtures/results.js";

const args: CommandArguments = {
  input: {
    entry_mode: "checkout",
    booking_url:
      "https://app.arketa.co/iframe/synthetic/calendar/checkout/coordinator",
    allowed_packages: ["Synthetic Pack"],
    permitted_actions: ["book", "waitlist"],
    dry_run: false
  },
  runtimeDir: "/private/runtime",
  debug: false
};

const result: WorkflowResult = {
  outcome: "SAFE_STOP",
  exit_code: 20,
  action_submitted: false,
  confirmation_verified: false,
  safety_checks: {
    approved_package_verified: false,
    no_charge: false,
    cancellation_policy_accepted: false
  },
  details: "Booking stopped safely."
};

const observedClass = {
  name: "Synthetic Class",
  instructor: "Synthetic Instructor",
  date: "2030-01-16",
  start_time: "10:30",
  end_time: "11:20",
  timezone: "America/Los_Angeles"
} as const;

const completedSafetyChecks = {
  approved_package_verified: true,
  no_charge: true,
  cancellation_policy_accepted: true
} as const;

const incompleteSafetyChecks = {
  approved_package_verified: false,
  no_charge: false,
  cancellation_policy_accepted: false
} as const;

function resultForOutcome(outcome: Outcome): WorkflowResult {
  if (outcome === "BOOKED") {
    return {
      outcome,
      exit_code: 0,
      action_submitted: true,
      confirmation_verified: true,
      observed_class: observedClass,
      package_selected: "Synthetic Pack",
      packages_before: [
        { name: "Synthetic Pack", remaining: 2, approved: true }
      ],
      safety_checks: completedSafetyChecks,
      details: "Booking confirmed."
    };
  }
  if (outcome === "WAITLISTED") {
    return {
      outcome,
      exit_code: 0,
      action_submitted: true,
      confirmation_verified: true,
      observed_class: observedClass,
      package_selected: "Synthetic Pack",
      packages_before: [
        { name: "Synthetic Pack", remaining: 2, approved: true }
      ],
      safety_checks: completedSafetyChecks,
      details: "Waitlist confirmed."
    };
  }
  if (outcome === "ALREADY_BOOKED") {
    return {
      outcome,
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: observedClass,
      safety_checks: incompleteSafetyChecks,
      details: "Existing booking confirmed."
    };
  }
  if (outcome === "ALREADY_WAITLISTED") {
    return {
      outcome,
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: observedClass,
      safety_checks: incompleteSafetyChecks,
      details: "Existing waitlist confirmed."
    };
  }
  if (outcome === "DRY_RUN") {
    return {
      outcome,
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: false,
      availability: "BOOKING_AVAILABLE",
      observed_class: observedClass,
      package_selected: "Synthetic Pack",
      packages_before: [
        { name: "Synthetic Pack", remaining: 2, approved: true }
      ],
      safety_checks: {
        approved_package_verified: true,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Dry run completed."
    };
  }
  if (outcome === "SAFE_STOP") return result;
  if (outcome === "TECHNICAL_FAILURE") {
    return {
      outcome,
      exit_code: 30,
      action_submitted: false,
      confirmation_verified: false,
      safety_checks: incompleteSafetyChecks,
      details: "Runtime operation failed."
    };
  }
  return {
    outcome,
    exit_code: 40,
    action_submitted: true,
    confirmation_verified: false,
    safety_checks: completedSafetyChecks,
    details: "Booking confirmation is uncertain."
  };
}

const executionStages = [
  "STARTING",
  "VALIDATED",
  "READY_TO_SUBMIT",
  "SUBMITTING",
  "CONFIRMED"
] as const;
type ResultStage = (typeof executionStages)[number];

const outcomes = [
  "BOOKED",
  "WAITLISTED",
  "ALREADY_BOOKED",
  "ALREADY_WAITLISTED",
  "DRY_RUN",
  "SAFE_STOP",
  "TECHNICAL_FAILURE",
  "CONFIRMATION_UNCERTAIN"
] as const;

const validOutcomesByStage: Readonly<
  Record<(typeof executionStages)[number], readonly Outcome[]>
> = {
  STARTING: ["TECHNICAL_FAILURE"],
  VALIDATED: [
    "ALREADY_BOOKED",
    "ALREADY_WAITLISTED",
    "DRY_RUN",
    "SAFE_STOP",
    "TECHNICAL_FAILURE"
  ],
  READY_TO_SUBMIT: ["TECHNICAL_FAILURE"],
  SUBMITTING: ["CONFIRMATION_UNCERTAIN"],
  CONFIRMED: ["BOOKED", "WAITLISTED", "CONFIRMATION_UNCERTAIN"]
};

const transitionsToStage: Readonly<
  Record<(typeof executionStages)[number], readonly ExecutionStage[]>
> = {
  STARTING: [],
  VALIDATED: ["VALIDATED"],
  READY_TO_SUBMIT: ["VALIDATED", "READY_TO_SUBMIT"],
  SUBMITTING: ["VALIDATED", "READY_TO_SUBMIT", "SUBMITTING"],
  CONFIRMED: ["VALIDATED", "READY_TO_SUBMIT", "SUBMITTING", "CONFIRMED"]
};

const stageOutcomeCases: readonly Readonly<[ResultStage, Outcome, boolean]>[] =
  executionStages.flatMap((stage) =>
    outcomes.map((outcome): readonly [ResultStage, Outcome, boolean] => [
      stage,
      outcome,
      validOutcomesByStage[stage].includes(outcome)
    ])
  );

function dependencies(
  execute: (context: ExecutionContext) => Promise<WorkflowResult>
) {
  const release = vi.fn(async () => ({ released: true as const }));
  const acquireLock = vi.fn(async () => ({ release }));
  const emitResult = vi.fn(async () => undefined);
  return {
    execute,
    acquireLock,
    emitResult,
    release,
    now: () => syntheticStart,
    localTimezone: () => syntheticTimezone
  };
}

it.each(stageOutcomeCases)(
  "enforces returned %s/%s stage-result coherence (valid: %s)",
  async (stage, outcome, valid) => {
    const candidate = resultForOutcome(outcome);
    const selectedArgs = {
      ...args,
      input: {
        ...args.input,
        dry_run: outcome === "DRY_RUN" && stage === "VALIDATED"
      }
    };
    const deps = dependencies(async (context) => {
      for (const next of transitionsToStage[stage]) {
        await context.advance(next);
      }
      return candidate;
    });

    const exit = await runCli(selectedArgs, deps);
    const emitted = JSON.parse(
      (deps.emitResult.mock.calls as unknown as [[string]])[0][0]
    ) as WorkflowResult;
    if (valid) {
      expect(exit).toBe(candidate.exit_code);
      expect(emitted).toEqual(completedResult(candidate, selectedArgs.input));
    } else if (stage === "SUBMITTING" || stage === "CONFIRMED") {
      expect(exit).toBe(40);
      expect(emitted).toEqual(
        completedResult(
          resultForOutcome("CONFIRMATION_UNCERTAIN"),
          selectedArgs.input
        )
      );
    } else {
      expect(exit).toBe(30);
      expect(emitted).toEqual(
        completedResult(
          resultForOutcome("TECHNICAL_FAILURE"),
          selectedArgs.input
        )
      );
    }
  }
);

it("executes identical invocations independently instead of replaying local state", async () => {
  const execute = vi.fn(async (context: ExecutionContext) => {
    await context.advance("VALIDATED");
    return result;
  });
  const first = dependencies(execute);
  const second = dependencies(execute);

  expect(await runCli(args, first)).toBe(20);
  expect(await runCli(args, second)).toBe(20);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(first.acquireLock).toHaveBeenCalledWith("/private/runtime/run.lock");
  expect(first.emitResult).toHaveBeenCalledWith(
    `${JSON.stringify(completedResult(result, args.input))}\n`
  );
  expect(first.release).toHaveBeenCalledOnce();
});

it("binds one validated checkout only after the validated stage", async () => {
  const replacementUrl =
    "https://app.arketa.co/iframe/synthetic/calendar/checkout/replacement";
  const deps = dependencies(async (context) => {
    const checkoutUrl = (args.input as DirectBookingInput).booking_url;
    expect(() => context.resolveCheckout(checkoutUrl)).toThrow(
      "invalid resolved checkout binding"
    );
    await context.advance("VALIDATED");
    expect(() => context.resolveCheckout(checkoutUrl)).not.toThrow();
    expect(() => context.resolveCheckout(checkoutUrl)).not.toThrow();
    expect(() => context.resolveCheckout(replacementUrl)).toThrow(
      "invalid resolved checkout binding"
    );
    return result;
  });

  expect(await runCli(args, deps)).toBe(20);
  expect(deps.emitResult).toHaveBeenCalledWith(
    `${JSON.stringify(completedResult(result, args.input))}\n`
  );
});

it("creates no journal, result, or UUID artifacts for an invocation", async () => {
  const runtimeDir = await mkdtemp(join(tmpdir(), "pilates-v2-runtime-"));
  expect(
    await runCli(
      { ...args, runtimeDir },
      {
        execute: async (context) => {
          await context.advance("VALIDATED");
          return result;
        },
        emitResult: async () => undefined
      }
    )
  ).toBe(20);

  expect(await readdir(runtimeDir)).toEqual([]);
});

it.each([
  ["VALIDATED", "TECHNICAL_FAILURE", 30, false],
  ["READY_TO_SUBMIT", "TECHNICAL_FAILURE", 30, false],
  ["SUBMITTING", "CONFIRMATION_UNCERTAIN", 40, true],
  ["CONFIRMED", "CONFIRMATION_UNCERTAIN", 40, true]
] as const)(
  "classifies a failure at %s using only the in-memory stage",
  async (stage, outcome, exitCode, actionSubmitted) => {
    const deps = dependencies(async (context) => {
      const stages: readonly ExecutionStage[] =
        stage === "VALIDATED"
          ? ["VALIDATED"]
          : stage === "READY_TO_SUBMIT"
            ? ["VALIDATED", "READY_TO_SUBMIT"]
            : stage === "SUBMITTING"
              ? ["VALIDATED", "READY_TO_SUBMIT", "SUBMITTING"]
              : ["VALIDATED", "READY_TO_SUBMIT", "SUBMITTING", "CONFIRMED"];
      for (const next of stages) await context.advance(next);
      throw new Error("synthetic failure");
    });

    expect(await runCli(args, deps)).toBe(exitCode);
    const emitted = deps.emitResult.mock.calls as unknown as readonly [
      readonly [string]
    ];
    expect(JSON.parse(emitted[0][0])).toMatchObject({
      schema_version: 3,
      outcome,
      exit_code: exitCode,
      action_submitted: actionSubmitted,
      confirmation_verified: false
    });
  }
);

it("rejects skipped or backward stage transitions as pre-submission failures", async () => {
  const skipped = dependencies(async (context) => {
    await context.advance("READY_TO_SUBMIT");
    return result;
  });
  expect(await runCli(args, skipped)).toBe(30);
  expect(skipped.emitResult).toHaveBeenCalledOnce();
  const bytes = (skipped.emitResult.mock.calls as unknown as [[string]])[0][0];
  expect(JSON.parse(bytes)).toMatchObject({
    outcome: "TECHNICAL_FAILURE",
    action_submitted: false
  });
});

it("rejects submission-stage transitions for dry runs and releases the lock", async () => {
  const dryRunArgs = {
    ...args,
    input: { ...args.input, dry_run: true }
  };
  const deps = dependencies(async (context) => {
    await context.advance("VALIDATED");
    await context.advance("READY_TO_SUBMIT");
    await context.advance("SUBMITTING");
    throw new Error("synthetic failure");
  });

  expect(await runCli(dryRunArgs, deps)).toBe(30);
  expect(deps.emitResult).toHaveBeenCalledOnce();
  const bytes = (deps.emitResult.mock.calls as unknown as [[string]])[0][0];
  expect(JSON.parse(bytes)).toMatchObject({
    outcome: "TECHNICAL_FAILURE",
    action_submitted: false
  });
  expect(deps.release).toHaveBeenCalledOnce();
});

it("emits a technical failure when lock acquisition fails", async () => {
  const emitResult = vi.fn(async () => undefined);
  expect(
    await runCli(args, {
      acquireLock: async () => {
        throw new Error("lock failed");
      },
      emitResult
    })
  ).toBe(30);
  expect(
    JSON.parse((emitResult.mock.calls as unknown as [[string]])[0][0])
  ).toMatchObject({ outcome: "TECHNICAL_FAILURE" });
});

it("does not replace complete stdout when final lock release fails", async () => {
  const booked: WorkflowResult = {
    outcome: "BOOKED",
    exit_code: 0,
    action_submitted: true,
    confirmation_verified: true,
    observed_class: {
      name: "Synthetic Class",
      instructor: "Synthetic Instructor",
      date: "2030-01-16",
      start_time: "10:30",
      end_time: "11:20",
      timezone: "America/Los_Angeles"
    },
    package_selected: "Synthetic Pack",
    packages_before: [{ name: "Synthetic Pack", remaining: 2, approved: true }],
    safety_checks: {
      approved_package_verified: true,
      no_charge: true,
      cancellation_policy_accepted: true
    },
    details: "Booking confirmed."
  };
  const emitResult = vi.fn(async () => undefined);
  expect(
    await runCli(args, {
      execute: async (context) => {
        for (const stage of [
          "VALIDATED",
          "READY_TO_SUBMIT",
          "SUBMITTING",
          "CONFIRMED"
        ] as const)
          await context.advance(stage);
        return booked;
      },
      acquireLock: async () => ({
        release: async () => ({
          released: false as const,
          stage: "unlink" as const
        })
      }),
      emitResult
    })
  ).toBe(0);
  expect(
    JSON.parse((emitResult.mock.calls as unknown as [[string]])[0][0])
  ).toMatchObject({ outcome: "BOOKED" });
});

it("returns the fixed transport failure when stdout cannot accept the result", async () => {
  const reportDiagnostic = vi.fn();
  const events: DebugEvent[] = [];
  expect(
    await runCli(
      { ...args, debug: true },
      {
        execute: async () => result,
        acquireLock: async () => ({
          release: async () => ({ released: true as const })
        }),
        emitResult: async () => {
          throw new Error("stdout failed");
        },
        createLogger: async () => ({
          append: async (event) => {
            events.push(event);
          }
        }),
        reportDiagnostic
      }
    )
  ).toBe(30);
  expect(reportDiagnostic).toHaveBeenCalledWith("Booking command failed.");
  expect(events.at(-1)).toMatchObject({ response_emitted: false });
});

it("does not initialize or touch the debug logger when debug is disabled", async () => {
  const createLogger = vi.fn<() => Promise<DebugLogger>>();
  expect(
    await runCli(args, {
      ...dependencies(async (context) => {
        await context.advance("VALIDATED");
        return result;
      }),
      createLogger
    })
  ).toBe(20);
  expect(createLogger).not.toHaveBeenCalled();
});

it("initializes requested logging under the lock before browser work and records validated arguments", async () => {
  const calls: string[] = [];
  const events: DebugEvent[] = [];
  const createLogger = vi.fn(async () => ({
    append: async (event: DebugEvent) => {
      if (events.length === 0) calls.push("logger");
      events.push(event);
    }
  }));
  expect(
    await runCli(
      { ...args, debug: true },
      {
        createLogger,
        acquireLock: async () => {
          calls.push("lock");
          return { release: async () => ({ released: true as const }) };
        },
        execute: async (context) => {
          calls.push("browser");
          await context.advance("VALIDATED");
          return result;
        },
        emitResult: async () => undefined
      }
    )
  ).toBe(20);
  expect(createLogger).toHaveBeenCalledOnce();
  expect(createLogger).toHaveBeenCalledWith(
    expect.any(Object),
    expect.objectContaining({ version: APPLICATION_VERSION })
  );
  expect(calls).toEqual(["lock", "logger", "browser"]);
  expect(events[0]).toMatchObject({
    event: "command.started",
    stage: "STARTING",
    submission_started: false,
    response_emitted: false,
    data: {
      arguments: {
        booking_url: (args.input as DirectBookingInput).booking_url,
        allowed_packages: ["Synthetic Pack"],
        runtime: "/private/runtime",
        debug: true
      }
    }
  });
  expect(events.at(-1)).toMatchObject({ response_emitted: true });
});

it("prevents lock and browser work when requested log initialization fails", async () => {
  const acquireLock = vi.fn();
  const execute = vi.fn();
  const emitResult = vi.fn(async () => undefined);
  const release = vi.fn(async () => ({ released: true as const }));
  acquireLock.mockResolvedValue({ release });
  expect(
    await runCli(
      { ...args, debug: true },
      {
        createLogger: async () => {
          throw new Error("log initialization failed");
        },
        acquireLock,
        execute,
        emitResult
      }
    )
  ).toBe(30);
  expect(acquireLock).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  expect(
    JSON.parse((emitResult.mock.calls as unknown as [[string]])[0][0])
  ).toMatchObject({
    outcome: "TECHNICAL_FAILURE",
    action_submitted: false
  });
});

it("records a projected workflow exception event when debug is enabled", async () => {
  const events: DebugEvent[] = [];
  const emitResult = vi.fn(async () => undefined);
  expect(
    await runCli(
      { ...args, debug: true },
      {
        createLogger: async () => ({
          append: async (event) => {
            events.push(event);
          }
        }),
        acquireLock: async () => ({
          release: async () => ({ released: true as const })
        }),
        bookingBrowser: async () => {
          throw new Error("synthetic browser failure");
        },
        emitResult
      }
    )
  ).toBe(30);
  expect(events).toContainEqual(
    expect.objectContaining({
      event: "workflow.failed",
      data: {
        exception: expect.objectContaining({
          name: "Error",
          message: "synthetic browser failure"
        })
      }
    })
  );
});

it("stops cause projection at a page-control boundary after submission", async () => {
  const privateCause =
    'locator.click: <button value="private checkout state">Complete booking</button>';
  const pageError = new Error("Booking page control is unavailable.", {
    cause: new Error(privateCause)
  });
  pageError.name = "BookingPageControlError";
  const events: DebugEvent[] = [];

  expect(
    await runCli(
      { ...args, debug: true },
      {
        createLogger: async () => ({
          append: async (event) => {
            events.push(event);
          }
        }),
        acquireLock: async () => ({
          release: async () => ({ released: true as const })
        }),
        execute: async (context) => {
          await context.advance("VALIDATED");
          await context.advance("READY_TO_SUBMIT");
          await context.advance("SUBMITTING");
          throw pageError;
        },
        emitResult: async () => undefined
      }
    )
  ).toBe(40);

  const diagnostic = JSON.stringify(events);
  expect(diagnostic).toContain("Booking page control is unavailable.");
  expect(diagnostic).not.toContain(privateCause);
  expect(diagnostic).not.toContain("private checkout state");
});

it("classifies a submission-stage logging failure as uncertain without retrying", async () => {
  const execute = vi.fn(async (context: ExecutionContext) => {
    await context.advance("VALIDATED");
    await context.advance("READY_TO_SUBMIT");
    await context.advance("SUBMITTING");
    throw new Error("unreachable");
  });
  const emitResult = vi.fn(async () => undefined);
  expect(
    await runCli(
      { ...args, debug: true },
      {
        createLogger: async () => ({
          append: async (event) => {
            if (event.stage === "SUBMITTING") throw new Error("log failed");
          }
        }),
        execute,
        acquireLock: async () => ({
          release: async () => ({ released: true as const })
        }),
        emitResult
      }
    )
  ).toBe(40);
  expect(execute).toHaveBeenCalledOnce();
  expect(
    JSON.parse((emitResult.mock.calls as unknown as [[string]])[0][0])
  ).toMatchObject({
    outcome: "CONFIRMATION_UNCERTAIN",
    action_submitted: true
  });
});

const discoveryArgs: CommandArguments = {
  ...args,
  input: {
    entry_mode: "calendar",
    calendar_url: "https://app.arketa.co/iframe/synthetic/calendar",
    class_name: "Synthetic Class",
    class_date: "2030-01-16",
    class_time: "10:30",
    allowed_packages: ["Synthetic Pack"],
    permitted_actions: ["book", "waitlist"],
    dry_run: false
  }
};

function emittedResult(emitResult: unknown): BookingResult {
  return JSON.parse(
    (emitResult as { mock: { calls: [[string]] } }).mock.calls[0][0]
  ) as BookingResult;
}

it.each([
  ["direct live", args, false],
  ["direct dry", args, true],
  ["discovery live", discoveryArgs, false],
  ["discovery dry", discoveryArgs, true]
] as const)(
  "records the %s run on results produced before, during, and after the workflow",
  async (_name, base, dryRun) => {
    const selectedArgs: CommandArguments = {
      ...base,
      input: { ...base.input, dry_run: dryRun }
    };
    const failure = completedResult(
      resultForOutcome("TECHNICAL_FAILURE"),
      selectedArgs.input
    );

    const completed = dependencies(async (context) => {
      await context.advance("VALIDATED");
      return result;
    });
    expect(await runCli(selectedArgs, completed)).toBe(20);
    expect(emittedResult(completed.emitResult)).toEqual(
      completedResult(result, selectedArgs.input)
    );

    const contended = dependencies(async () => result);
    expect(
      await runCli(selectedArgs, {
        ...contended,
        acquireLock: async () => {
          throw new Error("lock failed");
        }
      })
    ).toBe(30);
    expect(emittedResult(contended.emitResult)).toEqual(failure);

    const unlogged = dependencies(async () => result);
    expect(
      await runCli(
        { ...selectedArgs, debug: true },
        {
          ...unlogged,
          createLogger: async () => {
            throw new Error("log initialization failed");
          }
        }
      )
    ).toBe(30);
    expect(emittedResult(unlogged.emitResult)).toEqual(failure);
  }
);

it("keeps the requested class when a discovery confirmation is uncertain", async () => {
  const deps = dependencies(async (context) => {
    await context.advance("VALIDATED");
    await context.advance("READY_TO_SUBMIT");
    await context.advance("SUBMITTING");
    throw new Error("synthetic failure");
  });
  expect(await runCli(discoveryArgs, deps)).toBe(40);
  const emitted = emittedResult(deps.emitResult);
  expect(emitted.observed_class).toBeUndefined();
  expect(emitted.requested_class).toEqual({
    name: "Synthetic Class",
    date: "2030-01-16",
    start_time: "10:30"
  });
});

it("records when the command began, not when it finished", async () => {
  let clock = syntheticStart.getTime();
  const deps = dependencies(async (context) => {
    await context.advance("VALIDATED");
    clock += 60_000;
    return result;
  });
  expect(await runCli(args, { ...deps, now: () => new Date(clock) })).toBe(20);
  expect(emittedResult(deps.emitResult).run.started_at).toBe(
    "2026-08-04T16:30:00.000Z"
  );
});

it("records the timezone of the computer by default", async () => {
  const deps = dependencies(async (context) => {
    await context.advance("VALIDATED");
    return result;
  });
  const { execute, acquireLock, emitResult } = deps;
  expect(await runCli(args, { execute, acquireLock, emitResult })).toBe(20);
  expect(emittedResult(emitResult).run.timezone).toBe(
    new Intl.DateTimeFormat().resolvedOptions().timeZone
  );
});

const emailSettings: EmailSettings = {
  from: { name: "Synthetic Sender", address: "sender@example.com" },
  to: ["recipient@example.com"],
  smtp: {
    host: "smtp.example.com",
    port: 465,
    username: "synthetic-user",
    password: "synthetic-app-password"
  }
};
const emailArgs: CommandArguments = { ...args, email: emailSettings };

function emailDependencies(outcome: Outcome = "SAFE_STOP") {
  const stage = executionStages.find((candidate) =>
    validOutcomesByStage[candidate].includes(outcome)
  )!;
  const deps = dependencies(async (context) => {
    for (const next of transitionsToStage[stage]) await context.advance(next);
    return resultForOutcome(outcome);
  });
  return {
    ...deps,
    sendEmail: vi.fn<EmailTransport>(async () => undefined),
    reportDiagnostic: vi.fn()
  };
}

it.each(outcomes.filter((outcome) => outcome !== "DRY_RUN"))(
  "emails a live %s result once",
  async (outcome) => {
    const deps = emailDependencies(outcome);
    const expected = resultForOutcome(outcome);
    expect(await runCli(emailArgs, deps)).toBe(expected.exit_code);
    expect(deps.sendEmail).toHaveBeenCalledOnce();
    expect(deps.sendEmail).toHaveBeenCalledWith(
      emailSettings,
      composeResultEmail(completedResult(expected, args.input), true)
    );
    expect(deps.reportDiagnostic).not.toHaveBeenCalled();
  }
);

it("sends the email after the result is written and the lock is released", async () => {
  const calls: string[] = [];
  const deps = emailDependencies();
  await runCli(emailArgs, {
    ...deps,
    emitResult: async () => {
      calls.push("result");
    },
    acquireLock: async () => ({
      release: async () => {
        calls.push("release");
        return { released: true as const };
      }
    }),
    sendEmail: async () => {
      calls.push("email");
    }
  });
  expect(calls).toEqual(["result", "release", "email"]);
});

it("sends no email without email settings", async () => {
  const deps = emailDependencies();
  expect(await runCli(args, deps)).toBe(20);
  expect(deps.sendEmail).not.toHaveBeenCalled();
});

it("emails a run that could not acquire the lock", async () => {
  const deps = emailDependencies();
  expect(
    await runCli(emailArgs, {
      ...deps,
      acquireLock: async () => {
        throw new Error("lock failed");
      }
    })
  ).toBe(30);
  expect(deps.sendEmail).toHaveBeenCalledOnce();
  expect(deps.sendEmail.mock.calls[0]?.[1].subject).toBe("TECHNICAL_FAILURE");
});

it.each([
  ["omitted", undefined, "DRY_RUN", true, 1],
  ["omitted", undefined, "SAFE_STOP", true, 1],
  ["true", true, "DRY_RUN", true, 1],
  ["true", true, "TECHNICAL_FAILURE", true, 1],
  ["false", false, "DRY_RUN", true, 0],
  ["false", false, "SAFE_STOP", true, 0],
  ["false", false, "TECHNICAL_FAILURE", true, 0],
  ["false", false, "SAFE_STOP", false, 1],
  ["false", false, "BOOKED", false, 1]
] as const)(
  "with dry_runs %s (%s), a %s result with dry run %s sends %i emails",
  async (_name, setting, outcome, dryRun, sent) => {
    const deps = emailDependencies(outcome);
    await runCli(
      {
        ...emailArgs,
        input: { ...args.input, dry_run: dryRun },
        email: {
          ...emailSettings,
          ...(setting === undefined ? {} : { dry_runs: setting })
        }
      },
      deps
    );
    expect(emittedResult(deps.emitResult).outcome).toBe(outcome);
    expect(deps.sendEmail).toHaveBeenCalledTimes(sent);
  }
);

it.each(outcomes)("with successes on, emails a %s result", async (outcome) => {
  const deps = emailDependencies(outcome);
  await runCli(
    {
      ...emailArgs,
      input: { ...args.input, dry_run: outcome === "DRY_RUN" },
      email: { ...emailSettings, successes: true }
    },
    deps
  );
  expect(emittedResult(deps.emitResult).outcome).toBe(outcome);
  expect(deps.sendEmail).toHaveBeenCalledOnce();
});

it.each(outcomes)(
  "with successes off, emails a %s result only when the command fails",
  async (outcome) => {
    const deps = emailDependencies(outcome);
    const exitCode = await runCli(
      {
        ...emailArgs,
        input: { ...args.input, dry_run: outcome === "DRY_RUN" },
        email: { ...emailSettings, successes: false }
      },
      deps
    );
    expect(exitCode).toBe(resultForOutcome(outcome).exit_code);
    expect(emittedResult(deps.emitResult).outcome).toBe(outcome);
    expect(deps.sendEmail).toHaveBeenCalledTimes(exitCode === 0 ? 0 : 1);
  }
);

it.each([
  [{ successes: true }, "BOOKED", false, 1],
  [{ successes: true, dry_runs: false }, "BOOKED", false, 1],
  [{ successes: false }, "SAFE_STOP", true, 1],
  [{ successes: false, dry_runs: true }, "SAFE_STOP", true, 1],
  [{ successes: false, dry_runs: false }, "SAFE_STOP", true, 0],
  [{ successes: false, dry_runs: false }, "SAFE_STOP", false, 1],
  [{ successes: true, dry_runs: false }, "DRY_RUN", true, 0]
] as const)(
  "with %o, a %s result with dry run %s sends %i emails",
  async (switches, outcome, dryRun, sent) => {
    const deps = emailDependencies(outcome);
    await runCli(
      {
        ...emailArgs,
        input: { ...args.input, dry_run: dryRun },
        email: { ...emailSettings, ...switches }
      },
      deps
    );
    expect(emittedResult(deps.emitResult).outcome).toBe(outcome);
    expect(deps.sendEmail).toHaveBeenCalledTimes(sent);
  }
);

it("with successes off, still emails a booking whose result could not be written", async () => {
  const deps = emailDependencies("BOOKED");
  expect(
    await runCli(
      { ...emailArgs, email: { ...emailSettings, successes: false } },
      {
        ...deps,
        emitResult: async () => {
          throw new Error("stdout failed");
        }
      }
    )
  ).toBe(30);
  expect(deps.sendEmail).toHaveBeenCalledOnce();
  expect(deps.sendEmail.mock.calls[0]?.[1].text).toContain(
    "Note: The result could not be written to standard output."
  );
});

it("still emails a booking whose result could not be written", async () => {
  const deps = emailDependencies("BOOKED");
  expect(
    await runCli(emailArgs, {
      ...deps,
      emitResult: async () => {
        throw new Error("stdout failed");
      }
    })
  ).toBe(30);
  expect(deps.release).toHaveBeenCalledOnce();
  expect(deps.reportDiagnostic.mock.calls).toEqual([
    ["Booking command failed."]
  ]);
  expect(deps.sendEmail).toHaveBeenCalledOnce();
  expect(deps.sendEmail).toHaveBeenCalledWith(
    emailSettings,
    composeResultEmail(
      completedResult(resultForOutcome("BOOKED"), args.input),
      false
    )
  );
});

it("keeps dry-run email off when the result could not be written", async () => {
  const deps = emailDependencies("DRY_RUN");
  expect(
    await runCli(
      {
        ...emailArgs,
        input: { ...args.input, dry_run: true },
        email: { ...emailSettings, dry_runs: false }
      },
      {
        ...deps,
        emitResult: async () => {
          throw new Error("stdout failed");
        }
      }
    )
  ).toBe(30);
  expect(deps.sendEmail).not.toHaveBeenCalled();
});

it("sends no email when the result fails validation", async () => {
  const deps = emailDependencies();
  expect(await runCli(emailArgs, { ...deps, localTimezone: () => "" })).toBe(
    30
  );
  expect(deps.emitResult).not.toHaveBeenCalled();
  expect(deps.sendEmail).not.toHaveBeenCalled();
  expect(deps.reportDiagnostic).toHaveBeenCalledWith("Booking command failed.");
});

it.each([
  ["rejects", "BOOKED", 0],
  ["throws", "BOOKED", 0],
  ["rejects", "CONFIRMATION_UNCERTAIN", 40],
  ["throws", "SAFE_STOP", 20]
] as const)(
  "reports only a fixed message when the email transport %s after %s",
  async (failure, outcome, exitCode) => {
    const deps = emailDependencies(outcome);
    const privateFailure = new Error(
      "535 synthetic server response for recipient@example.com"
    );
    deps.sendEmail.mockImplementation(() => {
      if (failure === "throws") throw privateFailure;
      return Promise.reject(privateFailure);
    });
    expect(await runCli(emailArgs, deps)).toBe(exitCode);
    expect(deps.sendEmail).toHaveBeenCalledOnce();
    expect(emittedResult(deps.emitResult).outcome).toBe(outcome);
    expect(deps.reportDiagnostic.mock.calls).toEqual([
      ["Result email could not be confirmed as sent."]
    ]);
  }
);

it("keeps the exit code when the email diagnostic cannot be reported", async () => {
  const deps = emailDependencies();
  deps.sendEmail.mockRejectedValue(new Error("send failed"));
  deps.reportDiagnostic.mockImplementation(() => {
    throw new Error("stderr failed");
  });
  expect(await runCli(emailArgs, deps)).toBe(20);
});

it.each<[string, EmailTransport]>([
  ["succeeds", async () => undefined],
  [
    "fails",
    async () => {
      throw new Error("535 synthetic server response");
    }
  ]
])(
  "keeps email details out of the debug log when sending %s",
  async (_name, sendEmail) => {
    const runtimeDir = await mkdtemp(join(tmpdir(), "pilates-email-log-"));
    const { emitResult, execute, reportDiagnostic } = emailDependencies();
    expect(
      await runCli(
        { ...emailArgs, runtimeDir, debug: true },
        { emitResult, execute, reportDiagnostic, sendEmail }
      )
    ).toBe(20);
    const log = await readFile(join(runtimeDir, "pilates-booker.log"), "utf8");
    expect(log).toContain("response.emitted");
    const written = [
      log,
      ...(emitResult.mock.calls as unknown as string[][]).flat(),
      ...reportDiagnostic.mock.calls.flat()
    ].join("\n");
    for (const detail of [
      "example.com",
      "Synthetic Sender",
      "synthetic-user",
      "synthetic-app-password",
      "535"
    ]) {
      expect(written).not.toContain(detail);
    }
  }
);
