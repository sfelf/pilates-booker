import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Ajv = require("ajv").default;
const addFormats = require("ajv-formats").default;
const validateUriFormat = addFormats(new Ajv({ strict: true })).compile({
  type: "string",
  format: "uri"
});

const ARKETA_ORIGIN = "https://app.arketa.co";
const CHECKOUT_SEGMENT = /^[A-Za-z0-9_-]+$/u;
const PERCENT_ESCAPE = /%[0-9a-f]{2}/iu;
const MALFORMED_PERCENT_ESCAPE = /%(?![0-9a-f]{2})/iu;
const MAX_URL_LENGTH = 4096;
const MAX_PERCENT_INSPECTION_LAYERS = 8;

type ArketaUrlKind = "calendar" | "checkout";

function containsUnsafeCodePoint(raw: string): boolean {
  return Array.from(raw).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    const allowedJoiner = codePoint === 0x200c || codePoint === 0x200d;
    return (
      codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      codePoint === 0x2028 ||
      codePoint === 0x2029 ||
      (/\p{Cf}/u.test(character) && !allowedJoiner)
    );
  });
}

function containsAsciiWhitespace(raw: string): boolean {
  return Array.from(raw).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return (codePoint >= 0x09 && codePoint <= 0x0d) || codePoint === 0x20;
  });
}

function hasSafePercentEncodedRepresentations(raw: string): boolean {
  let inspection = raw;
  for (let layer = 0; layer <= MAX_PERCENT_INSPECTION_LAYERS; layer += 1) {
    if (containsUnsafeCodePoint(inspection)) {
      return false;
    }
    if (!PERCENT_ESCAPE.test(inspection)) {
      return true;
    }

    try {
      const decoded = decodeURIComponent(inspection);
      if (decoded === inspection) {
        return true;
      }
      inspection = decoded;
    } catch {
      return false;
    }
  }

  return false;
}

function hasAllowedRawSyntax(raw: string, kind: ArketaUrlKind): boolean {
  if (
    raw.length === 0 ||
    raw.length > MAX_URL_LENGTH ||
    !raw.startsWith(`${ARKETA_ORIGIN}/`) ||
    raw.includes("\\") ||
    raw.includes("#") ||
    MALFORMED_PERCENT_ESCAPE.test(raw) ||
    containsUnsafeCodePoint(raw) ||
    !validateUriFormat(raw)
  ) {
    return false;
  }

  if (kind === "checkout" && (raw.includes("?") || raw.includes("%"))) {
    return false;
  }

  return kind === "checkout" || hasSafePercentEncodedRepresentations(raw);
}

function parseArketaUrl(raw: string, kind: ArketaUrlKind): URL | undefined {
  if (!hasAllowedRawSyntax(raw, kind)) {
    return undefined;
  }

  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "app.arketa.co" ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      url.hash !== "" ||
      url.href !== raw
    ) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

export function validateCalendarPageUrl(raw: string): URL {
  const url = parseArketaUrl(raw, "calendar");
  const segments = url?.pathname.split("/");

  if (
    url === undefined ||
    raw.includes("?") ||
    url.hash !== "" ||
    segments?.length !== 4 ||
    segments[1] !== "iframe" ||
    !CHECKOUT_SEGMENT.test(segments[2] ?? "") ||
    segments[3] !== "calendar"
  ) {
    throw new Error("Invalid Arketa calendar page URL.");
  }

  return url;
}

export function validateCheckoutUrl(raw: string): URL {
  const url = parseArketaUrl(raw, "checkout");
  const segments = url?.pathname.split("/");

  if (
    url === undefined ||
    segments?.length !== 6 ||
    segments[1] !== "iframe" ||
    !CHECKOUT_SEGMENT.test(segments[2] ?? "") ||
    segments[3] !== "calendar" ||
    segments[4] !== "checkout" ||
    !CHECKOUT_SEGMENT.test(segments[5] ?? "")
  ) {
    throw new Error("Invalid Arketa checkout URL.");
  }

  return url;
}

/**
 * Whether the address a checkout navigation landed on is that checkout.
 * Arketa serves a checkout opened outside a frame at the same path without
 * its leading `iframe` segment, so that one address is accepted as well.
 */
export function isCheckoutLanding(landed: string, checkout: URL): boolean {
  const expected = validateCheckoutUrl(checkout.href);
  const [, , studio, , , classId] = expected.pathname.split("/");
  return (
    landed === expected.href ||
    landed === `${ARKETA_ORIGIN}/${studio}/calendar/checkout/${classId}`
  );
}

export function validateCheckoutUrlForCalendar(
  rawCheckout: string,
  calendar: URL
): URL {
  const validatedCalendar = validateCalendarPageUrl(calendar.href);
  const isAbsolute =
    /^[A-Za-z][A-Za-z\d+.-]*:/u.test(rawCheckout) ||
    rawCheckout.startsWith("//");

  if (
    !isAbsolute &&
    (rawCheckout.length === 0 ||
      rawCheckout.length > MAX_URL_LENGTH ||
      rawCheckout.includes("\\") ||
      MALFORMED_PERCENT_ESCAPE.test(rawCheckout) ||
      containsUnsafeCodePoint(rawCheckout) ||
      containsAsciiWhitespace(rawCheckout) ||
      !hasSafePercentEncodedRepresentations(rawCheckout))
  ) {
    throw new Error("Invalid Arketa checkout URL for calendar.");
  }

  let checkout: URL;
  try {
    checkout = validateCheckoutUrl(
      isAbsolute ? rawCheckout : new URL(rawCheckout, validatedCalendar).href
    );
  } catch {
    throw new Error("Invalid Arketa checkout URL for calendar.");
  }

  const calendarSegments = validatedCalendar.pathname.split("/");
  const checkoutSegments = checkout.pathname.split("/");
  if (
    checkoutSegments.slice(1, 3).join("/") !==
    calendarSegments.slice(1, 3).join("/")
  ) {
    throw new Error("Invalid Arketa checkout URL for calendar.");
  }

  return checkout;
}

export function validateCalendarUrl(raw: string): string | undefined {
  return parseArketaUrl(raw, "calendar") === undefined ? undefined : raw;
}
