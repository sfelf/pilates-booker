import {
  buildCommandArguments,
  scanCommandArguments
} from "./command-arguments.js";
import {
  CLI_FAILURE_DIAGNOSTIC,
  CONFIGURATION_FAILURE_DIAGNOSTIC,
  runCli,
  type CliDependencies,
  type CliDiagnostic
} from "./cli.js";
import { writeResultToStdout, type ResultEmitter } from "./result-output.js";
import { loadRuntimeConfig, type RuntimeConfigLoad } from "./runtime-config.js";
import { APPLICATION_VERSION } from "./version.js";

export type CommandDependencies = CliDependencies &
  Readonly<{
    emitVersion?: ResultEmitter;
    loadConfig?(runtimeDir: string): Promise<RuntimeConfigLoad>;
  }>;
export const COMMAND_FAILURE_DIAGNOSTIC = CLI_FAILURE_DIAGNOSTIC;
export const COMMAND_CONFIGURATION_DIAGNOSTIC =
  CONFIGURATION_FAILURE_DIAGNOSTIC;

export function reportCommandDiagnostic(diagnostic: CliDiagnostic): void {
  console.error(diagnostic);
}

export const productionCommandDependencies: CommandDependencies = Object.freeze(
  {
    emitVersion: writeResultToStdout,
    reportDiagnostic: reportCommandDiagnostic
  }
);

function reportCommandFailure(
  reportDiagnostic: (diagnostic: CliDiagnostic) => void,
  diagnostic: CliDiagnostic = COMMAND_FAILURE_DIAGNOSTIC
): 30 {
  try {
    reportDiagnostic(diagnostic);
  } catch {
    // A diagnostic transport failure cannot expose the underlying error.
  }
  return 30;
}

export async function runCommand(
  argv: readonly string[],
  dependencies: CommandDependencies = productionCommandDependencies
): Promise<number> {
  const reportDiagnostic =
    dependencies.reportDiagnostic ?? reportCommandDiagnostic;
  if (argv.length === 1 && argv[0] === "--version") {
    try {
      await (dependencies.emitVersion ?? writeResultToStdout)(
        `pilates-booker ${APPLICATION_VERSION}\n`
      );
      return 0;
    } catch {
      return reportCommandFailure(reportDiagnostic);
    }
  }
  const scanned = scanCommandArguments(argv);
  if (scanned === undefined) return reportCommandFailure(reportDiagnostic);

  // The file is read before the lock: it is one read-only operation, and an
  // unusable file must stop the run before any runtime or browser work.
  let loaded: RuntimeConfigLoad;
  try {
    loaded = await (dependencies.loadConfig ?? loadRuntimeConfig)(
      scanned.runtimeDir
    );
  } catch {
    loaded = { status: "invalid" };
  }
  if (loaded.status === "invalid") {
    return reportCommandFailure(
      reportDiagnostic,
      COMMAND_CONFIGURATION_DIAGNOSTIC
    );
  }

  const args = buildCommandArguments(
    scanned,
    loaded.status === "valid" ? loaded.config : undefined
  );
  if (args === undefined) return reportCommandFailure(reportDiagnostic);
  try {
    return await runCli(args, { ...dependencies, reportDiagnostic });
  } catch {
    return reportCommandFailure(reportDiagnostic);
  }
}
