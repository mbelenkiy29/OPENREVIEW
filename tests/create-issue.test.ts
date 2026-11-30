import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createIssueCommand,
  createLinearIssue,
  findingDashboardUrl,
  findingIssueBody,
  findingIssueMarker,
  findingIssueMarkerOf,
  findingIssueTitle,
  githubIssueHosted,
  issueReplyBody,
  issuesWriteHelp,
  linearIssueFilingConfig,
} from "../src/create-issue";
import { Github } from "../src/github";

const finding = {
  title: "Totals become cents twice",
  severity: "high",
  category: "correctness",
  filePath: "src/a.ts",
  startLine: 2,
  endLine: 2,
  description: "The total is multiplied by 100 after conversion.",
  impact: "Invoices are wrong.",
  suggestedFix: "Round once.",
  evidence: [{ filePath: "src/a.ts", startLine: 2, quote: "const total = price * 100;" }],
  fingerprint: "fp0123456789abcdef",
};

test("create issue command accepts explicit filing requests and optional targets", () => {
  for (const text of ["@openreview create issue", "@OpenReview file an issue.", "@openreview open issue please", "  @openreview   create issue!  "])
    assert.deepEqual(createIssueCommand(text), { target: undefined }, text);
  assert.deepEqual(createIssueCommand("@openreview create issue in github"), { target: "github" });
  assert.deepEqual(createIssueCommand("@openreview create issue in linear"), { target: "linear" });
  for (const text of ["@openreview fix this", "please @openreview create issue", "@openreview create issue now", "@openreview create issues", "create issue", "@openreview review again"])
    assert.equal(createIssueCommand(text), null, text);
});

test("finding issue bodies quote evidence, pin links, and carry a fingerprint marker", () => {
  const body = findingIssueBody(finding, {
    pullRequest: "https://github.com/alice/fixes/pull/3",
    comment: "https://github.com/alice/fixes/pull/3#discussion_r500",
    dashboard: "https://review.example.com/dashboard/pulls/rev1",
  });
  assert.equal(findingIssueTitle(finding), "[high] Totals become cents twice");
  assert.match(body, /\*\*Severity:\*\* high/);
  assert.match(body, /src\/a\.ts:2/);
  assert.match(body, /const total = price \* 100;/);
  assert.match(body, /\[PR\]\(https:\/\/github\.com\/alice\/fixes\/pull\/3\)/);
  assert.match(body, /\[review comment\]\(https:\/\/github\.com\/alice\/fixes\/pull\/3#discussion_r500\)/);
  assert.match(body, /\[OpenReview finding\]\(https:\/\/review\.example\.com\/dashboard\/pulls\/rev1\)/);
  assert.equal(findingIssueMarkerOf(body), finding.fingerprint);
  assert.equal(findingIssueMarker("fp0123456789abcdef"), "<!-- openreview-finding-issue:fp0123456789abcdef -->");
  assert.equal(findingDashboardUrl("https://review.example.com/app", "rev1"), "https://review.example.com/dashboard/pulls/rev1");
  assert.equal(findingDashboardUrl("https://user:pass@review.example.com", "rev1"), undefined);
  assert.ok(githubIssueHosted(undefined) && githubIssueHosted("github") && githubIssueHosted("github-enterprise"));
  assert.equal(githubIssueHosted("gitea"), false);
  assert.equal(githubIssueHosted("gitlab"), false);
  assert.match(issueReplyBody({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", provider: "github" }), /GitHub issue/);
});

test("Linear issue filing stays off unless the operator flag, key and team id are all set", () => {
  assert.equal(linearIssueFilingConfig({}), null);
  assert.equal(linearIssueFilingConfig({ LINEAR_ISSUE_FILING: "true", LINEAR_API_KEY: "lin_api_fixture_key", LINEAR_ISSUE_TEAM_ID: "not-a-uuid" }), null);
  assert.ok(linearIssueFilingConfig({ LINEAR_ISSUE_FILING: "true", LINEAR_API_KEY: "lin_api_fixture_key", LINEAR_ISSUE_TEAM_ID: "11111111-1111-4111-8111-111111111111" }));
});

function fakeGithub(t: { mock: { method: (o: object, k: string, f: (...a: never[]) => unknown) => void } }, routes: (method: string, path: string, body: unknown) => Response | undefined) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL, options: RequestInit = {}) => {
    const url = new URL(String(input)), method = options.method ?? "GET", body = options.body ? JSON.parse(String(options.body)) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    return routes(method, url.pathname + url.search, body) ?? new Response("unexpected " + method + " " + url.pathname, { status: 500 });
  });
  return calls;
}

test("GitHub issue filing is skipped without issues:write and never touches the network", async (t) => {
  const calls = fakeGithub(t, () => undefined);
  assert.deepEqual(await new Github("token", undefined, undefined, { contents: "read", pull_requests: "write", issues: "read" }).createFindingIssue("owner/repo", 3, finding), { skipped: issuesWriteHelp });
  assert.deepEqual(await new Github("token").createFindingIssue("owner/repo", 3, finding), { skipped: issuesWriteHelp });
  assert.equal(calls.length, 0);
});

test("GitHub issue filing posts title, evidence and a back-link, and reuses an existing marker", async (t) => {
  const marker = findingIssueMarker(finding.fingerprint);
  const calls = fakeGithub(t, (method, path, body) => {
    if (method === "GET" && path.startsWith("/repos/owner/repo/issues?")) return Response.json([]);
    if (method === "POST" && path === "/repos/owner/repo/issues") {
      assert.equal((body as { title: string }).title, "[high] Totals become cents twice");
      assert.match((body as { body: string }).body, /src\/a\.ts:2/);
      assert.match((body as { body: string }).body, /\[PR\]\(https:\/\/github\.com\/owner\/repo\/pull\/3\)/);
      assert.match((body as { body: string }).body, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      return Response.json({ number: 9, html_url: "https://github.com/owner/repo/issues/9" });
    }
    return undefined;
  });
  const github = new Github("token", undefined, undefined, { contents: "read", pull_requests: "write", issues: "write" });
  assert.deepEqual(await github.createFindingIssue("owner/repo", 3, finding, { dashboard: "https://review.example.com/dashboard/pulls/rev1" }), { url: "https://github.com/owner/repo/issues/9", identifier: "#9", reused: false });
  assert.equal(calls.length, 2);
  fakeGithub(t, (method, path) => {
    if (method === "GET" && path.startsWith("/repos/owner/repo/issues?"))
      return Response.json([{ number: 9, html_url: "https://github.com/owner/repo/issues/9", body: "prior\n" + marker, pull_request: undefined }]);
    return undefined;
  });
  assert.deepEqual(await github.createFindingIssue("owner/repo", 3, finding), { url: "https://github.com/owner/repo/issues/9", identifier: "#9", reused: true });
});

test("Linear issue create posts GraphQL and accepts only linear.app URLs", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string | URL, options: RequestInit = {}) => {
    assert.equal(String(input), "https://api.linear.app/graphql");
    const body = JSON.parse(String(options.body));
    assert.equal(body.variables.input.teamId, "11111111-1111-4111-8111-111111111111");
    assert.match(body.variables.input.title, /high/);
    return Response.json({ data: { issueCreate: { success: true, issue: { identifier: "ENG-42", url: "https://linear.app/acme/issue/ENG-42" } } } });
  });
  assert.deepEqual(await createLinearIssue({ apiKey: "lin_api_fixture_key", teamId: "11111111-1111-4111-8111-111111111111" }, { title: "[high] Totals", description: "body", severity: "high" }), { identifier: "ENG-42", url: "https://linear.app/acme/issue/ENG-42" });
});
