import { expect, it } from "vitest";

import { validateResultForInput as validateCompleteResult } from "../src/result-validator.js";
import type { BookingInput, WorkflowResult } from "../src/contracts.js";
import { completedResult } from "./fixtures/results.js";

/** Validates an outcome with run details that match the input. */
function validateResultForInput(
  result: unknown,
  selectedInput: BookingInput,
  resolvedCheckoutUrl?: string
): boolean {
  return validateCompleteResult(
    completedResult(result as WorkflowResult, selectedInput),
    selectedInput,
    resolvedCheckoutUrl
  );
}

const input: BookingInput = {
  entry_mode: "checkout",
  booking_url:
    "https://app.arketa.co/iframe/synthetic/calendar/checkout/validator",
  allowed_packages: ["Synthetic Pack"],
  permitted_actions: ["book", "waitlist"],
  dry_run: false
};

const discoveryInput: BookingInput = {
  entry_mode: "calendar",
  calendar_url: "https://app.arketa.co/iframe/synthetic/calendar",
  class_name: "Synthetic Class",
  class_date: "2030-01-16",
  class_time: "10:30",
  allowed_packages: ["Synthetic Pack"],
  permitted_actions: ["book", "waitlist"],
  dry_run: false
};

const resolvedDiscoveryCheckout =
  "https://app.arketa.co/iframe/synthetic/calendar/checkout/discovery";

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

const technicalFailure: WorkflowResult = {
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
};

const runtimeDetailCases: readonly Readonly<
  [string, WorkflowResult, BookingInput]
>[] = [
  ["booked", booked, input],
  [
    "waitlisted",
    {
      outcome: "WAITLISTED",
      exit_code: 0,
      action_submitted: true,
      confirmation_verified: true,
      observed_class: booked.observed_class,
      package_selected: booked.package_selected,
      packages_before: booked.packages_before,
      safety_checks: booked.safety_checks,
      details: "Waitlist confirmed."
    },
    input
  ],
  [
    "already booked",
    {
      outcome: "ALREADY_BOOKED",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: booked.observed_class,
      safety_checks: {
        approved_package_verified: false,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Existing booking confirmed."
    },
    input
  ],
  [
    "already waitlisted",
    {
      outcome: "ALREADY_WAITLISTED",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: booked.observed_class,
      safety_checks: {
        approved_package_verified: false,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Existing waitlist confirmed."
    },
    input
  ],
  [
    "dry run",
    {
      outcome: "DRY_RUN",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: false,
      availability: "BOOKING_AVAILABLE",
      observed_class: booked.observed_class,
      package_selected: booked.package_selected,
      packages_before: booked.packages_before,
      safety_checks: {
        approved_package_verified: true,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Dry run completed."
    },
    { ...input, dry_run: true }
  ],
  [
    "safe stop",
    {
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
    input
  ],
  [
    "technical failure",
    {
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
    input
  ],
  [
    "confirmation uncertain",
    {
      outcome: "CONFIRMATION_UNCERTAIN",
      exit_code: 40,
      action_submitted: true,
      confirmation_verified: false,
      safety_checks: booked.safety_checks,
      details: "Booking confirmation is uncertain."
    },
    input
  ]
];

it("binds results to input mode, action, package, and checkout", () => {
  expect(validateResultForInput(booked, input)).toBe(true);
  expect(validateResultForInput(booked, { ...input, dry_run: true })).toBe(
    false
  );
  expect(
    validateResultForInput(booked, {
      ...input,
      allowed_packages: ["Different Pack"]
    })
  ).toBe(false);
  expect(
    validateResultForInput(
      {
        ...booked,
        google_calendar_url:
          "https://app.arketa.co/api/calendar/google?classId=different"
      },
      input
    )
  ).toBe(false);
});

it.each([
  ["booked", booked],
  [
    "already booked",
    {
      outcome: "ALREADY_BOOKED",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: booked.observed_class,
      safety_checks: {
        approved_package_verified: false,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Existing booking confirmed."
    } satisfies WorkflowResult
  ]
] as const)(
  "binds discovery %s Google Calendar evidence to the resolved checkout",
  (_name, result) => {
    const withCalendar = {
      ...result,
      google_calendar_url:
        "https://app.arketa.co/api/calendar/google?classId=discovery"
    };
    expect(
      validateResultForInput(
        withCalendar,
        discoveryInput,
        resolvedDiscoveryCheckout
      )
    ).toBe(true);
    expect(validateResultForInput(withCalendar, discoveryInput)).toBe(false);
    expect(
      validateResultForInput(withCalendar, discoveryInput, input.booking_url)
    ).toBe(false);
  }
);

it("preserves direct Google Calendar binding without resolved discovery evidence", () => {
  expect(
    validateResultForInput(
      {
        ...booked,
        google_calendar_url:
          "https://app.arketa.co/api/calendar/google?classId=validator"
      },
      input
    )
  ).toBe(true);
});

it.each([
  ["booked", booked, discoveryInput],
  [
    "already booked",
    {
      outcome: "ALREADY_BOOKED",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      observed_class: booked.observed_class,
      safety_checks: {
        approved_package_verified: false,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Existing booking confirmed."
    } satisfies WorkflowResult,
    discoveryInput
  ],
  [
    "existing-booked dry run",
    {
      outcome: "DRY_RUN",
      exit_code: 0,
      action_submitted: false,
      confirmation_verified: true,
      availability: "ALREADY_BOOKED",
      observed_class: booked.observed_class,
      safety_checks: {
        approved_package_verified: false,
        no_charge: false,
        cancellation_policy_accepted: false
      },
      details: "Dry run completed."
    } satisfies WorkflowResult,
    { ...discoveryInput, dry_run: true }
  ]
] as const)(
  "requires resolved checkout evidence for discovery %s without optional Google Calendar metadata",
  (_name, result, selectedInput) => {
    expect(validateResultForInput(result, selectedInput)).toBe(false);
    expect(
      validateResultForInput(result, selectedInput, resolvedDiscoveryCheckout)
    ).toBe(true);
  }
);

it("accepts discovery outcomes incapable of Google Calendar metadata before checkout resolution", () => {
  const safeStop: WorkflowResult = {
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
  const technicalFailure: WorkflowResult = {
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
  };
  const waitlisted: WorkflowResult = {
    outcome: "WAITLISTED",
    exit_code: 0,
    action_submitted: true,
    confirmation_verified: true,
    observed_class: booked.observed_class,
    package_selected: "Synthetic Pack",
    packages_before: [{ name: "Synthetic Pack", remaining: 2, approved: true }],
    safety_checks: booked.safety_checks,
    details: "Waitlist confirmed."
  };

  expect(validateResultForInput(waitlisted, discoveryInput)).toBe(true);
  expect(validateResultForInput(safeStop, discoveryInput)).toBe(true);
  expect(validateResultForInput(technicalFailure, discoveryInput)).toBe(true);
});

it("rejects unbound discovery safe stops with class or package evidence", () => {
  const safeStop = {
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
  } as const;

  expect(
    validateResultForInput(
      { ...safeStop, observed_class: booked.observed_class },
      discoveryInput
    )
  ).toBe(false);
  expect(
    validateResultForInput(
      {
        ...safeStop,
        package_selected: null,
        packages_before: [{ name: "other", remaining: 1, approved: false }]
      },
      discoveryInput
    )
  ).toBe(false);
  expect(
    validateResultForInput(
      {
        ...safeStop,
        package_selected: null,
        packages_before: [{ name: "other", remaining: 1, approved: false }]
      },
      discoveryInput,
      resolvedDiscoveryCheckout
    )
  ).toBe(true);
});

it.each(runtimeDetailCases)(
  "accepts only the fixed details for coherent %s at the runtime boundary",
  (_name, result, selectedInput) => {
    expect(validateResultForInput(result, selectedInput)).toBe(true);
    expect(
      validateResultForInput(
        result,
        {
          ...discoveryInput,
          dry_run: selectedInput.dry_run
        },
        _name === "booked" || _name === "already booked"
          ? resolvedDiscoveryCheckout
          : undefined
      )
    ).toBe(true);
    for (const details of [
      "",
      "Synthetic wrong detail.",
      `${result.details}\nforged`,
      `${result.details}\\u000aforged`
    ]) {
      expect(
        validateResultForInput({ ...result, details }, selectedInput)
      ).toBe(false);
    }
  }
);

it("rejects a waitlist result when input permits booking only", () => {
  const waitlisted: WorkflowResult = {
    outcome: "WAITLISTED",
    exit_code: 0,
    action_submitted: true,
    confirmation_verified: true,
    observed_class: booked.observed_class,
    package_selected: "Synthetic Pack",
    packages_before: [{ name: "Synthetic Pack", remaining: 2, approved: true }],
    safety_checks: booked.safety_checks,
    details: "Waitlist confirmed."
  };
  expect(
    validateResultForInput(waitlisted, {
      ...input,
      permitted_actions: ["book"]
    })
  ).toBe(false);
});

it.each([
  ["direct", input],
  ["discovery", discoveryInput]
] as const)(
  "binds the run mode of a %s result to the input",
  (_name, bound) => {
    const complete = completedResult(technicalFailure, bound);
    expect(validateCompleteResult(complete, bound)).toBe(true);
    expect(validateCompleteResult(complete, { ...bound, dry_run: true })).toBe(
      false
    );
  }
);

it.each([
  ["name", { name: "Different Class" }],
  ["date", { date: "2030-01-17" }],
  ["start time", { start_time: "10:31" }]
])("rejects a requested class with a different %s", (_name, change) => {
  const complete = completedResult(technicalFailure, discoveryInput);
  expect(
    validateCompleteResult(
      {
        ...complete,
        requested_class: { ...complete.requested_class, ...change }
      },
      discoveryInput
    )
  ).toBe(false);
});

it("requires a requested class in discovery mode and rejects one in direct mode", () => {
  const direct = completedResult(technicalFailure, input);
  const discovery = completedResult(technicalFailure, discoveryInput);
  expect(validateCompleteResult(direct, input)).toBe(true);
  expect(validateCompleteResult(direct, discoveryInput)).toBe(false);
  expect(validateCompleteResult(discovery, input)).toBe(false);
});
