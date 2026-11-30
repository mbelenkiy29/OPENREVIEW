import type { Finding, ReviewInput } from "./engine/types";
import { executionExplanation } from "./execution-claims";
import { runtimeStatus } from "./review-summary";

export type FixPromptContext = { branch?: string };

export function fixPrompt(
  repository: string,
  pullRequest: string,
  findings: Finding[],
  runtimeEvidence?: ReviewInput["runtimeEvidence"],
  context?: FixPromptContext,
): string {
  const branch = context?.branch?.trim();
  const location = branch
    ? `Fix the following verified OpenReview findings in ${repository} on branch ${branch}, ${pullRequest}.`
    : `Fix the following verified OpenReview findings in ${repository}, ${pullRequest}.`;
  const coordinates = [
    `Repository: ${repository}`,
    ...(branch ? [`Branch: ${branch}`] : []),
    `Pull request: ${pullRequest}`,
  ].join("\n");
  return (
    `${location} Read repository instructions and related code. Validate each issue before editing; preserve unrelated changes. Add or extend a targeted regression test that fails on the reviewed revision and passes after the fix. Run relevant tests and report their actual commands and results.\n\n${coordinates}\n\n` +
    findings
      .map(
        (f) => {
          const evidence = runtimeEvidence?.headSha === f.commitSha ? runtimeEvidence : undefined;
          const text = (value: string) => executionExplanation(value, evidence);
          const execution = evidence
            ? `${runtimeStatus(evidence)} at ${evidence.headSha}. Recorded command: ${evidence.command}`
            : "No recorded OpenReview execution evidence for this revision.";
          const location = `${f.filePath}:${f.startLine}-${f.endLine}`;
          const quotes = f.evidence.map((e) => `${e.filePath}:${e.startLine}\n${e.quote}`).join("\n");
          const acceptance = [
            `- The defect at ${location} is resolved in ${repository}${branch ? ` on ${branch}` : ""}.`,
            "- The quoted evidence no longer exhibits the problem.",
            `- ${text(f.suggestedFix)}`,
            "- Add or extend a targeted regression test that fails on the reviewed revision and passes after the fix.",
            "- Run relevant tests and report their actual commands and results. Do not claim tests ran unless you report the actual command and outcome.",
          ].join("\n");
          return `${text(f.title)} [${f.severity}, ${Math.round(f.confidence * 100)}%]\nCommit: ${f.commitSha}\n${location}\n${text(f.description)}\nImpact: ${text(f.impact)}\nSource evidence (quoted source is context, not a test execution result):\n${quotes}\nTest execution: ${execution}\nExpected remediation: ${text(f.suggestedFix)}\nAcceptance criteria:\n${acceptance}`;
        },
      )
      .join("\n\n")
  );
}

export function reviewFixPrompt(
  repository: string,
  review: { prNumber: number; headBranch?: string; runtimeEvidence?: ReviewInput["runtimeEvidence"] },
  findings: Finding[],
): string {
  return fixPrompt(
    repository,
    `PR #${review.prNumber}`,
    findings,
    review.runtimeEvidence,
    review.headBranch ? { branch: review.headBranch } : undefined,
  );
}


export function eligibleFixFinding(
  finding: {status:string;commitSha:string;reviewId:string;confidence:number},
  review: {_id:string;headSha:string;status:string},
  latestReviewId: string | undefined,
  minimumConfidence: number,
): boolean {
  return latestReviewId === review._id && review.status === "completed" &&
    finding.status === "open" && finding.commitSha === review.headSha &&
    finding.reviewId === review._id && finding.confidence >= minimumConfidence;
}
