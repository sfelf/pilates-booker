# Architecture

Pilates Booker is one independent command invocation. The exact standalone `--version` informational path emits its build snapshot and exits without booking side effects. Otherwise, the application scans the CLI options for direct checkout and calendar discovery modes, resolves one private runtime, reads that runtime's optional configuration file, validates the combined values, acquires the exclusive profile lock, optionally initializes debug logging, resolves one Arketa checkout, optionally submits once, emits one schema-v3 result, releases the lock, and optionally emails that result.

## Component ownership

| Component                            | Owns                                                                                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `command-arguments.ts`               | Exact two-mode public options, option scanning, precedence of command-line values over configured values, strict entry validation, package order, and platform runtime defaults |
| `runtime-config.ts`                  | Reading the optional runtime `config.json`, strict whole-file validation, and the absent, valid, or invalid outcome                                                             |
| `command.ts`                         | Exact standalone version dispatch, the scan, configuration, and validation sequence, the parse-failure boundary, and the two fixed diagnostics                                  |
| `version.ts`                         | Authoritative source-package version access and compiled build-snapshot access                                                                                                  |
| `scripts/write-version-snapshot.mjs` | Minimal `dist/version.json` snapshot emitted from `package.json` after compilation                                                                                              |
| `cli.ts`                             | Runtime paths, optional logger, lock lifecycle, in-memory execution stage, run details, result validation, stdout, and the final email step with its fixed diagnostic           |
| `lock.ts`                            | Exclusive version-2 PID lock, conservative stale-owner recovery, single acquisition retry, and replacement-safe release checks                                                  |
| `calendar-page.ts`                   | Read-only visible-week inspection, bounded forward navigation, exact class selection, and same-studio checkout-link validation                                                  |
| `booking-workflow.ts`                | Discovery checkout identity reverification, existing-enrollment reconciliation, package authorization, dry run, preparation, one submission, and confirmation                   |
| `booking-page.ts`                    | One persistent Chromium context and page plus the narrow supported checkout observation and mutation boundary                                                                   |
| `result-validator.ts`                | Schema, run mode, requested class, action, package, and calendar URL binding                                                                                                    |
| `result-email.ts`                    | Subject and plain-text body composed only from the result and whether it was written                                                                                            |
| `email-transport.ts`                 | One bounded SMTP attempt over required TLS; the only module that uses Nodemailer                                                                                                |
| `debug-log.ts`                       | Explicit field projection, serialized NDJSON append, restrictive modes, and one-generation rotation                                                                             |

## Execution sequence

`npm run build` compiles the TypeScript application and then snapshots the authoritative `package.json` version into ignored `dist/version.json`. The compiled `version.js` reads only that adjacent snapshot, so changing source package metadata without rebuilding cannot change an existing compiled command's reported version.

The command recognizes only the exact argument vector `['--version']` as informational, writes `pilates-booker <semver>` plus one newline to stdout, and exits 0 before booking argument parsing, runtime-path resolution, lock acquisition, debug-log initialization, browser launch, Arketa access, or workflow execution. Duplicate, combined, and extra-value forms remain invalid and use the fixed command diagnostic with exit 30.

Booking commands are prepared in three steps. The option scan settles the option grammar and the runtime directory; an unknown, duplicated, or valueless option fails here with the fixed command diagnostic and the configuration file is not read. The command then reads `config.json` from the resolved runtime directory. A missing file or missing runtime directory means no configuration. Any other read failure, invalid JSON, an unknown key, or an invalid value fails with the separate fixed diagnostic `Configuration file is invalid.` and exit 30, whether or not the command line would have replaced the value. Finally the combined values are validated with the existing rules and any failure uses the fixed command diagnostic. The file is read once, read-only, before the lock is acquired, and is never written.

Command-line values replace configured values per option. One or more `--allow-package` options replace the configured list without merging, and `--calendar-url` replaces the configured calendar URL. A configured calendar URL is consulted only when `--booking-url` is absent, so direct mode is unaffected by it. The resulting booking input is the same whether a value came from an option or from the file.

The command validates all caller input before browser work. It acquires the exclusive runtime lock before requested debug logging is initialized, so browser entry resolution plus shared log initialization, append, and rotation remain serialized across invocations.

Direct mode resolves the validated checkout immediately. Discovery mode validates the calendar URL, opens one persistent Chromium context and page, derives the displayed calendar week, navigates forward at most 12 weeks, inspects only the requested date region, and requires exactly one canonical class-name plus exact date/time match. Missing or ambiguous matches and invalid links produce `SAFE_STOP`; navigation, redirect, or readiness failures produce `TECHNICAL_FAILURE`.

The selected discovery link is validated against the same studio path and retained as a private resolved checkout URL. The same page navigates to that checkout. A checkout navigation must land on that checkout: the validated address itself, or the same studio and class at the path without its leading `iframe` segment, which is where Arketa serves a checkout opened outside a frame. Any other landing address is a navigation failure. The workflow compares the observed checkout class name canonically and its date/start time exactly with the validated discovery request before any checkout mutation. A mismatch produces `SAFE_STOP`. Direct mode retains caller verification through `observed_class` without a caller-supplied identity comparison.

Each stage transition is appended before execution continues. The allowed transition chain is `STARTING → VALIDATED → READY_TO_SUBMIT → SUBMITTING → CONFIRMED`.

A technical failure before `SUBMITTING` produces `TECHNICAL_FAILURE`; a failure at or after `SUBMITTING` produces `CONFIRMATION_UNCERTAIN`. Evidence-free discovery non-selection and identity mismatch remain `SAFE_STOP`, not technical failure. The executor is never retried. Once stdout has accepted a complete result, a later diagnostic append failure cannot replace that response.

Email is the last step. When the configuration has an `email` section, the command composes one message from the validated result and sends it after the output attempt and the lock release, so a slow mail server cannot hold up another run. `dry_runs: false` skips this step for every command given `--dry-run`, whatever its outcome, and `successes: false` skips it for every command that exits 0. If stdout could not accept a valid result, the command still reports its fixed diagnostic and exits 30, and the email carries a note about it. A result that fails validation is neither written nor emailed.

The transport makes one attempt under a 30-second limit that also closes the connection, and treats any refused recipient as a failure. Failure produces the fixed diagnostic `Result email could not be confirmed as sent.` and changes neither the result nor the exit code. Delivery is not recorded in the debug log, because log writes are serialized by the lock that has already been released.

The runtime contains the reusable authenticated `Profile/`, an exclusive `run.lock`, an optional caller-maintained `config.json`, and debug logs only when requested. A current lock contains strict version-2 metadata with only the positive safe-integer owner PID. There is no local transaction replay or durable enrollment record. Repeated invocations inspect Arketa again, and Arketa's existing-enrollment state prevents another enrollment action.

## Runtime-lock lifecycle

| Existing path                                                                 | Evidence                                                           | Owning-boundary behavior                                                                                              |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Absent                                                                        | None                                                               | Create the lock exclusively and write the current PID                                                                 |
| Valid version-2 lock                                                          | PID probe succeeds, returns `EPERM`, or is otherwise indeterminate | Preserve the lock and stop                                                                                            |
| Valid version-2 lock                                                          | PID probe returns `ESRCH`                                          | Re-read and revalidate the same PID and device/inode, remove the stale pathname, and retry exclusive acquisition once |
| Legacy, empty, partial, malformed, oversized, unreadable, or non-regular lock | Untrusted or unusable metadata                                     | Preserve the path and require manual recovery                                                                         |
| PID or device/inode changes during revalidation                               | Replacement evidence                                               | Preserve the replacement and stop                                                                                     |
| Stale removal succeeds but the single retry loses                             | Concurrent winner                                                  | Preserve the winner and stop                                                                                          |

Only a conclusive absent-PID result authorizes stale-path removal. PID reuse, unreaped zombies, permission restrictions, and ambiguous probes can therefore preserve a stale lock. Portable Node filesystem APIs cannot atomically unlink an exact open inode; PID plus device/inode revalidation narrows but does not eliminate the final check/unlink race. The lock makes no process-start, boot-identity, hard-link, zombie-specific inspection, exact-inode deletion, or power-loss recovery guarantee.

## Coverage attribution

Vitest's V8 provider instruments its Node workers, but callbacks passed to `page.evaluate()` and `page.waitForFunction()` are serialized and execute in Chromium rather than Vitest's instrumented Node workers. The Node-side report therefore under-attributes `booking-page.ts` even though the browser tests exercise supported observation, mutation, confirmation, and lifecycle behavior. See the [booking-page Playwright suite](../tests/booking-page.test.ts) for behavioral evidence and the [live Codecov report](https://app.codecov.io/gh/sfelf/pilates-booker) for current measurements.

That gap is an attribution boundary; it does not prove that every unmeasured browser line is exercised. Browser behavior remains subject to automated tests, and all source files remain in the coverage denominator. The coverage workflow intentionally does not merge Chromium coverage and does not enforce a coverage threshold.

## Result model

The only public result contract is schema version 3. It contains the start time, timezone, and dry-run flag of the run, the requested class identity in discovery mode, outcome/exit coherence, submission and confirmation booleans, safety checks, observed class and package evidence when applicable, optional same-class Google Calendar metadata, and fixed details. The workflow returns only the outcome-specific part; `cli.ts` captures the run details once and adds them to every result, including failures that happen before the workflow starts. One compact object plus one newline is written to stdout. The internally resolved checkout URL binds optional Google Calendar metadata in discovery mode but is not added to the result.

See [Safety boundaries](safety-boundaries.md) for authorization, diagnostics, and explicit non-guarantees.
