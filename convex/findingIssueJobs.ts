"use node";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { provider } from "./scm";
import { Github } from "../src/github";
import { Gitea } from "../src/gitea";
import {
  createLinearIssue,
  findingDashboardUrl,
  findingIssueBody,
  findingIssueTitle,
  findLinearIssue,
  issuesWriteHelp,
  linearIssueFilingConfig,
  linearIssueFilingEnabled,
  linearIssueUncertain,
  type FindingIssueDraft,
  type IssueTarget,
} from "../src/create-issue";
import type { Doc } from "./_generated/dataModel";

function draft(finding: Doc<"findings">): FindingIssueDraft {
  return {
    title: finding.title,
    severity: finding.severity,
    category: finding.category,
    filePath: finding.filePath,
    startLine: finding.startLine,
    endLine: finding.endLine,
    description: finding.description,
    impact: finding.impact,
    suggestedFix: finding.suggestedFix,
    evidence: finding.evidence,
    fingerprint: finding.fingerprint,
  };
}

function githubClient(scm: Awaited<ReturnType<typeof provider>>): Github | null {
  return scm instanceof Github && !(scm instanceof Gitea) ? scm : null;
}

export const run = internalAction({
  args: {
    findingId: v.id("findings"),
    target: v.union(v.literal("github"), v.literal("linear")),
    userId: v.optional(v.id("users")),
    author: v.optional(v.string()),
  },
  handler: async (ctx, a): Promise<{ url: string; identifier: string; provider: IssueTarget; reused: boolean } | { skipped: string }> => {
    const claimed = await ctx.runMutation(internal.findingIssues.claim, { findingId: a.findingId, target: a.target });
    const existing = "existing" in claimed ? claimed.existing : undefined;
    if (existing?.url && existing.identifier)
      return { url: existing.url, identifier: existing.identifier, provider: existing.provider, reused: true };
    const finding = await ctx.runQuery(internal.findingIssues.finding, { findingId: a.findingId });
    if (!finding) return { skipped: "Finding not found" };
    const data = await ctx.runQuery(internal.repositories.data, { repositoryId: finding.repositoryId });
    let userId = a.userId;
    try {
      const gate = await ctx.runQuery(internal.findingIssues.assertExportable, { findingId: a.findingId, userId: a.userId, author: a.author });
      userId = a.userId ?? gate.userId;
      if (a.target === "linear") {
        const config = linearIssueFilingConfig();
        if (!config || !linearIssueFilingEnabled(finding.organizationId)) throw new Error("Linear issue filing is not configured on this deployment.");
        const recovered = await findLinearIssue(config, finding.fingerprint);
        if (recovered) {
          await ctx.runMutation(internal.findingIssues.complete, { findingId: finding._id, userId, provider: "linear", url: recovered.url, identifier: recovered.identifier, reused: true });
          return { url: recovered.url, identifier: recovered.identifier, provider: "linear", reused: true };
        }
        try {
          const created = await createLinearIssue(config, {
            title: findingIssueTitle(finding),
            description: findingIssueBody(draft(finding), {
              dashboard: findingDashboardUrl(process.env.APP_URL, finding.reviewId),
            }),
            severity: finding.severity,
          });
          await ctx.runMutation(internal.findingIssues.complete, { findingId: finding._id, userId, provider: "linear", url: created.url, identifier: created.identifier, reused: false });
          return { url: created.url, identifier: created.identifier, provider: "linear", reused: false };
        } catch (error) {
          const found = await findLinearIssue(config, finding.fingerprint).catch(() => null);
          if (found) {
            await ctx.runMutation(internal.findingIssues.complete, { findingId: finding._id, userId, provider: "linear", url: found.url, identifier: found.identifier, reused: true });
            return { url: found.url, identifier: found.identifier, provider: "linear", reused: true };
          }
          const detail = error instanceof Error ? error.message : "Could not open an issue";
          await ctx.runMutation(internal.findingIssues.fail, { findingId: finding._id, userId, detail, keepPending: linearIssueUncertain(error) });
          return { skipped: detail };
        }
      }
      const scm = await provider(ctx, data.repo);
      const github = githubClient(scm);
      if (!github) throw new Error("GitHub issues can be opened from GitHub App repositories.");
      if (github.permissions && data.repo.installationId) await ctx.runMutation(internal.findingIssues.recordPermissions, { installationId: data.repo.installationId, permissions: github.permissions });
      const commentId = await ctx.runQuery(internal.findingIssues.comment, { reviewId: finding.reviewId, fingerprint: finding.fingerprint });
      const created = await github.createFindingIssue(data.repo.fullName, finding.prNumber, draft(finding), {
        comment: commentId ? github.reviewCommentUrl(data.repo.fullName, finding.prNumber, commentId) : undefined,
        dashboard: findingDashboardUrl(process.env.APP_URL, finding.reviewId),
      });
      if ("skipped" in created) throw new Error(created.skipped);
      await ctx.runMutation(internal.findingIssues.complete, { findingId: finding._id, userId, provider: "github", url: created.url, identifier: created.identifier, reused: created.reused });
      return { url: created.url, identifier: created.identifier, provider: "github", reused: created.reused };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Could not open an issue";
      await ctx.runMutation(internal.findingIssues.fail, { findingId: finding._id, userId, detail });
      return { skipped: detail.includes("Issues: Read and write") ? issuesWriteHelp : detail };
    }
  },
});

export const create = action({
  args: { token: v.string(), findingId: v.id("findings"), target: v.optional(v.union(v.literal("github"), v.literal("linear"))) },
  handler: async (ctx, a): Promise<{ url: string; identifier: string; provider: IssueTarget; reused: boolean } | { skipped: string }> => {
    const prepared = await ctx.runMutation(internal.findingIssues.prepare, { token: a.token, findingId: a.findingId, target: a.target });
    return ctx.runAction(internal.findingIssueJobs.run, { findingId: a.findingId, target: prepared.target, userId: prepared.userId });
  },
});
