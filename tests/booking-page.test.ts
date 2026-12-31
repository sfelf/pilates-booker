import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  createBookingBrowser,
  createBookingPage,
  waitForBookingReady,
  type BookingPage,
  type BookingPageState
} from "../src/booking-page.js";
import type {
  BrowserContextLike,
  PersistentBrowserLauncher
} from "../src/browser-session.js";
import type { BookingInput } from "../src/contracts.js";
type ExpectedClass = Readonly<{
  name: string;
  date: string;
  start_time: string;
  timezone: string;
}>;
import { bookingPageHtml, liveBookingPageHtml } from "./fixtures/checkout.js";
import { calendarPageHtml } from "./fixtures/calendar.js";
import { launchOfflineChromium } from "./fixtures/offline-chromium.mjs";

const expectedClass: ExpectedClass = {
  name: "Reformer – Début ✨",
  date: "2026-09-01",
  start_time: "09:30",
  timezone: "America/Los_Angeles"
};

const currentWrappedExpectedClass: ExpectedClass = {
  ...expectedClass,
  date: "2026-09-09",
  start_time: "12:30"
};

const calendarClassId = "SYNTHETIC_CLASS_ID";
const googleCalendarUrl =
  "https://app.arketa.co/api/calendar/google?classId=SYNTHETIC_CLASS_ID";

function wrappedLiveBookingPageHtml(): string {
  return liveBookingPageHtml()
    .replace(
      '<h2 class="classTitle">Reformer – Début ✨</h2>',
      '<div><h2 class="classTitle">Reformer – Début ✨</h2></div>'
    )
    .replace(
      "Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT",
      "Wednesday, Sep 9 • 12:30 PM - 01:15 PM PDT"
    );
}

function ambiguousLiveBookingPageHtml(): string {
  return liveBookingPageHtml().replace(
    `<h2 class="classTitle">Reformer – Début ✨</h2>
          <p>Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT</p>
          <p>with Ana O’Neil</p>`,
    `<div>
            <h2 class="classTitle">Reformer – Début ✨</h2>
            <p>Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT</p>
            <p>with Ana O’Neil</p>
          </div>
          <p>Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT</p>
          <p>with Ana O’Neil</p>`
  );
}

let browser: Browser;

beforeAll(async () => {
  browser = await launchOfflineChromium();
});

afterAll(async () => {
  await browser.close();
});

async function syntheticPage(html = bookingPageHtml()): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(html);
  return page;
}

describe("BookingPage read boundary", () => {
  it("reads the supported live main-frame light-DOM checkout", async () => {
    const page = await syntheticPage(liveBookingPageHtml());

    const state = await createBookingPage(page, expectedClass).read();

    expect(state).toMatchObject({
      observation: {
        status: "observed",
        observed_class: {
          name: "Reformer – Début ✨",
          instructor: "Ana O’Neil",
          date: "2026-09-01",
          start_time: "09:30",
          end_time: "10:20",
          timezone: "America/Los_Angeles"
        },
        action: "book",
        packages: [
          { name: "⭐ Studio / 10-Class Pack", remaining: 3, approved: false }
        ]
      },
      myself: { visibleCount: 1, selected: true, enabled: true },
      injuries: { visibleCount: 1, value: "", enabled: true },
      selectedPackageRow: 0,
      cancellation: { visibleCount: 1, accepted: false, enabled: true },
      submission: { book: { visibleCount: 1, enabled: true } }
    });
    await page.close();
  });

  it.each([
    "3 remaining • Renews October 01, 2026",
    "3 remaining arbitrary future package metadata"
  ])("uses the leading package balance from %s", async (balanceText) => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace("3 remaining", balanceText)
    );

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.packages[0]?.remaining).toBe(3);
    expect(state.observation.packages[0]?.remaining).toBe(3);
    await page.close();
  });

  it.each([
    "03 remaining • Renews October 01, 2026",
    "-1 remaining • Renews October 01, 2026",
    "remaining 3",
    "3remaining",
    "3 remainingly",
    "3 remaining-payments"
  ])(
    "rejects an invalid leading package balance in %s",
    async (balanceText) => {
      const page = await syntheticPage(
        liveBookingPageHtml().replace("3 remaining", balanceText)
      );

      await expect(
        createBookingPage(page, expectedClass).read()
      ).rejects.toThrow("Booking page could not be read.");
      await page.close();
    }
  );

  it("uses the checkout-displayed timezone when the browser runs in UTC", async () => {
    const context = await browser.newContext({ timezoneId: "UTC" });
    const page = await context.newPage();
    await page.setContent(liveBookingPageHtml());

    await expect(
      createBookingPage(page, { now: new Date("2026-08-01T12:00:00Z") }).read()
    ).resolves.toMatchObject({
      observation: {
        observed_class: {
          date: "2026-09-01",
          timezone: "PDT"
        }
      }
    });
    await context.close();
  });

  it("derives the displayed class year across a UTC/studio year boundary", async () => {
    const context = await browser.newContext({ timezoneId: "UTC" });
    const page = await context.newPage();
    await page.setContent(
      liveBookingPageHtml().replace(
        "Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT",
        "Wednesday, Dec 31 • 9:30 AM - 10:20 AM PST"
      )
    );

    await expect(
      createBookingPage(page, { now: new Date("2026-01-01T04:00:00Z") }).read()
    ).resolves.toMatchObject({
      observation: {
        observed_class: {
          date: "2025-12-31",
          timezone: "PST"
        }
      }
    });
    await context.close();
  });

  it("reads current live metadata after one class-title wrapper", async () => {
    const page = await syntheticPage(wrappedLiveBookingPageHtml());

    const state = await createBookingPage(
      page,
      currentWrappedExpectedClass
    ).read();

    expect(state.observation.observed_class).toEqual({
      name: "Reformer – Début ✨",
      instructor: "Ana O’Neil",
      date: "2026-09-09",
      start_time: "12:30",
      end_time: "13:15",
      timezone: "America/Los_Angeles"
    });
    await page.close();
  });

  it("rejects ambiguous direct and wrapped live metadata bindings", async () => {
    const page = await syntheticPage(ambiguousLiveBookingPageHtml());

    await expect(createBookingPage(page, expectedClass).read()).rejects.toThrow(
      "Booking page could not be read."
    );
    await page.close();
  });

  it("uses the class start instant for the live timezone abbreviation", async () => {
    const transitionClass: ExpectedClass = {
      ...expectedClass,
      date: "2030-03-10",
      start_time: "01:30"
    };
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        "Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT",
        "Sunday, Mar 10 • 1:30 AM - 2:20 AM PST"
      )
    );

    const state = await createBookingPage(page, transitionClass).read();

    expect(state.observation.observed_class).toMatchObject({
      date: "2030-03-10",
      start_time: "01:30",
      end_time: "02:20",
      timezone: "America/Los_Angeles"
    });
    await page.close();
  });

  it("ignores exact confirmation text inside a hidden ancestor", async () => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        "<div hidden>You are Booked!</div>",
        "<div hidden><span>You are Booked!</span></div>"
      )
    );

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.confirmation).toEqual({
      bookedVisibleCount: 0,
      waitlistedVisibleCount: 0
    });
    await page.close();
  });

  it("expands exact live enrollment details before reporting already booked", async () => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        '<button type="button" onclick="this.dataset.clicked = \'true\'">Book</button>',
        `<section>
          <button type="button">Book Another Spot</button>
          <button type="button" onclick="this.nextElementSibling.hidden = false">View Details</button>
          <strong hidden>You are Booked!</strong>
        </section>`
      )
    );

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.observation.action).toBe("already_booked");
    expect(state.packages).toEqual([]);
    expect(
      await page
        .locator("strong")
        .getByText("You are Booked!", { exact: true })
        .isVisible()
    ).toBe(true);
    await page.close();
  });

  it("reports the exact live waitlist enrollment heading", async () => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        '<button type="button" onclick="this.dataset.clicked = \'true\'">Book</button>',
        `<section>
          <h5>You're on the waitlist</h5>
          <p>If a spot opens up, you will receive an email.</p>
        </section>`
      )
    );

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.observation.action).toBe("already_waitlisted");
    expect(state.packages).toEqual([]);
    await page.close();
  });

  it("rejects contradictory live enrollment and submission actions", async () => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        '<button type="button" onclick="this.dataset.clicked = \'true\'">Book</button>',
        `<section>
          <button type="button">Book Another Spot</button>
          <button type="button" onclick="this.nextElementSibling.hidden = false">View Details</button>
          <strong hidden>You are Booked!</strong>
          <button type="button">Book</button>
        </section>`
      )
    );

    await expect(createBookingPage(page, expectedClass).read()).rejects.toThrow(
      "Booking page could not be read."
    );
    await page.close();
  });

  it("accepts a fractional-offset label in the supported America namespace", async () => {
    const newfoundlandClass: ExpectedClass = {
      ...expectedClass,
      date: "2030-09-03",
      start_time: "09:30",
      timezone: "America/St_Johns"
    };
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        "Tuesday, Sep 1 • 9:30 AM - 10:20 AM PDT",
        "Tuesday, Sep 3 • 9:30 AM - 10:20 AM GMT-2:30"
      )
    );

    const state = await createBookingPage(page, newfoundlandClass).read();

    expect(state.observation.observed_class.timezone).toBe("America/St_Johns");
    await page.close();
  });

  it.each(["iframe", "shadow root"])(
    "does not cross the supported main-frame light-DOM boundary into an %s",
    async (boundary) => {
      const page = await syntheticPage("<main></main>");
      const html = liveBookingPageHtml();
      if (boundary === "iframe") {
        await page.locator("main").evaluate((main, content) => {
          const frame = document.createElement("iframe");
          frame.srcdoc = content;
          main.append(frame);
        }, html);
      } else {
        await page.locator("main").evaluate((main, content) => {
          main.attachShadow({ mode: "open" }).innerHTML = content;
        }, html);
      }

      await expect(
        createBookingPage(page, expectedClass).read()
      ).rejects.toThrow("Booking page could not be read.");
      await page.close();
    }
  );
  it("inherits disabled state for package and submission controls", async () => {
    const page = await syntheticPage();
    await page
      .locator('[data-testid="offering"]')
      .first()
      .evaluate((offering) => offering.setAttribute("aria-disabled", "true"));
    await page
      .getByRole("button", { name: "Book", exact: true })
      .evaluate((button) => {
        const wrapper = document.createElement("div");
        wrapper.setAttribute("aria-disabled", "true");
        button.replaceWith(wrapper);
        wrapper.append(button);
      });

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.packages[0]?.control.enabled).toBe(false);
    expect(state.submission.book.enabled).toBe(false);
    await page.close();
  });

  it("returns one coherent supported state without projecting attendee identity or injury text", async () => {
    const page = await syntheticPage();

    const state = await createBookingPage(page, expectedClass).read();

    expect(state).toEqual<BookingPageState>({
      observation: {
        status: "observed",
        observed_class: {
          name: "Reformer – Début ✨",
          instructor: "Ana O’Neil",
          date: "2026-09-01",
          start_time: "09:30",
          end_time: "10:20",
          timezone: "America/Los_Angeles"
        },
        action: "book",
        packages: [
          {
            name: "Studio / 10-Class Pack",
            remaining: 3,
            approved: false
          },
          {
            name: "Intro / 5-Class Pack",
            remaining: 1,
            approved: false
          }
        ]
      },
      myself: { visibleCount: 1, selected: true, enabled: true },
      injuries: { visibleCount: 1, value: "PRESENT", enabled: true },
      packages: [
        {
          row: 0,
          name: "Studio / 10-Class Pack",
          remaining: 3,
          active: true,
          product: false,
          control: { visibleCount: 1, selected: true, enabled: true }
        },
        {
          row: 1,
          name: "Intro / 5-Class Pack",
          remaining: 1,
          active: true,
          product: false,
          control: { visibleCount: 1, selected: false, enabled: true }
        },
        {
          row: 2,
          name: "Grip Socks — Édition limitée",
          remaining: 0,
          active: false,
          product: true,
          control: { visibleCount: 0, selected: false, enabled: false }
        }
      ],
      selectedPackageRow: 0,
      cancellation: { visibleCount: 1, accepted: false, enabled: true },
      submission: {
        book: { visibleCount: 1, enabled: true },
        waitlist: { visibleCount: 0, enabled: false }
      },
      confirmation: { bookedVisibleCount: 0, waitlistedVisibleCount: 0 }
    });
    const diagnostic = JSON.stringify(state);
    expect(diagnostic).not.toContain("synthetic-private@example.test");
    expect(diagnostic).not.toContain("Synthetic existing answer");
    await page.close();
  });

  it("accepts a product offer without package-only metadata", async () => {
    const page = await syntheticPage();

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.packages.at(-1)).toEqual({
      row: 2,
      name: "Grip Socks — Édition limitée",
      remaining: 0,
      active: false,
      product: true,
      control: { visibleCount: 0, selected: false, enabled: false }
    });
    expect(state.observation.packages).not.toContainEqual(
      expect.objectContaining({ name: "Grip Socks — Édition limitée" })
    );
    await page.close();
  });

  it("derives dry-run action availability from the real accessible button name", async () => {
    const page = await syntheticPage();
    await page.locator("body").evaluate((body) => {
      const label = document.createElement("span");
      label.id = "dry-run-action-label";
      label.textContent = "Different action";
      body.append(label);
      document
        .querySelector('[data-testid="action-book"]')
        ?.setAttribute("aria-labelledby", label.id);
    });
    const booking = createBookingPage(page, expectedClass);

    const state = await booking.read();

    expect(state.submission.book).toEqual({
      visibleCount: 0,
      enabled: false
    });
    await page.close();
  });

  it("binds action availability and submission to the marked button", async () => {
    const page = await syntheticPage();
    await page.locator('[data-testid="action-book"]').evaluate((element) => {
      element.outerHTML = '<div data-testid="action-book">Book</div>';
      const unrelated = document.createElement("button");
      unrelated.textContent = "Book";
      unrelated.dataset.testid = "unrelated-book";
      unrelated.addEventListener("click", () => {
        unrelated.dataset.clicked = "true";
      });
      document.body.append(unrelated);
    });
    const booking = createBookingPage(page, expectedClass);

    const state = await booking.read();

    expect(state.observation.action).toBe("book");
    expect(state.submission.book).toEqual({
      visibleCount: 0,
      enabled: false
    });
    await expect(booking.submit("book")).rejects.toThrow(
      "Booking page control is unavailable."
    );
    expect(
      await page
        .locator('[data-testid="unrelated-book"]')
        .getAttribute("data-clicked")
    ).toBeNull();
    await page.close();
  });

  it.each([
    ["Myself radios", { myselfCount: 2 }],
    ["injuries fields", { injuries: ["", ""] }],
    ["package controls", { packageControlCounts: [2, 1, 0] }],
    ["cancellation controls", { cancellationCount: 2 }]
  ] as const)("rejects duplicate visible %s", async (_name, options) => {
    const page = await syntheticPage(bookingPageHtml(options));

    await expect(createBookingPage(page, expectedClass).read()).rejects.toThrow(
      "Booking page could not be read."
    );
    await page.close();
  });

  it("rejects contradictory actionable and existing-enrollment markers", async () => {
    const page = await syntheticPage(
      bookingPageHtml({ action: "book_and_already_booked" })
    );

    await expect(createBookingPage(page, expectedClass).read()).rejects.toThrow(
      "Booking page could not be read."
    );
    await page.close();
  });

  it("excludes wrong input types from the supported injuries and cancellation controls", async () => {
    const page = await syntheticPage(
      bookingPageHtml({
        injuriesType: "checkbox",
        cancellationType: "text"
      })
    );
    const booking = createBookingPage(page, expectedClass);

    const state = await booking.read();

    expect(state.injuries).toEqual({
      visibleCount: 0,
      value: "",
      enabled: false
    });
    expect(state.cancellation).toEqual({
      visibleCount: 0,
      accepted: false,
      enabled: false
    });
    await expect(booking.fillInjuriesIfEmpty("None")).rejects.toThrow(
      "Booking page control is unavailable."
    );
    await expect(booking.acceptCancellationPolicy()).rejects.toThrow(
      "Booking page control is unavailable."
    );
    await page.close();
  });

  it("uses the effective accessible name instead of a conflicting associated label", async () => {
    const privateLabel = "Synthetic conflicting private label";
    const page = await syntheticPage(
      bookingPageHtml({
        injuriesAriaLabel: privateLabel,
        cancellationAriaLabel: privateLabel
      })
    );
    const booking = createBookingPage(page, expectedClass);

    const state = await booking.read();

    expect(state.injuries.visibleCount).toBe(0);
    expect(state.cancellation.visibleCount).toBe(0);
    let injuryError: unknown;
    let cancellationError: unknown;
    try {
      await booking.fillInjuriesIfEmpty("None");
    } catch (error) {
      injuryError = error;
    }
    try {
      await booking.acceptCancellationPolicy();
    } catch (error) {
      cancellationError = error;
    }
    expect(String(injuryError)).toContain(
      "Booking page control is unavailable."
    );
    expect(String(cancellationError)).toContain(
      "Booking page control is unavailable."
    );
    expect(String(injuryError)).not.toContain(privateLabel);
    expect(String(cancellationError)).not.toContain(privateLabel);
    expect((injuryError as Error).cause).toBeInstanceOf(Error);
    expect((cancellationError as Error).cause).toBeInstanceOf(Error);
    await page.close();
  });

  it("reads only the exact accessible-name Myself radio from the reserveFor group", async () => {
    const page = await syntheticPage();
    await page.locator("body").evaluate((body) => {
      const label = document.createElement("label");
      label.htmlFor = "reserve-someone-else";
      label.textContent = "Someone Else";
      const input = document.createElement("input");
      input.id = "reserve-someone-else";
      input.type = "radio";
      input.name = "reserveFor";
      body.append(label, input);
    });

    const state = await createBookingPage(page, expectedClass).read();

    expect(state.myself).toEqual({
      visibleCount: 1,
      selected: true,
      enabled: true
    });
    await page.close();
  });

  it.each([
    "class-name",
    "instructor",
    "class-date",
    "start-time",
    "end-time",
    "timezone"
  ])(
    "rejects duplicate visible %s metadata without projection",
    async (testId) => {
      const privateValue = `synthetic-private-${testId}`;
      const page = await syntheticPage();
      await page.locator('[data-testid="class"]').evaluate(
        (container, value) => {
          const duplicate = document.createElement("span");
          duplicate.dataset.testid = value.testId;
          duplicate.textContent = value.privateValue;
          container.append(duplicate);
        },
        { testId, privateValue }
      );

      let error: unknown;
      try {
        await createBookingPage(page, expectedClass).read();
      } catch (caught) {
        error = caught;
      }

      expect(String(error)).toContain("Booking page could not be read.");
      expect(String(error)).not.toContain(privateValue);
      expect((error as Error).cause).toBeInstanceOf(Error);
      await page.close();
    }
  );
});

describe("BookingPage mutation boundary", () => {
  it("mutates only the supported live checkout controls", async () => {
    const page = await syntheticPage(liveBookingPageHtml());
    await page
      .getByLabel("Myself", { exact: true })
      .evaluate((radio: HTMLInputElement) => {
        radio.checked = false;
      });
    const booking = createBookingPage(page, expectedClass);

    await booking.selectMyself();
    await booking.fillInjuriesIfEmpty("None");
    await booking.selectPackage(0);
    await booking.acceptCancellationPolicy();
    await booking.submit("book");

    expect(await page.getByLabel("Myself", { exact: true }).isChecked()).toBe(
      true
    );
    expect(
      await page.getByLabel(/^Do you have any injuries\?/u).inputValue()
    ).toBe("None");
    expect(
      await page.locator("div.card").first().getAttribute("data-clicked")
    ).toBe("true");
    expect(
      await page
        .getByLabel("I agree to the Cancellation Policy", { exact: true })
        .isChecked()
    ).toBe(true);
    expect(
      await page
        .getByRole("button", { name: "Book", exact: true })
        .getAttribute("data-clicked")
    ).toBe("true");
    await page.close();
  });

  it("refuses package selection and submission inside disabled ancestors", async () => {
    const page = await syntheticPage();
    await page
      .locator('[data-testid="offering"]')
      .first()
      .evaluate((offering) => offering.setAttribute("aria-disabled", "true"));
    await page
      .getByRole("button", { name: "Book", exact: true })
      .evaluate((button) => {
        const wrapper = document.createElement("div");
        wrapper.setAttribute("aria-disabled", "true");
        button.replaceWith(wrapper);
        wrapper.append(button);
      });
    const booking = createBookingPage(page, expectedClass);

    await expect(booking.selectPackage(0)).rejects.toThrow(
      "Booking page control is unavailable."
    );
    await expect(booking.submit("book")).rejects.toThrow(
      "Booking page control is unavailable."
    );
    expect(
      await page.locator('input[name="package"]').first().isChecked()
    ).toBe(true);
    await page.close();
  });

  it("does not mutate an excluded email textbox with the injuries name", async () => {
    const page = await syntheticPage(
      bookingPageHtml({ injuries: [""], injuriesType: "email" })
    );
    const booking = createBookingPage(page, expectedClass);
    const state = await booking.read();

    expect(state.injuries.visibleCount).toBe(0);
    await expect(booking.fillInjuriesIfEmpty("None")).rejects.toThrow(
      "Booking page control is unavailable."
    );
    expect(await page.locator('input[id^="injuries-"]').inputValue()).toBe("");
    await page.close();
  });

  it("does not mutate an excluded custom ARIA cancellation checkbox", async () => {
    const page = await syntheticPage(bookingPageHtml({ cancellationCount: 0 }));
    await page.locator("body").evaluate((body) => {
      const checkbox = document.createElement("button");
      checkbox.type = "button";
      checkbox.setAttribute("role", "checkbox");
      checkbox.setAttribute("aria-label", "I agree to the Cancellation Policy");
      checkbox.setAttribute("aria-checked", "false");
      checkbox.addEventListener("click", () => {
        checkbox.setAttribute("aria-checked", "true");
        checkbox.setAttribute("data-mutated", "true");
      });
      body.append(checkbox);
    });
    const booking = createBookingPage(page, expectedClass);
    const state = await booking.read();

    expect(state.cancellation.visibleCount).toBe(0);
    await expect(booking.acceptCancellationPolicy()).rejects.toThrow(
      "Booking page control is unavailable."
    );
    const custom = page.getByRole("checkbox", {
      name: "I agree to the Cancellation Policy",
      exact: true
    });
    expect(await custom.getAttribute("aria-checked")).toBe("false");
    expect(await custom.getAttribute("data-mutated")).toBeNull();
    await page.close();
  });

  it("selects only the supported Myself radio", async () => {
    const page = await syntheticPage(
      bookingPageHtml({ myselfSelected: false })
    );
    const booking = createBookingPage(page, expectedClass);

    await expect(booking.selectMyself()).resolves.toBeUndefined();

    expect(await page.locator('input[name="reserveFor"]').isChecked()).toBe(
      true
    );
    expect(
      await page.locator('input[name="package"]').first().isChecked()
    ).toBe(true);
    expect(
      await page
        .getByLabel("I agree to the Cancellation Policy", { exact: true })
        .isChecked()
    ).toBe(false);
    expect(await page.locator('input[id^="injuries-"]').inputValue()).toBe(
      "Synthetic existing answer"
    );
    expect(await page.getByLabel("Receive studio updates").isChecked()).toBe(
      false
    );
    await page.close();
  });

  it("selects the exact accessible-name Myself radio, not another reserveFor choice", async () => {
    const page = await syntheticPage(
      bookingPageHtml({ myselfSelected: false })
    );
    await page.locator("body").evaluate((body) => {
      const label = document.createElement("label");
      label.htmlFor = "reserve-someone-else";
      label.textContent = "Someone Else";
      const input = document.createElement("input");
      input.id = "reserve-someone-else";
      input.type = "radio";
      input.name = "reserveFor";
      body.append(label, input);
    });
    const booking = createBookingPage(page, expectedClass);

    await expect(booking.selectMyself()).resolves.toBeUndefined();

    expect(await page.getByLabel("Myself", { exact: true }).isChecked()).toBe(
      true
    );
    expect(
      await page.getByLabel("Someone Else", { exact: true }).isChecked()
    ).toBe(false);
    await page.close();
  });

  it.each([
    ["missing", 0],
    ["duplicate", 2]
  ] as const)(
    "fails closed for %s exact Myself radios",
    async (_name, count) => {
      const page = await syntheticPage(
        bookingPageHtml({ myselfCount: count, myselfSelected: false })
      );
      if (count === 0) {
        await page.locator("body").evaluate((body) => {
          const label = document.createElement("label");
          label.htmlFor = "reserve-someone-else";
          label.textContent = "Someone Else";
          const input = document.createElement("input");
          input.id = "reserve-someone-else";
          input.type = "radio";
          input.name = "reserveFor";
          body.append(label, input);
        });
      }
      const booking = createBookingPage(page, expectedClass);

      await expect(booking.selectMyself()).rejects.toThrow(
        "Booking page control is unavailable."
      );
      expect(
        await page.locator('input[name="reserveFor"]:checked').count()
      ).toBe(0);
      await page.close();
    }
  );

  it.each([
    ["required-marker label", true],
    ["starless label", false]
  ])(
    "fills an empty injuries field through the exact %s",
    async (_name, marker) => {
      const page = await syntheticPage(
        bookingPageHtml({
          injuries: ["   "],
          injuriesRequiredMarker: marker
        })
      );
      const booking = createBookingPage(page, expectedClass);

      await expect(
        booking.fillInjuriesIfEmpty("None")
      ).resolves.toBeUndefined();

      expect(await page.locator('input[id^="injuries-"]').inputValue()).toBe(
        "None"
      );
      await page.close();
    }
  );

  it("preserves a non-empty injuries answer without returning or projecting it", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass);

    const result = await booking.fillInjuriesIfEmpty("None");

    expect(result).toBeUndefined();
    expect(await page.locator('input[id^="injuries-"]').inputValue()).toBe(
      "Synthetic existing answer"
    );
    expect(JSON.stringify(await booking.read())).not.toContain(
      "Synthetic existing answer"
    );
    await page.close();
  });

  it("selects only the requested package row", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass);

    await expect(booking.selectPackage(1)).resolves.toBeUndefined();

    const packageControls = page.locator('input[name="package"]');
    expect(await packageControls.nth(0).isChecked()).toBe(false);
    expect(await packageControls.nth(1).isChecked()).toBe(true);
    expect(await page.locator('input[name="reserveFor"]').isChecked()).toBe(
      true
    );
    await page.close();
  });

  it("accepts only the exact cancellation policy control", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass);

    await expect(booking.acceptCancellationPolicy()).resolves.toBeUndefined();

    expect(
      await page
        .getByLabel("I agree to the Cancellation Policy", { exact: true })
        .isChecked()
    ).toBe(true);
    expect(await page.getByLabel("Receive studio updates").isChecked()).toBe(
      false
    );
    await page.close();
  });

  it.each([
    ["book", "Book"],
    ["waitlist", "Join the waitlist"]
  ] as const)(
    "submits the exact %s action once",
    async (action, buttonName) => {
      const page = await syntheticPage(bookingPageHtml({ action }));
      const button = page.getByRole("button", {
        name: buttonName,
        exact: true
      });
      await button.evaluate((element) => {
        element.addEventListener("click", () => {
          const clicks = Number(element.getAttribute("data-clicks") ?? "0");
          element.setAttribute("data-clicks", String(clicks + 1));
        });
      });

      await expect(
        createBookingPage(page, expectedClass).submit(action)
      ).resolves.toBeUndefined();

      expect(await button.getAttribute("data-clicks")).toBe("1");
      await page.close();
    }
  );

  it("fails closed instead of clicking a different action", async () => {
    const page = await syntheticPage(bookingPageHtml({ action: "book" }));
    const book = page.getByRole("button", { name: "Book", exact: true });
    await book.evaluate((element) => {
      element.addEventListener("click", () =>
        element.setAttribute("data-clicked", "true")
      );
    });

    await expect(
      createBookingPage(page, expectedClass).submit("waitlist")
    ).rejects.toThrow("Booking page control is unavailable.");
    expect(await book.getAttribute("data-clicked")).toBeNull();
    await page.close();
  });
});

async function revealConfirmation(
  page: Page,
  testId: "confirmation-booked" | "confirmation-waitlisted"
): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  await page.locator(`[data-testid="${testId}"]`).evaluateAll((elements) => {
    for (const element of elements) {
      (element as HTMLElement).hidden = false;
    }
  });
}

describe("BookingPage confirmation boundary", () => {
  it.each([
    ["book", "confirmation-booked", { kind: "BOOKED" }],
    ["waitlist", "confirmation-waitlisted", { kind: "WAITLISTED" }]
  ] as const)(
    "returns the exact singleton %s confirmation",
    async (action, testId, expected) => {
      const page = await syntheticPage(bookingPageHtml({ action }));
      const booking = createBookingPage(page, expectedClass, {
        confirmationTimeoutMs: 200
      });
      await booking.read();
      await booking.submit(action);
      const reveal = revealConfirmation(page, testId);

      await expect(booking.waitForConfirmation(action)).resolves.toEqual(
        expected
      );
      await reveal;
      await page.close();
    }
  );

  it("returns unknown when only the wrong-action confirmation appears", async () => {
    const page = await syntheticPage(bookingPageHtml({ action: "book" }));
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    const reveal = revealConfirmation(page, "confirmation-waitlisted");

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "UNKNOWN"
    });
    await reveal;
    await page.close();
  });

  it("returns unknown for simultaneous booking and waitlist evidence", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    const reveal = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await page
        .locator(
          '[data-testid="confirmation-booked"], [data-testid="confirmation-waitlisted"]'
        )
        .evaluateAll((elements) => {
          for (const element of elements) {
            (element as HTMLElement).hidden = false;
          }
        });
    })();

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "UNKNOWN"
    });
    await reveal;
    await page.close();
  });

  it("returns unknown for duplicate matching confirmation evidence", async () => {
    const page = await syntheticPage(
      bookingPageHtml({ bookedConfirmations: 2 })
    );
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    const reveal = revealConfirmation(page, "confirmation-booked");

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "UNKNOWN"
    });
    await reveal;
    await page.close();
  });

  it("returns unknown when no exact confirmation appears before timeout", async () => {
    const page = await syntheticPage();
    await page.locator("body").evaluate((body) => {
      const nearMatch = document.createElement("div");
      nearMatch.textContent = "You are Booked! Details";
      body.append(nearMatch);
    });
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 30
    });
    await booking.read();
    await booking.submit("book");

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "UNKNOWN"
    });
    await page.close();
  });

  it.each([0, -1])(
    "returns unknown without polling when the confirmation timeout is %i ms",
    async (confirmationTimeoutMs) => {
      const page = await syntheticPage();
      const booking = createBookingPage(page, expectedClass, {
        confirmationTimeoutMs
      });
      await booking.read();
      await booking.submit("book");
      const waitForFunction = vi
        .spyOn(page, "waitForFunction")
        .mockRejectedValue(new Error("expired confirmation poll started"));

      await expect(booking.waitForConfirmation("book")).resolves.toEqual({
        kind: "UNKNOWN"
      });
      expect(waitForFunction).not.toHaveBeenCalled();
      await page.close();
    }
  );

  it("returns unknown when navigation interrupts confirmation polling", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    const navigation = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await page.goto("data:text/html,<p>synthetic navigation</p>");
    })();

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "UNKNOWN"
    });
    await navigation;
    await page.close();
  });

  it("accepts exact confirmation after submission changes the URL", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      confirmationTimeoutMs: 100
    });
    await booking.read();
    await page
      .getByRole("button", { name: "Book", exact: true })
      .evaluate((button) => {
        button.addEventListener("click", () => {
          window.history.pushState({}, "", "#submitted");
          const confirmation = document.querySelector(
            '[data-testid="confirmation-booked"]'
          );
          if (confirmation instanceof HTMLElement) {
            confirmation.hidden = false;
          }
        });
      });

    await booking.submit("book");

    expect(page.url()).toContain("#submitted");
    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "BOOKED"
    });
    await page.close();
  });

  it("hydrates one exact Google link after booked evidence before the shared deadline", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      classId: calendarClassId,
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");

    const hydrate = (async () => {
      await revealConfirmation(page, "confirmation-booked");
      await new Promise((resolve) => setTimeout(resolve, 20));
      await page.locator("body").evaluate((body, href) => {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = "Google";
        body.append(link);
      }, googleCalendarUrl);
    })();

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "BOOKED",
      googleCalendarUrl
    });
    await hydrate;
    await page.close();
  });

  it("returns booked without a Google link at the shared deadline", async () => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      classId: calendarClassId,
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    const reveal = revealConfirmation(page, "confirmation-booked");

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "BOOKED"
    });
    await reveal;
    await page.close();
  });

  it.each([
    ["invalid URL", ["https://invalid.example/calendar"]],
    ["valid duplicate", [googleCalendarUrl, googleCalendarUrl]],
    [
      "wrong class",
      ["https://app.arketa.co/api/calendar/google?classId=OTHER_CLASS"]
    ],
    [
      "mixed valid and wrong-class links",
      [
        googleCalendarUrl,
        "https://app.arketa.co/api/calendar/google?classId=OTHER_CLASS"
      ]
    ]
  ] as const)("does not hydrate a %s Google link", async (_case, hrefs) => {
    const page = await syntheticPage();
    const booking = createBookingPage(page, expectedClass, {
      classId: calendarClassId,
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    await revealConfirmation(page, "confirmation-booked");
    await page.locator("body").evaluate((body, links) => {
      for (const href of links) {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = "Google";
        body.append(link);
      }
    }, hrefs);

    await expect(booking.waitForConfirmation("book")).resolves.toEqual({
      kind: "BOOKED"
    });
    await page.close();
  });

  it("does not attach a Google link to a waitlist confirmation", async () => {
    const page = await syntheticPage(bookingPageHtml({ action: "waitlist" }));
    const booking = createBookingPage(page, expectedClass, {
      classId: calendarClassId,
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("waitlist");
    const reveal = (async () => {
      await revealConfirmation(page, "confirmation-waitlisted");
      await page.locator("body").evaluate((body, href) => {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = "Google";
        body.append(link);
      }, googleCalendarUrl);
    })();

    await expect(booking.waitForConfirmation("waitlist")).resolves.toEqual({
      kind: "WAITLISTED"
    });
    await reveal;
    await page.close();
  });

  it("keeps booked success when navigation interrupts optional Google link hydration", async () => {
    const page = await syntheticPage();
    const realWaitForFunction = page.waitForFunction.bind(page);
    let waitForFunctionCalls = 0;
    let markOptionalHydrationStarted: (() => void) | undefined;
    const optionalHydrationStarted = new Promise<void>((resolve) => {
      markOptionalHydrationStarted = resolve;
    });
    vi.spyOn(page, "waitForFunction").mockImplementation(
      async (pageFunction, argument, options) => {
        waitForFunctionCalls += 1;
        if (waitForFunctionCalls === 2) markOptionalHydrationStarted?.();
        return realWaitForFunction(pageFunction, argument, options);
      }
    );
    const booking = createBookingPage(page, expectedClass, {
      classId: calendarClassId,
      confirmationTimeoutMs: 200
    });
    await booking.read();
    await booking.submit("book");
    await revealConfirmation(page, "confirmation-booked");
    const confirmation = booking.waitForConfirmation("book");
    await optionalHydrationStarted;
    await page.goto("data:text/html,<p>synthetic navigation</p>");

    await expect(confirmation).resolves.toEqual({
      kind: "BOOKED"
    });
    await page.close();
  });
});

const checkoutUrl =
  "https://app.arketa.co/iframe/example/calendar/checkout/FAKE_CHECKOUT_ID";
const directInput: BookingInput = {
  entry_mode: "checkout",
  booking_url: checkoutUrl,
  allowed_packages: ["Synthetic Pack"],
  permitted_actions: ["book", "waitlist"],
  dry_run: true
};
const discoveryCalendarUrl = "https://app.arketa.co/iframe/example/calendar";
const discoveryInput: BookingInput = {
  entry_mode: "calendar",
  calendar_url: discoveryCalendarUrl,
  class_name: expectedClass.name,
  class_date: expectedClass.date,
  class_time: expectedClass.start_time,
  allowed_packages: ["Synthetic Pack"],
  permitted_actions: ["book", "waitlist"],
  dry_run: true
};

type ReadinessWait = (options: {
  state: "visible";
  timeout: number;
}) => Promise<void>;

function lifecycleHarness(
  finalUrl: string | (() => string) = checkoutUrl,
  readinessWait: ReadinessWait = async () => undefined
): {
  launcher: PersistentBrowserLauncher;
  navigations: unknown[];
  callbacks: BookingPage[];
  launches: string[];
  closeCount(): number;
} {
  const navigations: unknown[] = [];
  const callbacks: BookingPage[] = [];
  const launches: string[] = [];
  let closes = 0;
  const page = {
    goto: async (...args: unknown[]) => {
      navigations.push(args);
    },
    url: () => (typeof finalUrl === "string" ? finalUrl : finalUrl()),
    waitForFunction: async (
      _predicate: unknown,
      _argument: unknown,
      options: { timeout: number }
    ) => readinessWait({ state: "visible", timeout: options.timeout }),
    locator: (selector: string) => {
      const readinessLocator = {
        filter: () => readinessLocator,
        first: () => ({ waitFor: readinessWait }),
        count: async () =>
          selector === '[data-testid="login-required"]' ? 1 : 0
      };
      return readinessLocator;
    }
  } as unknown as Page;
  const context: BrowserContextLike = {
    pages: () => [page],
    newPage: async () => page,
    close: async () => {
      closes += 1;
    }
  };
  const launcher: PersistentBrowserLauncher = async (profileDir) => {
    launches.push(profileDir);
    return context;
  };
  return {
    launcher,
    navigations,
    callbacks,
    launches,
    closeCount: () => closes
  };
}

describe("BookingBrowser lifecycle", () => {
  it("uses one context and page from calendar selection through checkout", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const navigations: string[] = [];
    let closes = 0;
    context.on("close", () => {
      closes += 1;
    });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      navigations.push(url);
      if (url === discoveryCalendarUrl) {
        await route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: calendarPageHtml({
            startWeek: "2026-08-30",
            classes: [
              {
                name: expectedClass.name,
                date: expectedClass.date,
                time: expectedClass.start_time,
                href: checkoutUrl
              }
            ]
          })
        });
        return;
      }
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: bookingPageHtml()
      });
    });
    const launcher = vi.fn(async () => context);
    const bookingBrowser = createBookingBrowser(expectedClass, launcher, {
      readinessTimeoutMs: 400
    });

    const output = await bookingBrowser(
      "/tmp/profile",
      discoveryInput,
      async (bookingPage, resolved) => ({
        resolved,
        observation: (await bookingPage.read()).observation,
        pageCount: context.pages().length
      })
    );

    expect(output).toMatchObject({
      resolved: {
        checkoutUrl,
        expectedClass: {
          name: expectedClass.name,
          date: expectedClass.date,
          start_time: expectedClass.start_time
        }
      },
      observation: { status: "observed", action: "book" },
      pageCount: 1
    });
    expect(launcher).toHaveBeenCalledOnce();
    expect(navigations).toEqual([discoveryCalendarUrl, checkoutUrl]);
    expect(closes).toBe(1);
  });

  it("reports calendar non-selection without entering the booking callback", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const navigations: string[] = [];
    await page.route("**/*", async (route) => {
      navigations.push(route.request().url());
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: calendarPageHtml({ startWeek: "2026-08-30" })
      });
    });
    const bookingBrowser = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );
    let callbackCalled = false;

    await expect(
      bookingBrowser("/tmp/profile", discoveryInput, async () => {
        callbackCalled = true;
      })
    ).rejects.toMatchObject({ code: "BOOKING_CHECKOUT_NOT_SELECTED" });
    expect(callbackCalled).toBe(false);
    expect(navigations).toEqual([discoveryCalendarUrl]);
  });

  it("wraps a redirected calendar final URL as a navigation failure", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const redirectedUrl =
      "https://app.arketa.co/iframe/example/redirected-calendar";
    await page.route(discoveryCalendarUrl, async (route) => {
      await route.fulfill({
        status: 302,
        headers: { location: redirectedUrl },
        body: ""
      });
    });
    await page.route(redirectedUrl, async (route) => {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: calendarPageHtml({ startWeek: "2026-08-30" })
      });
    });
    const bookingBrowser = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );

    let error: unknown;
    try {
      await bookingBrowser("/tmp/profile", discoveryInput, async () => {
        throw new Error("booking callback must not run");
      });
    } catch (caught) {
      error = caught;
    }
    expect(String(error)).toContain("Booking browser navigation failed.");
    expect(String(error)).not.toContain(redirectedUrl);
  });

  it("recognizes current live metadata after one class-title wrapper", async () => {
    const page = await syntheticPage(wrappedLiveBookingPageHtml());

    await expect(waitForBookingReady(page, 200)).resolves.toBeUndefined();
    await page.close();
  });

  it("does not accept ambiguous direct and wrapped metadata as ready", async () => {
    const page = await syntheticPage(ambiguousLiveBookingPageHtml());

    await expect(waitForBookingReady(page, 100)).rejects.toThrow();
    await page.close();
  });

  it("waits for the booked enrollment details control to hydrate", async () => {
    const page = await syntheticPage(
      liveBookingPageHtml().replace(
        '<button type="button" onclick="this.dataset.clicked = \'true\'">Book</button>',
        '<section><button type="button">Book Another Spot</button></section>'
      )
    );
    let ready = false;
    const readiness = waitForBookingReady(page, 200).then(() => {
      ready = true;
    });

    await page.waitForTimeout(20);
    expect(ready).toBe(false);
    await page
      .getByRole("button", { name: "Book Another Spot", exact: true })
      .evaluate((button) => {
        const details = document.createElement("button");
        details.type = "button";
        details.textContent = "View Details";
        button.parentElement?.append(details);
      });

    await expect(readiness).resolves.toBeUndefined();
    await page.close();
  });

  it.each([
    [
      "ancestor-hidden checkout controls",
      async (page: Page) => {
        await page.locator("body").evaluate((body) => {
          const authenticated = body.querySelector(
            '[data-testid="authenticated"]'
          );
          const wrapper = document.createElement("div");
          wrapper.style.display = "none";
          for (const child of [...body.children]) {
            if (child !== authenticated) wrapper.append(child);
          }
          body.append(wrapper);
        });
      }
    ],
    [
      "unsupported injuries input",
      async (page: Page) => {
        await page
          .getByLabel("Do you have any injuries? *", { exact: true })
          .evaluate((input) => input.setAttribute("type", "email"));
      }
    ],
    [
      "non-radio package controls",
      async (page: Page) => {
        await page
          .locator('[data-testid="offering"] input')
          .evaluateAll((inputs) =>
            inputs.forEach((input) => input.setAttribute("type", "text"))
          );
      }
    ]
  ] as const)("waits past %s", async (_name, makeIncomplete) => {
    const realPage = await syntheticPage();
    await makeIncomplete(realPage);
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );
    let callbackCalled = false;

    try {
      const running = browserBoundary("/tmp/profile", directInput, async () => {
        callbackCalled = true;
        return "ready";
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(callbackCalled).toBe(false);

      await realPage.setContent(bookingPageHtml());

      await expect(running).resolves.toBe("ready");
    } finally {
      await realPage.close();
    }
  });

  it("bounds marker and control hydration with one timeout", async () => {
    const realPage = await syntheticPage(
      "<!doctype html><html><body></body></html>"
    );
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 200 }
    );
    const startedAt = Date.now();
    setTimeout(() => {
      void realPage.setContent(`<!doctype html><html><body>
        <div data-testid="authenticated">Authenticated</div>
      </body></html>`);
    }, 150);

    try {
      await expect(
        browserBoundary("/tmp/profile", directInput, async () => "unexpected")
      ).rejects.toThrow("Booking browser readiness failed.");
      expect(Date.now() - startedAt).toBeLessThan(280);
    } finally {
      await realPage.close();
    }
  });

  it("waits for class metadata after an existing-enrollment marker", async () => {
    const realPage = await syntheticPage(
      bookingPageHtml({ action: "already_booked" })
    );
    await realPage
      .locator('[data-testid="class"]')
      .evaluate((element) => element.remove());
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );
    let callbackCalled = false;

    try {
      const running = browserBoundary("/tmp/profile", directInput, async () => {
        callbackCalled = true;
        return "ready";
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(callbackCalled).toBe(false);

      await realPage.setContent(bookingPageHtml({ action: "already_booked" }));

      await expect(running).resolves.toBe("ready");
    } finally {
      await realPage.close();
    }
  });

  it("does not treat an unsupported injuries textarea as hydrated", async () => {
    const realPage = await syntheticPage(bookingPageHtml({ injuries: [] }));
    await realPage.locator("body").evaluate((body) => {
      const label = document.createElement("label");
      label.htmlFor = "injuries-textarea";
      label.textContent = "Do you have any injuries? *";
      const textarea = document.createElement("textarea");
      textarea.id = "injuries-textarea";
      body.append(label, textarea);
    });
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );
    let callbackCalled = false;

    try {
      const running = browserBoundary("/tmp/profile", directInput, async () => {
        callbackCalled = true;
        return "ready";
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(callbackCalled).toBe(false);

      await realPage.setContent(bookingPageHtml());

      await expect(running).resolves.toBe("ready");
    } finally {
      await realPage.close();
    }
  });

  it("waits for actionable checkout controls after class hydration", async () => {
    const realPage = await syntheticPage(
      bookingPageHtml({
        myselfCount: 0,
        injuries: [],
        packageControlCounts: [0, 0, 0],
        cancellationCount: 0
      })
    );
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 400 }
    );
    let callbackCalled = false;

    try {
      const running = browserBoundary("/tmp/profile", directInput, async () => {
        callbackCalled = true;
        return "ready";
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(callbackCalled).toBe(false);

      await realPage.setContent(bookingPageHtml());

      await expect(running).resolves.toBe("ready");
    } finally {
      await realPage.close();
    }
  });

  it("leaves fully rendered invalid checkout classification to the workflow", async () => {
    const realPage = await syntheticPage();
    await realPage
      .locator('[data-testid="class-name"]')
      .evaluate((element) => element.after(element.cloneNode(true)));
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => undefined
    };
    const browserBoundary = createBookingBrowser(
      expectedClass,
      async () => context,
      { readinessTimeoutMs: 200 }
    );
    let callbackCalled = false;

    try {
      await expect(
        browserBoundary("/tmp/profile", directInput, async (booking) => {
          callbackCalled = true;
          try {
            await booking.read();
            return "unexpected";
          } catch {
            return "safe-stop";
          }
        })
      ).resolves.toBe("safe-stop");
      expect(callbackCalled).toBe(true);
    } finally {
      await realPage.close();
    }
  });

  it("waits for an authenticated checkout to become completely readable", async () => {
    const realPage = await syntheticPage(`<!doctype html>
      <html><body>
        <div data-testid="authenticated">Authenticated</div>
      </body></html>`);
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    let closes = 0;
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => {
        closes += 1;
      }
    };
    const launcher: PersistentBrowserLauncher = async () => context;
    const browserBoundary = createBookingBrowser(expectedClass, launcher, {
      readinessTimeoutMs: 200
    });
    let callbackCalled = false;

    try {
      const running = browserBoundary(
        "/tmp/profile",
        directInput,
        async (booking) => {
          callbackCalled = true;
          return booking.read();
        }
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(callbackCalled).toBe(false);

      await realPage.setContent(bookingPageHtml());

      await expect(running).resolves.toMatchObject({
        observation: { status: "observed", action: "book" }
      });
      expect(closes).toBe(1);
    } finally {
      await realPage.close();
    }
  });

  it("accepts a visible supported marker after a hidden first DOM match", async () => {
    const realPage = await syntheticPage(`<!doctype html>
      <html><body>
        <div data-testid="authenticated" hidden>Hidden authenticated marker</div>
        <div data-testid="login-required">Visible login marker</div>
      </body></html>`);
    const page = new Proxy(realPage, {
      get(target, property) {
        if (property === "goto") return async () => undefined;
        if (property === "url") return () => checkoutUrl;
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    let closes = 0;
    const context: BrowserContextLike = {
      pages: () => [page],
      newPage: async () => page,
      close: async () => {
        closes += 1;
      }
    };
    const launcher: PersistentBrowserLauncher = async () => context;
    const browserBoundary = createBookingBrowser(expectedClass, launcher, {
      readinessTimeoutMs: 400
    });

    try {
      await expect(
        browserBoundary("/tmp/profile", directInput, async () => "ready")
      ).resolves.toBe("ready");
      expect(closes).toBe(1);
    } finally {
      await realPage.close();
    }
  });

  it("waits for delayed supported checkout hydration before invoking the callback", async () => {
    let releaseReadiness: (() => void) | undefined;
    let readinessStarted = false;
    let callbackCalled = false;
    const harness = lifecycleHarness(
      checkoutUrl,
      () =>
        new Promise<void>((resolve) => {
          readinessStarted = true;
          releaseReadiness = resolve;
        })
    );
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    const running = browserBoundary("/tmp/profile", directInput, async () => {
      callbackCalled = true;
      return "hydrated";
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(readinessStarted).toBe(true);
    expect(callbackCalled).toBe(false);
    releaseReadiness?.();
    await expect(running).resolves.toBe("hydrated");
    expect(harness.closeCount()).toBe(1);
  });

  it("bounds hydration timeout, emits a fixed diagnostic, and closes", async () => {
    const privateFailure = "synthetic-private-hydration-value";
    const harness = lifecycleHarness(
      checkoutUrl,
      ({ timeout }) =>
        new Promise<void>((_resolve, reject) => {
          setTimeout(() => reject(new Error(privateFailure)), timeout);
        })
    );
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher,
      { readinessTimeoutMs: 10 }
    );

    let error: unknown;
    try {
      await browserBoundary("/tmp/profile", directInput, async (page) => {
        harness.callbacks.push(page);
      });
    } catch (caught) {
      error = caught;
    }

    expect(String(error)).toContain("Booking browser readiness failed.");
    expect(String(error)).not.toContain(privateFailure);
    expect((error as Error).cause).toEqual(
      expect.objectContaining({ message: privateFailure })
    );
    expect(harness.callbacks).toEqual([]);
    expect(harness.closeCount()).toBe(1);
  });

  it("navigates to the validated checkout, returns callback output, and closes", async () => {
    const harness = lifecycleHarness();
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    const result = await browserBoundary(
      "/tmp/Pilates Profile",
      directInput,
      async (page, resolved) => {
        harness.callbacks.push(page);
        return { value: "callback-result", resolved };
      }
    );

    expect(result).toEqual({
      value: "callback-result",
      resolved: { checkoutUrl }
    });
    expect(harness.launches).toEqual(["/tmp/Pilates Profile"]);
    expect(harness.navigations).toEqual([
      [checkoutUrl, { waitUntil: "domcontentloaded" }]
    ]);
    expect(harness.callbacks).toHaveLength(1);
    expect(harness.closeCount()).toBe(1);
  });

  it("closes when the callback throws while preserving the callback failure", async () => {
    const harness = lifecycleHarness();
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    await expect(
      browserBoundary("/tmp/profile", directInput, async () => {
        throw new Error("trusted callback failure");
      })
    ).rejects.toThrow("trusted callback failure");
    expect(harness.closeCount()).toBe(1);
  });

  it("closes and rejects a redirected final URL without projecting it", async () => {
    const unsafe = "https://evil.example/private-identifier";
    const harness = lifecycleHarness(unsafe);
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    let error: unknown;
    try {
      await browserBoundary("/tmp/profile", directInput, async () => undefined);
    } catch (caught) {
      error = caught;
    }

    expect(String(error)).toContain("Booking browser navigation failed.");
    expect(String(error)).not.toContain(unsafe);
    expect((error as Error).cause).toEqual(
      expect.objectContaining({ message: "redirected" })
    );
    expect(harness.closeCount()).toBe(1);
  });

  it("accepts the same checkout served without the iframe path segment", async () => {
    const harness = lifecycleHarness(
      "https://app.arketa.co/example/calendar/checkout/FAKE_CHECKOUT_ID"
    );
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    const result = await browserBoundary(
      "/tmp/profile",
      directInput,
      async (_page, resolved) => resolved
    );

    expect(result).toEqual({ checkoutUrl });
    expect(harness.closeCount()).toBe(1);
  });

  it.each([
    "https://app.arketa.co/example/calendar/checkout/OTHER_CHECKOUT_ID",
    "https://app.arketa.co/other/calendar/checkout/FAKE_CHECKOUT_ID",
    "https://app.arketa.co/iframe/example/calendar/checkout/OTHER_CHECKOUT_ID"
  ])(
    "rejects a checkout landing on another class or studio: %s",
    async (landed) => {
      const harness = lifecycleHarness(landed);
      const browserBoundary = createBookingBrowser(
        expectedClass,
        harness.launcher
      );

      await expect(
        browserBoundary("/tmp/profile", directInput, async () => undefined)
      ).rejects.toThrow("Booking browser navigation failed.");
      expect(harness.closeCount()).toBe(1);
    }
  );

  it("rejects an invalid checkout before opening a profile", async () => {
    const harness = lifecycleHarness();
    const browserBoundary = createBookingBrowser(
      expectedClass,
      harness.launcher
    );

    await expect(
      browserBoundary(
        "/tmp/profile",
        {
          ...directInput,
          booking_url: "https://evil.example/private-identifier"
        },
        async () => undefined
      )
    ).rejects.toThrow("Invalid Arketa checkout URL.");
    expect(harness.launches).toEqual([]);
  });
});
