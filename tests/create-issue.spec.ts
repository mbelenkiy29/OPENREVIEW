import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import { SignJWT } from "jose";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { Github } from "../src/github";
import { findingIssueMarker, issuesWriteHelp, restrictedFindingExportHelp } from "../src/create-issue";
const modules = import.meta.glob("../convex/**/*.ts");
const secret = "issue-session-secret-at-least-32-characters";
const head = "h".repeat(40);
beforeEach(() => {
  process.env.SESSION_SECRET = secret;
  process.env.SERVICE_SECRET = "issue-service-secret";
  process.env.APP_URL = "https://review.example.com";
  delete process.env.LINEAR_ISSUE_FILING;
  delete process.env.LINEAR_API_KEY;
  delete process.env.LINEAR_ISSUE_TEAM_ID;
  delete process.env.LINEAR_ISSUE_ORGANIZATION_IDS;
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.APP_URL;
  delete process.env.LINEAR_ISSUE_FILING;
  delete process.env.LINEAR_API_KEY;
  delete process.env.LINEAR_ISSUE_TEAM_ID;
  delete process.env.LINEAR_ISSUE_ORGANIZATION_IDS;
});

async function setup(options: { permissions?: Record<string, string> } = {}) {
  const t = convexTest(schema, modules);
  const userId = await t.mutation(api.users.login, { secret: "issue-service-secret", githubId: 91, login: "alice", avatar: "" });
  const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setIssuer("openreview").setAudience("openreview").setSubject(userId).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  const organizationId = await t.mutation(api.users.createOrganization, { token, name: "Issues" });
  await t.mutation(api.repositories.connect, { token, secret: "issue-service-secret", organizationId, installationId: 91, account: "alice", accountId: 1, repositories: [{ id: 9191, fullName: "alice/fixes", defaultBranch: "main" }] });
  const [repo] = await t.query(api.repositories.list, { token, organizationId });
  await t.run((ctx) => ctx.db.patch(repo._id, { enabled: true }));
  const { reviewId, findingId } = await t.run(async (ctx) => {
    const reviewId = await ctx.db.insert("reviews", { organizationId, repositoryId: repo._id, prNumber: 3, headSha: head, status: "completed", mode: "standard", attempts: 1, createdAt: Date.now(), updatedAt: Date.now() });
    const findingId = await ctx.db.insert("findings", { organizationId, repositoryId: repo._id, reviewId, prNumber: 3, title: "Totals become cents twice", description: "The total is multiplied by 100 after conversion.", severity: "high", confidence: 0.95, category: "correctness", filePath: "src/a.ts", startLine: 2, endLine: 2, commitSha: head, evidence: [{ filePath: "src/a.ts", startLine: 2, quote: "const total = price * 100;" }], impact: "Invoices are wrong.", suggestedFix: "Round once.", symbol: "total", fingerprint: "fp0123456789abcdef", agent: "correctness", status: "open", createdAt: Date.now(), updatedAt: Date.now() });
    await ctx.db.insert("reviewFindings", { reviewId, findingId, snapshot: { title: "Totals become cents twice", description: "The total is multiplied by 100 after conversion.", severity: "high", confidence: 0.95, category: "correctness", filePath: "src/a.ts", startLine: 2, endLine: 2, commitSha: head, evidence: [{ filePath: "src/a.ts", startLine: 2, quote: "const total = price * 100;" }], impact: "Invoices are wrong.", suggestedFix: "Round once.", symbol: "total", fingerprint: "fp0123456789abcdef", agent: "correctness" } });
    await ctx.db.insert("reviewComments", { organizationId, reviewId, githubId: 500, fingerprint: "fp0123456789abcdef", createdAt: 0 });
    return { reviewId, findingId };
  });
  const scm = new Github("fixture", undefined, undefined, options.permissions ?? { contents: "read", pull_requests: "write", issues: "write" });
  vi.spyOn(Github, "installation").mockResolvedValue(scm);
  const create = vi.spyOn(scm, "createFindingIssue");
  const canReply = vi.spyOn(scm, "canReply").mockResolvedValue(true);
  vi.spyOn(scm, "pullRequest").mockResolvedValue({ number: 3, title: "Totals", body: "", draft: false, state: "open", html_url: "https://github.com/alice/fixes/pull/3", user: { login: "bob" }, head: { sha: head, ref: "feature/totals" }, base: { sha: "b".repeat(40), ref: "main" }, diff: [{ path: "src/a.ts", patch: "@@ -1,2 +1,3 @@\n const a = 1;\n+const total = price * 100;\n export { a };", status: "modified" }], comments: [], reviews: [], commits: [], checks: [], omitted: [] } as never);
  vi.spyOn(scm, "tree").mockResolvedValue([{ path: "src/a.ts", sha: "blob1", type: "blob", mode: "100644" }] as never);
  vi.spyOn(scm, "blob").mockResolvedValue({ path: "src/a.ts", sha: "blob1", content: "const a = 1;\nconst total = price * 100;\nexport { a };\n" });
  const reply = vi.spyOn(scm, "reply").mockResolvedValue({ id: 900 });
  const ask = (question: string, commentId = 601) => t.action(internal.conversationJobs.reply, { repositoryId: repo._id, prNumber: 3, commentId, author: "carol", question, inline: true, parentCommentId: 500 });
  return { t, token, repo, reviewId, findingId, organizationId, scm, create, canReply, reply, ask };
}

test("dashboard create opens a GitHub issue once and stores the link on the finding", async () => {
  const { t, token, findingId, reviewId, create } = await setup();
  create.mockResolvedValue({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", reused: false });
  const first = await t.action(api.findingIssueJobs.create, { token, findingId, target: "github" });
  expect(first).toEqual({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", provider: "github", reused: false });
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0][0]).toBe("alice/fixes");
  expect(create.mock.calls[0][1]).toBe(3);
  expect(create.mock.calls[0][3]).toMatchObject({ comment: "https://github.com/alice/fixes/pull/3#discussion_r500", dashboard: `https://review.example.com/dashboard/pulls/${reviewId}` });
  const finding = await t.query(api.findings.get, { token, findingId });
  expect(finding.filedIssue).toMatchObject({ provider: "github", url: "https://github.com/alice/fixes/issues/9", identifier: "#9" });
  const detail = await t.query(api.reviews.detail, { token, reviewId });
  expect(detail.findings[0].filedIssue).toMatchObject({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9" });
  create.mockClear();
  const second = await t.action(api.findingIssueJobs.create, { token, findingId, target: "github" });
  expect(second).toEqual({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", provider: "github", reused: true });
  expect(create).not.toHaveBeenCalled();
});

test("missing Issues write permission skips with a grant message and does not store a link", async () => {
  const { t, token, findingId, create } = await setup({ permissions: { contents: "read", pull_requests: "write", issues: "read" } });
  create.mockRestore();
  const result = await t.action(api.findingIssueJobs.create, { token, findingId });
  expect(result).toEqual({ skipped: issuesWriteHelp });
  expect((await t.query(api.findings.get, { token, findingId })).filedIssue).toBeUndefined();
});

test("@openreview create issue in a finding thread replies with the GitHub issue link", async () => {
  const { ask, reply, create } = await setup();
  create.mockResolvedValue({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", reused: false });
  await ask("@openreview create issue");
  expect(create).toHaveBeenCalledTimes(1);
  expect(reply.mock.calls[0][2]).toContain("[#9](https://github.com/alice/fixes/issues/9)");
});

function mockLinear(handlers: { lookup?: () => { identifier: string; url: string; description: string }[]; create?: () => { identifier: string; url: string } | Promise<never> } = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    if (String(body.query).includes("OpenReviewIssueLookup"))
      return Response.json({ data: { issues: { nodes: handlers.lookup?.() ?? [] } } });
    const created = handlers.create ? await handlers.create() : { identifier: "ENG-42", url: "https://linear.app/acme/issue/ENG-42" };
    return Response.json({ data: { issueCreate: { success: true, issue: created } } });
  });
}

function enableLinear() {
  process.env.LINEAR_ISSUE_FILING = "true";
  process.env.LINEAR_API_KEY = "lin_api_fixture_key";
  process.env.LINEAR_ISSUE_TEAM_ID = "11111111-1111-4111-8111-111111111111";
}

test("Linear filing stays off until configured, then opens one Linear issue", async () => {
  const { t, token, findingId, organizationId, create } = await setup();
  expect((await t.query(api.dashboard.overview, { token, organizationId })).linearIssueFiling).toBe(false);
  await expect(t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" })).rejects.toThrow(/Linear issue filing is not configured/);
  expect(create).not.toHaveBeenCalled();
  enableLinear();
  mockLinear();
  const opened = await t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" });
  expect(opened).toEqual({ url: "https://linear.app/acme/issue/ENG-42", identifier: "ENG-42", provider: "linear", reused: false });
  expect(create).not.toHaveBeenCalled();
  expect((await t.query(api.findings.get, { token, findingId })).filedIssue).toMatchObject({ provider: "linear", identifier: "ENG-42" });
});

test("Linear filing is hidden for workspaces outside the operator allowlist", async () => {
  const { t, token, findingId, organizationId } = await setup();
  enableLinear();
  process.env.LINEAR_ISSUE_ORGANIZATION_IDS = "k57notthisorg";
  expect((await t.query(api.dashboard.overview, { token, organizationId })).linearIssueFiling).toBe(false);
  await expect(t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" })).rejects.toThrow(/Linear issue filing is not configured/);
});

test("a Linear timeout reuses the fingerprint marker instead of opening a second ticket", async () => {
  const { t, token, findingId } = await setup();
  enableLinear();
  let lookups = 0;
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    if (String(body.query).includes("OpenReviewIssueLookup")) {
      lookups += 1;
      if (lookups === 1) return Response.json({ data: { issues: { nodes: [] } } });
      return Response.json({ data: { issues: { nodes: [{ identifier: "ENG-42", url: "https://linear.app/acme/issue/ENG-42", description: "opened\n" + findingIssueMarker("fp0123456789abcdef") }] } } });
    }
    throw timeout;
  });
  const opened = await t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" });
  expect(opened).toEqual({ url: "https://linear.app/acme/issue/ENG-42", identifier: "ENG-42", provider: "linear", reused: true });
  expect((await t.query(api.findings.get, { token, findingId })).filedIssue).toMatchObject({ identifier: "ENG-42" });
});

test("an uncertain Linear error keeps the finding pending so a retry cannot open a second ticket", async () => {
  const { t, token, findingId } = await setup();
  enableLinear();
  mockLinear({ create: () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); } });
  const skipped = await t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" });
  expect(skipped).toEqual({ skipped: "The operation was aborted due to timeout" });
  const pending = await t.query(api.findings.get, { token, findingId });
  expect(pending.filedIssue?.url).toBeUndefined();
  expect(pending.filedIssue?.createdAt).toEqual(expect.any(Number));
  await expect(t.action(api.findingIssueJobs.create, { token, findingId, target: "linear" })).rejects.toThrow(/already opening/);
});

test("@openreview create issue skips findings that cite another repository when the commenter is not a workspace member", async () => {
  const { t, token, findingId, organizationId, ask, create, reply } = await setup();
  const sourceId = await t.run((ctx) => ctx.db.insert("repositories", { organizationId, fullName: "alice/source", defaultBranch: "main", enabled: true, indexStatus: "ready", createdAt: Date.now() }));
  await t.run((ctx) => ctx.db.patch(findingId, { evidence: [{ filePath: `context/${sourceId}/secret.ts`, startLine: 1, quote: "private secret" }] }));
  await ask("@openreview create issue");
  expect(create).not.toHaveBeenCalled();
  expect(reply.mock.calls[0][2]).toBe(restrictedFindingExportHelp);
  expect(reply.mock.calls[0][2]).not.toContain("private secret");
  expect((await t.query(api.findings.get, { token, findingId })).filedIssue).toBeUndefined();
});

test("@openreview create issue from a mapped workspace member can export a finding that cites another repository", async () => {
  const { t, token, repo, findingId, organizationId, create, reply } = await setup();
  const sourceId = await t.run((ctx) => ctx.db.insert("repositories", { organizationId, fullName: "alice/source", defaultBranch: "main", enabled: true, indexStatus: "ready", createdAt: Date.now() }));
  await t.run((ctx) => ctx.db.patch(findingId, { evidence: [{ filePath: `context/${sourceId}/secret.ts`, startLine: 1, quote: "private secret" }] }));
  create.mockResolvedValue({ url: "https://github.com/alice/fixes/issues/9", identifier: "#9", reused: false });
  await t.action(internal.conversationJobs.reply, { repositoryId: repo._id, prNumber: 3, commentId: 601, author: "alice", question: "@openreview create issue", inline: true, parentCommentId: 500 });
  expect(create).toHaveBeenCalledTimes(1);
  expect(reply.mock.calls[0][2]).toContain("[#9](https://github.com/alice/fixes/issues/9)");
  expect((await t.query(api.findings.get, { token, findingId })).filedIssue).toMatchObject({ identifier: "#9" });
});
