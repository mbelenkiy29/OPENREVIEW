import { findingSchema } from "../../../src/engine/types";
import { incompleteScoreLabel, verdictLabels } from "../../../src/verdict";
import Link from "next/link";
import { ReviewMarkdown } from "../markdown";
import { ScrollTable } from "../scroll-table";
import { ReviewError } from "../review-error";

import { MermaidDiagram } from "../mermaid";
import { fixPrompt } from "../../../src/fix-prompt";
import { cancelReview, retryP4Answer, reviewAgain } from "../actions";
import { Copy } from "../live";
import { FixButton } from "../fix-button";
import { CreateIssueButton } from "../create-issue-button";
import { githubIssueHosted } from "../../../src/create-issue";
import { PullList, PullSidebar, SeverityTags, StatusChip } from "../pulls";
import { SidebarKeys, PullActions } from "../pull-list-client";
import { PullDiscussion } from "../pull-discussion";
import { PullChat } from "../pull-chat";
import { CatalogReview } from "../catalog-sync";
import { RuntimeReview, ApprovalReview } from "../runtime";
import { CodeTab } from "../code-tab";
import { when, ago } from "./shared";
import { findingCounts } from "../../../src/priority";
import { SubNav } from "../tabs";
import { Icon, type IconName } from "../../ui/icons";
import type { DashboardContext } from "../load";

export function ReviewsSection({ ctx }: { ctx: DashboardContext }) {
  const { checks, data, detail, diagnostics, filters, isAdmin, organization, personalAgent, pull, repoLabel, repoName, user } = ctx;
  const sep = <span className="sep" aria-hidden>·</span>;
  const diffStats = pull && <>{pull.changedFiles !== undefined && <>{sep}{pull.changedFiles} {pull.changedFiles === 1 ? "file" : "files"}</>}{pull.additions !== undefined && <>{sep}<span className="chip diffstat"><span className="add">+{pull.additions.toLocaleString("en-US")}</span> <span className="del">−{(pull.deletions ?? 0).toLocaleString("en-US")}</span></span></>}</>;
  // Dashboard actions go to GitHub.com as the developer; other providers keep their own UI for them.
  const canAct = Boolean(pull && !data.repositories.find((r) => r._id === pull.repositoryId)?.connectionId);
  const counts = detail ? findingCounts(detail.findings) : {};
  const fixable = detail ? detail.findings.filter((f) => f.canFix).length : 0;
  const tab = filters.tab === "activity" ? "discussion" : ["review", "code", "discussion"].includes(filters.tab ?? "") ? filters.tab : filters.diff === "1" ? "code" : "overview";
  const tabs: [string, React.ReactNode, IconName][] = [["overview", "Overview", "fileText"], ["review", <>Review <SeverityTags counts={counts} /></>, "bug"], ["discussion", "Discussion", "chatCircleText"], ["code", "Code", "code"]];
  const failing = checks?.filter((c) => c.conclusion && !["success", "neutral", "skipped"].includes(c.conclusion)).length ?? 0, running = checks?.some((c) => c.status !== "completed");
  const ci = checks && checks.length > 0 && <span className={"status-chip " + (failing ? "failed" : running ? "pending" : "completed")}><Icon name={failing ? "x" : running ? "circleNotch" : "check"} />{failing ? "CI failed" : running ? "CI running" : "CI passed"}</span>;
  // Greptile's card with a header strip: an icon and a mono label, the content below a hairline.
  const section = (title: string, icon: IconName, body: React.ReactNode, open = true) => <details className="ov-section" open={open}><summary><Icon name={icon} /><span className="ov-title">{title}</span><Icon name="caretDown" /></summary><div className="ov-body">{body}</div></details>;
  const here = detail ? `/dashboard/pulls/${detail.review._id}` : pull ? `/dashboard/pulls/pr/${pull._id}` : "";
  const chatOpen = Boolean(pull && filters.chat === "1");
  const tabQuery = filters.tab ? `tab=${encodeURIComponent(filters.tab)}` : "";
  const chatLink = pull && <Link className="button" data-chat-toggle aria-pressed={chatOpen} href={`${here}?${chatOpen ? tabQuery : `chat=1${tabQuery ? "&" + tabQuery : ""}`}`}><Icon name="chatCircleText" /> Chat with PR</Link>;
  const github = (url?: string) => url && <>{sep}<a href={url} target="_blank" rel="noreferrer">GitHub ↗</a></>;
  const checkRows = checks && checks.length > 0 && <ul className="checks">{checks.map((c) => { const ok = c.status === "completed" && c.conclusion && ["success", "neutral", "skipped"].includes(c.conclusion); return <li key={c.name}><span className={"status-chip " + (c.status !== "completed" ? "pending" : ok ? "completed" : "failed")}><Icon name={c.status !== "completed" ? "circleNotch" : ok ? "check" : "x"} /></span><span>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.name}</a> : c.name}{c.description && <small className="meta">{c.description}</small>}</span><span className="muted">{c.status !== "completed" ? c.status.replaceAll("_", " ") : c.conclusion}</span></li>; })}</ul>;
  return (
          (detail || pull ? (
            <div className={"pull-detail" + (chatOpen ? " with-chat" : "")}>
              <PullSidebar token={user.token} organizationId={organization._id} repositories={data.repositories} filters={filters} currentId={pull?._id} />
              <div className="pull-main">
              <SidebarKeys />
              {filters.acted && <p role="status">{filters.acted}</p>}
              {filters.actionError && <p role="alert">{filters.actionError}</p>}
            {!detail && pull ? (
              <>
                <div className="title-row">
                  <h2 className="pull-title"><span className="muted">#{pull.number}</span> {pull.title}</h2>
                  <div className="title-actions">{chatLink}{pull.canRequest && <CatalogReview repositoryId={pull.repositoryId} prNumber={pull.number} revision={pull.headSha} baseRevision={pull.baseSha} />}</div>
                </div>
                <p className="meta">
                  {repoName(pull.repositoryId)}{sep}{pull.author} updated <time dateTime={new Date(pull.updatedAt).toISOString()} title={when(pull.updatedAt)}>{ago(pull.updatedAt)}</time>
                  {sep}<span className="chip" title={pull.headSha}>{pull.headSha.slice(0, 7)}</span>{diffStats}{github(pull.url)}
                </p>
                <section className="status-card" aria-label="Review status">
                  <div className="facts">
                    {pull.isDraft && <span>PR is in draft mode</span>}
                    <span className="status-chip"><Icon name="circleDashed" />{pull.state === "open" ? "Not reviewed yet" : `${pull.state[0].toUpperCase() + pull.state.slice(1)} without a review`}</span>
                    {ci}
                  </div>
                  <div className="actions">{canAct && <PullActions pullRequestId={pull._id} head={pull.headSha} state={pull.state} draft={pull.isDraft} />}</div>
                </section>
              </>
            ) : detail && (
            <>
              <div className="title-row">
                <h2 className="pull-title"><span className="muted">#{detail.review.prNumber}</span> {detail.review.title ?? "Awaiting PR ingestion"}</h2>
                <div className="title-actions">
                  {chatLink}
                  {!["completed", "failed", "cancelled", "skipped"].includes(detail.review.status) && <form action={cancelReview}><input type="hidden" name="reviewId" value={detail.review._id} /><button>Cancel review</button></form>}
                  {detail.review.nativeP4&&isAdmin&&detail.review.status==="failed"&&detail.review.resultStorageId&&<form action={reviewAgain}><input type="hidden" name="reviewId" value={detail.review._id}/><input type="hidden" name="fresh" value="true"/><button>Re-review current shelf</button></form>}{(!detail.review.nativeP4||isAdmin)&&<form action={reviewAgain}><input type="hidden" name="reviewId" value={detail.review._id}/><button aria-label={detail.review.nativeP4?undefined:"Re-review current PR"}>{detail.review.nativeP4?(detail.review.status==="failed"&&detail.review.resultStorageId?"Retry saved publication":"Re-review current shelf"):<><span aria-hidden>↻</span> Re-review</>}</button></form>}
                </div>
              </div>
              <p className="meta">
                {repoName(detail.review.repositoryId)}{sep}{detail.review.author ?? "unknown"} reviewed{" "}
                <time dateTime={new Date(detail.review.createdAt).toISOString()} title={when(detail.review.createdAt)}>{ago(detail.review.createdAt)}</time>
                {detail.review.headBranch && <>{sep}<span className="chip">{detail.review.headBranch}</span> → {detail.review.baseBranch}</>}
                {sep}<span className="chip" title={detail.review.headSha}>{detail.review.headSha.slice(0, 7)}</span>
                {diffStats}{pull && <>{sep}{pull.reviewCount} {pull.reviewCount === 1 ? "review" : "reviews"}</>}{github(detail.review.prUrl)}
              </p>
              {detail.latestReviewId && detail.latestReviewId !== detail.review._id && (
                <p role="status">
                  You’re viewing a historical review.{" "}
                  <Link href={`/dashboard/pulls/${detail.latestReviewId}`}>View latest review</Link>
                </p>
              )}
              {detail.review.error && (
                <ReviewError error={detail.review.error} alert/>
              )}
              {detail.retryPending&&<p role="status">Retry {detail.review.retryAt ? "scheduled for "+when(detail.review.retryAt) : "pending"}. The review will update automatically.</p>}
              <section className="status-card" aria-label="Review status">
                <div className="facts">
                  <StatusChip pr={{ latest: detail.review }} latest={{ status: detail.review.status }} />
                  {pull?.isDraft && <span>PR is in draft mode</span>}
                  {detail.review.verdict === "incomplete" ? <span>{incompleteScoreLabel}</span> : detail.review.reviewScore && <span title={detail.review.reviewScore.reason}>{detail.review.reviewScore.value}/5</span>}
                  {ci}
                  {detail.review.approvalAssessment && detail.review.approvalAssessment.risk !== "unknown" && <span className={"impact " + detail.review.approvalAssessment.risk}>{detail.review.approvalAssessment.risk[0].toUpperCase() + detail.review.approvalAssessment.risk.slice(1)} impact</span>}
                </div>
                <div className="actions">
                  {canAct && pull && <PullActions pullRequestId={pull._id} head={pull.headSha} state={pull.state} draft={pull.isDraft} />}
                  {detail.canFix && fixable > 0 && <FixButton compact reviewId={detail.review._id} agent={personalAgent} label={`Fix ${fixable} ${fixable === 1 ? "issue" : "issues"}`} />}
                </div>
              </section>
              <SubNav label="Review sections" active={tab ?? "overview"} items={tabs.map(([key, label, icon]): [string, string, React.ReactNode, IconName] => [key, `/dashboard/pulls/${detail.review._id}${key === "overview" ? "" : "?tab=" + key}`, label, icon])} />
              {tab === "overview" && <>
              {detail.review.approvalAssessment && section("Change impact", "gauge", <>
                <p><strong className={"impact " + detail.review.approvalAssessment.risk}>{detail.review.approvalAssessment.risk[0].toUpperCase() + detail.review.approvalAssessment.risk.slice(1)}:</strong> {detail.review.approvalAssessment.reason}</p>
                <p className="muted">Classified from what the change touches, independent of findings · {Math.round(detail.review.approvalAssessment.confidence*100)}% confidence. Approval also requires the configured policy and current provider checks.</p>
                {detail.review.coverageLimits?.map(limit=><p key={limit} className="muted">{limit}</p>)}
              </>)}
              {section("Pull Request Info", "gitPullRequest", <div className="pr-info">
                <div className="pr-info-box">
                  <h3>Review summary</h3>
                  <div className="pr-info-scroll">
                    {detail.review.verdict === "incomplete" ? <p><strong>Confidence Score: {incompleteScoreLabel}</strong></p> : detail.review.reviewScore && <p><strong>Confidence Score: {detail.review.reviewScore.value}/5</strong> · {detail.review.reviewScore.reason}</p>}
                    {detail.review.verdict && <p className="muted">{verdictLabels[detail.review.verdict]} · computed from the score, unresolved findings and review coverage</p>}
                    <ReviewMarkdown>
                      {detail.review.summary ??
                        (detail.review.status === "failed" ? "No summary was generated. Review the error above before retrying." : detail.review.status === "cancelled" ? "This review was cancelled before a summary was generated." : detail.review.status === "skipped" ? "This pull request was skipped by your review settings; the reason is under Processing lifecycle." : "The summary will appear when analysis finishes.")}
                    </ReviewMarkdown>
                  </div>
                </div>
                <div className="pr-info-box">
                  <h3>CI Checks{checks ? ` (${checks.length})` : ""}</h3>
                  {checkRows || <p className="muted">{checks ? "No checks reported for this revision." : "Checks are shown for GitHub repositories."}</p>}
                </div>
              </div>)}
              {section("Diagram", "graph", diagnostics && diagnostics.diagrams.length > 0 ? <MermaidDiagram code={diagnostics.diagrams[0]}/> : <p className="muted">No diagram was generated for this change.</p>)}
              {section("Review details", "listChecks", <>
                {detail.review.modeDecision && <p className="muted">Review tier: <strong>{detail.review.modeDecision.mode}</strong> ({detail.review.modeDecision.source === "settings" ? "configured" : `requested by ${detail.review.modeDecision.source}`}{detail.review.modeDecision.capped ? `; ${detail.review.modeDecision.requested} was capped by the workspace limit` : ""})</p>}
                {detail.review.aiAuthored && <p role="note">Written by a coding agent: <strong>{detail.review.aiAuthored.agent}</strong> ({detail.review.aiAuthored.detail}){detail.review.aiAuthored.model ? <> · reviewed with <code>{detail.review.aiAuthored.model}</code></> : null}</p>}
                <RuntimeReview token={user.token} reviewId={detail.review._id} evidence={detail.review.runtimeEvidence}/>{detail.review.nativeP4?<p>Automatic approval is not available for Perforce reviews.</p>:<ApprovalReview token={user.token} reviewId={detail.review._id}/>}
                <p className="muted repository-identity">{repoLabel(detail.review.repositoryId)}</p>
                <p className="muted">
                  Started {when(detail.review.createdAt)} · {detail.review.status === "cancelled" ? "Cancelled" : detail.review.status === "skipped" ? "Skipped" : "Finished"}{" "}
                  {detail.review.finishedAt
                    ? when(detail.review.finishedAt)
                    : ["completed","failed","cancelled","skipped"].includes(detail.review.status) ? "Time not recorded" : "In progress"}{" "}
                  · Models: {detail.review.models || [...new Set(detail.modelCalls.map(call => call.model))].join(", ") || "Not called yet"}
                </p>
              </>, false)}
              </>}
              {tab === "review" && <>
              {!detail.historicalFindingsAvailable && detail.review.resultStorageId && <p role="status">Historical finding snapshots are unavailable for this review. An administrator can recover them from the saved review result.</p>}
              {section("Findings", "bug", detail.findings.length ? <>
                {detail.canFix && <p className="findings-tools">
                  <Copy value={fixPrompt(repoName(detail.review.repositoryId), `PR #${detail.review.prNumber}`, detail.findings.filter((finding) => finding.canFix).map((finding) => ({ ...findingSchema.parse(finding), agent: finding.agent, fingerprint: finding.fingerprint, commitSha: finding.commitSha })), detail.review.runtimeEvidence)} label="Copy Fix All prompt" />
                  <Link href={`/fix/${detail.review._id}`}>More ways to fix: cloud agents, deep links, Devin, fix pull request</Link>
                </p>}
                {detail.findings.map((finding) => (
                  <details key={finding._id} className="finding-card" open>
                    <summary><SeverityTags counts={findingCounts([finding])} /><span className="finding-title">{finding.title}</span></summary>
                    <div className="finding-body">
                      <ReviewMarkdown>{finding.description}</ReviewMarkdown>
                      {finding.question && <p><strong>Question for the author:</strong> {finding.question}</p>}
                      <p><strong>How this was verified:</strong> {Math.round(finding.confidence * 100)}% confidence at this revision{finding.outsideDiff ? "; outside the changed code (summary only, not posted inline)" : ""}. Impact: {finding.impact}</p>
                      {finding.evidence.map((e, index) => (
                        <div key={index} className="snippet">
                          <div className="snippet-head"><span>{e.filePath}:{e.startLine}</span>{e.sourceUrl && <a href={e.sourceUrl} target="_blank" rel="noreferrer">{e.repository ? e.repository + " · " : ""}{e.revision?.slice(0, 8)} ↗</a>}</div>
                          <pre>{e.quote}</pre>
                        </div>
                      ))}
                      {finding.generatedTest && <details><summary>Generated test: {finding.generatedTest.status}{finding.generatedTest.exitCode !== undefined && finding.generatedTest.exitCode !== null ? ` (exit ${finding.generatedTest.exitCode})` : ""} · never committed</summary><p><code>{finding.generatedTest.command}</code></p><pre>{finding.generatedTest.path}{"\n"}{finding.generatedTest.code}</pre><pre>{finding.generatedTest.output || "(no output)"}</pre></details>}
                      <p><strong>Suggested fix:</strong> {finding.suggestedFix}</p>
                      <div className="finding-foot">
                        <span className="muted">Status: {finding.currentStatus}</span>
                        {finding.canFix && <Link href={`/fix/${detail.review._id}?finding=${encodeURIComponent(finding.fingerprint)}`}>More ways to fix this</Link>}
                        {finding.canFix && <FixButton compact reviewId={detail.review._id} agent={personalAgent} findingId={finding._id} />}
                        {(data.writableRepositoryIds.includes(detail.review.repositoryId) || finding.filedIssue?.url) && <CreateIssueButton compact findingId={finding._id} github={data.writableRepositoryIds.includes(detail.review.repositoryId) && githubIssueHosted(data.repositories.find((r) => r._id === detail.review.repositoryId)?.provider?.kind)} linear={data.writableRepositoryIds.includes(detail.review.repositoryId) && (detail.linearIssueFiling || data.linearIssueFiling)} filed={finding.filedIssue?.url ? { provider: finding.filedIssue.provider, url: finding.filedIssue.url, identifier: finding.filedIssue.identifier } : undefined} />}
                      </div>
                    </div>
                  </details>
                ))}
              </> : <p className="muted">{["completed", "failed", "cancelled", "skipped"].includes(detail.review.status) ? "No verified findings for this revision." : "Findings appear when the review finishes."}</p>)}
              </>}
              {tab === "code" && <>{filters.tourError && <p role="alert">{filters.tourError}</p>}<CodeTab token={user.token} review={detail.review} filters={filters} findings={detail.findings.map((f) => ({ _id: String(f._id), title: f.title, severity: f.severity, filePath: f.filePath, startLine: f.startLine, endLine: f.endLine, description: f.description }))} /></>}
              {tab === "discussion" && <>
              {pull && <PullDiscussion token={user.token} pullRequestId={pull._id} filters={filters} canAct={canAct} />}
              <details className="activity"><summary>OpenReview activity: review history, processing, diagnostics and model calls</summary>
              <section aria-label="Review history">
                <h2>Review history</h2>
                <ol className="timeline">
                  {detail.history.page.map(r => <li key={r._id}>
                    <Link href={`/dashboard/pulls/${r._id}`} aria-current={r._id === detail.review._id ? "page" : undefined}>
                      {when(r.createdAt)} · {r.headSha} · {r.status.replaceAll("_", " ")}
                    </Link>
                    <span>{r.findingCount ?? "Pending"} findings · Score {r.reviewScore ? `${r.reviewScore.value}/5` : "not recorded"}</span>
                  </li>)}
                </ol>
                {!detail.history.isDone && <Link href={`/dashboard/pulls/${detail.review._id}?historyCursor=${encodeURIComponent(detail.history.continueCursor)}`}>Older reviews</Link>}
                {filters.historyCursor && <Link href={`/dashboard/pulls/${detail.review._id}`}>Latest reviews</Link>}
              </section>
              <section>
                <h2>Processing lifecycle</h2>
                <ol className="timeline">
                  {detail.runs.map((r) => (
                    <li key={r._id}>
                      <strong>{r.stage.replaceAll("_", " ")}</strong>
                      <span>
                        {when(r.createdAt)} {r.detail}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
              {detail.review.nativeP4&&<section aria-label="Native follow-up answers"><h2>Native follow-up answers</h2><p>Questions mentioning @openreview are discovered while native polling is enabled. Authors must link their native identity in Personal agents. Answers use the permitted sources of each author; they do not resolve findings or establish test execution.</p>{!detail.nativeConversations.length&&<p>No native questions recorded for this review.</p>}{detail.nativeConversations.map(answer=><article key={answer.id}><p><strong>@{answer.author}</strong> · {answer.status} · {answer.attempts} {answer.attempts===1?"attempt":"attempts"} · {when(answer.updatedAt)}</p><p>{answer.question}</p>{answer.error&&<p role="alert">{answer.error}</p>}{answer.answer&&<details><summary>{answer.status==="completed"?"Published answer":"Saved answer; publication not complete"}</summary><ReviewMarkdown>{answer.answer}</ReviewMarkdown></details>}{answer.replyId&&<p>Native reply #{answer.replyId}</p>}{answer.command?.requestedReviewId&&<p><a href={"/dashboard/pulls/"+answer.command.requestedReviewId}>View requested re-review</a></p>}{answer.canRetry&&<form action={retryP4Answer}><input type="hidden" name="conversationId" value={answer.id}/><button>Retry native answer</button></form>}</article>)}{detail.nativeConversationsTruncated&&<p className="muted">Showing the latest 20 native questions.</p>}</section>}
              {diagnostics&&<section aria-label="Review diagnostics"><h2>Review diagnostics</h2>{diagnostics.coverageLimits.map(limit=><p key={limit}>{limit}</p>)}{diagnostics.failedSpecialists.length>0&&<><h3>Failed specialists</h3><ul>{diagnostics.failedSpecialists.map(f=><li key={f.category}><strong>{f.category}</strong><p>{f.error}</p></li>)}</ul></>}{diagnostics.skippedFiles.length>0&&<><h3>Skipped files</h3><ul aria-label="Skipped files">{diagnostics.skippedFiles.slice(0,200).map((f,i)=><li key={i}><code>{f.path}</code> · {f.reason}</li>)}</ul>{diagnostics.skippedFiles.length>200&&<p>{diagnostics.skippedFiles.length-200} more skipped files not shown.</p>}</>}{diagnostics.agentBudget&&<p>Agent budget: {diagnostics.agentBudget.turns} turns and {diagnostics.agentBudget.toolCalls} tool calls{diagnostics.agentBudget.perHypothesis?" per hypothesis":""}</p>}{diagnostics.hypotheses.length>0&&<><h3>Hypotheses investigated</h3><ScrollTable label="Hypotheses table"><table><thead><tr><th>#</th><th>Hypothesis</th><th>Location</th><th>Status</th><th>Tool calls</th><th>Reported</th></tr></thead><tbody>{diagnostics.hypotheses.map(h=><tr key={h.id}><td>{h.id}</td><td>{h.claim}</td><td><code>{h.filePath}:{h.startLine}</code></td><td>{h.status}{h.stopReason&&h.status!=="completed"?" · "+h.stopReason:""}</td><td>{h.toolCalls}</td><td>{h.reported}</td></tr>)}</tbody></table></ScrollTable></>}<h3>Suppressed candidates</h3>{diagnostics.suppressions.length?<ul>{diagnostics.suppressions.map((s,i)=><li key={i}><strong>{s.title}</strong> · {s.agent}<p>{s.reason}</p></li>)}</ul>:<p>No suppressed candidates.</p>}</section>}
              <h2>Model calls</h2>
              <ScrollTable label="Model calls table">
                <table>
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Model</th>
                      <th>Tokens</th>
                      <th>Duration</th>
                      <th>Cost</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.modelCalls.map((c) => (
                      <tr key={c._id}>
                        <td>{c.task}</td>
                        <td>{c.model}</td>
                        <td>{c.inputTokens + c.outputTokens}</td>
                        <td>{(c.latencyMs / 1000).toFixed(1)}s</td>
                        <td>${c.estimatedCost.toFixed(4)}</td>
                        <td>
                          {c.error ? <ReviewError error={c.error}/> : c.cached ? "Cached" : "Completed"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollTable>
              </details>
              </>}
            </>
            )}
              </div>
              {chatOpen && pull && <PullChat token={user.token} organizationId={organization._id} pull={pull} repository={data.repositories.find((r) => r._id === pull.repositoryId)} filters={filters} here={here} />}
            </div>
          ) : (
            <>
              <PullList login={user.user.login} admin={isAdmin} live={ctx.active} token={user.token} organizationId={organization._id} repositories={data.repositories} filters={filters} />
            </>
          ))
  );
}
