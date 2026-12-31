export type PermittedAction = "book" | "waitlist";

export type PermittedActions =
  readonly ["book"] | readonly ["book", "waitlist"];

type SharedBookingInput = Readonly<{
  allowed_packages: readonly [string, ...string[]];
  permitted_actions: PermittedActions;
  dry_run: boolean;
}>;

export type DirectBookingInput = SharedBookingInput &
  Readonly<{ entry_mode: "checkout"; booking_url: string }>;

export type DiscoveryBookingInput = SharedBookingInput &
  Readonly<{
    entry_mode: "calendar";
    calendar_url: string;
    class_name: string;
    class_date: string;
    class_time: string;
  }>;

export type BookingInput = DirectBookingInput | DiscoveryBookingInput;

export type PackagePolicy = Readonly<{
  allowed_packages: BookingInput["allowed_packages"];
}>;

export type ExecutionStage =
  | "STARTING"
  | "VALIDATED"
  | "READY_TO_SUBMIT"
  | "SUBMITTING"
  | "CONFIRMED"
  | "EMITTING_RESULT"
  | "COMPLETED";

export type ObservedClass = Readonly<{
  name: string;
  instructor: string;
  date: string;
  start_time: string;
  end_time: string;
  timezone: string;
}>;

export type Outcome =
  | "BOOKED"
  | "WAITLISTED"
  | "ALREADY_BOOKED"
  | "ALREADY_WAITLISTED"
  | "DRY_RUN"
  | "SAFE_STOP"
  | "TECHNICAL_FAILURE"
  | "CONFIRMATION_UNCERTAIN";

export const RESULT_DETAILS = {
  BOOKED: "Booking confirmed.",
  WAITLISTED: "Waitlist confirmed.",
  ALREADY_BOOKED: "Existing booking confirmed.",
  ALREADY_WAITLISTED: "Existing waitlist confirmed.",
  DRY_RUN: "Dry run completed.",
  SAFE_STOP: "Booking stopped safely.",
  TECHNICAL_FAILURE: "Runtime operation failed.",
  CONFIRMATION_UNCERTAIN: "Booking confirmation is uncertain."
} as const satisfies Readonly<Record<Outcome, string>>;

export type PackageBalance = Readonly<{
  name: string;
  remaining: number;
  approved: boolean;
}>;

export type NonEmptyPackageBalances = readonly [
  PackageBalance,
  ...PackageBalance[]
];

export type SafetyChecks = Readonly<{
  approved_package_verified: boolean;
  no_charge: boolean;
  cancellation_policy_accepted: boolean;
}>;

export type RunDetails = Readonly<{
  started_at: string;
  timezone: string;
  dry_run: boolean;
}>;

export type RequestedClass = Readonly<{
  name: string;
  date: string;
  start_time: string;
}>;

type BookingResultFields<O extends Outcome> = Readonly<{
  safety_checks: SafetyChecks;
  details: (typeof RESULT_DETAILS)[O];
}>;

type SelectedPackageEvidence = Readonly<{
  package_selected: string;
  packages_before: NonEmptyPackageBalances;
}>;

type OptionalSelectedPackageEvidence =
  | Readonly<{
      package_selected: string | null;
      packages_before: readonly PackageBalance[];
    }>
  | Readonly<{ package_selected?: never; packages_before?: never }>;

type WithoutPackageEvidence = Readonly<{
  package_selected?: never;
  packages_before?: never;
}>;

type ConfirmedBookedResult = Readonly<
  BookingResultFields<"BOOKED"> & {
    outcome: "BOOKED";
    exit_code: 0;
    action_submitted: true;
    confirmation_verified: true;
    observed_class: ObservedClass;
    google_calendar_url?: string;
    safety_checks: Readonly<{
      approved_package_verified: true;
      no_charge: true;
      cancellation_policy_accepted: true;
    }>;
  }
>;

type ConfirmedWaitlistedResult = Readonly<
  BookingResultFields<"WAITLISTED"> &
    SelectedPackageEvidence & {
      outcome: "WAITLISTED";
      exit_code: 0;
      action_submitted: true;
      confirmation_verified: true;
      observed_class: ObservedClass;
      google_calendar_url?: never;
      safety_checks: Readonly<{
        approved_package_verified: true;
        no_charge: true;
        cancellation_policy_accepted: true;
      }>;
    }
>;

type ExistingBookedResult = Readonly<
  BookingResultFields<"ALREADY_BOOKED"> & {
    outcome: "ALREADY_BOOKED";
    exit_code: 0;
    action_submitted: false;
    confirmation_verified: true;
    observed_class: ObservedClass;
    google_calendar_url?: string;
    safety_checks: SafetyChecks &
      Readonly<{
        cancellation_policy_accepted: false;
      }>;
  }
>;

type ExistingWaitlistedResult = Readonly<
  BookingResultFields<"ALREADY_WAITLISTED"> &
    WithoutPackageEvidence & {
      outcome: "ALREADY_WAITLISTED";
      exit_code: 0;
      action_submitted: false;
      confirmation_verified: true;
      observed_class: ObservedClass;
      google_calendar_url?: never;
      safety_checks: SafetyChecks &
        Readonly<{
          cancellation_policy_accepted: false;
        }>;
    }
>;

type ActionableDryRunBookingResult = Readonly<
  BookingResultFields<"DRY_RUN"> &
    SelectedPackageEvidence & {
      outcome: "DRY_RUN";
      exit_code: 0;
      action_submitted: false;
      confirmation_verified: false;
      availability: "BOOKING_AVAILABLE" | "WAITLIST_AVAILABLE";
      observed_class: ObservedClass;
      google_calendar_url?: never;
      safety_checks: Readonly<{
        approved_package_verified: true;
        no_charge: false;
        cancellation_policy_accepted: false;
      }>;
    }
>;

type ExistingBookedDryRunBookingResult = Readonly<
  BookingResultFields<"DRY_RUN"> &
    WithoutPackageEvidence & {
      outcome: "DRY_RUN";
      exit_code: 0;
      action_submitted: false;
      confirmation_verified: true;
      availability: "ALREADY_BOOKED";
      observed_class: ObservedClass;
      google_calendar_url?: string;
      safety_checks: SafetyChecks;
    }
>;

type ExistingWaitlistedDryRunBookingResult = Readonly<
  BookingResultFields<"DRY_RUN"> &
    WithoutPackageEvidence & {
      outcome: "DRY_RUN";
      exit_code: 0;
      action_submitted: false;
      confirmation_verified: true;
      availability: "ALREADY_WAITLISTED";
      observed_class: ObservedClass;
      google_calendar_url?: never;
      safety_checks: SafetyChecks;
    }
>;

type SafeStopBookingResult = Readonly<
  BookingResultFields<"SAFE_STOP"> &
    OptionalSelectedPackageEvidence & {
      outcome: "SAFE_STOP";
      exit_code: 20;
      action_submitted: false;
      confirmation_verified: false;
      observed_class?: ObservedClass;
      google_calendar_url?: never;
    }
>;

type TechnicalFailureBookingResult = Readonly<
  BookingResultFields<"TECHNICAL_FAILURE"> &
    WithoutPackageEvidence & {
      outcome: "TECHNICAL_FAILURE";
      exit_code: 30;
      action_submitted: false;
      confirmation_verified: false;
      observed_class?: never;
      availability?: never;
      google_calendar_url?: never;
    }
>;

type ConfirmationUncertainBookingResult = Readonly<
  BookingResultFields<"CONFIRMATION_UNCERTAIN"> &
    WithoutPackageEvidence & {
      outcome: "CONFIRMATION_UNCERTAIN";
      exit_code: 40;
      action_submitted: true;
      confirmation_verified: false;
      observed_class?: never;
      availability?: never;
      google_calendar_url?: never;
      safety_checks: Readonly<{
        approved_package_verified: true;
        no_charge: true;
        cancellation_policy_accepted: true;
      }>;
    }
>;

/** The part of a result that depends on how the run ended. */
export type WorkflowResult =
  | (ConfirmedBookedResult & SelectedPackageEvidence)
  | ConfirmedWaitlistedResult
  | (ExistingBookedResult & WithoutPackageEvidence)
  | ExistingWaitlistedResult
  | ActionableDryRunBookingResult
  | ExistingBookedDryRunBookingResult
  | ExistingWaitlistedDryRunBookingResult
  | SafeStopBookingResult
  | TechnicalFailureBookingResult
  | ConfirmationUncertainBookingResult;

/** The complete public result: one outcome plus the details of its run. */
export type BookingResult = Readonly<{
  schema_version: 3;
  run: RunDetails;
  requested_class?: RequestedClass;
}> &
  WorkflowResult;

export type CheckoutAction =
  "book" | "waitlist" | "sold_out" | "already_booked" | "already_waitlisted";

export type CheckoutObservation =
  | Readonly<{ status: "login_required" }>
  | Readonly<{
      status: "observed";
      observed_class: ObservedClass;
      action: CheckoutAction;
      packages: readonly PackageBalance[];
    }>;
