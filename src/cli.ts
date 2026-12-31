import type { BookingBrowser } from "./booking-page.js";
import { executeBookingWorkflow } from "./booking-workflow.js";
import type { CommandArguments } from "./command-arguments.js";
import {
  RESULT_DETAILS,
  type BookingResult,
  type ExecutionStage,
  type WorkflowResult
} from "./contracts.js";
import {
  createDebugLogger,
  NOOP_DEBUG_LOGGER,
  type DebugData,
  type DebugLogger,
  type DebugMetadata
} from "./debug-log.js";
import { projectDebugException } from "./debug-exception.js";
import { sendEmail, type EmailTransport } from "./email-transport.js";
import { acquireProfileLock, type ProfileLock } from "./lock.js";
import { composeResultEmail } from "./result-email.js";
import { validateResultForInput } from "./result-validator.js";
import { writeResultToStdout, type ResultEmitter } from "./result-output.js";
import { resolveRuntimePaths, type RuntimePathsV2 } from "./runtime-paths.js";
import { validateCheckoutUrl } from "./url-policy.js";
import { APPLICATION_VERSION } from "./version.js";

export type ExecutionContext = Readonly<{
  input: CommandArguments["input"];
  profileDir: string;
  advance(stage: ExecutionStage): Promise<void>;
  log(event: string, data?: DebugData): Promise<void>;
  resolveCheckout(url: string): void;
}>;

export type CliExecutor = (
  context: ExecutionContext
) => Promise<WorkflowResult>;

export const CLI_FAILURE_DIAGNOSTIC = "Booking command failed." as const;
export const CONFIGURATION_FAILURE_DIAGNOSTIC =
  "Configuration file is invalid." as const;
export const EMAIL_FAILURE_DIAGNOSTIC =
  "Result email could not be confirmed as sent." as const;
export type CliDiagnostic =
  | typeof CLI_FAILURE_DIAGNOSTIC
  | typeof CONFIGURATION_FAILURE_DIAGNOSTIC
  | typeof EMAIL_FAILURE_DIAGNOSTIC;

export type CliDependencies = Readonly<{
  execute?: CliExecutor;
  bookingBrowser?: BookingBrowser;
  acquireLock?(path: string): Promise<ProfileLock>;
  emitResult?: ResultEmitter;
  createLogger?(
    paths: RuntimePathsV2,
    metadata: DebugMetadata
  ): Promise<DebugLogger>;
  reportDiagnostic?(diagnostic: CliDiagnostic): void;
  sendEmail?: EmailTransport;
  now?(): Date;
  localTimezone?(): string;
}>;

const incompleteSafetyChecks = {
  approved_package_verified: false,
  no_charge: false,
  cancellation_policy_accepted: false
} as const;

const completedSafetyChecks = {
  approved_package_verified: true,
  no_charge: true,
  cancellation_policy_accepted: true
} as const;

const transitions: Readonly<Partial<Record<ExecutionStage, ExecutionStage>>> = {
  STARTING: "VALIDATED",
  VALIDATED: "READY_TO_SUBMIT",
  READY_TO_SUBMIT: "SUBMITTING",
  SUBMITTING: "CONFIRMED"
};

function reportCliFailure(dependencies: CliDependencies): 30 {
  try {
    dependencies.reportDiagnostic?.(CLI_FAILURE_DIAGNOSTIC);
  } catch {
    // A diagnostic transport failure cannot expose the underlying error.
  }
  return 30;
}

function failureResult(stage: ExecutionStage): WorkflowResult {
  return stage === "SUBMITTING" || stage === "CONFIRMED"
    ? {
        outcome: "CONFIRMATION_UNCERTAIN",
        exit_code: 40,
        action_submitted: true,
        confirmation_verified: false,
        safety_checks: completedSafetyChecks,
        details: RESULT_DETAILS.CONFIRMATION_UNCERTAIN
      }
    : {
        outcome: "TECHNICAL_FAILURE",
        exit_code: 30,
        action_submitted: false,
        confirmation_verified: false,
        safety_checks: incompleteSafetyChecks,
        details: RESULT_DETAILS.TECHNICAL_FAILURE
      };
}

type ResultCompleter = (result: WorkflowResult) => BookingResult;

function resolveLocalTimezone(): string {
  try {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    // An unrecognized system timezone can be reported under a name that
    // cannot be used to format a time, so confirm it before relying on it.
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/**
 * Captures the run once, so every result of an invocation, including those
 * produced before the workflow starts, carries the same run details.
 */
function createResultCompleter(
  args: CommandArguments,
  dependencies: CliDependencies
): ResultCompleter {
  const { input } = args;
  const run = {
    started_at: (dependencies.now?.() ?? new Date()).toISOString(),
    timezone: (dependencies.localTimezone ?? resolveLocalTimezone)(),
    dry_run: input.dry_run
  };
  return (result) => ({
    schema_version: 3,
    run,
    ...(input.entry_mode === "calendar"
      ? {
          requested_class: {
            name: input.class_name,
            date: input.class_date,
            start_time: input.class_time
          }
        }
      : {}),
    ...result
  });
}

export async function runCli(
  args: CommandArguments,
  dependencies: CliDependencies = {}
): Promise<number> {
  const complete = createResultCompleter(args, dependencies);
  let paths;
  try {
    paths = resolveRuntimePaths(args.runtimeDir);
  } catch {
    return reportCliFailure(dependencies);
  }

  const acquireLock = dependencies.acquireLock ?? acquireProfileLock;
  let lock: ProfileLock;
  try {
    lock = await acquireLock(paths.lockFile);
  } catch {
    return emitFreshResult(
      failureResult("STARTING"),
      complete,
      args,
      dependencies,
      NOOP_DEBUG_LOGGER,
      "STARTING"
    );
  }

  let logger = NOOP_DEBUG_LOGGER;
  if (args.debug) {
    try {
      logger = await (dependencies.createLogger ?? createDebugLogger)(paths, {
        now: () => new Date(),
        pid: process.pid,
        version: APPLICATION_VERSION
      });
      await logger.append({
        event: "command.started",
        stage: "STARTING",
        submission_started: false,
        response_emitted: false,
        data: {
          arguments: {
            ...(args.input.entry_mode === "checkout"
              ? { booking_url: args.input.booking_url }
              : {
                  calendar_url: args.input.calendar_url,
                  class_name: args.input.class_name,
                  class_date: args.input.class_date,
                  class_time: args.input.class_time
                }),
            allowed_packages: args.input.allowed_packages,
            permitted_actions: args.input.permitted_actions,
            dry_run: args.input.dry_run,
            runtime: paths.baseDir,
            debug: true
          }
        }
      });
    } catch {
      try {
        await lock.release();
      } catch {
        // Initialization failure remains pre-browser and pre-submission.
      }
      return emitFreshResult(
        failureResult("STARTING"),
        complete,
        args,
        dependencies,
        NOOP_DEBUG_LOGGER,
        "STARTING"
      );
    }
  }

  let stage: ExecutionStage = "STARTING";
  let resolvedCheckoutUrl: string | undefined;
  const context: ExecutionContext = {
    input: args.input,
    profileDir: paths.profileDir,
    advance: async (next) => {
      if (args.input.dry_run && next !== "VALIDATED")
        throw new Error("invalid dry-run execution stage");
      if (transitions[stage] !== next)
        throw new Error("invalid execution stage");
      stage = next;
      await appendEvent(logger, "stage.advanced", stage);
    },
    log: (event, data) => appendEvent(logger, event, stage, data),
    resolveCheckout: (url) => {
      if (stage === "STARTING") {
        throw new Error("invalid resolved checkout binding");
      }
      const validatedUrl = validateCheckoutUrl(url).href;
      if (
        resolvedCheckoutUrl !== undefined &&
        resolvedCheckoutUrl !== validatedUrl
      ) {
        throw new Error("invalid resolved checkout binding");
      }
      resolvedCheckoutUrl = validatedUrl;
    }
  };
  const execute: CliExecutor =
    dependencies.execute ??
    ((selectedContext) =>
      executeBookingWorkflow(selectedContext, dependencies.bookingBrowser));

  let result: WorkflowResult;
  try {
    result = await execute(context);
    if (
      !validateResultForInput(
        complete(result),
        args.input,
        resolvedCheckoutUrl
      ) ||
      !resultMatchesStage(result, stage)
    )
      throw new Error("invalid result");
    await appendEvent(logger, "workflow.completed", stage, resultData(result));
  } catch (error) {
    try {
      await appendEvent(logger, "workflow.failed", stage, {
        exception: projectDebugException(error)
      });
    } catch {
      // The execution stage still determines the safe result.
    }
    result = failureResult(stage);
  }

  return emitFreshResult(
    result,
    complete,
    args,
    dependencies,
    logger,
    stage,
    lock,
    resolvedCheckoutUrl
  );
}

async function emitFreshResult(
  result: WorkflowResult,
  complete: ResultCompleter,
  args: CommandArguments,
  dependencies: CliDependencies,
  logger: DebugLogger = NOOP_DEBUG_LOGGER,
  stage: ExecutionStage = "STARTING",
  lock?: ProfileLock,
  resolvedCheckoutUrl?: string
): Promise<number> {
  let selected = complete(result);
  if (
    !validateResultForInput(selected, args.input, resolvedCheckoutUrl) ||
    !resultMatchesStage(result, stage)
  ) {
    return reportCliFailure(dependencies);
  }
  try {
    await appendEvent(logger, "response.pending", stage);
  } catch {
    selected = complete(failureResult(stage));
    if (
      !validateResultForInput(selected, args.input, resolvedCheckoutUrl) ||
      !resultMatchesStage(selected, stage)
    ) {
      return reportCliFailure(dependencies);
    }
  }
  const bytes = `${JSON.stringify(selected)}\n`;
  try {
    await (dependencies.emitResult ?? writeResultToStdout)(bytes);
  } catch {
    try {
      await appendEvent(logger, "response.failed", stage);
    } catch {
      // The fixed diagnostic remains the only available transport.
    }
    try {
      await lock?.release();
    } catch {
      // Preserve the exact stale lock for manual recovery.
    }
    const exitCode = reportCliFailure(dependencies);
    await sendResultEmail(selected, false, args, dependencies);
    return exitCode;
  }
  try {
    await logger.append({
      event: "response.emitted",
      stage,
      submission_started: submissionStarted(stage),
      response_emitted: true
    });
  } catch {
    // Complete stdout is already authoritative for this invocation.
  }
  try {
    await lock?.release();
  } catch {
    // Output is already complete; leave the exact stale lock for manual recovery.
  }
  await sendResultEmail(selected, true, args, dependencies);
  return selected.exit_code;
}

/**
 * Runs last, after the output attempt and the lock release, and never throws:
 * no email outcome may change the result or the exit code. Delivery is not
 * logged because the debug log is written only while the lock is held.
 */
async function sendResultEmail(
  result: BookingResult,
  resultWritten: boolean,
  { email, input }: CommandArguments,
  dependencies: CliDependencies
): Promise<void> {
  if (email === undefined) return;
  if (input.dry_run && email.dry_runs === false) return;
  // An unwritten result makes the command itself fail, whatever its outcome.
  const succeeded = resultWritten && result.exit_code === 0;
  if (succeeded && email.successes === false) return;
  try {
    await (dependencies.sendEmail ?? sendEmail)(
      email,
      composeResultEmail(result, resultWritten)
    );
  } catch {
    try {
      dependencies.reportDiagnostic?.(EMAIL_FAILURE_DIAGNOSTIC);
    } catch {
      // A diagnostic transport failure cannot expose the underlying error.
    }
  }
}

function appendEvent(
  logger: DebugLogger,
  event: string,
  stage: ExecutionStage,
  data?: DebugData
): Promise<void> {
  return logger.append({
    event,
    stage,
    submission_started: submissionStarted(stage),
    response_emitted: false,
    ...(data === undefined ? {} : { data })
  });
}

function submissionStarted(stage: ExecutionStage): boolean {
  return stage === "SUBMITTING" || stage === "CONFIRMED";
}

function resultMatchesStage(
  result: WorkflowResult,
  stage: ExecutionStage
): boolean {
  if (stage === "STARTING" || stage === "READY_TO_SUBMIT") {
    return result.outcome === "TECHNICAL_FAILURE";
  }
  if (stage === "VALIDATED") {
    return (
      result.outcome === "ALREADY_BOOKED" ||
      result.outcome === "ALREADY_WAITLISTED" ||
      result.outcome === "DRY_RUN" ||
      result.outcome === "SAFE_STOP" ||
      result.outcome === "TECHNICAL_FAILURE"
    );
  }
  if (stage === "SUBMITTING") {
    return result.outcome === "CONFIRMATION_UNCERTAIN";
  }
  if (stage === "CONFIRMED") {
    return (
      result.outcome === "BOOKED" ||
      result.outcome === "WAITLISTED" ||
      result.outcome === "CONFIRMATION_UNCERTAIN"
    );
  }
  return false;
}

function resultData(result: WorkflowResult): DebugData {
  return {
    ...(result.observed_class === undefined
      ? {}
      : { observed_class: result.observed_class }),
    ...(result.package_selected === undefined
      ? {}
      : { package_selected: result.package_selected }),
    ...(result.packages_before === undefined
      ? {}
      : { packages_before: result.packages_before }),
    decision: result.outcome
  };
}
