import type { Verdict } from "./verdict";

export type MergeCheck = {
  name: string;
  status: string;
  conclusion: string | null;
  url?: string;
  description?: string;
};

export type MergeApprovals = {
  required: number | null;
  requiredKnown: boolean;
  incomplete: boolean;
  approved: string[];
  changesRequested: string[];
  requested: string[];
};

export type Mergeability = {
  mergeable: boolean | null;
  state: string;
  conflicts: boolean;
  computing: boolean;
  draft: boolean;
};

export type PullRequestState = "open" | "closed" | "merged";

export type MergeReadiness = "ready" | "blocked" | "waiting" | "conflicts" | "unknown" | "closed" | "merged";

export type MergeStatusSnapshot = {
  headSha: string;
  prState: PullRequestState;
  checks: MergeCheck[];
  mergeability: Mergeability;
  approvals: MergeApprovals;
  readiness: MergeReadiness;
  blockers: string[];
};

export const passingConclusions = new Set(["success", "neutral", "skipped"]);

export function checkFailed(check: Pick<MergeCheck, "status" | "conclusion">) {
  return check.status === "completed" && Boolean(check.conclusion) && !passingConclusions.has(check.conclusion!);
}

export function checkRunning(check: Pick<MergeCheck, "status">) {
  return check.status !== "completed";
}

export function latestHumanReviews<T extends { state: string; user: { login: string; type: string } }>(reviews: T[]) {
  const latest = new Map<string, string>();
  for (const review of reviews) {
    if (review.user.type === "Bot" || !["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) continue;
    latest.set(review.user.login, review.state);
  }
  return latest;
}

export function githubMergeStatus(input: {
  headSha?: string;
  prState?: PullRequestState;
  mergeable: boolean | null;
  mergeableState: string;
  draft: boolean;
  checks: MergeCheck[];
  reviews: { state: string; user: { login: string; type: string } }[];
  requestedReviewers: string[];
  requiredApprovals: { required: number | null; known: boolean; incomplete?: boolean };
}): MergeStatusSnapshot {
  const prState = input.prState ?? "open";
  const latest = latestHumanReviews(input.reviews);
  const approved = [...latest].filter(([, state]) => state === "APPROVED").map(([login]) => login);
  const changesRequested = [...latest].filter(([, state]) => state === "CHANGES_REQUESTED").map(([login]) => login);
  const incomplete = input.requiredApprovals.incomplete === true;
  const approvals: MergeApprovals = {
    required: input.requiredApprovals.known ? input.requiredApprovals.required : null,
    requiredKnown: input.requiredApprovals.known,
    incomplete,
    approved,
    changesRequested,
    requested: input.requestedReviewers,
  };
  const mergeableState = input.mergeableState.toLowerCase();
  const conflicts = prState === "open" && (input.mergeable === false || mergeableState === "dirty");
  const computing = prState === "open" && (input.mergeable === null || mergeableState === "unknown");
  const mergeability: Mergeability = {
    mergeable: input.mergeable,
    state: mergeableState,
    conflicts,
    computing,
    draft: input.draft,
  };
  const failing = input.checks.filter(checkFailed);
  const running = input.checks.some(checkRunning);
  const missingApprovals = approvals.requiredKnown && approvals.required !== null && approved.length < approvals.required;
  // A readable count from one source is a lower bound: do not treat it as the full gate.
  const incompleteBound = incomplete && approvals.requiredKnown && approvals.required !== null;
  const blockers: string[] = [];
  if (prState === "merged") blockers.push("Pull request is merged");
  else if (prState === "closed") blockers.push("Pull request is closed");
  if (input.draft && prState === "open") blockers.push("Pull request is a draft");
  if (conflicts) blockers.push("Merge conflicts");
  if (prState === "open" && mergeableState === "behind") blockers.push("Branch is behind the base");
  if (changesRequested.length) blockers.push(`Changes requested by ${changesRequested.join(", ")}`);
  if (missingApprovals) {
    const need = approvals.required! - approved.length;
    blockers.push(`Needs ${need} more approval${need === 1 ? "" : "s"}`);
  }
  if (incompleteBound) blockers.push("Required-review count may be incomplete");
  if (failing.length) blockers.push(failing.length === 1 ? "CI check failed" : `${failing.length} CI checks failed`);
  else if (running) blockers.push("CI checks still running");
  if (prState === "open" && !conflicts && !failing.length && !running && mergeableState === "blocked") blockers.push("GitHub reports the pull request as blocked");
  if (computing) blockers.push("GitHub is still computing mergeability");

  const waiting = input.draft || running || mergeableState === "behind" || missingApprovals || incompleteBound;
  let readiness: MergeReadiness = "ready";
  if (prState === "merged") readiness = "merged";
  else if (prState === "closed") readiness = "closed";
  else if (conflicts) readiness = "conflicts";
  else if (failing.length || changesRequested.length || mergeableState === "blocked") readiness = "blocked";
  else if (waiting) readiness = "waiting";
  else if (computing) readiness = "unknown";
  else if (input.mergeable === false) readiness = "conflicts";

  return { headSha: input.headSha ?? "", prState, checks: input.checks, mergeability, approvals, readiness, blockers };
}

const readinessRank: Record<MergeReadiness, number> = { merged: 0, closed: 0, conflicts: 1, blocked: 2, waiting: 3, unknown: 4, ready: 5 };

export function mergeReadiness(github: MergeReadiness, verdict?: Verdict): MergeReadiness {
  if (github === "closed" || github === "merged") return github;
  const review: MergeReadiness | undefined = verdict === "changes" || verdict === "fixes" ? "blocked" : verdict === "incomplete" ? "waiting" : verdict === "ready" ? "ready" : undefined;
  if (!review) return github;
  return readinessRank[github] <= readinessRank[review] ? github : review;
}

export function mergeVerdict(status: MergeStatusSnapshot | null, reviewHeadSha?: string, verdict?: Verdict): Verdict | undefined {
  if (!verdict) return undefined;
  if (!status) return verdict;
  return reviewHeadSha && status.headSha === reviewHeadSha ? verdict : undefined;
}

export function reviewBlockers(verdict?: Verdict): string[] {
  if (verdict === "changes") return ["OpenReview: needs changes"];
  if (verdict === "fixes") return ["OpenReview: merge after fixes"];
  if (verdict === "incomplete") return ["OpenReview: review incomplete"];
  return [];
}

export function mergeBlockers(status: MergeStatusSnapshot | null, verdict?: Verdict): string[] {
  return [...(status?.blockers ?? []), ...reviewBlockers(verdict)];
}

export const mergeReadinessLabels: Record<MergeReadiness, string> = {
  ready: "Ready to merge",
  blocked: "Blocked",
  waiting: "Waiting",
  conflicts: "Conflicts",
  unknown: "Merge status unknown",
  closed: "Closed",
  merged: "Merged",
};
