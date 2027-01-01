# Contributing

Contributions are considered case by case. This project provides no response, support, or acceptance guarantee.

Respectful, privacy-conscious participation is required. Public issues and pull requests must not include booking URLs, checkout URLs, class details, package names or details, logs containing private values, request or policy contents, cookies, tokens, authenticated captures, browser profiles, injury information, real customer data, or unsafe diagnostics. Use synthetic descriptions that demonstrate the behavior without private evidence.

For security vulnerabilities, use the private reporting route in [SECURITY.md](SECURITY.md). Do not create a public issue or pull request for a vulnerability report.

## Dependency updates

Dependabot pull requests merge on their own once the required checks pass, but only when every package in them is a minor or patch npm update and is one of:

- a direct development dependency;
- `ajv` or `ajv-formats`;
- an indirect dependency other than `playwright-core`.

Everything else waits for the maintainer, including `playwright`, `nodemailer`, GitHub Actions, and major versions. So does any pull request with a commit besides Dependabot's own, including one added by "Update branch"; comment `@dependabot rebase` to bring an eligible pull request up to date instead. CI uses offline fixtures, so it cannot show that a Playwright or `nodemailer` update works with the live booking site or a real mail server. After a Playwright update, run `npx playwright install chromium` again.

Before a new package reaches the runtime, decide whether its updates may merge automatically. Then update the reviewed package list in `tests/github-automation.test.ts`. If its updates should wait, also add it to the `alwaysReviewed` list in `.github/workflows/dependabot-auto-merge.yml`. A direct runtime dependency waits unless it is in that file's `approvedRuntime` list.

To stop automatic merging, disable the "Dependabot auto-merge" workflow and turn off auto-merge on any open pull request. Turning it off on one pull request lasts only until that pull request next changes.
