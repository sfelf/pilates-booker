import { createRequire } from "node:module";

import { describe, expect, test } from "vitest";

import resultSchema from "../schemas/result.schema.json" with { type: "json" };

const require = createRequire(import.meta.url);
const Ajv = require("ajv").default;
const addFormats = require("ajv-formats").default;
const validate = addFormats(new Ajv({ allErrors: true, strict: true })).compile(
  resultSchema
);

const run = {
  started_at: "2026-08-04T16:30:00.000Z",
  timezone: "America/Los_Angeles",
  dry_run: false
} as const;

const requestedClass = {
  name: "Synthetic Reformer Flow",
  date: "2030-01-16",
  start_time: "10:30"
} as const;

const observedClass = {
  name: "Synthetic Reformer Flow",
  instructor: "Synthetic Instructor",
  date: "2030-01-16",
  start_time: "10:30",
  end_time: "11:30",
  timezone: "America/Los_Angeles"
} as const;

const booked = {
  schema_version: 3,
  run,
  outcome: "BOOKED",
  exit_code: 0,
  action_submitted: true,
  confirmation_verified: true,
  observed_class: observedClass,
  package_selected: "Synthetic 10 Class Pack",
  packages_before: [
    { name: "Synthetic 10 Class Pack", remaining: 2, approved: true }
  ],
  safety_checks: {
    approved_package_verified: true,
    no_charge: true,
    cancellation_policy_accepted: true
  },
  details: "Booking confirmed."
} as const;

const withoutPackageEvidence = {
  schema_version: 3,
  run,
  action_submitted: false,
  confirmation_verified: true,
  observed_class: observedClass,
  safety_checks: {
    approved_package_verified: false,
    no_charge: true,
    cancellation_policy_accepted: false
  }
} as const;

const canonicalResults = {
  booked,
  waitlisted: {
    ...booked,
    outcome: "WAITLISTED",
    details: "Waitlist confirmed."
  },
  alreadyBooked: {
    ...withoutPackageEvidence,
    outcome: "ALREADY_BOOKED",
    exit_code: 0,
    details: "Existing booking confirmed."
  },
  alreadyWaitlisted: {
    ...withoutPackageEvidence,
    outcome: "ALREADY_WAITLISTED",
    exit_code: 0,
    details: "Existing waitlist confirmed."
  },
  actionableDryRun: {
    ...booked,
    outcome: "DRY_RUN",
    exit_code: 0,
    action_submitted: false,
    confirmation_verified: false,
    availability: "BOOKING_AVAILABLE",
    safety_checks: {
      approved_package_verified: true,
      no_charge: false,
      cancellation_policy_accepted: false
    },
    details: "Dry run completed."
  },
  existingEnrollmentDryRun: {
    ...withoutPackageEvidence,
    outcome: "DRY_RUN",
    exit_code: 0,
    availability: "ALREADY_BOOKED",
    details: "Dry run completed."
  },
  safeStop: {
    schema_version: 3,
    run,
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
  },
  technicalFailure: {
    schema_version: 3,
    run,
    outcome: "TECHNICAL_FAILURE",
    exit_code: 30,
    action_submitted: false,
    confirmation_verified: false,
    safety_checks: {
      approved_package_verified: false,
      no_charge: false,
      cancellation_policy_accepted: false
    },
    details: "Runtime operation failed."
  },
  confirmationUncertain: {
    schema_version: 3,
    run,
    outcome: "CONFIRMATION_UNCERTAIN",
    exit_code: 40,
    action_submitted: true,
    confirmation_verified: false,
    safety_checks: {
      approved_package_verified: true,
      no_charge: true,
      cancellation_policy_accepted: true
    },
    details: "Booking confirmation is uncertain."
  }
} as const;

describe("result schema version 3", () => {
  test.each(Object.entries(canonicalResults))(
    "accepts coherent %s evidence",
    (_name, result) => {
      expect(validate(result)).toBe(true);
    }
  );

  test.each(Object.entries(canonicalResults))(
    "accepts %s evidence with a requested class",
    (_name, result) => {
      expect(validate({ ...result, requested_class: requestedClass })).toBe(
        true
      );
    }
  );

  test.each(Object.entries(canonicalResults))(
    "requires run details on %s",
    (_name, result) => {
      expect(validate({ ...result, run: undefined })).toBe(false);
    }
  );

  test.each([
    ["a missing start", { run: { timezone: "UTC", dry_run: false } }],
    ["a missing timezone", { run: { ...run, timezone: undefined } }],
    ["a missing mode", { run: { ...run, dry_run: undefined } }],
    ["an extra run key", { run: { ...run, finished_at: run.started_at } }],
    ["a local start time", { run: { ...run, started_at: "2026-08-04" } }],
    [
      "a start time with an offset",
      { run: { ...run, started_at: "2026-08-04T09:30:00.000-07:00" } }
    ],
    [
      "an extra requested class key",
      { requested_class: { ...requestedClass, instructor: "Synthetic" } }
    ],
    [
      "an incomplete requested class",
      { requested_class: { name: requestedClass.name } }
    ]
  ])("rejects %s", (_name, change) => {
    expect(validate({ ...booked, ...change })).toBe(false);
  });

  test.each(
    Object.entries(canonicalResults).flatMap(([name, result]) => [
      [`${name} empty`, { ...result, details: "" }],
      [`${name} wrong`, { ...result, details: "Synthetic wrong detail." }],
      [
        `${name} raw newline`,
        { ...result, details: `${result.details}\nforged` }
      ],
      [
        `${name} escaped newline`,
        { ...result, details: `${result.details}\\u000aforged` }
      ]
    ])
  )("rejects non-fixed %s details", (_name, result) => {
    expect(validate(result)).toBe(false);
  });

  test("accepts a coherent booked result", () => {
    expect(validate(booked)).toBe(true);
  });

  test.each([
    ["schema version 1", { ...booked, schema_version: 1 }],
    ["schema version 2", { ...booked, schema_version: 2 }],
    ["request ID", { ...booked, request_id: crypto.randomUUID() }],
    [
      "exact class check",
      {
        ...booked,
        safety_checks: { ...booked.safety_checks, exact_class_match: true }
      }
    ]
  ])("rejects the removed %s contract", (_name, value) => {
    expect(validate(value)).toBe(false);
  });
});
