import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Github, GithubApiError } from "../src/github";

const head = "a".repeat(40);

test("mergeStatus reads mergeability, checks, human reviews and required approvals without writes", async (t) => {
  const github = new Github("fixture");
  const methods: string[] = [];
  t.mock.method(github, "request", async (path: string, schema: z.ZodType, options: RequestInit = {}) => {
    assert.notEqual(options.method, "POST");
    assert.notEqual(options.method, "PUT");
    assert.notEqual(options.method, "PATCH");
    methods.push(path.split("?")[0]);
    let result: unknown;
    if (path === "/repos/o/r/pulls/7") result = {
      number: 7, state: "open", draft: false, mergeable: true, mergeable_state: "clean",
      head: { sha: head, ref: "feature/totals" }, base: { ref: "main" },
      requested_reviewers: [{ login: "carol" }], requested_teams: [{ slug: "reviewers", name: "Reviewers" }],
    };
    else if (path.includes("/check-runs")) result = { check_runs: [{ name: "lint", status: "completed", conclusion: "success", html_url: "https://ci/lint" }] };
    else if (path.includes("/statuses")) result = [{ context: "deploy", state: "success", target_url: null, description: null }];
    else if (path.includes("/reviews")) result = [{ id: 1, state: "APPROVED", user: { login: "alice", type: "User" } }, { id: 2, state: "APPROVED", user: { login: "openreview", type: "Bot" } }];
    else if (path.includes("/rules/branches/")) result = [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }];
    else if (path.endsWith("/protection")) result = { required_pull_request_reviews: { required_approving_review_count: 1 } };
    else throw new Error("Unexpected path " + path);
    return schema.parse(result);
  });
  const status = await github.mergeStatus("o/r", 7);
  assert.equal(status.readiness, "ready");
  assert.equal(status.headSha, head);
  assert.equal(status.prState, "open");
  assert.equal(status.approvals.incomplete, false);
  assert.equal(status.mergeability.conflicts, false);
  assert.deepEqual(status.approvals.approved, ["alice"]);
  assert.equal(status.approvals.required, 1);
  assert.equal(status.approvals.requiredKnown, true);
  assert.deepEqual(status.approvals.requested, ["carol", "Reviewers team"]);
  assert.deepEqual(status.checks.map((c) => c.name), ["lint", "deploy"]);
  assert.ok(methods.some((p) => p.endsWith("/pulls/7")));
  assert.ok(methods.some((p) => p.includes("/check-runs")));
  assert.ok(!methods.some((p) => /\/merge$/.test(p)));
  await assert.rejects(github.mergeStatus("o/r", 0), /Invalid pull request identity/);
});

test("mergeStatus treats unread required-review rules as unknown instead of zero", async (t) => {
  const github = new Github("fixture");
  t.mock.method(github, "request", async (path: string, schema: z.ZodType) => {
    if (path === "/repos/o/r/pulls/7") return schema.parse({
      number: 7, state: "open", draft: false, mergeable: true, mergeable_state: "blocked",
      head: { sha: head, ref: "feature" }, base: { ref: "main" },
    });
    if (path.includes("/check-runs")) return schema.parse({ check_runs: [] });
    if (path.includes("/statuses")) return schema.parse([]);
    if (path.includes("/reviews")) return schema.parse([]);
    if (path.includes("/rules/branches/")) throw new GithubApiError("GitHub GET rules: HTTP 403", 403);
    if (path.endsWith("/protection")) throw new GithubApiError("GitHub GET protection: HTTP 403", 403);
    throw new Error("Unexpected path " + path);
  });
  const status = await github.mergeStatus("o/r", 7);
  assert.equal(status.approvals.requiredKnown, false);
  assert.equal(status.approvals.required, null);
  assert.equal(status.approvals.incomplete, true);
  assert.equal(status.readiness, "blocked");
});

test("mergeStatus keeps a readable required-review count when the other source is 403", async (t) => {
  const github = new Github("fixture");
  let rulesForbidden = true;
  t.mock.method(github, "request", async (path: string, schema: z.ZodType) => {
    if (path === "/repos/o/r/pulls/7") return schema.parse({
      number: 7, state: "open", draft: false, mergeable: true, mergeable_state: "clean",
      head: { sha: head, ref: "feature" }, base: { ref: "main" },
    });
    if (path.includes("/check-runs")) return schema.parse({ check_runs: [] });
    if (path.includes("/statuses")) return schema.parse([]);
    if (path.includes("/reviews")) return schema.parse([]);
    if (path.includes("/rules/branches/")) {
      if (rulesForbidden) throw new GithubApiError("GitHub GET rules: HTTP 403", 403);
      return schema.parse([{ type: "pull_request", parameters: { required_approving_review_count: 2 } }]);
    }
    if (path.endsWith("/protection")) {
      if (!rulesForbidden) throw new GithubApiError("GitHub GET protection: HTTP 403", 403);
      return schema.parse({ required_pull_request_reviews: { required_approving_review_count: 1 } });
    }
    throw new Error("Unexpected path " + path);
  });
  const fromProtection = await github.mergeStatus("o/r", 7);
  assert.equal(fromProtection.approvals.required, 1);
  assert.equal(fromProtection.approvals.requiredKnown, true);
  assert.equal(fromProtection.approvals.incomplete, true);
  rulesForbidden = false;
  const fromRules = await github.mergeStatus("o/r", 7);
  assert.equal(fromRules.approvals.required, 2);
  assert.equal(fromRules.approvals.requiredKnown, true);
  assert.equal(fromRules.approvals.incomplete, true);
});

test("mergeStatus records dirty mergeable_state as conflicts", async (t) => {
  const github = new Github("fixture");
  t.mock.method(github, "request", async (path: string, schema: z.ZodType) => {
    if (path === "/repos/o/r/pulls/7") return schema.parse({
      number: 7, state: "open", draft: false, mergeable: false, mergeable_state: "dirty",
      head: { sha: head, ref: "feature" }, base: { ref: "main" },
    });
    if (path.includes("/check-runs")) return schema.parse({ check_runs: [] });
    if (path.includes("/statuses")) return schema.parse([]);
    if (path.includes("/reviews")) return schema.parse([]);
    if (path.includes("/rules/branches/")) return schema.parse([]);
    if (path.endsWith("/protection")) throw new GithubApiError("GitHub GET protection: HTTP 404", 404);
    throw new Error("Unexpected path " + path);
  });
  const status = await github.mergeStatus("o/r", 7);
  assert.equal(status.readiness, "conflicts");
  assert.equal(status.approvals.required, 0);
  assert.equal(status.approvals.requiredKnown, true);
  assert.equal(status.approvals.incomplete, false);
});

const prFixture = (body: Record<string, unknown>) => ({
  number: 7, draft: false, mergeable: true, mergeable_state: "clean",
  head: { sha: head, ref: "feature" }, base: { ref: "main" },
  ...body,
});

test("mergeStatus records merged and closed pull requests", async (t) => {
  const github = new Github("fixture");
  let merged = true;
  t.mock.method(github, "request", async (path: string, schema: z.ZodType) => {
    if (path === "/repos/o/r/pulls/7") return schema.parse(prFixture(merged
      ? { state: "closed", merged: true, merged_at: "2026-11-09T00:00:00Z" }
      : { state: "closed", merged: false, merged_at: null, mergeable: null, mergeable_state: "unknown" }));
    if (path.includes("/check-runs")) return schema.parse({ check_runs: [] });
    if (path.includes("/statuses")) return schema.parse([]);
    if (path.includes("/reviews")) return schema.parse([]);
    if (path.includes("/rules/branches/")) return schema.parse([]);
    if (path.endsWith("/protection")) throw new GithubApiError("GitHub GET protection: HTTP 404", 404);
    throw new Error("Unexpected path " + path);
  });
  const done = await github.mergeStatus("o/r", 7);
  assert.equal(done.prState, "merged");
  assert.equal(done.readiness, "merged");
  merged = false;
  const closed = await github.mergeStatus("o/r", 7);
  assert.equal(closed.prState, "closed");
  assert.equal(closed.readiness, "closed");
  assert.equal(closed.mergeability.computing, false);
});
