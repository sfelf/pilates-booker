import type {
  BookingInput,
  BookingResult,
  RunDetails,
  WorkflowResult
} from "../../src/contracts.js";

export const syntheticStart = new Date("2026-08-04T16:30:00.000Z");
export const syntheticTimezone = "America/Los_Angeles";

/** The complete result expected for one outcome of one synthetic input. */
export function completedResult(
  result: WorkflowResult,
  input: BookingInput,
  run: Partial<RunDetails> = {}
): BookingResult {
  return {
    schema_version: 3,
    run: {
      started_at: syntheticStart.toISOString(),
      timezone: syntheticTimezone,
      dry_run: input.dry_run,
      ...run
    },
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
  };
}
