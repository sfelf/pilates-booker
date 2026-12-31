import type { BookingResult } from "./contracts.js";

export type ResultEmail = Readonly<{ subject: string; text: string }>;

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday"
] as const;

const MONTHS = [
  "Jan.",
  "Feb.",
  "March",
  "April",
  "May",
  "June",
  "July",
  "Aug.",
  "Sept.",
  "Oct.",
  "Nov.",
  "Dec."
] as const;

const AVAILABILITY = {
  BOOKING_AVAILABLE: "Booking available",
  WAITLIST_AVAILABLE: "Waitlist available",
  ALREADY_BOOKED: "Already booked",
  ALREADY_WAITLISTED: "Already waitlisted"
} as const;

/** Formats a calendar date as written, without any timezone conversion. */
export function formatDate(date: string): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  return `${WEEKDAYS[value.getUTCDay()]}, ${MONTHS[value.getUTCMonth()]} ${value.getUTCDate()}, ${value.getUTCFullYear()}`;
}

function splitTime(time: string): Readonly<{ clock: string; period: string }> {
  const [hour = "", ...rest] = time.split(":");
  const hours = Number(hour);
  return {
    clock: [hours % 12 === 0 ? 12 : hours % 12, ...rest].join(":"),
    period: hours < 12 ? "AM" : "PM"
  };
}

export function formatTime(time: string): string {
  const { clock, period } = splitTime(time);
  return `${clock} ${period}`;
}

export function formatTimeRange(start: string, end: string): string {
  const first = splitTime(start);
  return first.period === splitTime(end).period
    ? `${first.clock}–${formatTime(end)}`
    : `${formatTime(start)}–${formatTime(end)}`;
}

/** Shows an instant in a named timezone, using only its numeric parts. */
export function formatRunTime(startedAt: string, timezone: string): string {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    })
      .formatToParts(new Date(startedAt))
      .map(({ type, value }) => [type, value])
  );
  const date = `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  const time = `${parts.get("hour")}:${parts.get("minute")}:${parts.get("second")}`;
  return `${formatDate(date)}, ${formatTime(time)} ${timezone}`;
}

function classLines(result: BookingResult): readonly string[] {
  const { observed_class: observed, requested_class: requested } = result;
  if (observed !== undefined) {
    return [
      `Class: ${observed.name}`,
      `Instructor: ${observed.instructor}`,
      `Date & Time: ${formatDate(observed.date)}, ${formatTimeRange(observed.start_time, observed.end_time)} ${observed.timezone}`
    ];
  }
  if (requested !== undefined) {
    return [
      `Requested class: ${requested.name}`,
      `Requested date & time: ${formatDate(requested.date)}, ${formatTime(requested.start_time)}`
    ];
  }
  return [];
}

function actionLines(result: BookingResult): readonly string[] {
  const label = result.action_submitted ? "Package used" : "Package selected";
  return [
    ...("availability" in result && result.availability !== undefined
      ? [`Availability: ${AVAILABILITY[result.availability]}`]
      : []),
    `Action submitted: ${result.action_submitted ? "Yes" : "No"}`,
    ...(result.package_selected === undefined
      ? []
      : [`${label}: ${result.package_selected ?? "None"}`])
  ];
}

/**
 * Builds the email from the result alone. The one other input says whether
 * that result also reached standard output.
 */
export function composeResultEmail(
  result: BookingResult,
  resultWritten: boolean
): ResultEmail {
  const subjectClass = result.observed_class ?? result.requested_class;
  const packages = result.packages_before ?? [];
  const sections: readonly (readonly string[])[] = [
    [
      `Outcome: ${result.outcome}`,
      `Details: ${result.details}`,
      `Exit code: ${result.exit_code}`,
      `Run time: ${formatRunTime(result.run.started_at, result.run.timezone)}`,
      ...(result.run.dry_run ? ["Dry run: Yes"] : [])
    ],
    classLines(result),
    actionLines(result),
    packages.length === 0
      ? []
      : [
          "Active Packages (before booking):",
          ...packages.map(
            ({ name, remaining }) => `- ${name}: ${remaining} remaining`
          )
        ],
    result.google_calendar_url === undefined
      ? []
      : ["Google Calendar link:", result.google_calendar_url],
    resultWritten
      ? []
      : ["Note: The result could not be written to standard output."]
  ];
  return {
    subject:
      subjectClass === undefined
        ? result.outcome
        : `${result.outcome}: ${subjectClass.name} — ${formatDate(subjectClass.date)}`,
    text: `${sections
      .filter((lines) => lines.length > 0)
      .map((lines) => lines.join("\n"))
      .join("\n\n")}\n`
  };
}
