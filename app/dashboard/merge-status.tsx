import { Icon, type IconName } from "../ui/icons";
import {
  checkFailed,
  checkRunning,
  mergeBlockers,
  mergeReadiness,
  mergeReadinessLabels,
  type MergeCheck,
  type MergeReadiness,
  type MergeStatusSnapshot,
} from "../../src/merge-status";
import { verdictLabels, type Verdict } from "../../src/verdict";

const readinessChip: Record<MergeReadiness, [string, IconName]> = {
  ready: ["completed", "check"],
  blocked: ["failed", "x"],
  waiting: ["pending", "circleNotch"],
  conflicts: ["failed", "warning"],
  unknown: ["", "circleDashed"],
  closed: ["", "gitPullRequest"],
  merged: ["completed", "gitMerge"],
};

function chip(kind: string, icon: IconName, label: string, key?: string) {
  return <span key={key} className={"status-chip " + kind}><Icon name={icon} />{label}</span>;
}

function checkRows(checks: MergeCheck[]) {
  if (!checks.length) return <p className="muted">No checks reported for this revision.</p>;
  return <ul className="checks">{checks.map((c) => {
    const ok = c.status === "completed" && c.conclusion && !checkFailed(c);
    return <li key={c.name}>
      <span className={"status-chip " + (checkRunning(c) ? "pending" : ok ? "completed" : "failed")}><Icon name={checkRunning(c) ? "circleNotch" : ok ? "check" : "x"} /></span>
      <span>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}{c.description && <small className="meta">{c.description}</small>}</span>
      <span className="muted">{checkRunning(c) ? c.status.replaceAll("_", " ") : c.conclusion}</span>
    </li>;
  })}</ul>;
}

function approvalsLabel(status: MergeStatusSnapshot) {
  const { required, requiredKnown, incomplete, approved, changesRequested } = status.approvals;
  if (changesRequested.length) return `${changesRequested.length} requested changes`;
  if (!requiredKnown || required === null) return approved.length ? `${approved.length} approval${approved.length === 1 ? "" : "s"}` : "Approvals unknown";
  const noun = required === 1 ? "approval" : "approvals";
  return incomplete ? `${approved.length} of at least ${required} ${noun}` : `${approved.length} of ${required} ${noun}`;
}

function approvalsTone(status: MergeStatusSnapshot): [string, IconName] {
  const { required, requiredKnown, incomplete, approved, changesRequested } = status.approvals;
  if (changesRequested.length) return ["failed", "x"];
  if (!requiredKnown || required === null || incomplete) return approved.length ? ["pending", "circleNotch"] : ["", "circleDashed"];
  if (required === 0) return ["completed", "check"];
  return approved.length >= required ? ["completed", "check"] : ["pending", "circleNotch"];
}

function ApprovalsChip({ status }: { status: MergeStatusSnapshot }) {
  const [tone, icon] = approvalsTone(status);
  return chip(tone, icon, approvalsLabel(status));
}

function ciLabel(checks: MergeCheck[]) {
  const failing = checks.filter(checkFailed).length;
  if (failing) return failing === 1 ? "CI failed" : `CI failed (${failing})`;
  if (checks.some(checkRunning)) return "CI running";
  if (!checks.length) return "No CI checks";
  return "CI passed";
}

export function MergeStatusFacts({
  status,
  verdict,
}: {
  status: MergeStatusSnapshot | null;
  verdict?: Verdict;
}) {
  if (!status && !verdict) return null;
  const facts = [];
  if (status) {
    const failing = status.checks.filter(checkFailed).length;
    const running = status.checks.some(checkRunning);
    facts.push(chip(failing ? "failed" : running ? "pending" : status.checks.length ? "completed" : "", failing ? "x" : running ? "circleNotch" : status.checks.length ? "check" : "circleDashed", ciLabel(status.checks), "ci"));
    facts.push(chip(
      status.prState === "merged" ? "completed" : status.prState === "closed" ? "" : status.mergeability.conflicts ? "failed" : status.mergeability.computing ? "pending" : "completed",
      status.prState === "closed" ? "gitPullRequest" : status.mergeability.conflicts ? "warning" : status.mergeability.computing ? "circleNotch" : "gitMerge",
      status.prState === "merged" ? "Merged" : status.prState === "closed" ? "Closed" : status.mergeability.conflicts ? "Conflicts" : status.mergeability.computing ? "Checking mergeability" : status.mergeability.draft ? "Draft" : "No conflicts",
      "merge",
    ));
    facts.push(<ApprovalsChip key="approvals" status={status} />);
  }
  if (verdict) facts.push(chip(verdict === "ready" ? "completed" : verdict === "incomplete" ? "pending" : "failed", verdict === "ready" ? "check" : verdict === "incomplete" ? "circleDashed" : "warning", verdictLabels[verdict], "verdict"));
  return <>{facts}</>;
}

export function MergeStatusPanel({
  status,
  verdict,
  staleVerdict,
  available,
}: {
  status: MergeStatusSnapshot | null;
  verdict?: Verdict;
  staleVerdict?: boolean;
  available: boolean;
}) {
  const github = status?.readiness ?? "unknown";
  const combined = mergeReadiness(github, verdict);
  const [kind, icon] = readinessChip[combined];
  const blockers = mergeBlockers(status, verdict);
  const githubOnly = "shown for GitHub repositories.";
  return (
    <div className="merge-status">
      <div className="merge-status-grid">
        <article className="merge-status-card">
          <h3>Merge</h3>
          {chip(kind, icon, mergeReadinessLabels[combined])}
          {blockers.length ? <ul className="merge-status-blockers">{blockers.map((b) => <li key={b}>{b}</li>)}</ul> : <p className="muted">{combined === "ready" ? "No GitHub or OpenReview blockers on this revision." : "The OpenReview verdict is included with the GitHub merge conditions."}</p>}
        </article>
        <article className="merge-status-card">
          <h3>Conflicts</h3>
          {!status ? <p className="muted">{available ? "Could not read mergeability from GitHub." : `Mergeability is ${githubOnly}`}</p>
            : chip(
              status.prState === "merged" ? "completed" : status.prState === "closed" ? "" : status.mergeability.conflicts ? "failed" : status.mergeability.computing ? "pending" : "completed",
              status.prState === "closed" ? "gitPullRequest" : status.mergeability.conflicts ? "warning" : "gitMerge",
              status.prState === "merged" ? "Merged" : status.prState === "closed" ? "Closed" : status.mergeability.conflicts ? "Conflicts with the base branch" : status.mergeability.computing ? "GitHub is still computing mergeability" : status.mergeability.draft ? "Draft · not merged" : "No conflicts",
            )}
        </article>
        <article className="merge-status-card">
          <h3>Approvals</h3>
          {!status ? <p className="muted">{available ? "Could not read reviews from GitHub." : `Required reviews are ${githubOnly}`}</p>
            : <>
              <ApprovalsChip status={status} />
              {status.approvals.approved.length > 0 && <p className="muted">Approved by {status.approvals.approved.join(", ")}</p>}
              {status.approvals.requested.length > 0 && <p className="muted">Requested: {status.approvals.requested.join(", ")}</p>}
              {(status.approvals.incomplete || !status.approvals.requiredKnown) && <p className="muted">The App cannot read every required-review rule for this branch, so the count may be a lower bound.</p>}
            </>}
        </article>
        <article className="merge-status-card">
          <h3>OpenReview</h3>
          {verdict ? chip(verdict === "ready" ? "completed" : verdict === "incomplete" ? "pending" : "failed", verdict === "ready" ? "check" : verdict === "incomplete" ? "circleDashed" : "warning", verdictLabels[verdict])
            : staleVerdict ? <p className="muted">OpenReview last reviewed a different revision. Re-review this head to include a verdict in merge status.</p>
            : <p className="muted">No OpenReview verdict yet.</p>}
          <p className="muted">Computed from the score, unresolved findings and coverage of the reviewed revision. It does not merge the pull request.</p>
        </article>
      </div>
      <div className="merge-status-checks">
        <h3>CI checks{status ? ` (${status.checks.length})` : ""}</h3>
        {status ? checkRows(status.checks) : <p className="muted">{available ? "Could not read checks from GitHub." : `Checks are ${githubOnly}`}</p>}
      </div>
    </div>
  );
}
