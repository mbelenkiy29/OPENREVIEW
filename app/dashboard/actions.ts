"use server";
import {scopeSettingsFromForm} from "../../src/scope-settings-form";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { fixPrompt } from "../../src/fix-prompt";
import { pullActionSchema } from "../../src/pull-actions";
import { pullChatReturn, withSelectedContext } from "../../src/pull-chat";
import { actionError, performPullAction, pullIntentCookie } from "../../src/pull-actions-server";
import { findingSchema } from "../../src/engine/types";
import { redirect } from "next/navigation";
import { z } from "zod";
import { randomBytes, createHash } from "node:crypto";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { backend, cookieOptions, current, seal } from "../../src/server";
import { notify } from "../../src/toast";
import { agentIntentCookie, isCloudAgent, localAgents } from "../../src/fix-agents";
import { githubCredentials, linkInstallation } from "../../src/github-link";
import { installReturnPath, linkHref } from "../../src/github-install";
import { decryptCredential, encryptCredential } from "../../src/credentials";
import { createDevinSession, validDevinKey } from "../../src/devin";
import { fixHandoffPrompt } from "../../src/fix-handoff";
import {approvalPolicySchema} from "../../src/approval";
import {runtimePolicySchema} from "../../src/runtime-policy";
import {approvalDefaults,runtimeDefaults,sectionLayoutFromForm} from "../../src/review-settings";
import { REFERRAL_PAYOUT_REVIEW_CENTS, formatMoney, parseMoneyInput, stripeHostedUrl } from "../../src/referrals";
import { safeNext } from "../../src/identity";

const text = (f: FormData, key: string) => z.string().parse(f.get(key) ?? "");
export async function saveApprovalPolicy(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{
  const {token}=await current(),scope=text(form,"scope");
  if(scope!=="organization"&&!/^(team|repository):[a-z0-9]+$/.test(scope))throw new Error("Invalid policy scope");
  const lines=(key:string)=>text(form,key).split("\n").map(s=>s.trim()).filter(Boolean);
  const checks=lines("requiredChecks").map(line=>{const parts=line.split("|").map(s=>s.trim());if(parts.length>2)throw new Error("Use check name | optional App ID");return {name:parts[0],...(parts[1]?{appId:Number(parts[1])}:{})};});
  const policy=approvalPolicySchema.safeParse(form.get("inherit")==="true"?approvalDefaults:{enabled:form.has("enabled"),maximumRisk:text(form,"maximumRisk"),excludedPaths:lines("excludedPaths"),excludedAuthors:lines("excludedAuthors"),requiredChecks:checks});
  if(!policy.success)return {error:policy.error.issues.map(i=>i.path.includes("appId")?"Required check App IDs must be positive integers.":i.message).join("; ")};
  await backend().mutation(api.approvals.save,{token,organizationId:text(form,"organizationId") as Id<"organizations">,...(scope.startsWith("team:")?{teamId:scope.slice(5) as Id<"teams">}:{}),...(scope.startsWith("repository:")?{repositoryId:scope.slice(11) as Id<"repositories">}:{}),inherit:form.get("inherit")==="true",policy:policy.data});
  revalidatePath("/dashboard");return {saved:true};
 }catch(e){return {error:userMessage(e,"Could not save approval policy")};}
}
export async function saveRuntimePolicy(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{
  const {token}=await current(),scope=text(form,"scope");
  if(scope!=="organization"&&!/^(team|repository):[a-z0-9]+$/.test(scope))throw new Error("Invalid policy scope");
  const policy=runtimePolicySchema.safeParse(form.get("inherit")==="true"?runtimeDefaults:{enabled:form.get("enabled")==="on",image:text(form,"image").trim(),command:text(form,"command"),timeout:Number(text(form,"timeout")),requiredForApproval:form.get("requiredForApproval")==="true",generatedTests:form.get("generatedTests")==="true",testCommand:text(form,"testCommand").trim()});
  if(!policy.success)return {error:policy.error.issues.map(i=>i.message).join("; ")};
  await backend().mutation(api.runtime.save,{token,organizationId:text(form,"organizationId") as Id<"organizations">,...(scope.startsWith("team:")?{teamId:scope.slice(5) as Id<"teams">}:{}),...(scope.startsWith("repository:")?{repositoryId:scope.slice(11) as Id<"repositories">}:{}),inherit:form.get("inherit")==="true",policy:policy.data});
  revalidatePath("/dashboard");return {saved:true};
 }catch(e){return {error:userMessage(e,"Could not save runtime policy")};}
}
export async function createRuntimeWorker(_state:{error?:string;credential?:string;url?:string},form:FormData):Promise<{error?:string;credential?:string;url?:string}>{
 try{
  const {token}=await current(),credential="orw_"+randomBytes(32).toString("hex");
  await backend().mutation(api.runtime.worker,{token,organizationId:text(form,"organizationId") as Id<"organizations">,name:text(form,"name"),hash:createHash("sha256").update(credential).digest("hex")});
  revalidatePath("/dashboard");return {credential,url:process.env.NEXT_PUBLIC_CONVEX_SITE_URL??""};
 }catch(e){return {error:userMessage(e,"Could not create worker")};}
}
// Organization Settings → CI Cost: start a CI audit of one repository (admins; convex/ciAudits.ts).
export async function requestCiAudit(form: FormData) {
  const { token } = await current();
  try {
    await backend().mutation(api.ciAudits.request, { token, repositoryId: text(form, "repositoryId") as Id<"repositories"> });
    await notify("CI audit started. It takes a minute or two.");
  } catch (error) {
    await notify(`Couldn’t start the CI audit: ${userMessage(error, "please try again")}`, "error");
  }
  revalidatePath("/dashboard/organization/ci");
}
// Organization Settings → CI Cost: the spend guard's budget, critical workflows and alert channel (admins).
export async function saveCiSpendGuard(form: FormData) {
  const { token } = await current();
  const budget = String(form.get("monthlyBudget") ?? "").trim();
  const critical = form.getAll("critical").map(String).flatMap((value) => {
    const [repositoryId, path] = value.split("|");
    return repositoryId && path ? [{ repositoryId: repositoryId as Id<"repositories">, path }] : [];
  });
  const channelId = String(form.get("channelId") ?? "");
  try {
    await backend().mutation(api.ciSpendGuards.save, { token, organizationId: text(form, "organizationId") as Id<"organizations">, ...(budget ? { monthlyBudget: Number(budget) } : {}), critical, dailySummary: form.get("dailySummary") === "on", ...(channelId ? { channelId: channelId as Id<"notificationChannels"> } : {}) });
    await notify("Spend guard saved.");
  } catch (error) {
    await notify(`Couldn\u2019t save the spend guard: ${userMessage(error, "please try again")}`, "error");
  }
  revalidatePath("/dashboard/organization/ci");
}
export async function revokeRuntimeWorker(form:FormData){const {token}=await current();await backend().mutation(api.runtime.revoke,{token,workerId:text(form,"workerId") as Id<"runtimeWorkers">});revalidatePath("/dashboard");}
export async function createWorkspace(form: FormData) {
  const { token } = await current();
  const id = await backend().mutation(api.users.createOrganization, {
    token,
    name: text(form, "name"),
  });
  (await cookies()).set("openreview_workspace", id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  // New workspaces go through guided setup.
  redirect("/dashboard/onboarding/connect");
}
export async function switchWorkspace(form: FormData) {
  const user = await current(),
    id = text(form, "organizationId");
  if (!user.organizations.some((o) => o._id === id))
    throw new Error("Workspace not accessible");
  (await cookies()).set("openreview_workspace", id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  (await cookies()).delete("openreview_team");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/analytics");
}
export async function switchTeam(form:FormData){
 const user=await current(),jar=await cookies(),organization=user.organizations.find(o=>o._id===jar.get("openreview_workspace")?.value)??user.organizations[0];
 if(!organization?._id)throw new Error("Workspace required");
 const teamId=text(form,"teamId"),scopes=await backend().query(api.scopes.list,{token:user.token,organizationId:organization._id});
 if(teamId&&!scopes.teams.some(t=>t._id===teamId))throw new Error("Team not accessible");
 if(teamId)jar.set("openreview_team",teamId,{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",path:"/"});else jar.delete("openreview_team");
 revalidatePath("/dashboard","layout");
 const returnTo=text(form,"returnTo");redirect(/^\/dashboard\/(analytics|repositories|code-review|context|pulls|providers|integrations|organization|account|chat)(\/([a-z-]+))?$/.test(returnTo)?returnTo:"/dashboard/analytics");
}
// "Link an existing installation": the same verified linking path the install callback uses.
export async function linkGithubInstallation(form: FormData) {
  const { token, user } = await current();
  const organizationId = text(form, "organizationId"), returnTo = installReturnPath(text(form, "returnTo"));
  const installationId = z.coerce.number().int().positive().parse(form.get("installationId"));
  const credentials = await githubCredentials();
  if (!credentials) redirect(`/api/auth/login?purpose=github-install&next=${encodeURIComponent(linkHref(organizationId, returnTo))}`);
  try {
    const linked = await linkInstallation({ token, organizationId, installationId, credentials, legacyGithubId: user.githubId });
    await notify(`Connected ${linked.account} (${linked.repositories} ${linked.repositories === 1 ? "repository" : "repositories"})`);
  } catch (error) {
    await notify(`Couldn’t link the installation: ${userMessage(error, "please try again")}`, "error");
    redirect(linkHref(organizationId, returnTo));
  }
  revalidatePath("/dashboard");
  redirect(returnTo);
}
export async function configureRepository(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.repositories.configure, {
    token,
    repositoryId: text(form, "repositoryId") as Id<"repositories">,
    enabled: text(form, "enabled") === "true",
  });
  await notify("Repository updated.");
  revalidatePath("/dashboard", "layout");
}
export async function reindex(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.repositories.reindex, {
    token,
    repositoryId: text(form, "repositoryId") as Id<"repositories">,
  });
  await notify("Re-index queued.");
  revalidatePath("/dashboard", "layout");
}
// Rule scope from the form: "repo:<id>", "team:<id>", "pattern" (with repositoryPattern) or "" (workspace);
// older forms send repositoryId only.
function ruleScopeArgs(scope: string, repositoryId: string, pattern: string) {
  if (scope.startsWith("repo:")) return { repositoryId: scope.slice(5) as Id<"repositories"> };
  if (scope.startsWith("team:")) return { teamId: scope.slice(5) as Id<"teams"> };
  if (scope === "pattern") return { repositoryPattern: pattern.trim() };
  return repositoryId && !scope ? { repositoryId: repositoryId as Id<"repositories"> } : {};
}
export async function saveRule(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.dashboard.rules, {
    token,
    organizationId: text(form, "organizationId") as Id<"organizations">,
    ...(text(form, "id") ? { id: text(form, "id") as Id<"customRules"> } : {}),
    remove: text(form, "remove") === "true",
    title: text(form, "title"),
    instructions: text(form, "instructions"),
    severity: text(form, "severity") || "medium",
    category: text(form, "category") || "rules",
    globs: text(form, "globs")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    enabled: text(form, "enabled") !== "false",
    ...ruleScopeArgs(text(form, "scope"), text(form, "repositoryId"), text(form, "repositoryPattern")),
  });
  await notify(text(form, "remove") === "true" ? "Rule deleted." : text(form, "id") ? "Rule updated successfully" : "Rule created successfully");
  revalidatePath("/dashboard", "layout");
  closeMemoryDialog(form);
}
// Forms in the Custom Context modal and drawer return to the list with the dialog closed (same-page paths only).
function closeMemoryDialog(form: FormData) {
  const back = text(form, "returnTo");
  if (/^\/dashboard\/(memory\/rules|context)(\?[\w=&%.:+~-]*)?$/.test(back)) redirect(back);
}
export async function feedback(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.dashboard.feedback, {
    token,
    findingId: text(form, "findingId") as Id<"findings">,
    value: text(form, "value"),
    comment: text(form, "comment"),
  });
  revalidatePath("/dashboard", "layout");
}
// Issues inbox: status, assignee and comments (the backend checks repository write access).
// "What's new": closing the pop-up records it, so it never opens on its own again for this person.
// Called without awaiting from the dialog's close, so a failure stays silent like analytics milestones.
export async function dismissAnnouncement(id: string) {
  const token = (await cookies()).get("openreview_session")?.value;
  if (!token || typeof id !== "string" || id.length > 100) return;
  await backend().mutation(api.announcements.dismiss, { token, id }).catch(() => undefined);
}
export async function setIssueStatus(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.issues.setStatus, { token, issueId: text(form, "issueId") as Id<"issues">, status: text(form, "status"), ...(text(form, "comment") ? { comment: text(form, "comment") } : {}) });
  revalidatePath("/dashboard", "layout");
}
export async function assignIssue(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.issues.assign, { token, issueId: text(form, "issueId") as Id<"issues">, ...(text(form, "assigneeId") ? { assigneeId: text(form, "assigneeId") as Id<"users"> } : {}) });
  revalidatePath("/dashboard", "layout");
}
export async function commentOnIssue(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.issues.comment, { token, issueId: text(form, "issueId") as Id<"issues">, body: text(form, "body") });
  revalidatePath("/dashboard", "layout");
}
export async function invite(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.users.invite, {
    token,
    organizationId: text(form, "organizationId") as Id<"organizations">,
    githubLogin: text(form, "login"),
    role: z.enum(["admin", "member", "viewer"]).parse(text(form, "role")),
  });
  revalidatePath("/dashboard", "layout");
}
export async function acceptInvitation(_state:{error?:string},form: FormData):Promise<{error?:string}> {
  let organizationId:Id<"organizations">;
  try {
    const { token } = await current();
    organizationId = await backend().mutation(api.users.acceptInvitation, {
      token,invitationId: text(form, "invitationId") as Id<"invitations">,
    });
  } catch {
    return {error:"Invitation unavailable or expired. Refresh to see current invitations."};
  }
  const jar = await cookies();
  jar.set("openreview_workspace", organizationId, {
    httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV === "production",path:"/",
  });
  jar.delete("openreview_team");
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/analytics");
}
export async function revokeInvitation(_state:{error?:string},form:FormData):Promise<{error?:string}> {
  try {
    const {token}=await current();
    await backend().mutation(api.users.revokeInvitation,{token,invitationId:text(form,"invitationId") as Id<"invitations">});
  } catch {
    return {error:"Could not revoke this invitation. Refresh and check your workspace access."};
  }
  revalidatePath("/dashboard","layout");
  return {};
}
async function endSession(to: string): Promise<never> {
  const jar = await cookies(), token = jar.get("openreview_session")?.value;
  if (token) await backend().mutation(api.identity.signOut, { token }).catch(() => undefined);
  jar.delete("openreview_session");
  jar.delete("openreview_github_setup");
  jar.delete("openreview_gitlab_setup");
  redirect(safeNext(to));
}
export async function logout() { await endSession("/"); }
export async function signOutEverywhere() {
  const { token } = await current();
  await backend().mutation(api.identity.signOutEverywhere, { token });
  const jar = await cookies();
  jar.delete("openreview_session");
  jar.delete("openreview_github_setup");
  jar.delete("openreview_gitlab_setup");
  redirect("/login?signedout=1");
}
export async function revokeSession(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.identity.revokeSession, { token, sessionId: text(form, "sessionId") as Id<"sessions"> });
  await notify("Session signed out.");
  revalidatePath("/dashboard", "layout");
}
export async function inviteByEmail(form: FormData) {
  const { token } = await current();
  let outcome = "sent";
  try { outcome = await backend().action(api.identityJobs.inviteByEmail, { token, organizationId: text(form, "organizationId") as Id<"organizations">, email: text(form, "email"), role: z.enum(["admin", "member", "viewer"]).parse(text(form, "role")) }); }
  catch { outcome = "error"; }
  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/organization/people?emailInvite=${outcome}`);
}
export async function revokeEmailInvitation(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.identity.revokeEmailInvitation, { token, invitationId: text(form, "invitationId") as Id<"emailInvitations"> });
  revalidatePath("/dashboard", "layout");
}
export async function acceptEmailInvitation(form: FormData) {
  const { token } = await current();
  const raw = text(form, "token");
  let organizationId: string;
  try { organizationId = await backend().mutation(api.identity.acceptEmailInvitation, { token, tokenHash: createHash("sha256").update(raw).digest("hex") }); }
  catch { redirect("/invite?error=1"); }
  const jar = await cookies();
  jar.set("openreview_workspace", organizationId, { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production" });
  jar.delete("openreview_team");
  redirect("/dashboard");
}
export async function cancelReview(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.reviews.cancel, {
    token,
    reviewId: text(form, "reviewId") as Id<"reviews">,
  });
  revalidatePath("/dashboard", "layout");
}
export async function saveSettings(form: FormData) {
  const { token } = await current();
  const repositoryId = text(form, "repositoryId") as Id<"repositories">;
  const previous = await backend().query(api.settings.repository, {
    token,
    repositoryId,
  });
  const list = (key: string) =>
    text(form, key)
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  await backend().mutation(api.repositories.configure, {
    token,
    repositoryId,
    enabled: previous.repo.enabled,
    settings: {
      automatic: form.has("automatic"),
      drafts: form.has("drafts"),
      rereview: form.has("rereview"),
      targetBranches: list("targetBranches"),
      ignoredBranches: list("ignoredBranches"),
      ignoredPaths: list("ignoredPaths"),
      maxComments: Number(text(form, "maxComments")),
      minimumConfidence: Number(text(form, "minimumConfidence")),
      severityThreshold: text(form, "severityThreshold"),
      categories: form.getAll("categories").map(String),
      mode: text(form, "mode"),
      model: form.has("model") ? text(form, "model") : previous.settings.model ?? "",
      instructions: text(form, "instructions"),
      commentStyle: text(form, "commentStyle"),
      reviewEngine: text(form, "reviewEngine") || previous.settings.reviewEngine || "pipeline",
      checkFailureSeverity: text(form, "checkFailureSeverity") || previous.settings.checkFailureSeverity || "off",
      checkMinimumScore: form.has("checkMinimumScore") ? Number(text(form, "checkMinimumScore")) : previous.settings.checkMinimumScore ?? 0,
      summaryPlacement: text(form, "summaryPlacement") || previous.settings.summaryPlacement || "description",
      triggerLabels: form.has("triggerLabels") ? list("triggerLabels") : previous.settings.triggerLabels ?? [],
      excludedAuthors: form.has("excludedAuthors") ? list("excludedAuthors") : previous.settings.excludedAuthors ?? [],
      maxFiles: form.has("maxFiles") ? Number(text(form, "maxFiles")) : previous.settings.maxFiles ?? 0,
      maxChangedLines: form.has("maxChangedLines") ? Number(text(form, "maxChangedLines")) : previous.settings.maxChangedLines ?? 0,
      strictness: form.has("strictness") ? Number(text(form, "strictness")) : previous.settings.strictness ?? 0,
      lockedKeys: form.has("lockedConfigured") ? form.getAll("lockedKeys").map(String) : previous.settings.lockedKeys ?? [],
      autoApproveConventions: form.has("conventionsConfigured") ? form.has("autoApproveConventions") : previous.settings.autoApproveConventions ?? false,
      fixPullRequests: form.has("fixConfigured") ? form.has("fixPullRequests") : previous.settings.fixPullRequests ?? false,
      autofix: form.has("fixConfigured") ? form.has("autofix") : previous.settings.autofix ?? false,
      threadReplies: form.has("threadRepliesConfigured") ? form.has("threadReplies") : previous.settings.threadReplies ?? true,
      securityScan: form.has("securityScanConfigured") ? form.has("securityScan") : previous.settings.securityScan ?? true,
      aiAuthoredModel: form.has("aiAuthoredModel") ? text(form, "aiAuthoredModel").trim() : previous.settings.aiAuthoredModel ?? "",
      maxReviewTier: form.has("maxReviewTier") ? text(form, "maxReviewTier") : previous.settings.maxReviewTier ?? "deep",
      ...Object.fromEntries((["agentTurns", "agentToolCalls", "hypothesisTurns", "hypothesisToolCalls"] as const).map((key) => [key, form.has(key) ? Number(text(form, key) || 0) : previous.settings[key] ?? 0])),
      summarySections:form.has("summaryConfigured")?form.getAll("summarySections").map(String):previous.settings.summarySections,
      hideFooter:form.has("summaryConfigured")?form.has("hideFooter"):previous.settings.hideFooter??false,
      sectionLayout:form.has("summaryConfigured")?sectionLayoutFromForm(form):previous.settings.sectionLayout??{},
    },
  });
  await notify("Review settings saved.");
  revalidatePath("/dashboard", "layout");
}
export async function setMinutesPerFinding(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.analytics.setMinutesPerFinding, { token, organizationId: text(form, "organizationId") as Id<"organizations">, minutes: Number(text(form, "minutes")) }); await notify("Time-saved estimate updated."); }
  catch { await notify("Only workspace admins can change the estimate (1–480 minutes).", "error"); }
  revalidatePath("/dashboard", "layout");
}
export async function startCheckout(form: FormData) {
  const { token } = await current();
  let url: string;
  try { url = await backend().action(api.billingJobs.checkout, { token, organizationId: text(form, "organizationId") as Id<"organizations">, plan: z.enum(["starter", "pro"]).catch("starter").parse(text(form, "plan")) }); }
  catch { redirect("/dashboard/organization/billing?billing=error"); }
  redirect(url);
}
export async function changePlan(form: FormData) {
  const { token } = await current();
  try { await backend().action(api.billingJobs.changePlan, { token, organizationId: text(form, "organizationId") as Id<"organizations">, plan: z.enum(["starter", "pro"]).parse(text(form, "plan")) }); await notify("Plan change requested. It shows here once Stripe confirms it."); }
  catch (e) { await notify(backendMessage(e, "Could not change the plan."), "error"); }
  revalidatePath("/dashboard/organization/billing");
}
export async function applyReferralCode(form: FormData) {
  const { token } = await current();
  const code = String(form.get("code") ?? "").trim();
  if (!code) return;
  try { const result = await backend().mutation(api.referrals.applyCode, { token, organizationId: text(form, "organizationId") as Id<"organizations">, code }); await notify(result.ok ? "Referral code applied." : result.error, result.ok ? "success" : "error"); }
  catch (e) { await notify(backendMessage(e, "Could not apply the referral code."), "error"); }
  revalidatePath("/dashboard", "layout");
}
export async function redeemReferralCredit(form: FormData) {
  const { token } = await current(), amount = parseMoneyInput(form.get("amount"));
  if (amount === null) await notify("Enter an amount in dollars, like 25 or 25.50.", "error");
  else try { const result = await backend().mutation(api.referrals.requestCredit, { token, organizationId: text(form, "organizationId") as Id<"organizations">, amount }); await notify(result.ok ? "Credit requested. It appears on the workspace’s next invoice." : result.error, result.ok ? "success" : "error"); }
  catch (e) { await notify(backendMessage(e, "Could not apply the credit."), "error"); }
  revalidatePath("/dashboard", "layout");
}
// Cash payouts: each step needs a sign-in from the last 15 minutes. With an older session the backend
// answers signIn, and this session ends so the sign-in page (which says why) asks again and returns to Referrals.
// Stripe links are followed only to Stripe-hosted https pages.
async function payoutStep(step: () => Promise<{ ok: true; url?: string; review?: boolean } | { ok: false; error: string; signIn?: string }>, done: string, fallback: string) {
  let result;
  try { result = await step(); }
  catch (e) { await notify(backendMessage(e, fallback), "error"); return revalidatePath("/dashboard", "layout"); }
  if (!result.ok) { if (result.signIn) await endSession(result.signIn); await notify(result.error, "error"); return revalidatePath("/dashboard", "layout"); }
  if (result.url !== undefined) { const url = stripeHostedUrl(result.url); if (url) redirect(url); await notify(fallback, "error"); }
  else await notify(result.review ? `Cash-out requested. OpenReview reviews cash-outs that bring your total over ${formatMoney(REFERRAL_PAYOUT_REVIEW_CENTS)} in 30 days before sending them.` : done);
  revalidatePath("/dashboard", "layout");
}
export async function startReferralPayoutSetup(form: FormData) {
  const { token } = await current();
  await payoutStep(() => backend().action(api.referralJobs.startPayoutSetup, { token, country: text(form, "country") }), "", "Could not open Stripe payout setup.");
}
export async function requestReferralPayout(form: FormData) {
  const { token } = await current(), amount = parseMoneyInput(form.get("amount"));
  if (amount === null) { await notify("Enter an amount in dollars, like 50 or 50.25.", "error"); return revalidatePath("/dashboard", "layout"); }
  await payoutStep(() => backend().mutation(api.referrals.requestPayout, { token, amount }), "Cash-out requested. Stripe sends it to your bank on your payout schedule.", "Could not cash out.");
}
export async function openReferralPayoutDashboard() {
  const { token } = await current();
  await payoutStep(() => backend().action(api.referralJobs.payoutDashboardLink, { token }), "", "Could not open the Stripe dashboard.");
}
// "Ask an admin" on the usage banner: emails the workspace's owners and admins (once a day per member).
export async function requestUpgrade(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.notifications.requestUpgrade, { token, organizationId: text(form, "organizationId") as Id<"organizations"> }); await notify("Asked your workspace admins to upgrade."); }
  catch (error) { await notify(`Couldn’t send the request: ${userMessage(error, "try again tomorrow")}`, "error"); }
}
export async function openBillingPortal(form: FormData) {
  const { token } = await current();
  let url: string;
  try { url = await backend().action(api.billingJobs.portal, { token, organizationId: text(form, "organizationId") as Id<"organizations"> }); }
  catch { redirect("/dashboard/organization/billing?billing=error"); }
  redirect(url);
}
export async function setSpendingCap(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.billing.setSpendingCap, { token, organizationId: text(form, "organizationId") as Id<"organizations">, capUsd: Number(text(form, "capUsd")) }); await notify("Extra usage cap saved."); }
  catch { await notify("Could not save the extra usage cap.", "error"); }
  revalidatePath("/dashboard/organization/billing");
}
export async function setWorkspaceModel(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.scopes.setWorkspaceModel, { token, organizationId: text(form, "organizationId") as Id<"organizations">, model: text(form, "model") }); await notify("Model saved."); }
  catch { await notify("Could not save the model.", "error"); }
  revalidatePath("/dashboard/code-review/model");
}
export async function saveSlackChannel(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.notifications.saveChannel, { token, organizationId: text(form, "organizationId") as Id<"organizations">, channelId: text(form, "channelId"), repositoryIds: form.getAll("repositoryIds").map(String) as Id<"repositories">[], events: form.getAll("events").map(String), qa: form.has("qa") });
  await notify("Slack channel linked.");
  revalidatePath("/dashboard", "layout");
}
export async function removeSlackChannel(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.notifications.removeChannel, { token, channelId: text(form, "channelId") as Id<"notificationChannels"> });
  revalidatePath("/dashboard", "layout");
}
export async function disconnectSlack(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.notifications.disconnectSlack, { token, organizationId: text(form, "organizationId") as Id<"organizations"> });
  revalidatePath("/dashboard", "layout");
}
export async function saveNotificationPreferences(form: FormData) {
  const { token } = await current();
  const level = z.enum(["off", "mine", "all"]);
  await backend().mutation(api.notifications.savePreferences, { token, organizationId: text(form, "organizationId") as Id<"organizations">, reviewCompleted: level.parse(text(form, "reviewCompleted")), highSeverity: level.parse(text(form, "highSeverity")) });
  await notify("Email preferences saved.");
  revalidatePath("/dashboard", "layout");
}
export async function setNotificationEmail(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.notifications.setEmail, { token, organizationId: text(form, "organizationId") as Id<"organizations">, email: text(form, "email") });
  revalidatePath("/dashboard", "layout");
}
export async function askChat(form: FormData) {
  const { token } = await current();
  const threadId = text(form, "threadId"), pullRequestId = text(form, "pullRequestId"), back = pullChatReturn(text(form, "return"));
  const result = await backend().mutation(api.chat.ask, { token, organizationId: text(form, "organizationId") as Id<"organizations">, ...(threadId ? { threadId: threadId as Id<"chatThreads"> } : {}), ...(pullRequestId && !threadId ? { pullRequestId: pullRequestId as Id<"pullRequests"> } : {}), repositoryIds: form.getAll("repositoryIds").map(String).slice(0, 5) as Id<"repositories">[], question: withSelectedContext(text(form, "question"), text(form, "context")) });
  // Chat with PR answers in the panel beside the pull request it was asked from.
  const tab = ["review", "discussion", "code"].includes(text(form, "tab")) ? `&tab=${text(form, "tab")}` : "";
  redirect(back ? `${back}?chat=1&chatThread=${result.threadId}${tab}` : `/dashboard/chat?thread=${result.threadId}`);
}
export async function deleteChatThread(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.chat.deleteThread, { token, threadId: text(form, "threadId") as Id<"chatThreads"> });
  redirect("/dashboard/chat");
}
export async function editPreference(form: FormData) {
  const { token } = await current();
  const scope = text(form, "scope");
  await backend().mutation(api.memory.editPreference, { token, preferenceId: text(form, "preferenceId") as Id<"learnedPreferences">, ...(form.has("instruction") ? { instruction: text(form, "instruction") } : {}), ...(scope ? { scope: z.enum(["repo", "team", "workspace"]).parse(scope) } : {}) });
  await notify("Preference updated.");
  revalidatePath("/dashboard", "layout");
}
// Rule assistant: requests run in the background; every suggestion waits for an admin decision.
const backendMessage = (e: unknown, fallback: string) => /Uncaught Error: ([^\n]+?)(?:\s+at |\n|$)/.exec(e instanceof Error ? e.message : "")?.[1] ?? fallback;
// Local checks read well as they are; Convex errors carry request IDs and stack frames, so only their message is shown.
const userMessage = (e: unknown, fallback: string) => e instanceof Error && !/\[Request ID/.test(e.message) ? e.message : backendMessage(e, fallback);
export async function requestRuleAssistant(form: FormData) {
  const { token } = await current();
  const kind = z.enum(["draft", "refine", "suggest"]).parse(text(form, "kind"));
  try {
    await backend().mutation(api.ruleAssistant.request, { token, organizationId: text(form, "organizationId") as Id<"organizations">, kind, ...(kind === "draft" ? { description: text(form, "description"), ...ruleScopeArgs(text(form, "scope"), "", text(form, "repositoryPattern")) } : {}) });
    await notify("The rule assistant is working. Refresh in a moment to review its suggestions.");
  } catch (e) { await notify(backendMessage(e, "The rule assistant could not start."), "error"); }
  revalidatePath("/dashboard", "layout");
  closeMemoryDialog(form);
}
export async function decideRuleSuggestion(form: FormData) {
  const { token } = await current();
  const optional = (key: string) => form.has(key) ? { [key]: text(form, key) } : {};
  try {
    const result = await backend().mutation(api.ruleAssistant.decide, { token, suggestionId: text(form, "suggestionId") as Id<"ruleSuggestions">, decision: z.enum(["approved", "rejected"]).parse(text(form, "decision")), ...optional("title"), ...optional("instructions"), ...optional("severity") });
    await notify(result.status === "stale" ? "That rule changed after the suggestion was made, so the suggestion was closed. Run the assistant again." : result.status === "approved" ? "Rule saved." : "Suggestion dismissed.");
  } catch (e) { await notify(backendMessage(e, "Could not save this suggestion."), "error"); }
  revalidatePath("/dashboard", "layout");
}
export async function editLearnedRule(form: FormData) {
  const { token } = await current();
  const scope = text(form, "scope"), status = text(form, "status");
  await backend().mutation(api.memory.editLearnedRule, { token, ruleId: text(form, "ruleId") as Id<"learnedRules">, ...(form.has("text") ? { text: text(form, "text") } : {}), ...(scope ? { scope: z.enum(["repo", "team", "workspace"]).parse(scope) } : {}), ...(status ? { status: z.enum(["approved", "rejected", "disabled", "suggested"]).parse(status) } : {}) });
  await notify("Convention updated.");
  revalidatePath("/dashboard", "layout");
}
export async function deleteLearnedRule(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.memory.deleteLearnedRule, { token, ruleId: text(form, "ruleId") as Id<"learnedRules"> });
  await notify("Convention deleted.");
  revalidatePath("/dashboard", "layout");
}
export async function decideConvention(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.conventions.decide, { token, ruleId: text(form, "ruleId") as Id<"learnedRules">, decision: z.enum(["approved", "rejected", "disabled", "suggested"]).parse(text(form, "decision")) });
  await notify("Convention updated.");
  revalidatePath("/dashboard", "layout");
}
export async function resetPreference(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.settings.resetPreference, {
    token,
    preferenceId: text(form, "preferenceId") as Id<"learnedPreferences">,
  });
  await notify("Preference deleted.");
  revalidatePath("/dashboard", "layout");
}
export async function setPreferenceEnabled(form:FormData){
 const {token}=await current();await backend().mutation(api.settings.setPreferenceEnabled,{token,preferenceId:text(form,"preferenceId") as Id<"learnedPreferences">,enabled:text(form,"enabled")==="true"});await notify('Preference updated.');revalidatePath("/dashboard","layout");
}
export async function createApiKey(
  _previous: string,
  form: FormData,
): Promise<string> {
  const { token } = await current();
  const key = "or_" + randomBytes(32).toString("hex");
  try {
    await backend().mutation(api.apiKeys.create, {
      token,
      organizationId: text(form, "organizationId") as Id<"organizations">,
      name: text(form, "name"),
      hash: createHash("sha256").update(key).digest("hex"),
      prefix: key.slice(0, 11),
      ...(text(form, "scope") === "perforce" ? { perforce: true } : { scopes: [z.enum(["read", "write", "admin"]).parse(text(form, "scope") || "read")] }),
    });
  } catch (e) {
    // The form shows any returned string as the new key, so report refusals (e.g. the key cap) as a toast.
    await notify(userMessage(e, "Could not create the API key."), "error");
    return "";
  }
  revalidatePath("/dashboard/organization/api-keys");
  return key;
}
export async function saveModelKey(form: FormData) {
  const { token } = await current();
  const model = text(form, "model");
  try {
    await backend().action(api.modelKeyJobs.save, { token, organizationId: text(form, "organizationId") as Id<"organizations">, provider: z.enum(["anthropic", "openai", "openrouter", "bedrock", "azure", "vertex"]).parse(form.get("provider")), key: text(form, "key"), ...(model ? { model } : {}), ...Object.fromEntries(["region", "resource", "project", "location"].flatMap((n) => text(form, n).trim() ? [[n, text(form, n).trim()]] : [])) });
    await notify("Model key saved. This workspace now runs on it.");
  } catch (e) { await notify(backendMessage(e, "Could not save the model key."), "error"); }
  revalidatePath("/dashboard/organization/api-keys");
}
export async function removeModelKey(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.modelKeys.remove, { token, organizationId: text(form, "organizationId") as Id<"organizations"> });
  await notify("Model key removed. This workspace uses OpenReview's model again.");
  revalidatePath("/dashboard/organization/api-keys");
}
export async function revokeApiKey(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.apiKeys.revoke, {
    token,
    keyId: text(form, "keyId") as Id<"apiKeys">,
  });
  await notify("API key revoked.");
  revalidatePath("/dashboard/organization/api-keys");
}
export async function revokeMcpConnection(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.oauth.revoke, { token, grantId: text(form, "grantId") as Id<"oauthGrants"> }); await notify("Connection revoked."); }
  catch { await notify("Could not revoke this connection.", "error"); }
  revalidatePath("/dashboard/organization/api-keys");
}
// Devin (opt-in): the developer's own API key, encrypted before it reaches the backend, used only when
// they send a finding to Devin. Hidden everywhere until a key is saved.
export async function saveDevinKey(form: FormData) {
  const { token } = await current();
  const key = text(form, "devinKey").trim();
  if (!validDevinKey(key)) { await notify("That does not look like a Devin API key (apk_…).", "error"); return; }
  try {
    const { userId } = await backend().query(api.personalCredentials.status, { token });
    await backend().mutation(api.personalCredentials.set, { token, kind: "devin", ciphertext: encryptCredential(key, `${userId}:devin`) });
    await notify("Devin API key saved.");
  } catch { await notify("Could not save the key. The server needs CREDENTIAL_ENCRYPTION_KEY.", "error"); }
  revalidatePath("/dashboard/account/review");
}
export async function removeDevinKey() {
  const { token } = await current();
  await backend().mutation(api.personalCredentials.set, { token, kind: "devin" });
  await notify("Devin API key removed.");
  revalidatePath("/dashboard/account/review");
}
export async function sendToDevin(form: FormData) {
  const { token } = await current();
  let url: string;
  try {
    const [{ userId }, ciphertext] = await Promise.all([backend().query(api.personalCredentials.status, { token }), backend().query(api.personalCredentials.ciphertext, { token, kind: "devin" })]);
    if (!ciphertext) throw new Error("Add your Devin API key in Personal agents first.");
    const { prompt, title } = await fixHandoffPrompt(token, text(form, "reviewId") as Id<"reviews">, text(form, "finding") || undefined);
    ({ url } = await createDevinSession(decryptCredential(ciphertext, `${userId}:devin`), prompt, title));
  } catch (error) {
    await notify(error instanceof Error && /Devin|finding|review|Personal agents/.test(error.message) ? error.message : "Could not send this to Devin.", "error");
    return;
  }
  redirect(url);
}
// Single sign-on (admins). The OIDC client secret is encrypted here before it reaches the backend.
export async function saveSsoConnection(form: FormData) {
  const { token } = await current();
  const organizationId = text(form, "organizationId") as Id<"organizations">, protocol = z.enum(["saml", "oidc"]).parse(text(form, "protocol"));
  const secret = text(form, "oidcClientSecret").trim();
  try {
    await backend().mutation(api.sso.saveConnection, { token, organizationId, protocol, name: text(form, "name"), active: form.get("active") === "on", jitRole: z.enum(["none", "member", "viewer"]).parse(text(form, "jitRole")),
      ...(protocol === "saml" ? { samlEntryPoint: text(form, "samlEntryPoint").trim(), samlIdpCert: text(form, "samlIdpCert"), ...(text(form, "samlIdpIssuer").trim() ? { samlIdpIssuer: text(form, "samlIdpIssuer").trim() } : {}) }
        : { oidcIssuer: text(form, "oidcIssuer").trim(), oidcClientId: text(form, "oidcClientId").trim(), ...(secret ? { oidcClientSecret: encryptCredential(secret, `${organizationId}:sso`) } : {}) }) });
    await notify("SSO connection saved.");
  } catch (e) { await notify(backendMessage(e, "Could not save the SSO connection."), "error"); }
  revalidatePath("/dashboard/organization/people");
}
export async function addSsoDomain(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.sso.addDomain, { token, organizationId: text(form, "organizationId") as Id<"organizations">, domain: text(form, "domain") }); await notify("Domain added. Publish the TXT record, then check DNS."); }
  catch (e) { await notify(backendMessage(e, "Could not add that domain."), "error"); }
  revalidatePath("/dashboard/organization/people");
}
export async function verifySsoDomain(form: FormData) {
  const { token } = await current();
  const ok = await backend().action(api.ssoJobs.verifyDomain, { token, domainId: text(form, "domainId") as Id<"ssoDomains"> }).catch(() => false);
  await notify(ok ? "Domain verified." : "The TXT record was not found yet. DNS changes can take a while to appear.", ok ? "success" : "error");
  revalidatePath("/dashboard/organization/people");
}
export async function removeSsoDomain(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.sso.removeDomain, { token, domainId: text(form, "domainId") as Id<"ssoDomains"> });
  await notify("Domain removed.");
  revalidatePath("/dashboard/organization/people");
}
export async function setSsoEnforcement(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.sso.setEnforcement, { token, organizationId: text(form, "organizationId") as Id<"organizations">, enforce: text(form, "enforce") === "true" }); await notify("SSO requirement updated."); }
  catch (e) { await notify(backendMessage(e, "Could not change the SSO requirement."), "error"); }
  revalidatePath("/dashboard/organization/people");
}
// Data controls: sharing, retention and owner-only workspace deletion (with a grace period).
export async function saveDataSettings(form: FormData) {
  const { token } = await current();
  const days = (key: string) => text(form, key).trim() ? Number(text(form, key)) : null;
  try { await backend().mutation(api.dataControls.saveSettings, { token, organizationId: text(form, "organizationId") as Id<"organizations">, dataSharing: z.enum(["private", "aggregate"]).parse(text(form, "dataSharing")), reviewRetentionDays: days("reviewRetentionDays"), transcriptRetentionDays: days("transcriptRetentionDays") }); await notify("Data settings saved."); }
  catch (e) { await notify(backendMessage(e, "Could not save data settings."), "error"); }
  revalidatePath("/dashboard/organization");
}
export async function requestWorkspaceDeletion(form: FormData) {
  const { token } = await current();
  try { const { scheduledFor } = await backend().mutation(api.dataControls.requestDeletion, { token, organizationId: text(form, "organizationId") as Id<"organizations">, confirmName: text(form, "confirmName") }); await notify(`Deletion scheduled for ${new Date(scheduledFor).toUTCString()}. You can cancel until then.`); }
  catch (e) { await notify(backendMessage(e, "Could not schedule deletion."), "error"); }
  revalidatePath("/dashboard/organization");
}
export async function cancelWorkspaceDeletion(form: FormData) {
  const { token } = await current();
  try { await backend().mutation(api.dataControls.cancelDeletion, { token, organizationId: text(form, "organizationId") as Id<"organizations"> }); await notify("Deletion cancelled."); }
  catch (e) { await notify(backendMessage(e, "Could not cancel deletion."), "error"); }
  revalidatePath("/dashboard/organization");
}
export async function updateMember(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.team.update, {
    token,
    memberId: text(form, "memberId") as Id<"organizationMembers">,
    role: z.enum(["owner", "admin", "member", "viewer"]).parse(text(form, "role")),
    remove: text(form, "remove") === "true",
  });
  await notify("Member updated.");
  revalidatePath("/dashboard", "layout");
}
export async function approveBridge(form: FormData) {
 const {token}=await current(); await backend().mutation(api.bridge.approvePair,{token,organizationId:text(form,"organizationId") as Id<"organizations">,code:text(form,"code")});revalidatePath("/dashboard/account/review");
}
export async function reviewBridgePair(_state:{error?:string;code?:string;saved?:boolean;preview?:{deviceId:Id<"bridgeDevices">;name:string;expiresAt:number;account:string;userId:Id<"users">;organizationId:Id<"organizations">;workspace:string}},form:FormData):Promise<{error?:string;code?:string;saved?:boolean;preview?:{deviceId:Id<"bridgeDevices">;name:string;expiresAt:number;account:string;userId:Id<"users">;organizationId:Id<"organizations">;workspace:string}}>{
 const code=text(form,"code").trim().replaceAll("-","").toLowerCase();
 try{
  const {token}=await current(),organizationId=text(form,"organizationId") as Id<"organizations">;
  if(text(form,"deviceId")){
   await backend().mutation(api.bridge.approvePair,{token,organizationId,code,expectedDeviceId:text(form,"deviceId") as Id<"bridgeDevices">,expectedUserId:text(form,"userId") as Id<"users">});
   revalidatePath("/dashboard","layout");return {code,saved:true};
  }
  return {code,preview:await backend().mutation(api.bridge.previewPair,{token,organizationId,code})};
 }catch{return {code,error:"Pairing could not be reviewed or approved. Check workspace access and the current code, then review it again. Expired, revoked or already paired codes cannot be used."};}
}
const handoffChoice=(f:FormData)=>{const handoff=text(f,"handoff"),cloudAgent=text(f,"cloudAgent");return {...(handoff?{handoff:z.enum(["bridge","cloud"]).parse(handoff)}:{}),...(cloudAgent?{cloudAgent:z.string().refine(isCloudAgent).parse(cloudAgent)}:{})};};
export async function saveAgent(form:FormData) {
 try{const {token}=await current();const agent=text(form,"agent");await backend().mutation(api.bridge.savePersonal,{token,...(agent?{agent:z.enum(localAgents).parse(agent)}:{}),...handoffChoice(form)});await notify("Fix agent saved");}
 catch(error){await notify(`Couldn’t save your agent: ${userMessage(error,"please try again")}`,"error");}
 revalidatePath("/dashboard", "layout");
}
export async function saveWorkspaceAgent(form:FormData){
 try{const {token}=await current();await backend().mutation(api.bridge.saveWorkspaceAgent,{token,organizationId:text(form,"organizationId") as Id<"organizations">,agent:z.enum(localAgents).parse(text(form,"agent")),...handoffChoice(form)});await notify("Workspace fix agent saved");}
 catch(error){await notify(`Couldn’t save the workspace agent: ${userMessage(error,"please try again")}`,"error");}
 revalidatePath("/dashboard", "layout");
}
export async function revokeBridge(form:FormData) {
 const {token}=await current();await backend().mutation(api.bridge.revoke,{token,deviceId:text(form,"deviceId") as Id<"bridgeDevices">});revalidatePath("/dashboard/account/review");
}
export async function launchFix(_previous:{url?:string;error?:string},form:FormData):Promise<{url?:string;error?:string}> {
 try {const {token}=await current(); const id=await backend().mutation(api.bridge.createFix,{token,reviewId:text(form,"reviewId") as Id<"reviews">,...(text(form,"findingId")?{findingId:text(form,"findingId") as Id<"findings">}:{}),agent:z.enum(localAgents).parse(text(form,"agent"))});return {url:`openreview://fix?request=${id}`};}
 catch(error){return {error:backendMessage(error,"Unable to create fix request")};}
}
// Cloud agents: prepare the hand-off, bind it to this browser, then post the comment as the user
// (app/api/fixes/agent), re-authorizing GitHub first when no fresh token is at hand.
export async function startCloudFix(form:FormData) {
 const {token,user}=await current();
 const reviewId=text(form,"reviewId"),findingId=text(form,"findingId"),finding=text(form,"finding");
 const agent=z.string().refine(isCloudAgent).parse(text(form,"agent"));
 let requestId:string;
 try{requestId=await backend().mutation(api.cloudHandoff.prepare,{token,reviewId:reviewId as Id<"reviews">,...(findingId?{findingId:findingId as Id<"findings">}:{}),agent});}
 catch(error){redirect(`/fix/${encodeURIComponent(reviewId)}?${new URLSearchParams({...(finding?{finding}:{}),error:error instanceof Error?error.message.replace(/^.*Uncaught Error: /s,"").split("\n")[0].slice(0,300):"Could not start the hand-off"})}`);}
 (await cookies()).set(agentIntentCookie,await seal({requestId,userId:user._id,reviewId,...(finding?{finding}:{})},"10m"),{...cookieOptions,maxAge:600});
 redirect(`/api/fixes/agent?request=${encodeURIComponent(requestId)}`);
}
// "Fix with OpenReview": starts OpenReview's fix agent; the button polls /api/fixes/<requestId> for its pull request.
export async function openFixPullRequest(_previous:{requestId?:string;error?:string},form:FormData):Promise<{requestId?:string;error?:string}> {
 try{const {token}=await current();return {requestId:await backend().mutation(api.fixPullRequests.start,{token,findingId:text(form,"findingId") as Id<"findings">})};}
 catch(error){return {error:error instanceof Error?error.message.replace(/^.*Uncaught Error: /s,"").split("\n")[0].slice(0,300):"Could not start the fix"};}
}
export async function createFindingIssue(_previous:{url?:string;identifier?:string;provider?: "github"|"linear";error?:string},form:FormData):Promise<{url?:string;identifier?:string;provider?: "github"|"linear";error?:string}> {
 try{
  const {token}=await current();
  const target=z.enum(["github","linear"]).parse(text(form,"target")||"github");
  const result=await backend().action(api.findingIssueJobs.create,{token,findingId:text(form,"findingId") as Id<"findings">,target});
  if("skipped" in result)return {error:result.skipped};
  revalidatePath("/dashboard","layout");
  return {url:result.url,identifier:result.identifier,provider:result.provider};
 }
 catch(error){return {error:error instanceof Error?error.message.replace(/^.*Uncaught Error: /s,"").split("\n")[0].slice(0,300):"Could not open an issue"};}
}
export async function reviewAgain(form:FormData) {
 const {token}=await current();const review=await backend().query(api.reviews.detail,{token,reviewId:text(form,"reviewId") as Id<"reviews">});
 if(review.review.nativeP4&&review.review.status==="failed"&&review.review.resultStorageId&&text(form,"fresh")!=="true"){await backend().mutation(api.p4Reviews.retryPublication,{token,reviewId:review.review._id});revalidatePath("/dashboard","layout");redirect("/dashboard/pulls/"+review.review._id);}
 // Closed changes, lost access, rate limits and provider errors become a toast instead of the dashboard error page.
 let id:Id<"reviews">|null|undefined;
 try{id=review.review.nativeP4?await backend().action(api.p4ReviewJobs.request,{token,organizationId:review.review.organizationId,repositoryId:review.review.repositoryId,nativeNumber:review.review.prNumber,force:true}):await backend().action(api.providerJobs.rereview,{token,repositoryId:review.review.repositoryId,prNumber:review.review.prNumber});}
 catch(error){await notify(`Couldn’t re-review: ${userMessage(error,"the pull request may be closed, rate-limited, or you lack write access")}`,"error");}
 revalidatePath("/dashboard", "layout");if(id)redirect("/dashboard/pulls/"+id);
}
export async function createTeam(form:FormData) {
 const {token}=await current();await backend().mutation(api.scopes.createTeam,{token,organizationId:text(form,"organizationId") as Id<"organizations">,name:text(form,"name")});revalidatePath("/dashboard","layout");
}
export async function assignTeam(form:FormData) {
 const {token}=await current();await backend().mutation(api.scopes.assign,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,...(text(form,"teamId")?{teamId:text(form,"teamId") as Id<"teams">}:{})});revalidatePath("/dashboard","layout");
}
export async function teamMember(form:FormData) {
 const {token}=await current();await backend().mutation(api.scopes.member,{token,teamId:text(form,"teamId") as Id<"teams">,userId:text(form,"userId") as Id<"users">,role:z.enum(["admin","member","viewer"]).parse(text(form,"role")),remove:text(form,"remove")==="true"});revalidatePath("/dashboard","layout");
}
export async function inheritSettings(form:FormData) {
 const {token}=await current();await backend().mutation(api.scopes.inherit,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">});revalidatePath("/dashboard","layout");
}
export async function saveScope(form:FormData) {
 const {token}=await current();
 await backend().mutation(api.scopes.save,{token,organizationId:text(form,"organizationId") as Id<"organizations">,...(text(form,"teamId")?{teamId:text(form,"teamId") as Id<"teams">}:{}),overrideKeys:form.getAll("overrideKeys").map(String),settings:scopeSettingsFromForm(form)});
 revalidatePath("/dashboard","layout");
}
export async function saveCluster(form:FormData) {
 const {token}=await current();await backend().mutation(api.scopes.cluster,{token,organizationId:text(form,"organizationId") as Id<"organizations">,...(text(form,"id")?{id:text(form,"id") as Id<"repositoryClusters">}:{}),name:text(form,"name"),repositoryIds:form.getAll("repositoryIds").map(String) as Id<"repositories">[],remove:text(form,"remove")==="true"});revalidatePath("/dashboard","layout");
}
// Repository onboarding automation: auto-enable for newly installed repositories and suggested clusters.
export async function setAutoEnable(form:FormData) {
 const {token}=await current(),teamId=text(form,"teamId");
 try{await backend().mutation(api.repositoryOnboarding.setAutoEnable,{token,organizationId:text(form,"organizationId") as Id<"organizations">,...(teamId?{teamId:teamId as Id<"teams">}:{}),value:z.enum(["on","off","inherit"]).parse(text(form,"value"))});await notify("Auto-enable setting saved.");}
 catch{await notify("Could not save the auto-enable setting.","error");}
 revalidatePath("/dashboard","layout");
}
export async function requestClusterSuggestions(form:FormData) {
 const {token}=await current();
 try{await backend().mutation(api.repositoryOnboarding.requestClusterSuggestions,{token,organizationId:text(form,"organizationId") as Id<"organizations">});await notify("Looking for related repositories. Refresh in a moment to see suggestions.");}
 catch{await notify("Could not start cluster suggestions (at most three scans per hour).","error");}
 revalidatePath("/dashboard","layout");
}
export async function decideClusterSuggestion(form:FormData) {
 const {token}=await current();
 try{const result=await backend().mutation(api.repositoryOnboarding.decideClusterSuggestion,{token,suggestionId:text(form,"suggestionId") as Id<"clusterSuggestions">,decision:z.enum(["approved","dismissed"]).parse(text(form,"decision")),...(form.has("name")?{name:text(form,"name")}:{})});
  await notify(result.status==="approved"?"Cluster created.":result.status==="stale"?"Those repositories changed; the suggestion was closed.":"Suggestion dismissed.");}
 catch{await notify("Could not save this suggestion.","error");}
 revalidatePath("/dashboard","layout");
}
export async function saveClusterForm(_previous:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}> {
 const name=text(form,"name").trim(),ids=form.getAll("repositoryIds").map(String);
 if(!name||name.length>100)return {error:"Enter a cluster name of 1–100 characters."};
 if(ids.length<2||ids.length>20||new Set(ids).size!==ids.length)return {error:"Choose 2–20 distinct repositories."};
 try{form.set("name",name);await saveCluster(form);return {saved:true};}
 catch{return {error:"Could not save this cluster. Check your workspace admin access and repository selections, then retry."};}
}
export async function connectProvider(_previous:{error?:string},form:FormData):Promise<{error?:string}> {
 try{
  const user=await current(),token=user.token,organizationId=text(form,"organizationId") as Id<"organizations">;
  if(!user.organizations.some(o=>o._id===organizationId && ["owner","admin"].includes(o.role)))throw new Error("Workspace admin required");
  const kind=z.enum(["gitlab","github-enterprise","gitea","bitbucket-dc","perforce","azure-devops"]).parse(text(form,"kind"));
  const {encryptCredential,providerOrigin}=await import("../../src/credentials");
  const instance=providerOrigin(text(form,"instance"),kind==="gitlab"?["gitlab.com"]:kind==="azure-devops"?["dev.azure.com"]:[]);
  const credential=text(form,"credential"),webhook=text(form,"webhookSecret");
  if(credential.length<10||credential.length>20000||kind!=="perforce"&&webhook.length<32)throw new Error("Credentials required; webhook providers need a secret of at least 32 characters");
  let config:unknown;
  if(["github-enterprise","bitbucket-dc","perforce"].includes(kind)){try{config=JSON.parse(credential);}catch{throw new Error("Credential must be valid JSON with the fields shown in setup");}}
  let network:{apiUrl?:string;caBundle?:string;proxyUrl?:string}={};
  if(kind==="gitlab"){const {scmNetwork}=await import("../../src/scm-transport");network=scmNetwork({apiUrl:text(form,"apiUrl"),caBundle:text(form,"caBundle"),proxyUrl:text(form,"proxyUrl")},["gitlab.com"]);const {Gitlab}=await import("../../src/gitlab");await new Gitlab(instance,credential,undefined,network).repositories();}
  else if(kind==="gitea"){const {Gitea}=await import("../../src/gitea");await new Gitea(instance,credential).discover();}
  else if(kind==="azure-devops"){if(!/^https:\/\/[^/]+\/[^/]+/.test(instance))throw new Error("Use the organization URL, for example https://dev.azure.com/your-organization");const {AzureDevOps}=await import("../../src/azure-devops");await new AzureDevOps(instance,credential).repositories();}
  else if(kind==="bitbucket-dc"){const {BitbucketDC}=await import("../../src/bitbucket-dc");const c=z.object({token:z.string().min(10),username:z.string().min(1)}).safeParse(config);if(!c.success)throw new Error("Bitbucket credential requires a token (10+ characters) and bot username");await new BitbucketDC(instance,c.data.token,undefined,c.data.username).repositories();}
  else if(kind==="perforce"){const {P4CodeReview,p4Credential}=await import("../../src/perforce");const c=p4Credential.safeParse(config);if(!c.success)throw new Error("P4 credential requires only username and ticket, as shown in setup");await new P4CodeReview(instance,c.data.username,c.data.ticket).projects();}
  else{const {Github}=await import("../../src/github");const c=z.object({appId:z.string(),privateKey:z.string(),installationId:z.number().int().positive()}).safeParse(config);if(!c.success)throw new Error("Enterprise credential requires appId, privateKey, and a positive installationId");await (await Github.installation(c.data.installationId,{appId:c.data.appId,privateKey:c.data.privateKey,base:instance+(new URL(instance).hostname.endsWith(".ghe.com")?"":"/api/v3")})).repositories();}
  await backend().mutation(api.providerConnections.save,{token,secret:process.env.SERVICE_SECRET??"",organizationId,kind,instance,...network,name:text(form,"name"),credentials:encryptCredential(credential,organizationId+":"+kind),webhookSecret:kind==="perforce"?"":encryptCredential(webhook,organizationId+":"+kind+":webhook")});
  revalidatePath("/dashboard","layout");return {};
 }catch(error){return {error:userMessage(error,"Connection failed")};}
}
export async function authorizeBitbucket(_previous:{error?:string;code?:string;id?:string;expiresAt?:number},form:FormData):Promise<{error?:string;code?:string;id?:string;expiresAt?:number}>{
 try{
  const {token}=await current();
  if(!process.env.BITBUCKET_FORGE_APP_ID||!process.env.BITBUCKET_FORGE_ENVIRONMENT_ID)throw new Error("The operator must register the OpenReview Forge app first");
  const code=randomBytes(32).toString("hex");
  const grant=await backend().mutation(api.providerInstalls.beginBitbucket,{token,organizationId:text(form,"organizationId") as Id<"organizations">,tokenHash:createHash("sha256").update(code).digest("hex")});
  return {code,id:grant.id,expiresAt:grant.expiresAt};
 }catch{return {error:"Could not authorize installation. Check workspace admin access and Forge registration."};}
}
export async function revokeBitbucketAuthorization(form:FormData){
 const {token}=await current();await backend().mutation(api.providerInstalls.revoke,{token,id:text(form,"id") as Id<"providerInstallRequests">});revalidatePath("/dashboard/providers");
}
export async function selectProviderRepos(form:FormData) {
 const {token}=await current();await backend().action(api.providerJobs.select,{token,connectionId:text(form,"connectionId") as Id<"providerConnections">,externalIds:form.getAll("externalIds").map(String)});revalidatePath("/dashboard","layout");
}
export async function refreshP4Ticket(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{const {token}=await current();await backend().action(api.providerJobs.refreshP4Ticket,{token,connectionId:text(form,"connectionId") as Id<"providerConnections">,ticket:text(form,"ticket")});revalidatePath("/dashboard","layout");return {saved:true};}
 catch{return {error:"Ticket renewal failed. Check the existing bot identity, selected project access and workspace admin permission."};}
}
export async function replaceGitCredentials(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{const {token}=await current();await backend().action(api.providerJobs.replaceGitCredentials,{token,connectionId:text(form,"connectionId") as Id<"providerConnections">,credential:text(form,"credential")});revalidatePath("/dashboard","layout");return {saved:true};}
 catch{return {error:"Credential replacement failed. Check workspace admin permission and access to every selected repository. The connection may have changed while verification ran."};}
}
// Settings are validated here (readable errors) and again in Convex, which test-connects before saving.
export async function updateProviderNetwork(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 let network:{apiUrl?:string;caBundle?:string;proxyUrl?:string};
 try{const {scmNetwork}=await import("../../src/scm-transport");network=scmNetwork({apiUrl:text(form,"apiUrl"),caBundle:text(form,"caBundle"),proxyUrl:text(form,"proxyUrl")},["gitlab.com"]);}
 catch(error){return {error:error instanceof Error?error.message:"Invalid network settings"};}
 try{const {token}=await current();await backend().action(api.providerJobs.updateNetwork,{token,connectionId:text(form,"connectionId") as Id<"providerConnections">,...network});revalidatePath("/dashboard","layout");return {saved:true};}
 catch{return {error:"Network settings were not saved. Check workspace admin permission, and that every selected repository is reachable through this API URL, CA bundle and proxy."};}
}
export async function disconnectProvider(form:FormData) {
 const {token}=await current();await backend().mutation(api.providerConnections.disconnect,{token,id:text(form,"connectionId") as Id<"providerConnections">});
 await notify(`Disconnected ${text(form,"name")||"the provider"} successfully.`);revalidatePath("/dashboard","layout");
}
export async function configureLinear(form:FormData) {
 const {token}=await current(),id=text(form,"integrationId") as Id<"integrationConnections">;
 try {await backend().action(api.integrationJobs.configure,{token,id,teamIds:form.getAll("teamIds").map(String),projectIds:form.getAll("projectIds").map(String),repositoryIds:form.getAll("repositoryIds").map(String) as Id<"repositories">[]});}
 catch {redirect("/dashboard/integrations?error=linear-scope&integration="+encodeURIComponent(id));}
 revalidatePath("/dashboard","layout");redirect("/dashboard/integrations?saved=true&integration="+encodeURIComponent(id));
}
export async function disconnectLinear(form:FormData) {
 const {token}=await current(),id=text(form,"integrationId") as Id<"integrationConnections">;
 try {await backend().mutation(api.integrations.disconnect,{token,id});}
 catch {redirect("/dashboard/integrations?error=disconnect");}
 revalidatePath("/dashboard","layout");redirect("/dashboard/integrations?saved=disconnected");
}
export async function configureNotion(form:FormData) {
 const {token}=await current(),id=text(form,"integrationId") as Id<"integrationConnections">;
 try {await backend().action(api.notionJobs.configure,{token,id,repositoryIds:form.getAll("repositoryIds").map(String) as Id<"repositories">[]});}
 catch {redirect("/dashboard/integrations?error=notion-scope&integration="+encodeURIComponent(id));}
 revalidatePath("/dashboard","layout");redirect("/dashboard/integrations?saved=true&integration="+encodeURIComponent(id));
}
export async function refreshLinear(form:FormData) {
 const {token}=await current(),id=text(form,"integrationId") as Id<"integrationConnections">;
 try {await backend().action(api.integrationJobs.refresh,{token,id});}
 catch {redirect("/dashboard/integrations?error=linear-refresh&integration="+encodeURIComponent(id));}
 revalidatePath("/dashboard","layout");redirect("/dashboard/integrations?saved=linear-refresh&integration="+encodeURIComponent(id));
}

export async function configureAtlassian(form:FormData) {
 const {token}=await current(),id=text(form,"integrationId") as Id<"integrationConnections">;
 try {await backend().action(api.atlassianJobs.configure,{token,id,jiraProjectIds:form.getAll("jiraProjectIds").map(String),confluenceSpaceIds:form.getAll("confluenceSpaceIds").map(String),repositoryIds:form.getAll("repositoryIds").map(String) as Id<"repositories">[]});}
 catch {redirect("/dashboard/integrations?error=atlassian-scope&integration="+encodeURIComponent(id));}
 revalidatePath("/dashboard","layout");redirect("/dashboard/integrations?saved=true&integration="+encodeURIComponent(id));
}

export async function activateBitbucket(_state:{error?:string},form:FormData):Promise<{error?:string}>{
 try{const {token}=await current();await backend().action(api.providerJobs.activateBitbucket,{token,connectionId:text(form,"connectionId") as Id<"providerConnections">});revalidatePath("/dashboard","layout");return {};}
 catch{return {error:"Activation failed. Verify recent native event delivery, scheduled renewal, workspace repository access and administrator permissions, then retry."};}
}

export async function reviewP4Shelf(form:FormData){
 const {token}=await current();const id=await backend().action(api.p4ReviewJobs.request,{token,organizationId:text(form,"organizationId") as Id<"organizations">,repositoryId:text(form,"repositoryId") as Id<"repositories">,nativeNumber:Number(text(form,"nativeNumber"))});revalidatePath("/dashboard","layout");redirect("/dashboard/pulls/"+id);
}

export async function configureP4Polling(form:FormData){
 const {token}=await current();await backend().mutation(api.p4Polling.configure,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,enabled:text(form,"enabled")==="true"});revalidatePath("/dashboard","layout");
}

export async function connectP4Identity(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{
  const {token}=await current();
  await backend().action(api.p4IdentityJobs.connect,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,username:text(form,"username").trim(),ticket:text(form,"ticket").trim()});
  revalidatePath("/dashboard/account/review");return {saved:true};
 }catch(error){return {error:backendMessage(error,"Could not link native identity")};}
}
export async function revokeP4Identity(form:FormData){const {token}=await current();await backend().mutation(api.p4Identities.revoke,{token,identityId:text(form,"identityId") as Id<"p4Identities">});revalidatePath("/dashboard/account/review");}

export async function retryP4Answer(form:FormData){const {token}=await current();await backend().mutation(api.p4Conversations.retry,{token,conversationId:text(form,"conversationId") as Id<"conversations">});revalidatePath("/dashboard/pulls");}

export async function connectProviderIdentity(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{const {token}=await current();await backend().action(api.providerIdentityJobs.connect,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,personalToken:text(form,"personalToken").trim()});revalidatePath("/dashboard/account/review");return {saved:true};}catch{return {error:"Could not verify your provider account. Check your token, profile permission and repository access."};}
}
export async function revokeProviderIdentity(form:FormData){const {token}=await current();await backend().mutation(api.providerIdentities.revoke,{token,id:text(form,"identityId") as Id<"providerIdentities">});revalidatePath("/dashboard/account/review");}

export async function beginBitbucketIdentity(_state:{error?:string;code?:string;expiresAt?:number},form:FormData):Promise<{error?:string;code?:string;expiresAt?:number}>{
 try{const {token}=await current(),code=randomBytes(32).toString("hex"),result=await backend().mutation(api.bitbucketPersonal.begin,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,tokenHash:createHash("sha256").update(code).digest("hex")});return {code,expiresAt:result.expiresAt};}catch{return {error:"Could not authorize Bitbucket identity. Check your repository access and active installation."};}
}

export async function retryProviderEvent(form:FormData){
 const {token}=await current();await backend().mutation(api.providerConnections.retryEvent,{token,id:text(form,"eventId") as Id<"providerEvents">});revalidatePath("/dashboard/providers");
}

export async function syncPullCatalog(_state:{error?:string;saved?:boolean},form:FormData):Promise<{error?:string;saved?:boolean}>{
 try{const {token}=await current();await backend().mutation(api.pullCatalogs.sync,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">});revalidatePath("/dashboard/pulls");return {saved:true};}catch(e){return {error:backendMessage(e,"Could not import pull requests")};}
}

export async function requestCatalogReview(_state:{error?:string},form:FormData):Promise<{error?:string}>{
 let id:Id<"reviews">|null=null;
 try{const {token}=await current();id=await backend().action(api.pullReviewJobs.request,{token,repositoryId:text(form,"repositoryId") as Id<"repositories">,prNumber:Number(text(form,"prNumber")),expectedRevision:text(form,"expectedRevision"),expectedBaseRevision:text(form,"expectedBaseRevision")});revalidatePath("/dashboard/pulls");}catch{return {error:"Could not start this review. Refresh the list and check repository access, indexing, and whether the change is still open."};}
 if(id)redirect("/dashboard/pulls/"+id);return {error:"Review could not be queued. Check repository access and current revision."};
}

// Bulk actions from the pull request list. Each row value is "repositoryId|number|reviewId".
const bulkRows = (form: FormData) => form.getAll("pr").map(String).map((row) => { const [repositoryId, number, reviewId] = row.split("|"); return { repositoryId: repositoryId as Id<"repositories">, prNumber: Number(number), reviewId: (reviewId || undefined) as Id<"reviews"> | undefined }; });
export async function bulkReview(_state: { error?: string; saved?: string }, form: FormData): Promise<{ error?: string; saved?: string }> {
 const { token } = await current(), rows = bulkRows(form);
 // Reviews are rate limited to 20 per minute per workspace (convex/reviews.ts), so never ask for more at once.
 if (!rows.length || rows.length > 20) return { error: "Select between 1 and 20 pull requests to re-review." };
 const results = await Promise.allSettled(rows.map((r) => backend().action(api.providerJobs.rereview, { token, repositoryId: r.repositoryId, prNumber: r.prNumber })));
 revalidatePath("/dashboard/pulls");
 const started = results.filter((r) => r.status === "fulfilled" && r.value).length;
 return started === rows.length ? { saved: `Started ${started} ${started === 1 ? "review" : "reviews"}.` } : { error: `Started ${started} of ${rows.length} reviews. The rest are closed, changed, rate limited or not accessible.` };
}
export async function bulkFixPrompt(reviewIds: string[]): Promise<string> {
 const { token } = await current();
 const details = await Promise.all(reviewIds.slice(0, 20).map((reviewId) => backend().query(api.reviews.detail, { token, reviewId: reviewId as Id<"reviews"> })));
 const repos = await backend().query(api.repositories.list, { token, organizationId: details[0]?.review.organizationId ?? ("" as Id<"organizations">) }).catch(() => []);
 return details.filter((d) => d.findings.some((f) => f.canFix)).map((d) => fixPrompt(repos.find((r) => r._id === d.review.repositoryId)?.fullName ?? "repository", `PR #${d.review.prNumber}`, d.findings.filter((f) => f.canFix).map((f) => ({ ...findingSchema.parse(f), agent: f.agent, fingerprint: f.fingerprint, commitSha: f.commitSha })), d.review.runtimeEvidence)).join("\n\n---\n\n");
}
// Merge, review, close and other pull request actions, sent as the developer. Without a fresh GitHub
// user token the action waits in a sealed cookie while GitHub re-authorizes (silent once authorized).
export async function pullAction(_state: { error?: string; saved?: string }, form: FormData): Promise<{ error?: string; saved?: string }> {
 const { token, user } = await current(), pullRequestId = text(form, "pullRequestId");
 const parsed = pullActionSchema.safeParse({ action: text(form, "action"), method: form.get("method") ?? undefined, head: form.get("head") ?? undefined, body: form.get("body") ?? undefined, commentId: form.get("commentId") ?? undefined, threadId: form.get("threadId") ?? undefined });
 if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid action" };
 const credentials = await githubCredentials();
 if (!credentials) {
  (await cookies()).set(pullIntentCookie, await seal({ userId: user._id, pullRequestId, request: parsed.data }), { ...cookieOptions, maxAge: 600 });
  redirect(`/api/auth/login?purpose=github-act&next=${encodeURIComponent("/api/pulls/act")}`);
 }
 try { const saved = await performPullAction(token, pullRequestId, credentials, parsed.data); revalidatePath("/dashboard/pulls", "layout"); return { saved }; }
 catch (error) { return { error: actionError(error) }; }
}
export async function markFileReviewed(reviewId: string, path: string, reviewed: boolean) {
 const { token } = await current();
 await backend().mutation(api.fileReviews.mark, { token, reviewId: reviewId as Id<"reviews">, path, reviewed });
}
export async function generateTour(form: FormData) {
 const { token } = await current(), reviewId = text(form, "reviewId") as Id<"reviews">;
 let error = "";
 try { await backend().action(api.tourJobs.generate, { token, reviewId }); } catch (e) { error = e instanceof Error ? e.message.replace(/^.*Uncaught Error: /s, "").split("\n")[0].slice(0, 300) : "Tour failed"; }
 redirect(`/dashboard/pulls/${reviewId}?tab=code&view=tour${error ? "&tourError=" + encodeURIComponent(error) : ""}`);
}

// Operator → Enterprise contracts. "Preview" only reloads the page with the entered terms; "Create contract" saves
// them and makes the Stripe prices and schedule (convex/enterpriseJobs.ts), which checks the operator again.
export async function createEnterpriseContract(form: FormData) {
  const { token } = await current();
  const names = ["organizationId", "mode", "start", "committed", "price", "included", "multiplier", "usagePriceId", "netDays", "graceDays", "nonBillable", "notes", "supportTier", "retentionMin", "retentionMax", "auditDays"];
  const params = new URLSearchParams(names.flatMap((n) => { const value = text(form, n).trim().slice(0, 2000); return value ? [[n, value]] : []; }));
  const back = (extra: string) => `/dashboard/operator?${params}${extra}#operator-contracts`;
  if (text(form, "intent") !== "create") redirect(back("&preview=1"));
  const field = (n: string) => params.get(n) ?? "", usagePriceId = field("usagePriceId");
  const retention = Object.fromEntries([["minDays", "retentionMin"], ["maxDays", "retentionMax"], ["auditDays", "auditDays"]].flatMap(([key, name]) => field(name) ? [[key, Number(field(name))]] : []));
  let error = "";
  try {
    await backend().action(api.enterpriseJobs.createContract, { token, organizationId: field("organizationId") as Id<"organizations">, mode: field("mode") === "ownKey" ? "ownKey" : "managed", startsAt: Date.parse(`${field("start")}-01T00:00:00Z`), committedContributors: Number(field("committed")), contributorPriceCents: Math.round(Number(field("price")) * 100), includedUsagePerContributorUsd: Number(field("included")), overageMultiplier: Number(field("multiplier")), ...(usagePriceId ? { usagePriceId } : {}), netDays: Number(field("netDays")), graceDays: Number(field("graceDays")), nonBillableAuthors: field("nonBillable").split(/[\s,]+/).filter(Boolean), ...(field("notes") ? { notes: field("notes") } : {}), ...(field("supportTier") ? { supportTier: field("supportTier") } : {}), ...(Object.keys(retention).length ? { retention } : {}) });
  } catch (e) { error = actionError(e); }
  redirect(error ? back(`&contractError=${encodeURIComponent(error)}`) : "/dashboard/operator?contract=created#operator-contracts");
}

// Organization Settings → SCIM provisioning. The token is made here and shown once; only its hash is stored.
export async function createScimToken(_previous: string, form: FormData): Promise<string> {
  const { token } = await current(), value = "scim_" + randomBytes(32).toString("hex");
  try { await backend().mutation(api.scim.createToken, { token, organizationId: text(form, "organizationId") as Id<"organizations">, tokenHash: createHash("sha256").update(value).digest("hex") }); }
  catch (error) { await notify(actionError(error), "error"); return ""; }
  revalidatePath("/dashboard/organization");
  return value;
}
export async function revokeScimToken(form: FormData) {
  const { token } = await current();
  await backend().mutation(api.scim.revokeToken, { token, tokenId: text(form, "tokenId") as Id<"scimTokens"> });
  await notify("SCIM token revoked.");
  revalidatePath("/dashboard/organization");
}
export async function setScimGroupRole(form: FormData) {
  const { token } = await current(), role = z.enum(["admin", "member", "viewer", "none"]).parse(text(form, "role"));
  try { await backend().mutation(api.scim.setGroupRole, { token, groupId: text(form, "groupId") as Id<"scimGroups">, role: role === "none" ? null : role }); await notify("Group role saved."); }
  catch (error) { await notify(actionError(error), "error"); }
  revalidatePath("/dashboard/organization");
}

// Operator → Enterprise contracts: bills a workspace under another workspace's contract, or takes it out again.
export async function setEnterpriseContractGroup(form: FormData) {
  const { token } = await current(), billed = text(form, "billedOrganizationId");
  let error = "";
  try { await backend().mutation(api.enterprise.setContractGroup, { token, organizationId: text(form, "organizationId") as Id<"organizations">, billedOrganizationId: billed ? billed as Id<"organizations"> : null }); }
  catch (e) { error = actionError(e); }
  redirect(error ? `/dashboard/operator?contractError=${encodeURIComponent(error)}#operator-contracts` : "/dashboard/operator#operator-contracts");
}
