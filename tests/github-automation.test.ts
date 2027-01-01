import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { parse } from "yaml";
import { expect, test } from "vitest";

// Actions are identified by name only. Dependabot changes their commit SHAs
// and version comments routinely, so those are checked for shape, not value.
const CHECKOUT_ACTION = "actions/checkout";
const SETUP_NODE_ACTION = "actions/setup-node";
const DEPENDENCY_REVIEW_ACTION = "actions/dependency-review-action";
const CODEQL_INIT_ACTION = "github/codeql-action/init";
const CODEQL_ANALYZE_ACTION = "github/codeql-action/analyze";
const CODECOV_ACTION = "codecov/codecov-action";
const FETCH_METADATA_ACTION = "dependabot/fetch-metadata";
const SAMPLE_PINNED_ACTION = `${CHECKOUT_ACTION}@0123456789abcdef0123456789abcdef01234567`;
const OTHER_SAMPLE_PIN = "89abcdef0123456789abcdef0123456789abcdef";
const READ_ONLY_PERMISSIONS = { contents: "read" };
const CI_PERMISSIONS = { contents: "read", "id-token": "write" };
const CODEQL_PERMISSIONS = {
  contents: "read",
  packages: "read",
  "security-events": "write"
};
const AUTO_MERGE_PERMISSIONS = {
  contents: "write",
  "pull-requests": "write"
};
// Every package that reaches the runtime. Before adding one, decide whether its
// updates may merge automatically; see CONTRIBUTING.md.
const REVIEWED_RUNTIME_PACKAGES = [
  "ajv",
  "ajv-formats",
  "fast-deep-equal",
  "fast-uri",
  "json-schema-traverse",
  "nodemailer",
  "playwright",
  "playwright-core",
  "require-from-string"
];
const WORKFLOW_PERMISSION_PROFILES: Record<string, Record<string, string>> = {
  "ci.yml": CI_PERMISSIONS,
  "codeql.yml": CODEQL_PERMISSIONS,
  "dependabot-auto-merge.yml": AUTO_MERGE_PERMISSIONS,
  "dependency-review.yml": READ_ONLY_PERMISSIONS
};
const ACTION_REFERENCE =
  /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*@[0-9a-f]{40}$/u;
const VERSION_COMMENT = /^#\s+v\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?$/u;

type Job = {
  if?: unknown;
  name?: unknown;
  needs?: unknown;
  permissions?: unknown;
  steps?: {
    env?: unknown;
    id?: unknown;
    if?: unknown;
    name?: unknown;
    run?: unknown;
    shell?: unknown;
    uses?: unknown;
    with?: unknown;
  }[];
  strategy?: unknown;
};

type Workflow = {
  concurrency?: unknown;
  jobs?: Record<string, Job>;
  on?: unknown;
  permissions?: unknown;
};

type WorkflowSource = {
  path: string;
  source: string;
};

type ActionOccurrence = {
  line: number;
  reference: string;
  versionComment: string | undefined;
};

type PermissionOccurrence = {
  path: string[];
  value: unknown;
};

type DependabotUpdate = {
  cooldown?: unknown;
  directory?: unknown;
  groups?: unknown;
  "open-pull-requests-limit"?: unknown;
  "package-ecosystem"?: unknown;
  registries?: unknown;
  schedule?: { interval?: unknown };
};

type DependabotConfig = {
  registries?: unknown;
  updates?: DependabotUpdate[];
  version?: unknown;
};

const workflowDirectory = new URL("../.github/workflows/", import.meta.url);
const ciFile = new URL("../.github/workflows/ci.yml", import.meta.url);
const dependabotFile = new URL("../.github/dependabot.yml", import.meta.url);
const dependencyReviewFile = new URL(
  "../.github/workflows/dependency-review.yml",
  import.meta.url
);
const autoMergeFile = new URL(
  "../.github/workflows/dependabot-auto-merge.yml",
  import.meta.url
);
const codeqlFile = new URL("../.github/workflows/codeql.yml", import.meta.url);

function workflowFileNames(entries: readonly string[]): string[] {
  return [
    ...new Set(
      entries.filter(
        (entry) => entry.endsWith(".yml") || entry.endsWith(".yaml")
      )
    )
  ].sort();
}

async function readWorkflowSources(): Promise<WorkflowSource[]> {
  return workflowSourcesFromEntries(await readdir(workflowDirectory), (path) =>
    readFile(new URL(path, workflowDirectory), "utf8")
  );
}

async function workflowSourcesFromEntries(
  entries: readonly string[],
  readSource: (path: string) => Promise<string>
): Promise<WorkflowSource[]> {
  const files = workflowFileNames(entries);

  return Promise.all(
    files.map(async (path) => ({
      path,
      source: await readSource(path)
    }))
  );
}

function actionReferences(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(actionReferences);
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }

  return Object.entries(value).flatMap(([key, nestedValue]) =>
    key === "uses" && typeof nestedValue === "string"
      ? [nestedValue]
      : actionReferences(nestedValue)
  );
}

function actionOccurrences(source: string): ActionOccurrence[] {
  return source.split("\n").flatMap((line, index) => {
    const match = line.match(
      /^\s*(?:-\s+)?uses:\s*(?:"([^"\s#]+)"|'([^'\s#]+)'|([^"'\s#]+))(?:\s+(#.*))?\s*$/u
    );
    const reference = match?.[1] ?? match?.[2] ?? match?.[3];

    return reference === undefined
      ? []
      : [
          {
            line: index + 1,
            reference,
            versionComment: match?.[4]
          }
        ];
  });
}

function actionName(reference: string): string {
  const separator = reference.lastIndexOf("@");

  return separator === -1 ? reference : reference.slice(0, separator);
}

function actionNames(value: unknown): string[] {
  return actionReferences(value).map(actionName);
}

function pinnedActions(source: string): { action: string; line: number }[] {
  return actionOccurrences(source).map(({ line, reference }) => ({
    line,
    action: actionName(reference)
  }));
}

function stepUsing(
  steps: NonNullable<Job["steps"]>,
  action: string
): NonNullable<Job["steps"]>[number] | undefined {
  return steps.find(
    ({ uses }) => typeof uses === "string" && actionName(uses) === action
  );
}

function assertSharedPin(source: string, actions: readonly string[]): void {
  const pins = actionOccurrences(source)
    .filter(({ reference }) => actions.includes(actionName(reference)))
    .map(({ reference, versionComment }) => ({
      sha: reference.slice(actionName(reference).length + 1),
      versionComment
    }));

  expect(pins).toHaveLength(actions.length);
  expect(new Set(pins.map(({ sha }) => sha)).size).toBe(1);
  expect(new Set(pins.map(({ versionComment }) => versionComment)).size).toBe(
    1
  );
}

function caretMajor(range: unknown): number | undefined {
  const match =
    typeof range === "string" ? range.match(/^\^(\d+)\.\d+\.\d+$/u) : null;

  return match?.[1] === undefined ? undefined : Number(match[1]);
}

function assertSameCaretMajor(first: unknown, second: unknown): void {
  expect(caretMajor(first)).toBeTypeOf("number");
  expect(caretMajor(second)).toBe(caretMajor(first));
}

function permissionOccurrences(
  value: unknown,
  path: string[] = []
): PermissionOccurrence[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      permissionOccurrences(item, [...path, String(index)])
    );
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }

  return Object.entries(value).flatMap(([key, nestedValue]) =>
    key === "permissions"
      ? [{ path: [...path, key], value: nestedValue }]
      : permissionOccurrences(nestedValue, [...path, key])
  );
}

function assertImmutableActionReferences(
  workflow: Workflow,
  source: string
): void {
  const declaredReferences = actionReferences(workflow).toSorted();
  const sourceReferences = actionOccurrences(source);

  expect(sourceReferences.map(({ reference }) => reference).toSorted()).toEqual(
    declaredReferences
  );
  for (const occurrence of sourceReferences) {
    expect(occurrence.reference).toMatch(ACTION_REFERENCE);
    expect(occurrence.versionComment).toMatch(VERSION_COMMENT);
  }
}

function assertExactWorkflowPermissions(
  workflow: Workflow,
  expected: Record<string, string>
): void {
  expect(permissionOccurrences(workflow)).toEqual([
    { path: ["permissions"], value: expected }
  ]);
}

function assertImmutableWorkflowSources(
  workflows: WorkflowSource[],
  permissionProfiles = WORKFLOW_PERMISSION_PROFILES
): void {
  expect(workflows.map(({ path }) => path)).toEqual(
    Object.keys(permissionProfiles).toSorted()
  );

  for (const { path, source } of workflows) {
    expect(path.endsWith(".yml") || path.endsWith(".yaml")).toBe(true);
    const expectedPermissions = permissionProfiles[path];
    expect(expectedPermissions).toBeDefined();
    if (expectedPermissions === undefined) {
      continue;
    }

    const workflow = parse(source) as Workflow;
    assertImmutableActionReferences(workflow, source);
    assertExactWorkflowPermissions(workflow, expectedPermissions);
  }
}

function eventNames(trigger: unknown): string[] {
  if (typeof trigger === "string") {
    return [trigger];
  }
  if (Array.isArray(trigger)) {
    return trigger.filter(
      (value): value is string => typeof value === "string"
    );
  }
  if (typeof trigger === "object" && trigger !== null) {
    return Object.keys(trigger);
  }
  return [];
}

function assertGroupedNonMajorUpdates(
  update: DependabotUpdate,
  excludedPackages: readonly string[]
): void {
  expect(update.groups).toBeTypeOf("object");
  expect(update.groups).not.toBeNull();
  expect(Object.values(update.groups as Record<string, unknown>)).toEqual([
    {
      patterns: ["*"],
      ...(excludedPackages.length > 0 && {
        "exclude-patterns": excludedPackages
      }),
      "update-types": ["minor", "patch"]
    }
  ]);
}

test("pins every external workflow action to an immutable SHA with a version comment", async () => {
  const workflows = await readWorkflowSources();

  expect(workflows).not.toHaveLength(0);
  expect(workflows.map(({ path }) => path)).toEqual(
    workflows.map(({ path }) => path).toSorted()
  );
  assertImmutableWorkflowSources(workflows);
});

test("includes sorted, deduplicated .yml and .yaml workflow paths", () => {
  expect(
    workflowFileNames([
      "dependency-review.yml",
      "unsafe.yaml",
      "ci.yml",
      "unsafe.yaml",
      "README.md"
    ])
  ).toEqual(["ci.yml", "dependency-review.yml", "unsafe.yaml"]);
});

test("discovers a safe in-memory .yaml workflow without creating a fixture file", async () => {
  const workflows = await workflowSourcesFromEntries(
    ["ignored.txt", "safe.yaml", "safe.yaml"],
    async (path) => {
      expect(path).toBe("safe.yaml");
      return `permissions:
  contents: read
jobs:
  validate:
    steps:
      - uses: ${SAMPLE_PINNED_ACTION} # v7
`;
    }
  );

  expect(() =>
    assertImmutableWorkflowSources(workflows, {
      "safe.yaml": READ_ONLY_PERMISSIONS
    })
  ).not.toThrow();
});

test("discovers and rejects an unsafe in-memory .yaml workflow without creating a fixture file", async () => {
  const workflows = await workflowSourcesFromEntries(
    ["unsafe.yaml"],
    async () =>
      "jobs:\n  validate:\n    steps:\n      - uses: actions/checkout@v7 # v7\n"
  );

  expect(() =>
    assertImmutableWorkflowSources(workflows, {
      "unsafe.yaml": READ_ONLY_PERMISSIONS
    })
  ).toThrow();
});

test("rejects a job permission override in a discovered workflow", async () => {
  const workflows = await workflowSourcesFromEntries(
    ["unsafe.yml"],
    async () => `permissions:
  contents: read
jobs:
  validate:
    permissions:
      contents: write
`
  );

  expect(() =>
    assertImmutableWorkflowSources(workflows, {
      "unsafe.yml": READ_ONLY_PERMISSIONS
    })
  ).toThrow();
});

test("rejects a duplicate action occurrence missing its adjacent version comment", () => {
  const source = `jobs:
  validate:
    steps:
      - uses: ${SAMPLE_PINNED_ACTION} # v7
      - uses: ${SAMPLE_PINNED_ACTION}
`;

  expect(() =>
    assertImmutableActionReferences(parse(source) as Workflow, source)
  ).toThrow();
});

test("rejects a non-version action comment", () => {
  const source = `jobs:
  validate:
    steps:
      - uses: ${SAMPLE_PINNED_ACTION} # velocity
`;

  expect(() =>
    assertImmutableActionReferences(parse(source) as Workflow, source)
  ).toThrow();
});

test("identifies an action by name whatever its pin", () => {
  const source = `jobs:
  validate:
    steps:
      - uses: ${SAMPLE_PINNED_ACTION} # v7
      - uses: ${CHECKOUT_ACTION}@${OTHER_SAMPLE_PIN} # v7.2.1
`;

  expect(pinnedActions(source)).toEqual([
    { line: 4, action: CHECKOUT_ACTION },
    { line: 5, action: CHECKOUT_ACTION }
  ]);
  expect(actionNames(parse(source))).toEqual([
    CHECKOUT_ACTION,
    CHECKOUT_ACTION
  ]);
});

test.each([
  ["different commits", OTHER_SAMPLE_PIN, "# v4.1.0"],
  [
    "different version comments",
    "0123456789abcdef0123456789abcdef01234567",
    "# v4.2.0"
  ]
])("rejects paired actions pinned to %s", (_description, sha, comment) => {
  const pair = [CODEQL_INIT_ACTION, CODEQL_ANALYZE_ACTION];
  const source = `jobs:
  codeql:
    steps:
      - uses: ${CODEQL_INIT_ACTION}@0123456789abcdef0123456789abcdef01234567 # v4.1.0
      - uses: ${CODEQL_ANALYZE_ACTION}@${sha} ${comment}
`;

  expect(() => assertSharedPin(source, pair)).toThrow();
  expect(() =>
    assertSharedPin(
      source.replace(
        `${sha} ${comment}`,
        "0123456789abcdef0123456789abcdef01234567 # v4.1.0"
      ),
      pair
    )
  ).not.toThrow();
});

test("accepts coverage and test runner ranges on one major only", () => {
  expect(() => assertSameCaretMajor("^5.1.2", "^5.0.0")).not.toThrow();
  expect(() => assertSameCaretMajor("^5.9.0", "^5.10.3")).not.toThrow();
  expect(() => assertSameCaretMajor("^6.0.0", "^5.4.0")).toThrow();
  expect(() => assertSameCaretMajor("5.1.2", "5.1.2")).toThrow();
  expect(() => assertSameCaretMajor(undefined, undefined)).toThrow();
});

test.each([
  ["write-all", "write-all"],
  ["read-all", "read-all"]
])(
  "rejects ambiguous workflow-level permissions: %s",
  (_description, value) => {
    const workflow: Workflow = { jobs: {}, permissions: value };

    expect(() =>
      assertExactWorkflowPermissions(workflow, READ_ONLY_PERMISSIONS)
    ).toThrow();
  }
);

test("rejects a job-level contents: write permission override", () => {
  const workflow: Workflow = {
    permissions: READ_ONLY_PERMISSIONS,
    jobs: { validate: { permissions: { contents: "write" } } }
  };

  expect(() =>
    assertExactWorkflowPermissions(workflow, READ_ONLY_PERMISSIONS)
  ).toThrow();
});

test("limits CI permissions to source reads and Codecov OIDC", async () => {
  const source = await readFile(ciFile, "utf8");
  const ci = parse(source) as Workflow;

  assertExactWorkflowPermissions(ci, CI_PERMISSIONS);
  expect(actionNames(ci)).toEqual([
    CHECKOUT_ACTION,
    SETUP_NODE_ACTION,
    CODECOV_ACTION
  ]);
  expect(pinnedActions(source)).toEqual([
    { line: 22, action: CHECKOUT_ACTION },
    { line: 23, action: SETUP_NODE_ACTION },
    { line: 36, action: CODECOV_ACTION }
  ]);
});

test("runs explicit V8 coverage and fails CI when the public Codecov upload fails", async () => {
  const [source, packageSource] = await Promise.all([
    readFile(ciFile, "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8")
  ]);
  const ci = parse(source) as Workflow;
  const packageJson = JSON.parse(packageSource) as {
    devDependencies?: Record<string, unknown>;
    scripts?: Record<string, unknown>;
  };
  const steps = ci.jobs?.["validate-node"]?.steps ?? [];

  expect(packageJson.scripts?.["pretest:coverage"]).toBe("npm run build");
  expect(packageJson.scripts?.["test:coverage"]).toBe(
    "vitest run --coverage.enabled --coverage.provider=v8 --coverage.include=src --coverage.reporter=text --coverage.reporter=lcov"
  );
  assertSameCaretMajor(
    packageJson.devDependencies?.["@vitest/coverage-v8"],
    packageJson.devDependencies?.vitest
  );
  expect(steps.map(({ run }) => run).filter(Boolean)).toContain(
    "npm run test:coverage"
  );
  expect(stepUsing(steps, CODECOV_ACTION)).toEqual({
    if: "matrix.node-version == '22.13.0'",
    name: "Upload coverage to Codecov",
    uses: expect.stringMatching(ACTION_REFERENCE),
    with: {
      disable_search: true,
      fail_ci_if_error: true,
      files: "./coverage/lcov.info",
      use_oidc: true
    }
  });
});

test("validates supported Node releases and preserves the required aggregate gate", async () => {
  const ci = parse(await readFile(ciFile, "utf8")) as Workflow;
  const validateNode = ci.jobs?.["validate-node"];
  const steps = validateNode?.steps ?? [];

  expect(validateNode?.name).toBe("validate-node (${{ matrix.node-version }})");
  expect(validateNode?.strategy).toEqual({
    "fail-fast": false,
    matrix: { "node-version": ["22.13.0", "24", "26"] }
  });
  expect(stepUsing(steps, SETUP_NODE_ACTION)?.with).toEqual({
    cache: "npm",
    "node-version": "${{ matrix.node-version }}"
  });
  expect(stepUsing(steps, CODECOV_ACTION)?.if).toBe(
    "matrix.node-version == '22.13.0'"
  );
  expect(ci.jobs?.validate).toEqual({
    if: "always()",
    needs: "validate-node",
    "runs-on": "ubuntu-latest",
    steps: [
      {
        name: "Require supported Node validation",
        run: 'test "${{ needs.validate-node.result }}" = success'
      }
    ]
  });
});

test("groups weekly npm and GitHub Actions Dependabot updates without private registries", async () => {
  const dependabot = parse(
    await readFile(dependabotFile, "utf8")
  ) as DependabotConfig;

  expect(dependabot.version).toBe(2);
  expect(dependabot.registries).toBeUndefined();
  expect(dependabot.updates).toHaveLength(2);

  const updates = dependabot.updates ?? [];
  expect(
    updates.map((update) => ({
      directory: update.directory,
      ecosystem: update["package-ecosystem"],
      interval: update.schedule?.interval,
      openPullRequests: update["open-pull-requests-limit"]
    }))
  ).toEqual([
    {
      directory: "/",
      ecosystem: "npm",
      interval: "weekly",
      openPullRequests: 5
    },
    {
      directory: "/",
      ecosystem: "github-actions",
      interval: "weekly",
      openPullRequests: 5
    }
  ]);

  for (const update of updates) {
    expect(update.registries).toBeUndefined();
    expect(update.cooldown).toEqual({ "default-days": 7 });
    assertGroupedNonMajorUpdates(
      update,
      update["package-ecosystem"] === "npm" ? ["playwright", "nodemailer"] : []
    );
  }
});

test("runs high-severity dependency review only for public pull requests", async () => {
  const source = await readFile(dependencyReviewFile, "utf8");
  const workflow = parse(source) as Workflow;
  const jobs = workflow.jobs ?? {};
  const dependencyReview = jobs["dependency-review"];

  expect(eventNames(workflow.on)).toEqual(["pull_request"]);
  assertExactWorkflowPermissions(workflow, READ_ONLY_PERMISSIONS);
  expect(Object.keys(jobs)).toEqual(["dependency-review"]);
  expect(dependencyReview?.if).toBe(
    "${{ github.event.repository.visibility == 'public' }}"
  );
  expect(actionNames(dependencyReview)).toEqual([DEPENDENCY_REVIEW_ACTION]);
  expect(pinnedActions(source)).toEqual([
    { line: 14, action: DEPENDENCY_REVIEW_ACTION }
  ]);
  expect(dependencyReview?.steps?.[0]?.with).toEqual({
    "fail-on-severity": "high"
  });
});

test("runs JavaScript and TypeScript CodeQL only for public repository events", async () => {
  const source = await readFile(codeqlFile, "utf8");
  const workflow = parse(source) as Workflow;
  const jobs = workflow.jobs ?? {};
  const codeql = jobs.codeql;

  expect(eventNames(workflow.on)).toEqual(["pull_request", "push", "schedule"]);
  expect(workflow.on).toEqual({
    pull_request: null,
    push: { branches: ["main"] },
    schedule: [{ cron: "17 3 * * 5" }]
  });
  expect(workflow.concurrency).toEqual({
    group: "codeql-${{ github.workflow }}-${{ github.ref }}",
    "cancel-in-progress": true
  });
  assertExactWorkflowPermissions(workflow, CODEQL_PERMISSIONS);
  expect(Object.keys(jobs)).toEqual(["codeql"]);
  expect(codeql?.if).toBe(
    "${{ github.event.repository.visibility == 'public' }}"
  );
  expect((codeql as { "runs-on"?: unknown } | undefined)?.["runs-on"]).toBe(
    "ubuntu-latest"
  );
  expect(actionNames(codeql)).toEqual([
    CHECKOUT_ACTION,
    CODEQL_INIT_ACTION,
    CODEQL_ANALYZE_ACTION
  ]);
  expect(codeql?.steps).toHaveLength(3);
  expect(pinnedActions(source)).toEqual([
    { line: 26, action: CHECKOUT_ACTION },
    { line: 28, action: CODEQL_INIT_ACTION },
    { line: 32, action: CODEQL_ANALYZE_ACTION }
  ]);
  assertSharedPin(source, [CODEQL_INIT_ACTION, CODEQL_ANALYZE_ACTION]);
  expect(codeql?.steps?.[1]?.with).toEqual({
    languages: "javascript-typescript"
  });
  expect(codeql?.steps?.[2]?.with).toBeUndefined();
});

type Update = {
  dependencyName?: unknown;
  dependencyType?: unknown;
  packageEcosystem?: unknown;
  updateType?: unknown;
};

function update(
  dependencyName: string,
  dependencyType: string,
  size = "minor",
  packageEcosystem = "npm_and_yarn"
): Update {
  return {
    dependencyName,
    dependencyType,
    packageEcosystem,
    updateType: `version-update:semver-${size}`
  };
}

async function autoMergeSteps(): Promise<NonNullable<Job["steps"]>> {
  const workflow = parse(await readFile(autoMergeFile, "utf8")) as Workflow;

  return workflow.jobs?.["auto-merge"]?.steps ?? [];
}

// Runs the script exactly as the workflow contains it, from a file as the
// GitHub runner does.
async function decideEligibility(
  details: string,
  commits = "1"
): Promise<string> {
  const step = (await autoMergeSteps()).find(({ id }) => id === "eligibility");
  const directory = await mkdtemp(join(tmpdir(), "auto-merge-"));

  try {
    const script = join(directory, "script");
    const output = join(directory, "output");
    await writeFile(script, String(step?.run));
    await promisify(execFile)(process.execPath, [script], {
      env: {
        ...process.env,
        COMMITS: commits,
        GITHUB_OUTPUT: output,
        UPDATES: details
      }
    });
    return await readFile(output, "utf8");
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

const DEVELOPMENT_UPDATE = update("example-tool", "direct:development");

test.each([
  ["development dependencies", [DEVELOPMENT_UPDATE]],
  [
    "a development patch",
    [update("example-tool", "direct:development", "patch")]
  ],
  [
    "ajv with a development dependency",
    [update("ajv", "direct:production"), DEVELOPMENT_UPDATE]
  ],
  ["ajv-formats", [update("ajv-formats", "direct:production", "patch")]],
  ["an indirect dependency", [update("example-nested", "indirect", "patch")]]
])("merges %s automatically", async (_description, updates) => {
  expect(await decideEligibility(JSON.stringify(updates))).toBe(
    "eligible=true\n"
  );
});

test.each([
  ["playwright", [update("playwright", "direct:production", "patch")]],
  ["playwright-core", [update("playwright-core", "indirect", "patch")]],
  ["nodemailer", [update("nodemailer", "direct:production", "patch")]],
  ["an unlisted runtime package", [update("example", "direct:production")]],
  [
    "a major development update",
    [update("example-tool", "direct:development", "major")]
  ],
  ["a major ajv update", [update("ajv", "direct:production", "major")]],
  ["a major indirect update", [update("example-nested", "indirect", "major")]],
  [
    "a mixed group",
    [DEVELOPMENT_UPDATE, update("playwright", "direct:production")]
  ],
  [
    "a GitHub Actions update",
    [update("actions/example", "direct:production", "minor", "github_actions")]
  ],
  [
    "a GitHub Actions update labelled as development",
    [update("actions/example", "direct:development", "minor", "github_actions")]
  ],
  ["an unknown update size", [{ ...DEVELOPMENT_UPDATE, updateType: "" }]],
  [
    "an unknown dependency type",
    [{ ...DEVELOPMENT_UPDATE, dependencyType: "example" }]
  ],
  [
    "a missing package name",
    [{ ...DEVELOPMENT_UPDATE, dependencyName: undefined }]
  ],
  ["an empty entry", [null]],
  ["no updates", []],
  ["details that are not a list", { ...DEVELOPMENT_UPDATE }]
])("leaves %s for the maintainer", async (_description, updates) => {
  expect(await decideEligibility(JSON.stringify(updates))).toBe(
    "eligible=false\n"
  );
});

test.each([
  ["missing", ""],
  ["malformed", "[{"]
])(
  "leaves %s update details for the maintainer",
  async (_description, text) => {
    expect(await decideEligibility(text)).toBe("eligible=false\n");
  }
);

test.each([
  ["another commit", "2"],
  ["an unknown number of commits", ""]
])(
  "leaves an otherwise eligible pull request with %s for the maintainer",
  async (_description, commits) => {
    expect(
      await decideEligibility(JSON.stringify([DEVELOPMENT_UPDATE]), commits)
    ).toBe("eligible=false\n");
  }
);

test("limits auto-merge to Dependabot pull requests and runs nothing from them", async () => {
  const source = await readFile(autoMergeFile, "utf8");
  const workflow = parse(source) as Workflow;
  const jobs = workflow.jobs ?? {};
  const steps = jobs["auto-merge"]?.steps ?? [];

  expect(workflow.on).toEqual({ pull_request: null });
  expect(workflow.concurrency).toEqual({
    group: "dependabot-auto-merge-${{ github.event.pull_request.number }}",
    "cancel-in-progress": true
  });
  assertExactWorkflowPermissions(workflow, AUTO_MERGE_PERMISSIONS);
  expect(Object.keys(jobs)).toEqual(["auto-merge"]);
  expect(jobs["auto-merge"]?.if).toBe(
    "${{ github.event.pull_request.user.login == 'dependabot[bot]' }}"
  );
  expect(actionNames(workflow)).toEqual([FETCH_METADATA_ACTION]);
  expect(steps.map(({ name }) => name)).toEqual([
    "Read update details",
    "Decide eligibility",
    "Turn on auto-merge",
    "Turn off auto-merge"
  ]);
  expect(steps[0]?.with).toBeUndefined();
  expect(steps[1]).toMatchObject({
    shell: "node {0}",
    env: {
      COMMITS: "${{ github.event.pull_request.commits }}",
      UPDATES: "${{ steps.metadata.outputs.updated-dependencies-json }}"
    }
  });
  for (const { run } of steps) {
    expect(String(run)).not.toMatch(/\$\{\{|\bgit\b|\bnpm\b|\bnpx\b|checkout/u);
  }
});

test("turns auto-merge on only when eligible and off in every other case", async () => {
  const steps = await autoMergeSteps();

  expect(steps[2]).toMatchObject({
    if: "${{ steps.eligibility.outputs.eligible == 'true' }}",
    run: 'gh pr merge --auto --squash --match-head-commit "$HEAD_SHA" "$PR_URL"'
  });
  expect(steps[3]?.if).toBe(
    "${{ !cancelled() && steps.eligibility.outputs.eligible != 'true' }}"
  );
  expect(steps[3]?.run).toContain('gh pr merge --disable-auto "$PR_URL"');
});

function runtimePackages(lockfile: {
  packages: Record<string, { dev?: boolean }>;
}): string[] {
  return Object.entries(lockfile.packages)
    .filter(([path, { dev }]) => path !== "" && dev !== true)
    .map(([path]) => path.slice(path.lastIndexOf("node_modules/") + 13))
    .toSorted();
}

test("requires a review before another package reaches the runtime", async () => {
  const lockfile = JSON.parse(
    await readFile(new URL("../package-lock.json", import.meta.url), "utf8")
  ) as { packages: Record<string, { dev?: boolean }> };

  expect(runtimePackages(lockfile)).toEqual(REVIEWED_RUNTIME_PACKAGES);

  lockfile.packages["node_modules/example-runtime"] = {};
  expect(runtimePackages(lockfile)).not.toEqual(REVIEWED_RUNTIME_PACKAGES);
});
