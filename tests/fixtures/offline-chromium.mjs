import { chromium } from "playwright";

// Playwright does not run route handlers for the request that follows a
// mocked redirect, so such a request would otherwise reach the real host.
// Failing every host lookup keeps test browsers off the network; requests
// fulfilled by a route handler never need one.
const OFFLINE_ARGS = ["--host-resolver-rules=MAP * ~NOTFOUND"];

export function launchOfflineChromium() {
  return chromium.launch({ headless: true, args: OFFLINE_ARGS });
}
