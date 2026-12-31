import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createCalendarPage } from "../src/calendar-page.js";
import type { DiscoveryBookingInput } from "../src/contracts.js";
import {
  calendarPageHtml,
  type CalendarFixtureOptions
} from "./fixtures/calendar.js";
import { launchOfflineChromium } from "./fixtures/offline-chromium.mjs";

const calendarUrl = new URL(
  "https://app.arketa.co/iframe/synthetic-studio/calendar"
);
const checkoutUrl =
  "https://app.arketa.co/iframe/synthetic-studio/calendar/checkout/SYNTHETIC_CLASS";

const request: DiscoveryBookingInput = {
  entry_mode: "calendar",
  calendar_url: calendarUrl.href,
  class_name: "Reformer – Début ✨",
  class_date: "2026-09-09",
  class_time: "09:30",
  allowed_packages: ["Synthetic Pack"],
  permitted_actions: ["book", "waitlist"],
  dry_run: true
};

let browser: Browser;

beforeAll(async () => {
  browser = await launchOfflineChromium();
});

afterAll(async () => {
  await browser.close();
});

async function syntheticPage(options: CalendarFixtureOptions): Promise<Page> {
  const page = await browser.newPage();
  await page.route("**/*", async (route) => {
    await route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: calendarPageHtml(options)
    });
  });
  await page.goto(calendarUrl.href);
  return page;
}

function testCalendar(page: Page) {
  return createCalendarPage(page, calendarUrl, {
    now: new Date("2026-09-08T12:00:00.000Z")
  });
}

async function counters(page: Page) {
  return page.locator("body").evaluate((body) => ({
    navigation: Number(body.dataset.calendarNavigationClicks),
    checkout: Number(body.dataset.calendarCheckoutClicks)
  }));
}

const brokenNextWeekFixtures: readonly (readonly [
  string,
  CalendarFixtureOptions
])[] = [
  ["missing", { nextControl: "missing" }],
  ["duplicate", { nextControl: "duplicate" }],
  ["disabled", { nextControl: "disabled" }],
  ["a natively disabled button", { nextControl: "native-disabled" }],
  ["unchanged", { navigation: "unchanged" }],
  ["partially hydrated", { incompleteWeeks: [1] }]
];

describe("CalendarPage read-only discovery boundary", () => {
  it("rejects a request for a different calendar identity", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(
      testCalendar(page).select({
        ...request,
        calendar_url:
          "https://app.arketa.co/iframe/another-synthetic-studio/calendar"
      })
    ).rejects.toThrow("Calendar page could not be read.");
    await page.close();
  });

  it("selects one exact current-week class without activating its checkout link", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });
    await expect(testCalendar(page).select(request)).resolves.toEqual({
      status: "selected",
      target: {
        checkoutUrl,
        className: "Reformer – Début ✨",
        classDate: "2026-09-09",
        classTime: "09:30"
      }
    });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("selects a visible class card whose validated checkout anchor is hidden", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS",
          hiddenLink: true
        }
      ]
    });

    await expect(testCalendar(page).select(request)).resolves.toMatchObject({
      status: "selected"
    });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("ignores a hidden spinner when determining whether the calendar settled", async () => {
    const page = await syntheticPage({
      hiddenSpinner: true,
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(testCalendar(page).select(request)).resolves.toMatchObject({
      status: "selected"
    });
    await page.close();
  });

  it("observes a spinner becoming hidden through an attribute mutation", async () => {
    const page = await syntheticPage({
      spinnerVisibleAfterMs: 400,
      spinnerHiddenAfterMs: 800,
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    const startedAt = performance.now();
    await expect(testCalendar(page).select(request)).resolves.toMatchObject({
      status: "selected"
    });
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(1_450);
    await page.close();
  });

  it("rejects a malformed displayed week range", async () => {
    const page = await syntheticPage({ malformedRange: true });

    await expect(testCalendar(page).select(request)).rejects.toThrow(
      "Calendar page could not be read."
    );
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("matches canonical class names while preserving the original case, punctuation, and Unicode", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "  ⭐  Reformer   – Début ✨  ⭐ ",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(testCalendar(page).select(request)).resolves.toEqual({
      status: "selected",
      target: {
        checkoutUrl,
        className: "  ⭐  Reformer   – Début ✨  ⭐ ",
        classDate: "2026-09-09",
        classTime: "09:30"
      }
    });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("rejects unsafe control text in an otherwise matching class name", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨\n",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(testCalendar(page).select(request)).rejects.toThrow(
      "Calendar page could not be read."
    );
    await page.close();
  });

  it.each([
    ["noon", "12:00 PM", "12:00"],
    ["midnight", "12:00 AM", "00:00"],
    ["24-hour time", "18:45", "18:45"]
  ])(
    "matches rendered %s only against canonical %s",
    async (_label, renderedTime, canonicalTime) => {
      const page = await syntheticPage({
        classes: [
          {
            name: "Reformer – Début ✨",
            date: "2026-09-09",
            time: renderedTime,
            href: "calendar/checkout/SYNTHETIC_CLASS"
          }
        ]
      });

      await expect(
        testCalendar(page).select({
          ...request,
          class_time: canonicalTime
        })
      ).resolves.toEqual({
        status: "selected",
        target: {
          checkoutUrl,
          className: "Reformer – Début ✨",
          classDate: "2026-09-09",
          classTime: canonicalTime
        }
      });
      expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
      await page.close();
    }
  );

  it("fails closed when the calendar route redirects before inspection", async () => {
    const redirectedUrl =
      "https://app.arketa.co/iframe/synthetic-studio/redirected-calendar";
    const page = await browser.newPage();
    await page.route("**/*", async (route) => {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: calendarPageHtml({
          classes: [
            {
              name: "Reformer – Début ✨",
              date: "2026-09-09",
              time: "9:30 AM",
              href: "calendar/checkout/SYNTHETIC_CLASS"
            }
          ]
        })
      });
    });
    await page.goto(calendarUrl.href);
    await page.goto(redirectedUrl);

    expect(page.url()).toBe(redirectedUrl);
    await expect(testCalendar(page).select(request)).rejects.toThrow(
      "Calendar page could not be read."
    );
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("fails closed when the calendar route changes during hydration", async () => {
    const page = await syntheticPage({
      hydrateAfterMs: 40,
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });
    await page.evaluate(() => {
      setTimeout(() => {
        window.history.pushState({}, "", "/iframe/synthetic-studio/other");
      }, 10);
    });

    await expect(testCalendar(page).select(request)).rejects.toThrow(
      "Calendar page could not be read."
    );
    await page.close();
  });

  it("selects the only valid checkout link when a class has another direct link", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS",
          extraHrefs: ["/iframe/synthetic-studio/instructors/SYNTHETIC"]
        }
      ]
    });

    await expect(testCalendar(page).select(request)).resolves.toMatchObject({
      status: "selected"
    });
    await page.close();
  });

  it("ignores visible non-day regions outside the calendar week", async () => {
    const page = await syntheticPage({
      extraRegion: true,
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });
    page.setDefaultTimeout(250);

    await expect(testCalendar(page).select(request)).resolves.toMatchObject({
      status: "selected"
    });
    await page.close();
  });

  it.each([
    {
      label: "same name at a different time",
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "10:30 AM",
          href: "calendar/checkout/OTHER_TIME"
        }
      ]
    },
    {
      label: "different name at the same time",
      classes: [
        {
          name: "Mat Flow",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/OTHER_NAME"
        }
      ]
    },
    {
      label: "same class outside the requested date region",
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-10",
          time: "9:30 AM",
          href: "calendar/checkout/OTHER_DATE"
        }
      ]
    }
  ])("returns evidence-free non-selection for $label", async ({ classes }) => {
    const page = await syntheticPage({ classes });

    await expect(testCalendar(page).select(request)).resolves.toEqual({
      status: "not_selected"
    });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it("does not select multiple exact class matches", async () => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/FIRST"
        },
        {
          name: "Reformer – Début ✨",
          date: "2026-09-09",
          time: "9:30 AM",
          href: "calendar/checkout/SECOND"
        }
      ]
    });

    await expect(testCalendar(page).select(request)).resolves.toEqual({
      status: "not_selected"
    });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });

  it.each([
    { label: "missing", href: undefined, linkCount: undefined },
    {
      label: "duplicate",
      href: "calendar/checkout/SYNTHETIC_CLASS",
      linkCount: 2
    },
    {
      label: "unsafe",
      href: "calendar/checkout/SYNTHETIC_CLASS?mode=book",
      linkCount: undefined
    }
  ])(
    "rejects a $label checkout link without exposing it",
    async ({ href, linkCount }) => {
      const page = await syntheticPage({
        classes: [
          {
            name: "Reformer – Début ✨",
            date: "2026-09-09",
            time: "9:30 AM",
            ...(href === undefined ? {} : { href }),
            ...(linkCount === undefined ? {} : { linkCount })
          }
        ]
      });

      await expect(testCalendar(page).select(request)).resolves.toEqual({
        status: "not_selected"
      });
      expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
      await page.close();
    }
  );
});

describe("CalendarPage bounded weekly navigation", () => {
  it("waits for day regions to hydrate after using a legacy div arrow", async () => {
    const page = await syntheticPage({
      nextControl: "legacy",
      navigationRegionDelayMs: 40,
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2026-09-16",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(
      testCalendar(page).select({
        ...request,
        class_date: "2026-09-16"
      })
    ).resolves.toMatchObject({ status: "selected" });
    await page.close();
  });

  it.each([
    [1, "2026-09-16", "September 13 — September 19"],
    [4, "2026-10-07", "October 4 — October 10"],
    [12, "2026-12-02", "November 29 — December 5"]
  ])(
    "uses the next button to move forward exactly %i week(s) to select an in-horizon class",
    async (offset, date, expectedWeekRange) => {
      const page = await syntheticPage({
        classes: [
          {
            name: "Reformer – Début ✨",
            date,
            time: "9:30 AM",
            href: "calendar/checkout/SYNTHETIC_CLASS"
          }
        ]
      });

      await expect(
        testCalendar(page).select({
          ...request,
          class_date: date
        })
      ).resolves.toEqual({
        status: "selected",
        target: {
          checkoutUrl,
          className: "Reformer – Début ✨",
          classDate: date,
          classTime: "09:30"
        }
      });
      expect(await counters(page)).toEqual({ navigation: offset, checkout: 0 });
      expect(
        await page
          .locator("div.week-range__meta")
          .filter({ hasText: expectedWeekRange })
          .count()
      ).toBe(1);
      await page.close();
    }
  );

  it("navigates across a year boundary using displayed calendar weeks", async () => {
    const page = await syntheticPage({
      startWeek: "2026-12-27",
      classes: [
        {
          name: "Reformer – Début ✨",
          date: "2027-01-06",
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(
      createCalendarPage(page, calendarUrl, {
        now: new Date("2026-12-30T12:00:00.000Z")
      }).select({ ...request, class_date: "2027-01-06" })
    ).resolves.toMatchObject({ status: "selected" });
    expect(await counters(page)).toEqual({ navigation: 1, checkout: 0 });
    expect(
      await page
        .locator("div.week-range__meta")
        .filter({ hasText: "January 3 — January 9" })
        .count()
    ).toBe(1);
    await page.close();
  });

  it.each([
    ["an earlier date", "2026-09-02"],
    ["a date beyond the twelfth following week", "2026-12-09"]
  ])("does not traverse for %s", async (_label, classDate) => {
    const page = await syntheticPage({
      classes: [
        {
          name: "Reformer – Début ✨",
          date: classDate,
          time: "9:30 AM",
          href: "calendar/checkout/SYNTHETIC_CLASS"
        }
      ]
    });

    await expect(
      testCalendar(page).select({
        ...request,
        class_date: classDate
      })
    ).resolves.toEqual({ status: "not_selected" });
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    expect(
      await page
        .locator("div.week-range__meta")
        .filter({ hasText: "September 6 — September 12" })
        .count()
    ).toBe(1);
    await page.close();
  });

  it.each(brokenNextWeekFixtures)(
    "fails closed when the next calendar week is %s",
    async (_label, options) => {
      const page = await syntheticPage({
        ...options,
        classes: [
          {
            name: "Reformer – Début ✨",
            date: "2026-09-16",
            time: "9:30 AM",
            href: "calendar/checkout/SYNTHETIC_CLASS"
          }
        ]
      });
      page.setDefaultTimeout(250);

      await expect(
        testCalendar(page).select({
          ...request,
          class_date: "2026-09-16"
        })
      ).rejects.toThrow("Calendar page could not be read.");
      expect((await counters(page)).checkout).toBe(0);
      if (
        options.navigation === "unchanged" ||
        options.incompleteWeeks !== undefined
      ) {
        expect((await counters(page)).navigation).toBe(1);
      } else {
        expect((await counters(page)).navigation).toBe(0);
      }
      await page.close();
    }
  );

  it("fails closed when the initial calendar never becomes ready", async () => {
    const page = await syntheticPage({ hydrateAfterMs: 500 });
    page.setDefaultTimeout(100);

    await expect(testCalendar(page).select(request)).rejects.toThrow(
      "Calendar page could not be read."
    );
    expect(await counters(page)).toEqual({ navigation: 0, checkout: 0 });
    await page.close();
  });
});
