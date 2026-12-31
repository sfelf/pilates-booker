# Safety boundaries

Pilates Booker is a reliable personal tool for a private, single-user runtime. It protects against realistic mistakes and ordinary failures while relying on Arketa for authoritative enrollment state and duplicate-enrollment prevention.

## Field and trust policy

| Data                                        | Source and trust                                                                                     | Runtime use                                                                                             | Result/debug policy                                                                                                                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parsed options and booking URL              | Caller; untrusted until strict parsing                                                               | Select direct checkout and behavior                                                                     | Preserve validated values; reject invalid input                                                                                                                               |
| Calendar URL and requested class identity   | Caller; untrusted until strict parsing and safe-text validation                                      | Select the studio calendar and exact class                                                              | Report the validated class name, date, and start time in results; preserve the calendar URL only in private opt-in debug logs; never emit normalized comparison text          |
| Displayed calendar week and listings        | Arketa; constrained untrusted page state                                                             | Bound forward navigation and select exactly one visible class                                           | Inspection only; exclude raw listings, HTML, rejected values, and normalized forms                                                                                            |
| Discovered checkout URL                     | Arketa; untrusted until strict same-studio validation                                                | Navigate internally to the selected checkout and bind result evidence                                   | Keep internal; exclude from results and rejected-value diagnostics                                                                                                            |
| Runtime path                                | Caller or platform environment; untrusted until resolution                                           | Select private profile, lock, and log locations                                                         | Preserve only the resolved absolute path; never derive paths from lock input                                                                                                  |
| Allowed packages                            | Caller, by option or runtime configuration file; validated and ordered                               | Authorize first eligible package                                                                        | Preserve canonical safe text in preference order                                                                                                                              |
| Runtime configuration file                  | Caller-maintained `config.json` in the private runtime; untrusted until strict whole-file validation | Supply the calendar URL and allowed packages when the matching option is absent, and the email settings | Preserve only validated values, exactly as for the matching options; never emit the path, raw content, parse errors, or rejected values; use a fixed configuration diagnostic |
| Email settings, including the SMTP password | Runtime configuration file; untrusted until strict whole-file validation                             | Sign in to the configured mail server and address the result email                                      | Never emit any setting, address, or mail server response in results, diagnostics, or logs; use a fixed email diagnostic                                                       |
| Result email                                | The validated result                                                                                 | Sent only to the configured recipients, over TLS with a valid certificate                               | Contains only result fields, plus a fixed note when the result could not be written                                                                                           |
| Class/package observations                  | Arketa; constrained untrusted page text                                                              | Drive selection and result evidence                                                                     | Preserve accepted printable text; never emit decoded inspection forms                                                                                                         |
| Controls and confirmation                   | Arketa DOM                                                                                           | Authorize one click and classify confirmation                                                           | Emit fixed booleans/outcomes only                                                                                                                                             |
| Runtime-lock PID                            | Current process or untrusted lock file                                                               | Write owner metadata and probe candidate-owner liveness                                                 | Accept only a positive safe integer; never return lock input, and project only allowlisted numeric process IDs in opt-in diagnostics                                          |
| Raw lock content and parse errors           | Local runtime; untrusted                                                                             | Strict validation only                                                                                  | Exclude raw, escaped, encoded, and repeatedly encoded forms from results, diagnostics, exceptions, and logs; use a fixed lock-unavailable error                               |
| Exception diagnostics                       | Runtime/dependencies; untrusted                                                                      | Failure classification                                                                                  | Debug-only printable projection with fixed credential/unsafe markers                                                                                                          |
| Headers, cookies, tokens, storage, profile  | Authentication secrets                                                                               | Browser authentication                                                                                  | Excluded from results and logs                                                                                                                                                |
| Attendee, injuries, form values             | Private page state                                                                                   | Existing booking workflow                                                                               | Excluded from results and logs                                                                                                                                                |
| HTML, screenshots, traces                   | Bulk untrusted browser state                                                                         | Not required                                                                                            | Excluded                                                                                                                                                                      |

## Booking authorization

The allowed packages come from `--allow-package` options or, when none is given, from the runtime configuration file. Options replace the configured list entirely, so the two sources are never combined into one authorization. A configuration file that is present but invalid stops every booking command before browser work.

A live click requires one supported action permitted by the invocation, the uniquely selected `Myself` target, a non-empty injury field, accepted cancellation policy, and the first allowed active class package with a positive safe-integer balance. Positive approved balance is the supported no-charge evidence. Missing, disabled, duplicate, contradictory, or unsupported state stops before submission.

In direct mode, the caller selects the class by supplying its checkout URL. The application returns `observed_class` so the caller can verify the page that was processed; direct mode has no caller-provided class identity to compare.

In discovery mode, the target must be in the displayed current week or the following 12-week horizon. Selection requires exactly one visible class whose canonical name and studio-local exact date/start time match the request, with exactly one valid checkout link on the same studio path. The workflow reverifies the checkout's canonical class name and exact date/start time before any checkout mutation. Zero, multiple, out-of-horizon, cross-studio, or mismatched observations stop safely with no mutation or submission.

## Submission and reconciliation

The coordinator enters `SUBMITTING` immediately before one exact permitted click and never retries automatically. Exact matching confirmation is required for submitted success. Existing booking or waitlist evidence is authoritative and causes no click.

If the process or output fails after submission, the result may be uncertain. Invoke the command again. Arketa, not a local log, reconciles whether enrollment already exists. The debug log is troubleshooting evidence and does not prove final enrollment.

## Diagnostic boundary

Debug logging is opt-in, bounded to a 1 MiB current file and one `.1` generation, and projected through an explicit allowlist. Raw, escaped, percent-encoded, and repeatedly encoded controls or recognizable credential material are replaced with fixed idempotent markers. Valid Unicode catalog text, the validated URL, filenames, and platform paths remain usable. Request/response headers are excluded except numeric status codes.

## Outgoing email

Email is off unless the runtime configuration file has an `email` section. It is the only connection the utility itself makes to anything other than Arketa, and it goes only to the configured mail server. The message contains the class, package, and schedule details of the result, so recipients should be chosen accordingly.

Credentials and content are sent only after a TLS connection with a valid certificate is established; no setting relaxes this. There is one attempt and no retry, because a retry after an unclear failure could send duplicates. Email is a convenience: the result and exit code remain authoritative, and a missing email proves neither failure nor, when success emails are turned off, success.

## Guarantees

- strict CLI, configuration-file, and Arketa URL validation before browser work;
- read-only, forward-only, 12-week-bounded calendar discovery with exactly-one selection;
- one persistent browser context and page from discovery through checkout identity reverification;
- private reusable browser profile and exclusive process lock;
- conservative PID-only recovery when a current lock's owner PID is conclusively absent;
- dry run without booking-field mutation or submission;
- deterministic ordered package preference and retained no-charge checks;
- at most one booking or waitlist click per invocation;
- exact confirmation or explicit uncertainty;
- one validated schema-v3 stdout object for reportable outcomes;
- opt-in result email that never changes the result, exit code, or booking behavior;
- opt-in bounded structured diagnostics with explicit sensitive-field exclusions;
- fail-closed handling of unsupported or ambiguous checkout structure.

## Explicit non-guarantees

The utility does not provide scheduling, automatic login, automatic booking retry, private Arketa API access, fuzzy class matching, instructor or duration selection, backward calendar navigation, tie-breaking, general stale-lock removal, alternate checkout structures, hostile same-account protection, power-loss durability, filesystem-corruption recovery, adversarial concurrent account access, screenshots, traces, HTML capture, or remote log shipping. Legacy, malformed, unreadable, active, indeterminate, replaced, and retry-race locks are preserved. PID reuse, an unreaped zombie, permission restrictions, or an ambiguous probe can cause false-active preservation and require manual removal. PID plus device/inode revalidation is not an atomic exact-inode deletion guarantee, and the utility does not inspect process-start identity, boot identity, or zombie state. It does not recover Chromium profile locks or use repeated speculative pre-click checks for page changes outside the supported stable-page model.
