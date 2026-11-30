import { internalMutation, internalQuery, query } from "./_generated/server";
import { v } from "convex/values";
import { audit, authorizeRepository } from "./auth";
import { requireContextReader, requireFindingReader } from "./repositoryContext";
import { rateLimit } from "./rateLimit";
import { findingExportRestricted, githubIssueHosted, linearIssueFilingEnabled, restrictedFindingExportHelp, type IssueTarget } from "../src/create-issue";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";

const pendingWindow = 2 * 60_000;
const target = v.union(v.literal("github"), v.literal("linear"));

async function issuesPermission(ctx: QueryCtx, repo: Doc<"repositories">): Promise<"write" | "read" | "unknown"> {
  if (repo.installationId === undefined) return "unknown";
  const installation = await ctx.db.query("githubInstallations").withIndex("by_installation", (q) => q.eq("installationId", repo.installationId!)).unique();
  if (!installation?.permissions) return "unknown";
  return installation.permissions.issues === "write" ? "write" : "read";
}

function githubKind(repo: Doc<"repositories">, kind?: string) {
  return githubIssueHosted(repo.connectionId ? kind : undefined);
}

export const availability = query({
  args: { token: v.string(), findingId: v.id("findings") },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) throw new Error("Finding not found");
    const { repo, user } = await authorizeRepository(ctx, a.token, finding.repositoryId);
    await requireFindingReader(ctx, user._id, finding);
    const connection = repo.connectionId ? await ctx.db.get(repo.connectionId) : null;
    return {
      github: githubKind(repo, connection?.kind),
      permission: await issuesPermission(ctx, repo),
      linear: linearIssueFilingEnabled(finding.organizationId),
      filedIssue: finding.filedIssue?.url ? finding.filedIssue : undefined,
    };
  },
});

export const prepare = internalMutation({
  args: { token: v.string(), findingId: v.id("findings"), target: v.optional(target) },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) throw new Error("Finding not found");
    const { user, repo } = await authorizeRepository(ctx, a.token, finding.repositoryId, true);
    const review = await ctx.db.get(finding.reviewId);
    if (review) await requireContextReader(ctx, user._id, review);
    await requireFindingReader(ctx, user._id, finding);
    await rateLimit(ctx, `finding-issue:${user._id}`, 10);
    if (!repo.enabled) throw new Error("Repository disabled");
    const chosen: IssueTarget = a.target ?? "github";
    if (chosen === "linear" && !linearIssueFilingEnabled(finding.organizationId)) throw new Error("Linear issue filing is not configured on this deployment.");
    if (chosen === "github") {
      const connection = repo.connectionId ? await ctx.db.get(repo.connectionId) : null;
      if (!githubKind(repo, connection?.kind)) throw new Error("GitHub issues can be opened from GitHub App repositories.");
    }
    await audit(ctx, finding.organizationId, user._id, "finding_issue.requested", `${finding._id}:${chosen}`);
    return { userId: user._id, target: chosen };
  },
});

export const finding = internalQuery({ args: { findingId: v.id("findings") }, handler: async (ctx, a) => ctx.db.get(a.findingId) });

async function userForGithubLogin(ctx: QueryCtx, login: string) {
  const linked = await ctx.db.query("identities").withIndex("by_provider_login", (q) => q.eq("provider", "github").eq("login", login)).first();
  if (linked) return linked.userId;
  return (await ctx.db.query("users").withIndex("by_login", (q) => q.eq("login", login)).take(5)).find((u) => u.githubId !== undefined)?._id;
}

// Dashboard create already checked requireFindingReader. Comment-thread filing only has a GitHub
// login, so a finding that cites another repository must map that login to a workspace member who
// can read those sources — otherwise quoted evidence would leave the workspace.
export const assertExportable = internalQuery({
  args: { findingId: v.id("findings"), userId: v.optional(v.id("users")), author: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) throw new Error("Finding not found");
    const review = await ctx.db.get(finding.reviewId);
    let userId = a.userId;
    if (!userId && a.author) {
      const mapped = await userForGithubLogin(ctx, a.author);
      if (mapped) {
        const member = await ctx.db.query("organizationMembers").withIndex("by_org_user", (q) => q.eq("organizationId", finding.organizationId).eq("userId", mapped)).unique();
        if (member) userId = mapped;
      }
    }
    if (!findingExportRestricted(finding, review)) return { userId };
    if (!userId) throw new Error(restrictedFindingExportHelp);
    if (review) await requireContextReader(ctx, userId, review);
    await requireFindingReader(ctx, userId, finding);
    return { userId };
  },
});

export const comment = internalQuery({
  args: { reviewId: v.id("reviews"), fingerprint: v.string() },
  handler: async (ctx, a) => {
    const comments = await ctx.db.query("reviewComments").withIndex("by_review", (q) => q.eq("reviewId", a.reviewId)).take(200);
    const match = comments.find((c) => c.fingerprint === a.fingerprint && typeof c.githubId === "number");
    return match && typeof match.githubId === "number" ? match.githubId : undefined;
  },
});

export const claim = internalMutation({
  args: { findingId: v.id("findings"), target: target },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) throw new Error("Finding not found");
    if (finding.filedIssue?.url && finding.filedIssue.identifier) return { existing: finding.filedIssue };
    if (finding.filedIssue && !finding.filedIssue.url && Date.now() - finding.filedIssue.createdAt < pendingWindow)
      throw new Error("OpenReview is already opening an issue for this finding");
    await ctx.db.patch(finding._id, { filedIssue: { provider: a.target, createdAt: Date.now() }, updatedAt: Date.now() });
    return { claimed: true as const };
  },
});

export const complete = internalMutation({
  args: { findingId: v.id("findings"), userId: v.optional(v.id("users")), provider: target, url: v.string(), identifier: v.string(), reused: v.boolean() },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) return;
    await ctx.db.patch(finding._id, { filedIssue: { provider: a.provider, url: a.url, identifier: a.identifier, createdAt: finding.filedIssue?.createdAt ?? Date.now() }, updatedAt: Date.now() });
    await audit(ctx, finding.organizationId, a.userId, a.reused ? "finding_issue.reused" : "finding_issue.opened", `${finding._id}: ${a.identifier} ${a.url}`.slice(0, 300));
  },
});

export const fail = internalMutation({
  args: { findingId: v.id("findings"), userId: v.optional(v.id("users")), detail: v.string(), keepPending: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const finding = await ctx.db.get(a.findingId);
    if (!finding) return;
    if (!a.keepPending && !finding.filedIssue?.url) await ctx.db.patch(finding._id, { filedIssue: undefined, updatedAt: Date.now() });
    await audit(ctx, finding.organizationId, a.userId, "finding_issue.skipped", `${finding._id}: ${a.detail.slice(0, 300)}`);
  },
});

export const recordPermissions = internalMutation({
  args: { installationId: v.number(), permissions: v.record(v.string(), v.string()) },
  handler: async (ctx, a) => {
    const installation = await ctx.db.query("githubInstallations").withIndex("by_installation", (q) => q.eq("installationId", a.installationId)).unique();
    if (installation) await ctx.db.patch(installation._id, { permissions: a.permissions, permissionsCheckedAt: Date.now() });
  },
});
