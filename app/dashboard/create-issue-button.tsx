"use client";
import { useActionState } from "react";
import { createFindingIssue } from "./actions";
import type { IssueTarget } from "../../src/create-issue";

type Filed = { provider: IssueTarget; url?: string; identifier?: string };

export function CreateIssueButton({
  findingId,
  github,
  linear,
  filed,
  compact,
}: {
  findingId: string;
  github: boolean;
  linear: boolean;
  filed?: Filed;
  compact?: boolean;
}) {
  const [state, action, pending] = useActionState(createFindingIssue, {});
  const opened = state.url ? { url: state.url, identifier: state.identifier, provider: state.provider } : filed?.url ? filed : undefined;
  if (opened?.url) {
    const label = opened.identifier || (opened.provider === "linear" ? "Linear issue" : "GitHub issue");
    return <p role="status">{compact ? null : "Tracked as "}<a href={opened.url} target="_blank" rel="noreferrer">{label}</a></p>;
  }
  if (!github && !linear) return null;
  const both = github && linear;
  return <div className="fix-control">
    <form action={action}>
      <input type="hidden" name="findingId" value={findingId} />
      {both ? <><label className="sr-only" htmlFor={`issue-target-${findingId}`}>Issue tracker</label><select id={`issue-target-${findingId}`} name="target" defaultValue="github"><option value="github">GitHub</option><option value="linear">Linear</option></select></>
        : <input type="hidden" name="target" value={linear ? "linear" : "github"} />}
      <button className="primary" disabled={pending}>{pending ? "Opening…" : linear && !github ? "Create Linear issue" : "Create issue"}</button>
    </form>
    {state.error && <p role="alert" className="error">{state.error}</p>}
  </div>;
}
