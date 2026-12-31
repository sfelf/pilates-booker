import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import type { BookingInput, WorkflowResult } from "../src/contracts.js";
import {
  composeResultEmail,
  formatDate,
  formatRunTime,
  formatTime,
  formatTimeRange
} from "../src/result-email.js";
import { completedResult } from "./fixtures/results.js";

const direct: BookingInput = {
  entry_mode: "checkout",
  booking_url: "https://app.arketa.co/iframe/synthetic/calendar/checkout/CLASS",
  allowed_packages: ["Example Package A"],
  permitted_actions: ["book", "waitlist"],
  dry_run: false
};
const discovery: BookingInput = {
  entry_mode: "calendar",
  calendar_url: "https://app.arketa.co/iframe/synthetic/calendar",
  class_name: "Example Class",
  class_date: "2026-09-01",
  class_time: "09:30",
  allowed_packages: ["Example Package A"],
  permitted_actions: ["book", "waitlist"],
  dry_run: false
};

const observed_class = {
  name: "Example Class",
  instructor: "Example Instructor",
  date: "2026-09-01",
  start_time: "09:30",
  end_time: "10:20",
  timezone: "PDT"
} as const;
const packageEvidence = {
  package_selected: "Example Package A",
  packages_before: [
    { name: "Example Package A", remaining: 3, approved: true },
    { name: "Example Package B", remaining: 1, approved: false }
  ]
} as const;
const complete = {
  approved_package_verified: true,
  no_charge: true,
  cancellation_policy_accepted: true
} as const;
const incomplete = {
  approved_package_verified: false,
  no_charge: false,
  cancellation_policy_accepted: false
} as const;

const booked: WorkflowResult = {
  outcome: "BOOKED",
  exit_code: 0,
  action_submitted: true,
  confirmation_verified: true,
  observed_class,
  ...packageEvidence,
  google_calendar_url:
    "https://app.arketa.co/api/calendar/google?classId=CLASS",
  safety_checks: complete,
  details: "Booking confirmed."
};
const waitlisted: WorkflowResult = {
  outcome: "WAITLISTED",
  exit_code: 0,
  action_submitted: true,
  confirmation_verified: true,
  observed_class,
  ...packageEvidence,
  safety_checks: complete,
  details: "Waitlist confirmed."
};
const technicalFailure: WorkflowResult = {
  outcome: "TECHNICAL_FAILURE",
  exit_code: 30,
  action_submitted: false,
  confirmation_verified: false,
  safety_checks: incomplete,
  details: "Runtime operation failed."
};
const uncertain: WorkflowResult = {
  outcome: "CONFIRMATION_UNCERTAIN",
  exit_code: 40,
  action_submitted: true,
  confirmation_verified: false,
  safety_checks: complete,
  details: "Booking confirmation is uncertain."
};

const bookedEmail = `Subject: BOOKED: Example Class — Tuesday, Sept. 1, 2026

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
`;

function compose(
  result: WorkflowResult,
  input: BookingInput = direct,
  resultWritten = true
) {
  return composeResultEmail(completedResult(result, input), resultWritten);
}

describe("formatting", () => {
  test.each([
    ["2027-01-27", "Wednesday, Jan. 27, 2027"],
    ["2027-02-01", "Monday, Feb. 1, 2027"],
    ["2027-03-02", "Tuesday, March 2, 2027"],
    ["2027-04-01", "Thursday, April 1, 2027"],
    ["2027-05-01", "Saturday, May 1, 2027"],
    ["2027-06-06", "Sunday, June 6, 2027"],
    ["2027-07-02", "Friday, July 2, 2027"],
    ["2027-08-03", "Tuesday, Aug. 3, 2027"],
    ["2027-09-01", "Wednesday, Sept. 1, 2027"],
    ["2027-10-31", "Sunday, Oct. 31, 2027"],
    ["2027-11-11", "Thursday, Nov. 11, 2027"],
    ["2027-12-31", "Friday, Dec. 31, 2027"]
  ])("formats %s", (date, expected) => {
    expect(formatDate(date)).toBe(expected);
  });

  test.each([
    ["00:00", "12:00 AM"],
    ["00:05", "12:05 AM"],
    ["09:30", "9:30 AM"],
    ["11:59", "11:59 AM"],
    ["12:00", "12:00 PM"],
    ["13:05", "1:05 PM"],
    ["23:59", "11:59 PM"]
  ])("formats %s", (time, expected) => {
    expect(formatTime(time)).toBe(expected);
  });

  test.each([
    ["10:30", "11:15", "10:30–11:15 AM"],
    ["17:00", "17:50", "5:00–5:50 PM"],
    ["11:30", "12:20", "11:30 AM–12:20 PM"]
  ])("formats %s to %s", (start, end, expected) => {
    expect(formatTimeRange(start, end)).toBe(expected);
  });

  test.each([
    ["America/Los_Angeles", "Tuesday, Aug. 4, 2026, 9:30:05 PM"],
    ["UTC", "Wednesday, Aug. 5, 2026, 4:30:05 AM"],
    ["Asia/Tokyo", "Wednesday, Aug. 5, 2026, 1:30:05 PM"]
  ])("shows the run time in %s", (timezone, expected) => {
    expect(formatRunTime("2026-08-05T04:30:05.000Z", timezone)).toBe(
      `${expected} ${timezone}`
    );
  });

  test("shows a run at midnight on the new day", () => {
    expect(formatRunTime("2026-08-05T00:00:00.000Z", "UTC")).toBe(
      "Wednesday, Aug. 5, 2026, 12:00:00 AM UTC"
    );
  });
});

describe("composeResultEmail", () => {
  test("renders a confirmed booking exactly", () => {
    const { subject, text } = compose(booked);
    expect(`Subject: ${subject}\n\n${text}`).toBe(bookedEmail);
  });

  test("shows the observed class rather than the requested one", () => {
    expect(compose(booked, discovery)).toEqual(compose(booked));
  });

  test("matches the email documented in the README", async () => {
    const readme = await readFile(
      new URL("../README.md", import.meta.url),
      "utf8"
    );
    expect(readme).toContain(`\`\`\`text\n${bookedEmail}\`\`\``);
  });

  test("renders a confirmed waitlist place without a calendar link", () => {
    const { subject, text } = compose(waitlisted);
    expect(subject).toBe("WAITLISTED: Example Class — Tuesday, Sept. 1, 2026");
    expect(text).toContain(
      "Action submitted: Yes\nPackage used: Example Package A\n"
    );
    expect(text).not.toContain("Google Calendar");
  });

  test.each([
    ["ALREADY_BOOKED", "Existing booking confirmed."],
    ["ALREADY_WAITLISTED", "Existing waitlist confirmed."]
  ] as const)("renders %s without package lines", (outcome, details) => {
    const { subject, text } = compose({
      outcome,
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class,
      safety_checks: incomplete,
      details
    } as WorkflowResult);
    expect(subject).toBe(`${outcome}: Example Class — Tuesday, Sept. 1, 2026`);
    expect(text).toContain(`Outcome: ${outcome}\nDetails: ${details}\n`);
    expect(text).toContain("Instructor: Example Instructor\n");
    expect(text.endsWith("\n\nAction submitted: No\n")).toBe(true);
  });

  test.each([
    ["BOOKING_AVAILABLE", "Booking available"],
    ["WAITLIST_AVAILABLE", "Waitlist available"]
  ] as const)(
    "renders an actionable dry run with %s",
    (availability, words) => {
      const { text } = compose(
        {
          outcome: "DRY_RUN",
          exit_code: 0,
          action_submitted: false,
          confirmation_verified: false,
          availability,
          observed_class,
          ...packageEvidence,
          safety_checks: { ...incomplete, approved_package_verified: true },
          details: "Dry run completed."
        } as WorkflowResult,
        { ...direct, dry_run: true }
      );
      expect(text).toContain("America/Los_Angeles\nDry run: Yes\n");
      expect(text).toContain(
        `Availability: ${words}\nAction submitted: No\nPackage selected: Example Package A\n`
      );
    }
  );

  test.each([
    ["ALREADY_BOOKED", "Already booked"],
    ["ALREADY_WAITLISTED", "Already waitlisted"]
  ] as const)("renders an enrolled dry run with %s", (availability, words) => {
    const { text } = compose(
      {
        outcome: "DRY_RUN",
        exit_code: 0,
        action_submitted: false,
        confirmation_verified: true,
        availability,
        observed_class,
        safety_checks: incomplete,
        details: "Dry run completed."
      } as WorkflowResult,
      { ...direct, dry_run: true }
    );
    expect(text).toContain(`Availability: ${words}\nAction submitted: No\n`);
    expect(text).not.toContain("Package");
  });

  test("renders a safe stop with no eligible package", () => {
    const { text } = compose({
      outcome: "SAFE_STOP",
      exit_code: 20,
      action_submitted: false,
      confirmation_verified: false,
      package_selected: null,
      packages_before: [
        { name: "Example Package B", remaining: 1, approved: false }
      ],
      safety_checks: incomplete,
      details: "Booking stopped safely."
    });
    expect(text).toContain("Package selected: None\n");
    expect(text).toContain("- Example Package B: 1 remaining\n");
  });

  test("omits an empty package section", () => {
    const { text } = compose({
      outcome: "SAFE_STOP",
      exit_code: 20,
      action_submitted: false,
      confirmation_verified: false,
      package_selected: null,
      packages_before: [],
      safety_checks: incomplete,
      details: "Booking stopped safely."
    });
    expect(text).toContain("Package selected: None\n");
    expect(text).not.toContain("Active Packages");
  });

  test("labels a class that was only requested", () => {
    expect(compose(uncertain, discovery)).toEqual({
      subject: "CONFIRMATION_UNCERTAIN: Example Class — Tuesday, Sept. 1, 2026",
      text: `Outcome: CONFIRMATION_UNCERTAIN
Details: Booking confirmation is uncertain.
Exit code: 40
Run time: Tuesday, Aug. 4, 2026, 9:30:00 AM America/Los_Angeles

Requested class: Example Class
Requested date & time: Tuesday, Sept. 1, 2026, 9:30 AM

Action submitted: Yes
`
    });
  });

  test("names no class when the result has none", () => {
    const { subject, text } = compose(technicalFailure, {
      ...direct,
      dry_run: true
    });
    expect(subject).toBe("TECHNICAL_FAILURE");
    expect(text).toBe(`Outcome: TECHNICAL_FAILURE
Details: Runtime operation failed.
Exit code: 30
Run time: Tuesday, Aug. 4, 2026, 9:30:00 AM America/Los_Angeles
Dry run: Yes

Action submitted: No
`);
  });

  test("notes a result that could not be written", () => {
    const written = compose(booked);
    const unwritten = compose(booked, direct, false);
    expect(unwritten.subject).toBe(written.subject);
    expect(unwritten.text).toBe(
      `${written.text}\nNote: The result could not be written to standard output.\n`
    );
  });
});
