<h1>
  <img src="assets/brand/logo-lockup-dark.png" alt="Pilates Booker" width="420">
</h1>

[![CI status](https://github.com/sfelf/pilates-booker/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sfelf/pilates-booker/actions/workflows/ci.yml) [![Codecov coverage](https://codecov.io/gh/sfelf/pilates-booker/branch/main/graph/badge.svg)](https://app.codecov.io/gh/sfelf/pilates-booker) [![Latest release](https://img.shields.io/github/v/release/sfelf/pilates-booker?display_name=tag&label=release)](https://github.com/sfelf/pilates-booker/releases/latest) [![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE) [![Node.js 22.13–22.x, 24.x, or >=26](https://img.shields.io/badge/Node.js-22.13%E2%80%9322.x%2C_24.x%2C_or_%3E%3D26-339933)](package.json)

Pilates Booker inspects or submits one Arketa booking or waitlist attempt from command-line arguments. It supports direct checkout and exact calendar discovery. Arketa is authoritative for enrollment state. The utility does not schedule runs, automate login, or retry automatically.

Pilates Booker is an independent project and is not affiliated with or endorsed by Arketa. You are responsible for ensuring your use complies with applicable platform terms and studio policies.

## Install

Install Node.js `^22.13.0 || ^24.0.0 || >=26.0.0`, clone this repository into a private location, and run:

```sh
npm ci
npx playwright install chromium
npm run build
```

Linux may require `npx playwright install --with-deps chromium`.

## Runtime and sign-in

The default private runtime is platform-specific:

| Platform | Default runtime                                        |
| -------- | ------------------------------------------------------ |
| macOS    | `$HOME/Library/Application Support/Pilates Booker`     |
| Linux    | `${XDG_STATE_HOME:-$HOME/.local/state}/pilates-booker` |
| Windows  | `$env:LOCALAPPDATA\Pilates Booker`                     |

Use `--runtime` with an absolute path to override the default. Keep every runtime outside the repository checkout so authenticated profile data and debug logs cannot be added to Git. On macOS and Linux, every runtime must use mode `700`; the utility reapplies that mode before each attempt. On Windows, verify that Windows inherited ACLs restrict the runtime to the current account. The runtime contains `Profile/`, the exclusive `run.lock`, and opt-in debug logs only. A current lock contains versioned metadata with only the owner PID.

Before the first sign-in on macOS, create and protect the default runtime:

```sh
mkdir -p "$HOME/Library/Application Support/Pilates Booker" && chmod 700 "$HOME/Library/Application Support/Pilates Booker"
```

On Linux, create and protect its default runtime instead:

```sh
mkdir -p "${XDG_STATE_HOME:-$HOME/.local/state}/pilates-booker" && chmod 700 "${XDG_STATE_HOME:-$HOME/.local/state}/pilates-booker"
```

On Windows, create the default runtime and verify its inherited ACLs restrict access to the current account before opening the profile.

Sign in manually using the same profile before running the utility:

```sh
npx playwright open --user-data-dir "$HOME/Library/Application Support/Pilates Booker/Profile" "https://app.arketa.co"
```

On Linux or Windows, substitute the platform default shown above. Complete login and MFA, verify the session, and close Chromium before booking.

When using a custom runtime, sign in with that exact runtime's profile before passing the same path to the booking command:

```sh
npx playwright open --user-data-dir "/absolute/private/path/Profile" "https://app.arketa.co"
node dist/main.js --runtime "/absolute/private/path" --booking-url "https://app.arketa.co/iframe/STUDIO/calendar/checkout/CLASS" --allow-package "10-Class Pack" --dry-run
```

## Command

Choose exactly one entry mode and start with a dry run. Shared options such as `--allow-package`, `--book-only`, `--dry-run`, `--runtime`, and `--debug` work in both modes. An optional [configuration file](#configuration-file) can supply the calendar URL and the allowed packages.

### Version

Print the version captured by the most recent build without starting a booking workflow:

```sh
node dist/main.js --version
```

The command writes `pilates-booker <semver>` followed by one newline. Compare that semantic version with the `version` field in `package.json`; if they differ, run `npm run build` before using the compiled application.

### Direct checkout mode

Use direct checkout mode when you already have the exact supported Arketa checkout URL:

```text
node dist/main.js --booking-url "https://app.arketa.co/iframe/STUDIO/calendar/checkout/CLASS" --allow-package "10-Class Pack" --allow-package "5-Class Pack" --dry-run
```

The one-line command works in POSIX shells and PowerShell.

`--booking-url` must be a supported Arketa checkout URL. Repeat `--allow-package` in preference order; the first eligible positive-balance class package is selected. The caller is responsible for supplying the intended class URL, while `observed_class` in the result lets the caller verify what Arketa displayed.

Read the complete dry-run JSON result and verify that `observed_class` matches the class you intend to book, including its name, date, start time, and timezone. Proceed to a live command only after that verification; the application does not independently compare the displayed class with caller-supplied class fields.

### Calendar discovery mode

Use Calendar discovery mode when you know the studio calendar and the exact class identity. Supply all four discovery arguments together: `--calendar-url`, `--class-name`, `--class-date` in `YYYY-MM-DD` form, and `--class-time` in 24-hour `HH:mm` form.

```text
node dist/main.js --calendar-url "https://app.arketa.co/iframe/STUDIO/calendar" --class-name "CLASS_NAME" --class-date "2026-09-30" --class-time "16:30" --allow-package "10-Class Pack" --dry-run
```

Discovery uses the studio-local calendar date and start time. It inspects only the target date in the displayed current week or next 12 weeks and requires exactly one visible class matching the canonical class name, exact date, and exact start time. Canonical name comparison trims surrounding whitespace, removes edge decoration, and collapses internal whitespace while preserving case, punctuation, numbers, Unicode, and substantive text. Zero or multiple matches stop safely; the utility does not use instructor, duration, fuzzy matching, scheduling, automatic login, automatic retries, or private Arketa APIs to select or run a class.

The selected checkout link must stay on the same studio path. In the same browser context and page, Pilates Booker navigates to that checkout and reverifies the class name, date, and start time before any checkout mutation. A mismatch stops safely without changing checkout controls or submitting.

`--booking-url` cannot be combined with any discovery argument, and partial discovery input is invalid. Exactly one entry mode is required.

Omitting `--dry-run` permits one live booking or waitlist attempt without another prompt:

```text
node dist/main.js --booking-url "https://app.arketa.co/iframe/STUDIO/calendar/checkout/CLASS" --allow-package "10-Class Pack"
```

By default both booking and waitlisting are allowed. Add `--book-only` to stop safely instead of joining a waitlist. Add `--runtime "/absolute/private/path"` to override the platform default.

### Configuration file

The studio calendar URL and the allowed packages rarely change between runs. You can keep them in an optional `config.json` placed directly inside the runtime directory instead of repeating them on every command:

| Platform | Default location                                                   |
| -------- | ------------------------------------------------------------------ |
| macOS    | `$HOME/Library/Application Support/Pilates Booker/config.json`     |
| Linux    | `${XDG_STATE_HOME:-$HOME/.local/state}/pilates-booker/config.json` |
| Windows  | `%LOCALAPPDATA%\Pilates Booker\config.json`                        |

With `--runtime`, the file is read from that directory instead. Pilates Booker never creates or changes the file.

```json
{
  "calendar_url": "https://app.arketa.co/iframe/STUDIO/calendar",
  "allowed_packages": ["10-Class Pack", "5-Class Pack"]
}
```

Both keys are optional. The only other key accepted is `email`, described in [Result email](#result-email). `allowed_packages` lists packages in preference order and follows the same rules as `--allow-package`; `calendar_url` follows the same rules as `--calendar-url`. With that file in place, a discovery command needs only the class identity:

```text
node dist/main.js --class-name "CLASS_NAME" --class-date "2026-09-30" --class-time "16:30" --dry-run
```

Command-line options always take precedence over the file:

- Any `--allow-package` replaces the whole configured list. The two lists are never merged.
- `--calendar-url` replaces the configured calendar URL.
- With `--booking-url`, the configured calendar URL is ignored and direct checkout mode works as described above. Configured packages still apply when no `--allow-package` is given.

Every other option, including the class name, date, and time, `--dry-run`, and `--book-only`, is accepted only on the command line.

A missing file changes nothing. A file that is present but unreadable, not valid JSON, or invalid in any key or value stops every booking command before any browser work with `Configuration file is invalid.` and exit 30, even when the command line supplies both values. Fix or remove the file to continue.

The configured packages authorize which package a live run may use, exactly as `--allow-package` does. After editing the file, run a dry run and check `package_selected` and `packages_before` in the result before relying on it unattended.

### Result email

Add an `email` section to `config.json` to receive a plain-text email after each run that produces a result. Without that section no email is sent.

```json
{
  "email": {
    "from": { "name": "Pilates Booker", "address": "sender@example.com" },
    "to": ["recipient@example.com"],
    "dry_runs": true,
    "successes": true,
    "smtp": {
      "host": "smtp.example.com",
      "port": 465,
      "username": "sender@example.com",
      "password": "example-app-password"
    }
  }
}
```

The section can sit beside `calendar_url` and `allowed_packages`. Every setting except `dry_runs` and `successes` is required, and no other key is accepted:

| Setting                          | Value                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `from`                           | The sender: a plain address, or an object with `name` and `address` to show a display name |
| `to`                             | A list of one or more plain addresses, without display names                               |
| `dry_runs`                       | Whether commands run with `--dry-run` send email; `true` when omitted                      |
| `successes`                      | Whether commands that exit 0 send email; `true` when omitted                               |
| `smtp.host`                      | The mail server's host name                                                                |
| `smtp.port`                      | `465` for immediate TLS; any other port, such as `587`, must offer a STARTTLS upgrade      |
| `smtp.username`, `smtp.password` | The mail account's sign-in                                                                 |

With `dry_runs` set to `false`, a command run with `--dry-run` sends no email even when it stops or fails.

To receive only failure emails, set `successes` to `false`. Commands that exit 0 then send nothing: confirmed bookings and waitlist places, existing bookings and waitlist places, and completed dry runs. Safe stops, technical failures, and uncertain confirmations still send one, as does a successful booking whose result could not be written. A missing email does not prove success, because the run may not have started or the email may have failed.

Each setting only turns email off. For example, a failed dry run still sends email when only `successes` is `false`.

`config.json` now holds a password, so do not share or paste it. Use an app password that you can revoke rather than your main account password. On macOS and Linux, also restrict the file to your account, using the Linux location where it applies:

```sh
chmod 600 "$HOME/Library/Application Support/Pilates Booker/config.json"
```

After editing the section, run a dry run and confirm that the email arrives. Do this before setting `dry_runs` or `successes` to `false`, because either one silences a completed dry run. A malformed section stops every booking command, like any other invalid configuration. A wrong password or an unreachable server is discovered only when sending, so it never stops a booking.

The email is built from the [response object](#response-object) and leaves out anything the result does not contain. For example, a confirmed booking sends:

```text
Subject: BOOKED: Example Class — Tuesday, Sept. 1, 2026

Outcome: BOOKED
Details: Booking confirmed.
Exit code: 0
Run time: Tuesday, Aug. 4, 2026, 9:30:00 AM America/Los_Angeles

Class: Example Class
Instructor: Example Instructor
Date & Time: Tuesday, Sept. 1, 2026, 9:30–10:20 AM PDT

Action submitted: Yes
Package used: Example Package A

Active Packages (before booking):
- Example Package A: 3 remaining
- Example Package B: 1 remaining

Google Calendar link:
https://app.arketa.co/api/calendar/google?classId=CLASS
```

When Arketa's class details are unavailable, as after a failure, a calendar discovery email shows the class you asked for on lines that begin with `Requested`. A direct checkout email then names no class. Emails for dry runs include `Dry run: Yes`.

Pilates Booker sends the email last, after writing the result and releasing the runtime lock. It makes one attempt of at most about 30 seconds, only over TLS with a valid certificate, and never retries. A failed send prints `Result email could not be confirmed as sent.` and changes neither the result nor the exit code. If the result cannot be written to standard output, the email is still sent with a note saying so, and the command exits 30.

Commands that produce no result send no email: `--version`, invalid arguments, and an invalid configuration file. If an expected email does not arrive, check the command itself as well as the mail settings.

## Results and exits

Every reportable outcome writes one compact schema-version-3 JSON object followed by one newline.

| Outcome                  | Meaning                                                                     | Exit |
| ------------------------ | --------------------------------------------------------------------------- | ---: |
| `BOOKED`                 | Exact booking confirmation observed                                         |    0 |
| `WAITLISTED`             | Exact waitlist confirmation observed                                        |    0 |
| `ALREADY_BOOKED`         | Arketa showed an existing booking; no submission                            |    0 |
| `ALREADY_WAITLISTED`     | Arketa showed existing waitlist enrollment; no submission                   |    0 |
| `DRY_RUN`                | Inspection completed without form mutation or submission                    |    0 |
| `SAFE_STOP`              | No unique class/checkout or another safety condition prevented submission   |   20 |
| `TECHNICAL_FAILURE`      | Launch, navigation, readiness, or another failure escaped before submission |   30 |
| `CONFIRMATION_UNCERTAIN` | Submission began but confirmation is not dependable                         |   40 |

The result includes `observed_class` when the page could be inspected and includes package evidence where relevant. A missing JSON response cannot be recovered locally. Invoke the command again with the same validated entry arguments; Arketa's existing-enrollment page is the supported reconciliation mechanism and prevents another enrollment submission.

## Response object

Every response has `schema_version`, `run`, `outcome`, `exit_code`, `action_submitted`, `confirmation_verified`, `safety_checks`, and the fixed `details` text for its outcome. `run` holds `started_at` (the UTC time the command began), `timezone` (the computer's timezone name), and `dry_run`. Every calendar discovery response, including a failure, adds `requested_class` with the class name, date, and start time from the command line; it says what was asked for, while `observed_class` says what Arketa displayed. Direct checkout responses omit `requested_class`. Inspection results add `observed_class`; actionable dry runs add `availability`, `package_selected`, and `packages_before`. Confirmed bookings and waitlists include the same package evidence, and a confirmed booking may include `google_calendar_url`. Fields that do not apply to an outcome are omitted rather than set to an invented value.

Schema version 3 added `run` and `requested_class` to version 2 and changed nothing else. Update any program that checks for version 2 or rejects unknown fields.

This synthetic dry-run response is formatted for readability; the command emits the same object compactly on one line:

```json
{
  "schema_version": 3,
  "run": {
    "started_at": "2026-08-04T16:30:00.000Z",
    "timezone": "America/Los_Angeles",
    "dry_run": true
  },
  "outcome": "DRY_RUN",
  "exit_code": 0,
  "action_submitted": false,
  "confirmation_verified": false,
  "availability": "BOOKING_AVAILABLE",
  "observed_class": {
    "name": "Reformer Fundamentals",
    "instructor": "Example Instructor",
    "date": "2026-09-01",
    "start_time": "09:30",
    "end_time": "10:20",
    "timezone": "America/Los_Angeles"
  },
  "package_selected": "10-Class Pack",
  "packages_before": [
    {
      "name": "10-Class Pack",
      "remaining": 3,
      "approved": true
    }
  ],
  "safety_checks": {
    "approved_package_verified": true,
    "no_charge": false,
    "cancellation_policy_accepted": false
  },
  "details": "Dry run completed."
}
```

## Debug logging

No debug log is touched unless `--debug` is present. With `--debug`, compact NDJSON records are written to `<runtime>/pilates-booker.log`. Before the current file would exceed 1 MiB it becomes `pilates-booker.log.1`, replacing the previous generation.

The log may contain the validated mode-specific command arguments, complete booking or calendar URL, requested discovery class identity, runtime path, observed class/package evidence, workflow decisions, numeric response status codes, and projected exception messages or stacks. It excludes discovered checkout links, raw calendar listings, normalized comparison values, request/response headers, cookies, tokens, browser storage/profile contents, attendee identity, injury/form values, HTML, screenshots, and traces. Treat the runtime and log as private.

## Troubleshooting

| Symptom or exit                                | Meaning and action                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Booking command failed.` with no JSON         | Argument parsing, runtime-path resolution, or stdout transport failed. Check argument spelling and the runtime path. When stdout remains available, a debug logger initialization failure produces a schema-version-3 `TECHNICAL_FAILURE` result with exit 30.                                                                              |
| `Configuration file is invalid.`               | The runtime's `config.json` exists but is unreadable, is not valid JSON, has an unknown key, or holds an invalid calendar URL, package list, or `email` section. No booking work started. Fix or remove the file.                                                                                                                           |
| `Result email could not be confirmed as sent.` | The run finished and its result and exit code stand, but the mail server was unreachable, refused the sign-in, message, or a recipient, offered no valid TLS, or did not answer in time. Check the `email` section of `config.json`. Any recipient may still have received the email.                                                       |
| Exit 20                                        | Discovery found zero or multiple exact matches, exceeded its horizon, rejected a checkout link or identity, or the checkout was unsupported, ambiguous, ineligible, or disallowed by `--book-only`; no submission occurred.                                                                                                                 |
| Exit 30                                        | A browser launch, calendar or checkout navigation/readiness failure, or another failure escaped the workflow before submission; no submission occurred. Checkout inspection and preparation safety failures produce exit 20 instead.                                                                                                        |
| Exit 40                                        | Do not infer failure. Run the utility again and let Arketa report existing enrollment or offer an action.                                                                                                                                                                                                                                   |
| Lock contention                                | Pilates Booker removes a valid current `run.lock` only when its recorded PID is conclusively absent. It revalidates the PID and device/inode immediately before removal, then retries exclusive acquisition once.                                                                                                                           |
| Lock remains after the process ended           | A legacy, malformed, unreadable, active, or indeterminate lock is preserved for manual recovery. PID reuse, an unreaped zombie, permission restrictions, or another ambiguous PID probe can make a stale lock appear active. Confirm no Pilates Booker or profile Chromium process is active before removing that exact lock file manually. |
| Lock changed during recovery                   | PID and device/inode revalidation narrows the final replacement race, but pathname removal is not atomic for an exact open inode. The lock does not guarantee power-loss recovery or recover Chromium's own profile locks.                                                                                                                  |
| Session expired                                | Sign in manually again with the same `Profile/` directory.                                                                                                                                                                                                                                                                                  |

See [Architecture](docs/architecture.md) and [Safety boundaries](docs/safety-boundaries.md) for the implementation contract.

## License

Pilates Booker is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`); see [LICENSE](LICENSE).
