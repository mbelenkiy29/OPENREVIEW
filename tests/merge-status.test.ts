import test from "node:test";
import assert from "node:assert/strict";
import { githubMergeStatus, mergeBlockers, mergeReadiness } from "../src/merge-status";

const review = (login: string, state: string, type = "User") => ({ state, user: { login, type } });
const check = (name: string, status: string, conclusion: string | null) => ({ name, status, conclusion });

test("merge status combines conflicts, failing CI, missing approvals and change requests", () => {
  const conflicts = githubMergeStatus({
    mergeable: false, mergeableState: "dirty", draft: false,
    checks: [check("lint", "completed", "success")],
    reviews: [], requestedReviewers: [], requiredApprovals: { required: 0, known: true },
  });
  assert.equal(conflicts.readiness, "conflicts");
  assert.ok(conflicts.mergeability.conflicts);
  assert.ok(conflicts.blockers.some((b) => /conflict/i.test(b)));

  const blocked = githubMergeStatus({
    mergeable: true, mergeableState: "unstable", draft: false,
    checks: [check("test", "completed", "failure")],
    reviews: [review("bob", "CHANGES_REQUESTED")],
    requestedReviewers: ["carol"],
    requiredApprovals: { required: 1, known: true },
  });
  assert.equal(blocked.readiness, "blocked");
  assert.deepEqual(blocked.approvals.changesRequested, ["bob"]);
  assert.ok(blocked.blockers.some((b) => /CI check failed/.test(b)));
  assert.ok(blocked.blockers.some((b) => /Changes requested/.test(b)));
});

test("merge status waits on drafts, running CI and incomplete approvals, and stays unknown while GitHub computes", () => {
  const waiting = githubMergeStatus({
    mergeable: true, mergeableState: "behind", draft: true,
    checks: [check("lint", "in_progress", null)],
    reviews: [review("alice", "APPROVED")],
    requestedReviewers: [],
    requiredApprovals: { required: 2, known: true },
  });
  assert.equal(waiting.readiness, "waiting");
  assert.equal(waiting.approvals.approved.length, 1);
  assert.ok(waiting.blockers.some((b) => /draft/i.test(b)));
  assert.ok(waiting.blockers.some((b) => /behind/.test(b)));
  assert.ok(waiting.blockers.some((b) => /1 more approval/.test(b)));

  const unknown = githubMergeStatus({
    mergeable: null, mergeableState: "unknown", draft: false,
    checks: [check("lint", "completed", "success")],
    reviews: [], requestedReviewers: [], requiredApprovals: { required: 0, known: true },
  });
  assert.equal(unknown.readiness, "unknown");
  assert.ok(unknown.mergeability.computing);

  const ready = githubMergeStatus({
    mergeable: true, mergeableState: "clean", draft: false,
    checks: [check("lint", "completed", "success"), check("coverage", "completed", "skipped")],
    reviews: [review("alice", "APPROVED"), review("bot", "APPROVED", "Bot")],
    requestedReviewers: [],
    requiredApprovals: { required: 1, known: true },
  });
  assert.equal(ready.readiness, "ready");
  assert.deepEqual(ready.approvals.approved, ["alice"]);
  assert.equal(ready.blockers.length, 0);
});

test("unread required-review rules do not invent a zero-approval gate", () => {
  const status = githubMergeStatus({
    mergeable: true, mergeableState: "clean", draft: false,
    checks: [check("lint", "completed", "success")],
    reviews: [], requestedReviewers: ["bob"], requiredApprovals: { required: null, known: false },
  });
  assert.equal(status.approvals.requiredKnown, false);
  assert.equal(status.approvals.required, null);
  assert.equal(status.readiness, "ready");
});

test("OpenReview verdict can block or wait even when GitHub is ready", () => {
  assert.equal(mergeReadiness("ready", "changes"), "blocked");
  assert.equal(mergeReadiness("ready", "fixes"), "blocked");
  assert.equal(mergeReadiness("ready", "incomplete"), "waiting");
  assert.equal(mergeReadiness("ready", "ready"), "ready");
  assert.equal(mergeReadiness("conflicts", "ready"), "conflicts");
  assert.equal(mergeReadiness("blocked", "incomplete"), "blocked");
  const ready = githubMergeStatus({
    mergeable: true, mergeableState: "clean", draft: false,
    checks: [check("lint", "completed", "success")],
    reviews: [], requestedReviewers: [], requiredApprovals: { required: 0, known: true },
  });
  assert.deepEqual(mergeBlockers(ready, "changes"), ["OpenReview: needs changes"]);
  assert.deepEqual(mergeBlockers(ready, "incomplete"), ["OpenReview: review incomplete"]);
  assert.deepEqual(mergeBlockers(ready, "ready"), []);
});
