import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {repositoryContextValidator} from "./repositoryContextTypes";

const contractValidator = v.object({
  id: v.string(), mode: v.union(v.literal("managed"), v.literal("ownKey")), startsAt: v.number(), endsAt: v.number(),
  committedContributors: v.number(), minimumContributors: v.number(),
  contributorPriceCents: v.number(), includedUsagePerContributorUsd: v.number(), overageMultiplier: v.number(),
  netDays: v.number(), graceDays: v.number(), nonBillableAuthors: v.array(v.string()),
  stripe: v.optional(v.object({ productId: v.optional(v.string()), commitPriceId: v.optional(v.string()), contributorPriceId: v.optional(v.string()), usagePriceId: v.optional(v.string()), scheduleId: v.optional(v.string()) })),
  notes: v.optional(v.string()),
  // Display only: the support terms the customer bought (docs/sla.md).
  supportTier: v.optional(v.string()),
  // Negotiated data retention: bounds for the workspace's own retention settings, and how long audit events are kept.
  retention: v.optional(v.object({ minDays: v.optional(v.number()), maxDays: v.optional(v.number()), auditDays: v.optional(v.number()) })),
  // Days-before-end renewal reminders already emailed (60, 30).
  remindersSent: v.optional(v.array(v.number())),
});
const org = v.id("organizations"),
  repo = v.id("repositories"),
  review = v.id("reviews");
export const codingAgentValidator=v.union(v.literal("codex"),v.literal("claude"),v.literal("cursor"));
// Cloud agents started by an @mention comment posted as the developer (src/fix-agents.ts).
export const cloudAgentValidator=v.union(v.literal("claude"),v.literal("codex"),v.literal("copilot"),v.literal("cursor"));
export const handoffValidator=v.union(v.literal("bridge"),v.literal("cloud"));
export const providerGroupValidator=v.object({externalId:v.string(),name:v.string()});
export const nativeDepotIndexValidator=v.object({requestedBy:v.id("users"),connectionId:v.id("providerConnections"),credentialDigest:v.string()});
export const p4PollingReference=v.object({id:v.id("p4Polls"),generation:v.number()});
export const runtimeEvidenceValidator = v.object({
  headSha: v.string(),
  image: v.string(),
  command: v.string(),
  exitCode: v.union(v.number(), v.null()),
  timedOut: v.boolean(),
  executionStarted:v.optional(v.boolean()),
  output: v.string(),
  outputTruncated: v.boolean(),
  network: v.literal("none"),
  memoryMb: v.literal(512),
  cpus: v.literal(1),
});
export const settingsValidator = v.object({
  automatic: v.boolean(),
  drafts: v.boolean(),
  targetBranches: v.array(v.string()),
  ignoredBranches: v.array(v.string()),
  ignoredPaths: v.array(v.string()),
  maxComments: v.number(),
  minimumConfidence: v.number(),
  severityThreshold: v.string(),
  categories: v.array(v.string()),
  model: v.string(),
  instructions: v.string(),
  rereview: v.boolean(),
  mode: v.string(),
  commentStyle: v.string(),
  summarySections:v.optional(v.array(v.string())),
  reviewEngine:v.optional(v.string()),
  checkFailureSeverity:v.optional(v.string()),
  triggerLabels:v.optional(v.array(v.string())),
  excludedAuthors:v.optional(v.array(v.string())),
  maxFiles:v.optional(v.number()),
  maxChangedLines:v.optional(v.number()),
  strictness:v.optional(v.number()),
  lockedKeys:v.optional(v.array(v.string())),
  autoApproveConventions:v.optional(v.boolean()),
  fixPullRequests:v.optional(v.boolean()),
  autofix:v.optional(v.boolean()),
  threadReplies:v.optional(v.boolean()),
  securityScan:v.optional(v.boolean()),
  summaryPlacement:v.optional(v.string()),
  checkMinimumScore:v.optional(v.number()),
  aiAuthoredModel:v.optional(v.string()),
  maxReviewTier:v.optional(v.string()),
  agentTurns:v.optional(v.number()),
  agentToolCalls:v.optional(v.number()),
  hypothesisTurns:v.optional(v.number()),
  hypothesisToolCalls:v.optional(v.number()),
  hideFooter:v.optional(v.boolean()),
  sectionLayout:v.optional(v.record(v.string(),v.string())),
  assistantRules:v.optional(v.boolean()),
});
export const runtimePolicyValidator=v.object({enabled:v.boolean(),image:v.string(),command:v.string(),timeout:v.number(),requiredForApproval:v.boolean(),generatedTests:v.optional(v.boolean()),testCommand:v.optional(v.string())});
export const approvalPolicyValidator=v.object({enabled:v.boolean(),maximumRisk:v.union(v.literal("low"),v.literal("medium"),v.literal("high")),excludedPaths:v.array(v.string()),excludedAuthors:v.array(v.string()),requiredChecks:v.array(v.object({name:v.string(),appId:v.optional(v.number())}))});
export const findingValidator = v.object({
    title: v.string(),
    description: v.string(),
    severity: v.string(),
    confidence: v.number(),
    category: v.string(),
    filePath: v.string(),
    startLine: v.number(),
    endLine: v.number(),
    commitSha: v.string(),
    evidence: v.array(
      v.object({
        filePath: v.string(),
        startLine: v.number(),
        quote: v.string(),
        repository: v.optional(v.string()),
        revision: v.optional(v.string()),
        sourceUrl: v.optional(v.string()),
      }),
    ),
    impact: v.string(),
    suggestedFix: v.string(),
    agent: v.string(),
    symbol: v.string(),
    ruleId: v.optional(v.string()),
    suggestion: v.optional(v.object({ startLine: v.number(), endLine: v.number(), original: v.string(), replacement: v.string() })),
    fingerprint: v.string(),
    // Anchored on an unchanged line the change breaks; published in the summary only.
    outsideDiff: v.optional(v.boolean()),
    question: v.optional(v.string()),
    generatedTest: v.optional(v.object({ path: v.string(), command: v.string(), code: v.string(), status: v.string(), exitCode: v.optional(v.union(v.number(), v.null())), timedOut: v.boolean(), executionStarted: v.boolean(), output: v.string() })),
});
export default defineSchema({
  inferenceBudgets: defineTable({limitMicros:v.number(),baselineMicros:v.number(),source:v.string(),committedMicros:v.number(),reservedMicros:v.number(),createdAt:v.number()}),
  inferenceReservations: defineTable({budgetId:v.optional(v.id("inferenceBudgets")),usageId:v.optional(v.id("billingUsage")),provider:v.string(),model:v.string(),baseUrl:v.string(),inputTokenCeiling:v.number(),outputTokenCeiling:v.number(),inputPrice:v.number(),outputPrice:v.number(),cacheReadPrice:v.optional(v.number()),cacheWritePrice:v.optional(v.number()),reservedMicros:v.number(),status:v.string(),createdAt:v.number(),inputTokens:v.optional(v.number()),outputTokens:v.optional(v.number()),cacheReadTokens:v.optional(v.number()),cacheWriteTokens:v.optional(v.number()),settledMicros:v.optional(v.number()),settledAt:v.optional(v.number())}).index("by_budget",["budgetId"]).index("by_status_created",["status","createdAt"]),
  reviewFindings: defineTable({reviewId:review,findingId:v.id("findings"),snapshot:findingValidator}).index("by_review",["reviewId"]),
  integrationConnections:defineTable({organizationId:org,kind:v.union(v.literal("linear"),v.literal("atlassian"),v.literal("notion")),sites:v.optional(v.array(v.object({id:v.string(),name:v.string(),url:v.string(),scopes:v.array(v.string())}))),jiraProjectIds:v.optional(v.array(v.string())),confluenceSpaceIds:v.optional(v.array(v.string())),externalId:v.string(),name:v.string(),credentials:v.string(),expiresAt:v.number(),active:v.boolean(),generation:v.number(),teamIds:v.array(v.string()),projectIds:v.array(v.string()),repositoryIds:v.array(repo),refreshLease:v.optional(v.string()),refreshExpiresAt:v.optional(v.number()),error:v.optional(v.string()),createdAt:v.number()}).index("by_org",["organizationId"]).index("by_account",["organizationId","kind","externalId"]),
  integrationRevocations:defineTable({connectionId:v.id("integrationConnections"),organizationId:org,credentials:v.string(),attempts:v.number(),createdAt:v.number(),status:v.string(),lease:v.optional(v.string()),leaseExpiresAt:v.optional(v.number())}).index("by_connection",["connectionId"]),
  approvalPolicies:defineTable({organizationId:org,teamId:v.optional(v.id("teams")),repositoryId:v.optional(repo),policy:approvalPolicyValidator,updatedAt:v.number()}).index("by_org",["organizationId"]),
  approvalJobs:defineTable({organizationId:org,repositoryId:repo,reviewId:review,prNumber:v.number(),headSha:v.string(),policyKey:v.string(),status:v.string(),reasons:v.array(v.string()),providerReviewId:v.optional(v.union(v.number(),v.string())),lease:v.optional(v.string()),leaseExpiresAt:v.optional(v.number()),createdAt:v.number(),updatedAt:v.number()}).index("by_review",["reviewId"]).index("by_repo_pr",["repositoryId","prNumber"]).index("by_repo_head",["repositoryId","headSha"]).index("by_status",["status"]).index("by_org_status",["organizationId","status"]),
  runtimePolicies:defineTable({organizationId:org,teamId:v.optional(v.id("teams")),repositoryId:v.optional(repo),policy:runtimePolicyValidator,updatedAt:v.number()}).index("by_org",["organizationId"]),
  runtimeWorkers:defineTable({organizationId:org,tokenHash:v.string(),name:v.string(),expiresAt:v.number(),revoked:v.boolean(),lastSeen:v.optional(v.number()),createdAt:v.number()}).index("by_hash",["tokenHash"]).index("by_org",["organizationId"]),
  runtimeJobs:defineTable({organizationId:org,repositoryId:repo,reviewId:review,headSha:v.string(),revisionKey:v.optional(v.string()),policy:runtimePolicyValidator,policyKey:v.string(),status:v.string(),error:v.optional(v.string()),sourceStorageId:v.optional(v.id("_storage")),workerId:v.optional(v.id("runtimeWorkers")),lease:v.optional(v.string()),leaseExpiresAt:v.optional(v.number()),attempts:v.number(),evidence:v.optional(runtimeEvidenceValidator),
    // Generated reproduction tests (kind "tests"): never committed; results attach to their findings.
    kind:v.optional(v.literal("tests")),tests:v.optional(v.array(v.object({fingerprint:v.string(),path:v.string(),content:v.string(),command:v.string()}))),testResults:v.optional(v.array(v.object({fingerprint:v.string(),evidence:v.optional(runtimeEvidenceValidator),error:v.optional(v.string())}))),
    createdAt:v.number(),updatedAt:v.number()}).index("by_review",["reviewId"]).index("by_org_status",["organizationId","status"]).index("by_status",["status"]),
  // Self-managed GitLab network settings (src/scm-transport.ts): `instance` is the external web URL, `apiUrl` an
  // optional internal API URL, `caBundle` extra trusted PEM certificates, `proxyUrl` an operator-allowed proxy.
  providerConnections: defineTable({organizationId:org,kind:v.string(),instance:v.string(),name:v.string(),credentials:v.string(),webhookSecret:v.string(),apiUrl:v.optional(v.string()),caBundle:v.optional(v.string()),proxyUrl:v.optional(v.string()),installationId:v.optional(v.string()),namespaceId:v.optional(v.string()),forgeEventAt:v.optional(v.number()),forgeRefreshAt:v.optional(v.number()),suspended:v.optional(v.boolean()),active:v.boolean(),createdAt:v.number(),lastEventAt:v.optional(v.number()),error:v.optional(v.string())}).index("by_org",["organizationId"]).index("by_installation",["kind","installationId"]),
  providerReceipts: defineTable({jti:v.string(),expiresAt:v.number()}).index("by_jti",["jti"]),
  providerInstallRequests:defineTable({organizationId:org,userId:v.id("users"),tokenHash:v.string(),expiresAt:v.number(),consumed:v.boolean(),createdAt:v.number()}).index("by_hash",["tokenHash"]),
  providerIdentityGrants:defineTable({repositoryId:repo,connectionId:v.id("providerConnections"),userId:v.id("users"),digest:v.string(),tokenHash:v.string(),expiresAt:v.number(),consumed:v.boolean()}).index("by_hash",["tokenHash"]),
  providerIdentities:defineTable({organizationId:org,connectionId:v.id("providerConnections"),userId:v.id("users"),externalId:v.string(),username:v.string(),credentials:v.optional(v.string()),connectionDigest:v.string(),active:v.boolean(),generation:v.number(),expiresAt:v.number(),createdAt:v.number(),updatedAt:v.number()}).index("by_connection_user",["connectionId","userId"]).index("by_connection_external",["connectionId","externalId"]).index("by_connection_username",["connectionId","username"]),
  p4Identities:defineTable({organizationId:org,repositoryId:repo,connectionId:v.id("providerConnections"),userId:v.id("users"),username:v.string(),credentials:v.optional(v.string()),connectionDigest:v.string(),active:v.boolean(),generation:v.number(),expiresAt:v.number(),createdAt:v.number(),updatedAt:v.number()}).index("by_repo_user",["repositoryId","userId"]).index("by_repo_username",["repositoryId","username"]).index("by_user",["userId"]),
  p4Polls:defineTable({organizationId:org,repositoryId:repo,requestedBy:v.id("users"),connectionId:v.id("providerConnections"),credentialDigest:v.string(),baselineJobId:v.id("indexJobs"),enabled:v.boolean(),generation:v.number(),status:v.string(),cursor:v.optional(v.number()),pending:v.array(v.number()),position:v.number(),pages:v.number(),scanned:v.number(),skipped:v.number(),diagnostics:v.array(v.object({nativeNumber:v.number(),reason:v.string()})),attempts:v.number(),error:v.optional(v.string()),scheduledId:v.optional(v.id("_scheduled_functions")),nextAt:v.optional(v.number()),lease:v.optional(v.object({id:v.string(),expiresAt:v.number()})),lastCompleteAt:v.optional(v.number()),updatedAt:v.number(),createdAt:v.number()}).index("by_repo",["repositoryId"]).index("by_org",["organizationId"]).index("by_enabled",["enabled"]),
  // The row outlives its body: it dedupes redeliveries and lists the delivery; the body is cleared after 14 days.
  providerEvents: defineTable({connectionId:v.id("providerConnections"),externalId:v.string(),body:v.string(),bodyDeletedAt:v.optional(v.number()),eventType:v.optional(v.string()),status:v.string(),error:v.optional(v.string()),createdAt:v.number(),updatedAt:v.optional(v.number()),attempts:v.number()}).index("by_delivery",["connectionId","externalId"]).index("by_connection_created",["connectionId","createdAt"]).index("by_status",["status"]).index("by_body_deleted",["bodyDeletedAt","createdAt"]),
  teams: defineTable({ organizationId: org, name: v.string(), externalKey: v.optional(v.string()), autoEnableRepositories: v.optional(v.boolean()), createdAt: v.number() }).index("by_org", ["organizationId"]).index("by_external", ["externalKey"]),
  teamMembers: defineTable({ organizationId: org, teamId: v.id("teams"), userId: v.id("users"), role: v.union(v.literal("admin"), v.literal("member"), v.literal("viewer")) }).index("by_team", ["teamId"]).index("by_team_user", ["teamId", "userId"]),
  scopeSettings: defineTable({ organizationId: org, teamId: v.optional(v.id("teams")), settings: settingsValidator, overrideKeys: v.array(v.string()) }).index("by_org", ["organizationId"]).index("by_team", ["teamId"]),
  repositoryClusters: defineTable({ organizationId: org, name: v.string(), repositoryIds: v.array(repo), createdAt: v.number() }).index("by_org", ["organizationId"]),
  // Proposed clusters (from manifests and names); applied only when an admin approves one.
  clusterSuggestions: defineTable({ organizationId: org, key: v.string(), name: v.string(), repositoryIds: v.array(repo), reasons: v.array(v.object({ kind: v.string(), detail: v.string() })), score: v.number(), status: v.string() /* suggested | approved | dismissed | stale */, clusterId: v.optional(v.id("repositoryClusters")), decidedBy: v.optional(v.id("users")), createdAt: v.number(), updatedAt: v.number() }).index("by_org_status", ["organizationId", "status"]).index("by_org_key", ["organizationId", "key"]),
  auditEvents: defineTable({ organizationId: org, userId: v.optional(v.id("users")), action: v.string(), target: v.string(), createdAt: v.number() }).index("by_org", ["organizationId"]).index("by_org_user", ["organizationId", "userId"]),
  // Operator (super admin) access to cross-workspace data, convex/operator.ts; it belongs to no workspace.
  operatorAudit: defineTable({ userId: v.id("users"), action: v.string(), createdAt: v.number() }),
  // A developer's own third-party agent credentials (Devin), encrypted by the web server with
  // CREDENTIAL_ENCRYPTION_KEY under the scope `<userId>:<kind>`; Convex never sees the plain value.
  personalCredentials: defineTable({ userId: v.id("users"), kind: v.string(), ciphertext: v.string(), updatedAt: v.number() }).index("by_user_kind", ["userId", "kind"]),
  // A workspace's own model provider key (bring your own key), encrypted with CREDENTIAL_ENCRYPTION_KEY
  // under the scope `<organizationId>:model`. When present, every model call for the workspace uses it.
  modelKeys: defineTable({ organizationId: org, provider: v.union(v.literal("anthropic"), v.literal("openai"), v.literal("openrouter"), v.literal("bedrock"), v.literal("azure"), v.literal("vertex")), credentials: v.string(), model: v.optional(v.string()), updatedBy: v.id("users"), updatedAt: v.number() }).index("by_org", ["organizationId"]),
  personalSettings: defineTable({ userId: v.id("users"), agent: v.optional(v.union(v.literal("codex"), v.literal("claude"), v.literal("cursor"))), handoff: v.optional(handoffValidator), cloudAgent: v.optional(cloudAgentValidator), updatedAt: v.number() }).index("by_user", ["userId"]),
  bridgeDevices: defineTable({ tokenHash: v.string(), code: v.string(), userId: v.optional(v.id("users")), organizationId: v.optional(org), name: v.string(), expiresAt: v.number(), revoked: v.boolean(), createdAt: v.number(), lastSeen: v.optional(v.number()) }).index("by_hash", ["tokenHash"]).index("by_code", ["code"]).index("by_user", ["userId"]),
  // CI audits (src/ci-audit.ts) of one repository's GitHub Actions history: queued → running → done | failed.
  // report is the CiAudit as JSON; only the latest few per repository are kept (convex/ciAudits.ts).
  ciAudits: defineTable({ organizationId: org, repositoryId: repo, requestedBy: v.optional(v.id("users")), status: v.string(), report: v.optional(v.string()), error: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number() }).index("by_repo", ["repositoryId", "createdAt"]).index("by_org", ["organizationId", "createdAt"]),
  // Spend guard v1 (convex/ciSpendGuards.ts): one per workspace. lastCheck is the latest daily check.
  ciSpendGuards: defineTable({ organizationId: org, monthlyBudget: v.optional(v.number()), critical: v.array(v.object({ repositoryId: repo, path: v.string() })), dailySummary: v.boolean(), channelId: v.optional(v.id("notificationChannels")), updatedBy: v.id("users"), updatedAt: v.number(),
    lastCheck: v.optional(v.object({ at: v.number(), period: v.string(), total: v.number(), repositories: v.array(v.object({ repositoryId: repo, fullName: v.string(), cost: v.number(), minutes: v.number(), error: v.optional(v.string()), partial: v.optional(v.boolean()) })), problems: v.array(v.object({ repository: v.string(), path: v.string(), name: v.string(), problem: v.string() })), notes: v.optional(v.array(v.string())) })) }).index("by_org", ["organizationId"]),
  fixRequests: defineTable({ userId: v.id("users"), organizationId: org, repositoryId: repo, reviewId: review, headSha: v.string(), findingIds: v.optional(v.array(v.id("findings"))), agent: v.string(), prompt: v.string(), status: v.string(), error: v.optional(v.string()), deviceId: v.optional(v.id("bridgeDevices")), expiresAt: v.number(), createdAt: v.number(), updatedAt: v.number(), /* cloud agent handoffs (kind "cloud"): intent → posting → posted | failed; OpenReview fix pull requests (kind "hosted"): queued → running → opened | failed */ kind: v.optional(v.string()), commentUrl: v.optional(v.string()), postedAs: v.optional(v.string()), pullRequestUrl: v.optional(v.string()) }).index("by_user", ["userId"]).index("by_review", ["reviewId"]),
  rateLimits: defineTable({
    key: v.string(),
    window: v.number(),
    count: v.number(),
    // End of the window; absent on rows last written before pruning existed (convex/authHygiene.ts).
    expiresAt: v.optional(v.number()),
  }).index("by_key", ["key"]).index("by_expiry", ["expiresAt"]),
  // One row: the changelog entries the last email digest covered (src/changelog.ts feedDigest keys, space-separated).
  changelogDigests: defineTable({ keys: v.string(), sentAt: v.number() }),
  modelCache: defineTable({
    organizationId: org,
    key: v.string(),
    result: v.string(),
    expiresAt: v.number(),
  })
    .index("by_key", ["organizationId", "key"])
    .index("by_expiry", ["expiresAt"]),
  codeChunks: defineTable({
    organizationId: org,
    repositoryId: repo,
    filePath: v.string(),
    startLine: v.number(),
    content: v.string(),
  })
    .index("by_file", ["repositoryId", "filePath"])
    .searchIndex("by_content", {
      searchField: "content",
      filterFields: ["repositoryId", "organizationId"],
    }),
  embeddings: defineTable({
    organizationId: org,
    repositoryId: repo,
    path: v.string(),
    sha: v.string(),
    model: v.string(),
    scope: v.string(),
    vector: v.array(v.float64()),
    updatedAt: v.number(),
  })
    .index("by_path", ["repositoryId", "path"])
    .vectorIndex("by_vector", {
      vectorField: "vector",
      dimensions: 1536,
      filterFields: ["scope"],
    }),
  // Chunk-level embeddings (definition-boundary chunks). The file-level `embeddings` table above
  // is legacy: no longer written, rows are removed as their files are re-indexed or deleted.
  chunkEmbeddings: defineTable({
    organizationId: org,
    repositoryId: repo,
    path: v.string(),
    sha: v.string(),
    model: v.string(),
    scope: v.string(),
    startLine: v.number(),
    endLine: v.number(),
    symbol: v.optional(v.string()),
    vector: v.array(v.float64()),
    updatedAt: v.number(),
  })
    .index("by_path", ["repositoryId", "path"])
    .vectorIndex("by_vector", {
      vectorField: "vector",
      dimensions: 1536,
      filterFields: ["scope"],
    }),
  users: defineTable({
    // Legacy GitHub identity; new accounts link providers through `identities`.
    githubId: v.optional(v.number()),
    login: v.string(),
    avatar: v.string(),
    // Tokens issued before this time are rejected ("sign out everywhere", member removal).
    sessionsValidAfter: v.optional(v.number()),
    // Product milestones already sent to analytics (convex/analyticsMilestones.ts), so each is sent once.
    analyticsMilestones: v.optional(v.array(v.string())),
    // One-time emails already sent to this user (convex/lifecycleEmails.ts); workspace ones are on the organization.
    lifecycleEmails: v.optional(v.array(v.string())),
    // "What's new" announcements this user closed (convex/announcements.ts), so each opens once.
    dismissedAnnouncements: v.optional(v.array(v.string())),
    createdAt: v.number(),
  }).index("by_github", ["githubId"]).index("by_login", ["login"]),
  // Sign-in identities: one row per provider account. Accounts link only through a verified
  // email on both sides, so an unverified address can never take over an existing user.
  identities: defineTable({
    userId: v.id("users"),
    provider: v.string(), // github | gitlab | google | email | sso (providerUserId = <connectionId>:<subject>)
    providerUserId: v.string(),
    login: v.optional(v.string()), // github only: the login GitHub reported at the last sign-in or link
    email: v.optional(v.string()),
    emailVerified: v.boolean(),
    createdAt: v.number(),
    lastLoginAt: v.number(),
  }).index("by_provider_user", ["provider", "providerUserId"]).index("by_user", ["userId"]).index("by_email", ["email"]).index("by_provider_login", ["provider", "login"]),
  // Server-side browser sessions; the session cookie carries a random ID whose SHA-256 is stored.
  sessions: defineTable({
    userId: v.id("users"),
    hash: v.string(),
    provider: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    // Set for sessions started through a workspace's SSO connection (enforcement checks it).
    ssoConnectionId: v.optional(v.id("ssoConnections")),
    // Set when linking another provider started the session: the linking session's sign-in time, so a link never counts as a fresh sign-in.
    signedInAt: v.optional(v.number()),
  }).index("by_hash", ["hash"]).index("by_user", ["userId"]),
  // Per-workspace single sign-on (M2). One connection per workspace; the OIDC client secret is stored
  // encrypted by the web server. Domains are proven with a DNS TXT record before they count.
  ssoConnections: defineTable({
    organizationId: org,
    protocol: v.string(), // saml | oidc
    name: v.string(),
    active: v.boolean(),
    enforce: v.boolean(),
    jitRole: v.optional(v.string()), // member | viewer; absent = no just-in-time membership
    samlEntryPoint: v.optional(v.string()),
    samlIdpCert: v.optional(v.string()),
    samlIdpIssuer: v.optional(v.string()),
    oidcIssuer: v.optional(v.string()),
    oidcClientId: v.optional(v.string()),
    oidcClientSecret: v.optional(v.string()),
    // Set when the identity provider changed: sign-in waits until a domain is verified again (convex/sso.ts).
    reverifyDomains: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_org", ["organizationId"]),
  ssoDomains: defineTable({ organizationId: org, connectionId: v.id("ssoConnections"), domain: v.string(), token: v.string(), verifiedAt: v.optional(v.number()), createdAt: v.number() }).index("by_domain", ["domain"]).index("by_connection", ["connectionId"]),
  // SAML request IDs we issued (InResponseTo, single use) and assertion IDs we accepted (replay).
  ssoRequests: defineTable({ key: v.string(), value: v.string(), expiresAt: v.number() }).index("by_key", ["key"]),
  ssoAssertions: defineTable({ connectionId: v.id("ssoConnections"), assertionId: v.string(), expiresAt: v.number() }).index("by_assertion", ["connectionId", "assertionId"]),
  // Email invitations and magic links: single-use, expiring, stored as token hashes only.
  emailInvitations: defineTable({
    organizationId: org,
    email: v.string(),
    role: v.union(v.literal("admin"), v.literal("member"), v.literal("viewer")),
    tokenHash: v.string(),
    invitedBy: v.id("users"),
    expiresAt: v.number(),
    acceptedAt: v.optional(v.number()),
    acceptedBy: v.optional(v.id("users")),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_token", ["tokenHash"]).index("by_org", ["organizationId"]).index("by_org_email", ["organizationId", "email"]),
  // Magic links, kept 30 days as the record of sign-in emails sent and used (convex/authFunnel.ts):
  // requestId ties a link to the web request's log line, resendId to Resend's log, and createdUser
  // says whether using it created the account.
  loginTokens: defineTable({ email: v.string(), tokenHash: v.string(), expiresAt: v.number(), usedAt: v.optional(v.number()), createdAt: v.number(), referralCode: v.optional(v.string()), requestId: v.optional(v.string()), resendId: v.optional(v.string()), createdUser: v.optional(v.boolean()) }).index("by_token", ["tokenHash"]),
  // Funnel milestones recorded server-side in the transaction that reaches them, once each (`key` is
  // unique): signup_verified:<userId>, github_app_installed:<org>, first_repository_connected:<org>,
  // first_review_completed:<org>, subscribed:<org>. Internal ids and timestamps only (convex/conversions.ts);
  // a workspace's rows go with it when it is deleted (sign-up rows carry no workspace).
  conversionEvents: defineTable({ name: v.string(), key: v.string(), userId: v.optional(v.id("users")), organizationId: v.optional(org), method: v.optional(v.string()), at: v.number() }).index("by_key", ["key"]).index("by_name_at", ["name", "at"]).index("by_org", ["organizationId"]),
  // onboarding: guided setup progress for workspaces created with it (absent on older workspaces,
  // which are never sent to setup). reviewsPaused marks automatic reviews held off while indexing.
  organizations: defineTable({ name: v.string(), nextIssueNumber: v.optional(v.number()) /* next Issues number (convex/issueLifecycle.ts) */, autoEnableRepositories: v.optional(v.boolean()), dataSharing: v.optional(v.string()) /* private (default) | aggregate */, reviewRetentionDays: v.optional(v.number()), transcriptRetentionDays: v.optional(v.number()), /* how far transcript retention has cleared reviews' agent state */ transcriptsClearedBefore: v.optional(v.number()), defaultAgent:v.optional(codingAgentValidator), defaultHandoff:v.optional(handoffValidator), defaultCloudAgent:v.optional(cloudAgentValidator), /* billing deployments: a new workspace must start a trial or subscribe before setup, indexing or reviews; older workspaces have no flag */ planRequired:v.optional(v.boolean()), planSelectedAt:v.optional(v.number()), plan:v.optional(v.string()), onboardingRepositoryIds:v.optional(v.array(repo)), analyticsMinutesPerFinding:v.optional(v.number()), onboarding:v.optional(v.object({startedAt:v.number(),step:v.optional(v.string()),reviewsPaused:v.optional(v.boolean()),completedAt:v.optional(v.number()),completedBy:v.optional(v.id("users")),skipped:v.optional(v.boolean())})), lifecycleEmails: v.optional(v.array(v.string())) /* one-time emails sent, convex/lifecycleEmails.ts */, /* Stripe customer made with the workspace (billingJobs.createCustomer); the first Checkout links it as billingAccounts.customerId */ stripeCustomerId: v.optional(v.string()), createdAt: v.number() }),
  // Workspace deletion receipts (M3): survive the purge; step + cursor make the purge resumable.
  workspaceDeletions: defineTable({ organizationId: org, name: v.string(), requestedBy: v.id("users"), requestedAt: v.number(), scheduledFor: v.number(), scheduledId: v.optional(v.id("_scheduled_functions")), status: v.string() /* scheduled | cancelled | purging | done */, step: v.number(), cursor: v.optional(v.string()), counts: v.record(v.string(), v.number()), startedAt: v.optional(v.number()), cancelledAt: v.optional(v.number()), completedAt: v.optional(v.number()) }).index("by_org", ["organizationId"]),
  // Daily analytics rollup per (repository, UTC day, PR author), recomputed from raw tables for
  // recent days by a cron; dashboards read only these rows.
  analyticsDaily: defineTable({
    organizationId: org,
    repositoryId: repo,
    day: v.string(),
    author: v.string(),
    reviews: v.number(),
    completed: v.number(),
    findings: v.number(),
    high: v.number(),
    addressed: v.number(),
    useful: v.number(),
    notUseful: v.number(),
    // Outcome signals recorded that day: fixed by a follow-up commit / merged with the finding open.
    commitAddressed: v.optional(v.number()),
    ignored: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_org_day", ["organizationId", "day"]),
  organizationMembers: defineTable({
    organizationId: org,
    userId: v.id("users"),
    role: v.union(v.literal("owner"), v.literal("admin"), v.literal("member"), v.literal("viewer")),
  })
    .index("by_org", ["organizationId"])
    .index("by_user", ["userId"])
    .index("by_org_user", ["organizationId", "userId"]),
  invitations: defineTable({
    organizationId: org,
    githubLogin: v.string(),
    role: v.union(v.literal("admin"), v.literal("member"), v.literal("viewer")),
    expiresAt: v.number(),
  })
    .index("by_org", ["organizationId"])
    .index("by_login", ["githubLogin"]),
  // "Join a team" requests (convex/joinRequests.ts); an org admin or that team's admin answers each.
  joinRequests: defineTable({ organizationId: org, teamId: v.id("teams"), userId: v.id("users"), createdAt: v.number() })
    .index("by_org", ["organizationId"])
    .index("by_user_team", ["userId", "teamId"]),
  // People → Member link: one reusable link per workspace that joins as Member until it expires; hash only, like emailInvitations.
  memberLinks: defineTable({ organizationId: org, tokenHash: v.string(), createdBy: v.id("users"), createdAt: v.number(), expiresAt: v.number() })
    .index("by_token", ["tokenHash"])
    .index("by_org", ["organizationId"]),
  githubInstallations: defineTable({
    organizationId: org,
    installationId: v.number(),
    account: v.string(),
    accountId: v.number(),
    active: v.boolean(),
    createdAt: v.number(),
    // Granted App permissions (e.g. contents: "write" enables fix pull requests), from the
    // installation token or the installation webhook.
    permissions: v.optional(v.record(v.string(), v.string())),
    permissionsCheckedAt: v.optional(v.number()),
    accountType: v.optional(v.string()),
  })
    .index("by_installation", ["installationId"])
    .index("by_org", ["organizationId"]),
  repositories: defineTable({
    indexScheduledId:v.optional(v.id("_scheduled_functions")),
    // Set when GitHub suspended or removed the installation; reinstalling or unsuspending re-enables
    // only these repositories, never ones an admin turned off.
    disabledBy: v.optional(v.union(v.literal("suspend"), v.literal("uninstall"))),
    // Incremental ingestion of human review comments for learned conventions.
    conventionsCursor: v.optional(v.number()),
    conventionsSyncedAt: v.optional(v.number()),
    // Latest repository config file read from a pull request base revision (for the dashboard).
    configFile: v.optional(v.object({ sha: v.string(), files: v.array(v.string()), applied: v.array(v.string()), blocked: v.array(v.string()), warnings: v.array(v.string()), values: v.string(), rules: v.number(), checkedAt: v.number(), cascade: v.optional(v.string()) })),
    branches: v.optional(
      v.array(
        v.object({ name: v.string(), sha: v.string(), protected: v.boolean() }),
      ),
    ),
    branchesLimited: v.optional(v.boolean()),
    organizationId: org,
    teamId: v.optional(v.id("teams")),
    installationId: v.optional(v.number()),
    githubId: v.optional(v.number()),
    connectionId: v.optional(v.id("providerConnections")),
    externalId: v.optional(v.string()),
    remoteUrl: v.optional(v.string()),
    fullName: v.string(),
    defaultBranch: v.string(),
    enabled: v.boolean(),
    indexStatus: v.string(),
    indexedSha: v.optional(v.string()),
    pendingIndexSha: v.optional(v.string()),
    knowledgeStatus: v.optional(v.string()),
    knowledgeError: v.optional(v.string()),
    knowledgePaths: v.optional(v.array(v.string())),
    knowledgeAttempt: v.optional(v.number()),
    knowledgeUpdatedAt: v.optional(v.number()),
    indexedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_connection", ["connectionId", "externalId"])
    .index("by_github", ["githubId"])
    .index("by_org", ["organizationId"])
    .index("by_installation", ["installationId"])
    .index("by_knowledge_status", ["knowledgeStatus"])
    .index("by_conventions_synced", ["conventionsSyncedAt"]),
  repositorySettings: defineTable({
    repositoryId: repo,
    organizationId: org,
    settings: settingsValidator,
    inherit: v.optional(v.boolean()),
  }).index("by_repo", ["repositoryId"]),
  repositoryFiles: defineTable({
    organizationId: org,
    repositoryId: repo,
    path: v.string(),
    sha: v.string(),
    storageId: v.id("_storage"),
    language: v.string(),
    graphVersion: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_path", ["repositoryId", "path"]),
  graphModuleReferences: defineTable({
    repositoryId: repo,
    path: v.string(),
    sha: v.string(),
    graphVersion: v.number(),
    references: v.array(v.object({specifier:v.string(),resolvedPath:v.string()})),
  }).index("by_path", ["repositoryId", "path"]),
  symbols: defineTable({
    organizationId: org,
    repositoryId: repo,
    filePath: v.string(),
    name: v.string(),
    kind: v.string(),
    line: v.number(),
    exported: v.boolean(),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_file", ["repositoryId", "filePath"])
    .index("by_name", ["repositoryId", "name"]),
  relationships: defineTable({
    organizationId: org,
    repositoryId: repo,
    from: v.string(),
    sourcePath: v.string(),
    to: v.string(),
    kind: v.string(),
    symbol: v.optional(v.string()),
    resolved: v.optional(v.boolean()),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_source", ["repositoryId", "sourcePath"])
    .index("by_from", ["repositoryId", "from"])
    .index("by_to", ["repositoryId", "to"]),
  indexJobs: defineTable({
    organizationId: org,
    repositoryId: repo,
    sha: v.string(),
    nativeDepot:v.optional(nativeDepotIndexValidator),
    batchLease:v.optional(v.object({id:v.string(),expiresAt:v.number()})),
    manifestStorageId: v.optional(v.id("_storage")),
    skipped: v.optional(v.array(v.object({path:v.string(),reason:v.string()}))),
    skippedTotal: v.optional(v.number()),
    cursor: v.optional(v.number()),
    status: v.string(),
    total: v.number(),
    processed: v.number(),
    changed: v.number(),
    attempts: v.number(),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_org", ["organizationId"])
    .index("by_status", ["status"]),
  indexSkippedFiles: defineTable({
    jobId: v.id("indexJobs"),
    path: v.string(),
  }).index("by_job_path", ["jobId", "path"]),
  knowledgeEntries: defineTable({
    organizationId: org,
    repositoryId: repo,
    subsystem: v.string(),
    description: v.string(),
    files: v.array(v.string()),
    dependencies: v.array(v.string()),
    risks: v.array(v.string()),
    conventions: v.array(v.string()),
    sha: v.string(),
    updatedAt: v.number(),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_subsystem", ["repositoryId", "subsystem"]),
  pullCatalogJobs: defineTable({
    organizationId:org,repositoryId:repo,authority:v.string(),status:v.string(),cursor:v.union(v.string(),v.null()),seenCursors:v.array(v.string()),
    processed:v.number(),pages:v.number(),attempts:v.number(),error:v.optional(v.string()),
    scheduledId:v.optional(v.id("_scheduled_functions")),lease:v.optional(v.object({id:v.string(),expiresAt:v.number()})),createdAt:v.number(),updatedAt:v.number(),
  }).index("by_repo",["repositoryId"]).index("by_status",["status"]),
  pullRequests: defineTable({
    reactionsSyncedAt: v.optional(v.number()),
    // When the PR next needs a reaction sync: set when a review completes, cleared once its window ends.
    reactionsDueAt: v.optional(v.number()),
    organizationId: org,
    repositoryId: repo,
    number: v.number(),
    title: v.string(),
    author: v.string(),
    url: v.string(),
    headSha: v.string(),
    baseSha: v.string(),
    state: v.string(),
    updatedAt: v.number(),
    nativeObservedAt: v.optional(v.number()),
    revisionKey: v.optional(v.string()),
    isDraft: v.optional(v.boolean()),
    additions: v.optional(v.number()),
    deletions: v.optional(v.number()),
    changedFiles: v.optional(v.number()),
    requestedReviewers: v.optional(v.array(v.string())),
    // For Analytics merge time: first time OpenReview saw the PR, and when the merge webhook arrived.
    openedAt: v.optional(v.number()),
    mergedAt: v.optional(v.number()),
  })
    .index("by_repo_number", ["repositoryId", "number"])
    .index("by_org", ["organizationId"])
    .index("by_org_state", ["organizationId", "state"])
    .index("by_repo_state", ["repositoryId", "state", "number"])
    .index("by_reactions_due", ["reactionsDueAt"])
    .index("by_org_merged", ["organizationId", "mergedAt"])
    .searchIndex("by_title",{searchField:"title",filterFields:["organizationId","state"]}),
  pullRequestCommits: defineTable({
    organizationId: org,
    pullRequestId: v.id("pullRequests"),
    sha: v.string(),
  }).index("by_pr", ["pullRequestId"]),
  reviews: defineTable({
    reviewScore: v.optional(v.object({value:v.number(),reason:v.string()})),
    verdict: v.optional(v.union(v.literal("ready"),v.literal("fixes"),v.literal("changes"),v.literal("incomplete"))),
    requirementsNotMet: v.optional(v.number()),
    // K2: a tier asked for by an @openreview command or an openreview:<tier> label, and the tier used.
    requestedMode: v.optional(v.union(v.literal("fast"),v.literal("standard"),v.literal("deep"))),
    requestedModeSource: v.optional(v.union(v.literal("comment"), v.literal("label"))),
    modeDecision: v.optional(v.object({ mode: v.string(), source: v.string(), capped: v.boolean(), requested: v.string() })),
    aiAuthored: v.optional(v.object({ agent: v.string(), kind: v.string(), detail: v.string(), model: v.optional(v.string()) })),
    // Ordinal among this pull request's published reviews, fixed at first publication.
    reviewNumber: v.optional(v.number()),
    approvalAssessment: v.optional(v.object({risk:v.union(v.literal("low"),v.literal("medium"),v.literal("high"),v.literal("unknown")),confidence:v.number(),reason:v.string()})),
    coverageLimits: v.optional(v.array(v.string())),
    title: v.optional(v.string()),
    author: v.optional(v.string()),
    prUrl: v.optional(v.string()),
    headBranch: v.optional(v.string()),
    baseBranch: v.optional(v.string()),
    findingCount: v.optional(v.number()),
    findingSeverity: v.optional(v.string()),
    // Per-priority counts (P0–P3) plus security, for the pull request list badges.
    findingCounts: v.optional(v.record(v.string(), v.number())),
    // On-demand guided tour of the change (Code tab), grouped by the model; paths are checked against the diff.
    tour: v.optional(v.object({ steps: v.array(v.object({ title: v.string(), explanation: v.string(), files: v.array(v.string()) })), createdAt: v.number() })),
    models: v.optional(v.string()),
    runtimeEvidence: v.optional(runtimeEvidenceValidator),
    organizationId: org,
    repositoryId: repo,
    prNumber: v.number(),
    headSha: v.string(),
    revisionKey: v.optional(v.string()),
    baseSha: v.optional(v.string()),
    status: v.string(),
    summary: v.optional(v.string()),
    error: v.optional(v.string()),
    mode: v.string(),
    category: v.optional(v.string()),
    attempts: v.number(),
    githubReviewId: v.optional(v.union(v.number(),v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
    resultStorageId: v.optional(v.id("_storage")),
    // Agentic tool-loop transcript/state, kept between execution steps and deleted when the review ends.
    agentStateStorageId: v.optional(v.id("_storage")),
    agentStateHead: v.optional(v.string()),
    // Agent suspensions so far; bounds resumes even when the saved state cannot be loaded.
    agentResumes: v.optional(v.number()),
    // GitHub check run created for this review's head (checks:write only).
    checkRunId: v.optional(v.number()),
    trigger: v.optional(v.string()),
    // GitHub comment that asked for this review ("@openreview review"); it gets 👍 when the review is published.
    triggerComment: v.optional(v.object({ id: v.number(), inline: v.boolean() })),
    checkRunHead: v.optional(v.string()),
    repositoryContext:v.optional(repositoryContextValidator),
    nativeP4: v.optional(v.object({requestedBy:v.id("users"),connectionId:v.id("providerConnections"),credentialDigest:v.string(),baselineJobId:v.id("indexJobs"),inputStorageId:v.id("_storage"),polling:v.optional(p4PollingReference),lease:v.optional(v.object({id:v.string(),expiresAt:v.number()}))})),
    retryScheduledId: v.optional(v.id("_scheduled_functions")),
    retryAt: v.optional(v.number()),
    // When this review started waiting for the repository's first index (cleared once it runs).
    indexWaitSince: v.optional(v.number()),
    findingsRecorded: v.optional(v.boolean()),
  })
    .index("by_org", ["organizationId"])
    .index("by_repo", ["repositoryId"])
    .index("by_head", ["repositoryId", "prNumber", "headSha"])
    .index("by_pr", ["repositoryId", "prNumber"])
    .index("by_status", ["status"])
    .index("by_repo_status", ["repositoryId", "status"])
    .index("by_org_time", ["organizationId", "createdAt"]),
  reviewRuns: defineTable({
    organizationId: org,
    reviewId: review,
    stage: v.string(),
    createdAt: v.number(),
    detail: v.string(),
  }).index("by_review", ["reviewId"]),
  agentRuns: defineTable({
    organizationId: org,
    reviewId: review,
    agent: v.string(),
    model: v.string(),
    durationMs: v.number(),
    tokens: v.number(),
  }).index("by_review", ["reviewId"]),
  findings: defineTable({
    organizationId: org,
    repositoryId: repo,
    reviewId: review,
    prNumber: v.number(),
    author: v.optional(v.string()),
    lastFeedback: v.optional(v.string()),
    issueId: v.optional(v.id("issues")),
    ...findingValidator.fields,
    status: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Tracked GitHub or Linear issue opened from this finding (one per finding). url is set once
    // the provider accepts the create; pending rows have provider+createdAt only.
    filedIssue: v.optional(v.object({
      provider: v.union(v.literal("github"), v.literal("linear")),
      url: v.optional(v.string()),
      identifier: v.optional(v.string()),
      createdAt: v.number(),
    })),
  })
    .index("by_org", ["organizationId"])
    .index("by_review", ["reviewId"])
    .index("by_repo", ["repositoryId"])
    .index("by_repo_path", ["repositoryId", "filePath"])
    .index("by_pr", ["repositoryId", "prNumber"])
    .index("by_pr_status", ["repositoryId", "prNumber", "status"])
    .index("by_fingerprint", ["repositoryId", "prNumber", "fingerprint"])
    .index("by_org_time", ["organizationId", "createdAt"])
    .index("by_org_rule", ["organizationId", "ruleId"])
    .index("by_issue", ["issueId"]),
  // Issues (tickets): one per problem in a repository, grouping its findings with the same fingerprint
  // across pull requests. Reviews, feedback, pull request lifecycle and fix PRs move them (convex/issues.ts).
  issues: defineTable({
    organizationId: org,
    repositoryId: repo,
    number: v.number(), // per workspace, shown as #12
    fingerprint: v.string(),
    title: v.string(),
    severity: v.string(),
    category: v.string(),
    status: v.string(), // open | in_progress | resolved | wont_fix | false_positive
    assigneeId: v.optional(v.id("users")),
    latestFindingId: v.id("findings"),
    fixPullRequestUrl: v.optional(v.string()),
    // Set when the latest occurrence's pull request merged while the issue was open.
    mergedAt: v.optional(v.number()),
    firstSeenAt: v.number(),
    lastSeenAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_repo_fingerprint", ["repositoryId", "fingerprint"])
    .index("by_org_number", ["organizationId", "number"])
    .index("by_org_last", ["organizationId", "lastSeenAt"]),
  issueEvents: defineTable({
    organizationId: org,
    issueId: v.id("issues"),
    kind: v.string(), // created | seen | reopened | status | assigned | comment | fix_pr | resolved_by_commit | pr_closed | pr_merged
    actorId: v.optional(v.id("users")),
    detail: v.string(),
    createdAt: v.number(),
  }).index("by_issue", ["issueId", "createdAt"]).index("by_org", ["organizationId"]),
  // Team conventions learned from human review comments (review guidance only).
  // Cloud billing (BILLING_ENABLED=true only). One account per workspace; Stripe state is applied
  // from signed webhooks, newest event wins.
  billingAccounts: defineTable({
    organizationId: org,
    customerId: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    subscriptionItemId: v.optional(v.string()),
    // The subscription's paid plan (starter | pro from its seat price, enterprise from a contract); unset on a subscription means starter.
    plan: v.optional(v.string()),
    // An Enterprise contract's negotiated terms (BillingContract in src/billing.ts), written by an operator. Absent on every other account.
    contract: v.optional(contractValidator),
    // A signed renewal: the contract for the year after `contract` ends. The webhook makes it `contract` when its subscription starts.
    nextContract: v.optional(contractValidator),
    // One contract across several workspaces: set on each extra workspace, naming the workspace that holds the contract
    // and is billed. Contributors are counted once across the group and included usage is pooled.
    contractGroupId: v.optional(org),
    // A subscription from before plans existed: while it stays on Starter it keeps every entitlement.
    legacy: v.optional(v.boolean()),
    status: v.string(), // trial | active | trialing | past_due | unpaid | canceled | incomplete | incomplete_expired | paused
    seats: v.number(),
    trialEndsAt: v.number(),
    // Server-set once by billing.startTrial. Clients cannot write it; Checkout does not set it.
    trialStartedAt: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    pastDueSince: v.optional(v.number()),
    lastEventCreated: v.optional(v.number()),
    // Whether Stripe reports a default payment method: the subscription's default_payment_method (subscription events)
    // and the customer's invoice_settings.default_payment_method (customer.updated, ordered by customerEventCreated).
    subscriptionPaymentMethod: v.optional(v.boolean()),
    customerPaymentMethod: v.optional(v.boolean()),
    customerEventCreated: v.optional(v.number()),
    // Monthly extra-usage cap in dollars, set by an admin; 0 or unset means no usage past the included amount.
    spendCapUsd: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_org", ["organizationId"]).index("by_customer", ["customerId"]).index("by_contract_group", ["contractGroupId"]),
  // Referral program (REFERRALS_ENABLED and BILLING_ENABLED only). One personal code per user. A
  // referral attributes a newly created user to the code's owner, then binds their first workspace.
  // The workspace is stored as referredOrganizationId: the referrer's records outlive its deletion.
  referralCodes: defineTable({ userId: v.id("users"), code: v.string(), createdAt: v.number() }).index("by_code", ["code"]).index("by_user", ["userId"]),
  referrals: defineTable({
    referrerId: v.id("users"),
    referredUserId: v.id("users"),
    referredOrganizationId: v.optional(org),
    source: v.union(v.literal("link"), v.literal("code")),
    status: v.union(v.literal("signed_up"), v.literal("pending"), v.literal("active"), v.literal("ended"), v.literal("void")),
    attributedAt: v.number(),
    boundAt: v.optional(v.number()),
    // Set from the first paid invoice; commissions accrue from windowStart until commissionEndsAt.
    firstPaidAt: v.optional(v.number()),
    windowStart: v.optional(v.number()),
    commissionEndsAt: v.optional(v.number()),
    noticeSentAt: v.optional(v.number()),
    voidedAt: v.optional(v.number()),
    voidReason: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_referrer", ["referrerId"]).index("by_referred_user", ["referredUserId"]).index("by_referred_org", ["referredOrganizationId"]),
  // The referrer's earnings: one row per paid invoice of a referred workspace (cents). Accrued by a
  // job scheduled from the invoice.paid webhook, and redeemable once availableAt passes.
  referralCommissions: defineTable({
    referralId: v.id("referrals"),
    referrerId: v.id("users"),
    referredOrganizationId: org,
    invoiceId: v.string(),
    subscriptionId: v.string(),
    currency: v.string(),
    base: v.number(), // cash collected excluding tax
    rateBps: v.number(),
    amount: v.number(),
    reversed: v.number(), // clawed back by refunds and disputes
    // The invoice's charges as last fetched from Stripe (cents); reversed is recomputed from them.
    charges: v.optional(v.array(v.object({ id: v.string(), amount: v.number(), refunded: v.number(), dispute: v.optional(v.object({ id: v.string(), status: v.string(), amount: v.number() })), fetchedAt: v.number() }))),
    status: v.union(v.literal("accrued"), v.literal("void")),
    voidReason: v.optional(v.string()),
    invoiceCreated: v.number(),
    paidAt: v.number(),
    availableAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_invoice", ["invoiceId"]).index("by_referrer", ["referrerId"]).index("by_referral", ["referralId"]),
  // A referrer's credits and payouts, posted to Stripe with a stored idempotency key and a
  // lookup before every post. review → processing → completed | failed; failed releases the balance.
  referralRedemptions: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("credit"), v.literal("payout")),
    amount: v.number(),
    currency: v.string(),
    creditOrganizationId: v.optional(org), // the workspace whose Stripe customer balance is credited
    customerId: v.optional(v.string()), // that workspace's Stripe customer when the credit was requested
    accountId: v.optional(v.string()),
    status: v.union(v.literal("review"), v.literal("processing"), v.literal("completed"), v.literal("failed")),
    stripeId: v.optional(v.string()),
    idempotencyKey: v.string(),
    keyIssuedAt: v.number(),
    indeterminateAt: v.optional(v.number()), // a post got a 5xx: never post again, only look it up
    leaseId: v.optional(v.string()),
    leaseUntil: v.optional(v.number()),
    pausedAt: v.optional(v.number()),
    attempts: v.number(),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    completedAt: v.optional(v.number()),
  }).index("by_user", ["userId"]).index("by_status", ["status", "updatedAt"]).index("by_credit_org", ["creditOrganizationId"]),
  // A referrer's Stripe Connect account for cash payouts (Accounts v2, recipient). Stripe holds the
  // identity and bank details; this keeps only the account id and its transfer status as last read.
  referralPayoutAccounts: defineTable({
    userId: v.id("users"),
    accountId: v.string(),
    country: v.string(), // ISO-2, uppercase
    transfers: v.union(v.literal("active"), v.literal("pending"), v.literal("restricted"), v.literal("unsupported"), v.literal("unknown")),
    requirements: v.optional(v.string()), // requirements.summary.minimum_deadline.status: currently_due, eventually_due or past_due
    onboardedAt: v.optional(v.number()), // first time transfers were active
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]).index("by_account", ["accountId"]),
  // Usage in micro-dollars of inference cost: settled, reserved by in-flight calls, and the part past the included usage.
  billingUsage: defineTable({ organizationId: org, period: v.string(), reviews: v.number(), blocked: v.number(), usedMicros: v.optional(v.number()), reservedMicros: v.optional(v.number()), overageMicros: v.optional(v.number()),
    // Usage alert thresholds (percent of the included usage) already emailed this period.
    alertsSent: v.optional(v.array(v.number())),
    // Hosted agent fix runs started this period (fixAllowance), counted against fixRunLimit.
    fixes: v.optional(v.number()) }).index("by_org_period", ["organizationId", "period"]),
  // Extra usage waiting to be reported to Stripe as meter events (identifier = this row id).
  billingMeterEvents: defineTable({ organizationId: org, period: v.string(), micros: v.number(),
    // Absent kind is extra model usage (micros). "contributors" is an Enterprise month's contributors above the commitment (quantity).
    kind: v.optional(v.union(v.literal("usage"), v.literal("contributors"))), quantity: v.optional(v.number()),
    status: v.string() /* pending | reported | skipped | failed */, attempts: v.number(), error: v.optional(v.string()), createdAt: v.number(), reportedAt: v.optional(v.number()) }).index("by_org_status", ["organizationId", "status"]),
  // Enterprise billing: one row per pull request author with a completed review in a UTC month (convex/contributors.ts).
  // Bots are kept with bot: true so the admin list can show them as not billed.
  activeContributors: defineTable({ organizationId: org, period: v.string(), key: v.string(), login: v.string(), provider: v.string(), userId: v.optional(v.id("users")), firstReviewId: v.id("reviews"), firstAt: v.number(), bot: v.boolean() }).index("by_org_period_key", ["organizationId", "period", "key"]),
  // SCIM provisioning (convex/scim.ts, Enterprise). Tokens are stored as SHA-256 hashes; userName is the lowercased email.
  scimTokens: defineTable({ organizationId: org, tokenHash: v.string(), createdBy: v.id("users"), createdAt: v.number(), lastUsedAt: v.optional(v.number()), revokedAt: v.optional(v.number()) }).index("by_hash", ["tokenHash"]).index("by_org", ["organizationId"]),
  scimUsers: defineTable({ organizationId: org, userName: v.string(), externalId: v.optional(v.string()), displayName: v.optional(v.string()), active: v.boolean(), userId: v.optional(v.id("users")), createdAt: v.number(), updatedAt: v.number() }).index("by_org_username", ["organizationId", "userName"]),
  // role: the workspace role an admin mapped this identity-provider group to (never owner).
  scimGroups: defineTable({ organizationId: org, displayName: v.string(), externalId: v.optional(v.string()), role: v.optional(v.union(v.literal("admin"), v.literal("member"), v.literal("viewer"))), members: v.array(v.id("scimUsers")), createdAt: v.number(), updatedAt: v.number() }).index("by_org", ["organizationId"]),
  stripeEvents: defineTable({ eventId: v.string(), type: v.string(), outcome: v.string(), createdAt: v.number() }).index("by_event", ["eventId"]),
  // Slack app installs (one per Slack workspace); the bot token is encrypted with scope `<org>:slack`.
  slackInstallations: defineTable({
    organizationId: org,
    teamId: v.string(),
    teamName: v.string(),
    botUserId: v.string(),
    credentials: v.string(),
    installedBy: v.id("users"),
    active: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_team", ["teamId"]).index("by_org", ["organizationId"]),
  // Admin-linked Slack channels: notification events, and the repositories Q&A may read
  // (empty repositoryIds = notifications for every repository, Q&A disabled).
  notificationChannels: defineTable({
    organizationId: org,
    installationId: v.id("slackInstallations"),
    channelId: v.string(),
    repositoryIds: v.array(repo),
    events: v.array(v.string()),
    qa: v.boolean(),
    createdBy: v.id("users"),
    createdAt: v.number(),
  }).index("by_org", ["organizationId"]).index("by_channel", ["installationId", "channelId"]),
  // Per-member email notifications ("off" | "mine" | "all"); sent only to a verified address.
  notificationPreferences: defineTable({
    organizationId: org,
    userId: v.id("users"),
    email: v.optional(v.string()),
    emailVerifiedAt: v.optional(v.number()),
    verificationHash: v.optional(v.string()),
    verificationExpiresAt: v.optional(v.number()),
    reviewCompleted: v.string(),
    highSeverity: v.string(),
    updatedAt: v.number(),
  }).index("by_user_org", ["userId", "organizationId"]).index("by_org", ["organizationId"]).index("by_verification", ["verificationHash"]),
  // One row per (event, review, target): retries never notify twice.
  notificationDeliveries: defineTable({
    organizationId: org,
    key: v.string(),
    channel: v.string(),
    status: v.string(), // sending | sent | skipped | failed
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),
  slackEventReceipts: defineTable({ eventId: v.string(), createdAt: v.number() }).index("by_event", ["eventId"]),
  // Codebase chat (web): threads are private to the member who started them.
  // Per-developer "Reviewed" marks on changed files; a mark counts only for the head it was made at.
  fileReviews: defineTable({
    organizationId: org,
    userId: v.id("users"),
    repositoryId: repo,
    prNumber: v.number(),
    path: v.string(),
    headSha: v.string(),
    updatedAt: v.number(),
  }).index("by_user_pr", ["userId", "repositoryId", "prNumber"]).index("by_org", ["organizationId"]),
  chatThreads: defineTable({
    organizationId: org,
    userId: v.id("users"),
    title: v.string(),
    repositoryIds: v.array(repo),
    origin: v.optional(v.string()), // web (default) | api
    // "Chat with PR": the pull request whose review the agent is given as context.
    pullRequestId: v.optional(v.id("pullRequests")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_org_user", ["organizationId", "userId", "updatedAt"]).index("by_org_updated", ["organizationId", "updatedAt"]),
  // Assistant messages stream progress through `events` (persisted deltas read by the SSE route);
  // `content` and `citations` are written only after citation validation.
  chatMessages: defineTable({
    organizationId: org,
    threadId: v.id("chatThreads"),
    userId: v.id("users"),
    role: v.string(), // user | assistant
    content: v.string(),
    status: v.string(), // pending | running | completed | failed
    repositoryIds: v.array(repo),
    citations: v.optional(v.array(v.object({ repositoryId: repo, repository: v.string(), filePath: v.string(), startLine: v.number(), endLine: v.number(), quote: v.string(), revision: v.string(), url: v.optional(v.string()) }))),
    events: v.optional(v.array(v.object({ at: v.number(), kind: v.string(), text: v.string() }))),
    limits: v.optional(v.array(v.string())),
    error: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    estimatedCost: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // A pull request action the agent suggested; it runs only when the developer approves it.
    proposal: v.optional(v.object({ action: v.string(), reason: v.string(), body: v.optional(v.string()), head: v.optional(v.string()) })),
  }).index("by_thread", ["threadId"]), // ordered by insertion (_creationTime)
  learnedRules: defineTable({
    organizationId: org,
    repositoryId: repo,
    text: v.string(),
    category: v.string(),
    status: v.string(), // suggested | approved | rejected | disabled
    scope: v.optional(v.string()), // repo (default) | team | workspace
    teamId: v.optional(v.id("teams")),
    frequency: v.number(),
    evidence: v.array(v.object({ url: v.string(), author: v.string(), excerpt: v.string() })),
    decidedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_repo_status", ["repositoryId", "status"])
    .index("by_org", ["organizationId"])
    .index("by_org_scope", ["organizationId", "scope"]),
  // 👍/👎 reactions on OpenReview's own finding comments, mirrored from the provider
  // (GitHub: polled; GitLab: emoji webhooks). Bots never count.
  commentReactions: defineTable({
    organizationId: org,
    repositoryId: repo,
    prNumber: v.number(),
    provider: v.string(),
    commentId: v.string(),
    findingId: v.optional(v.id("findings")),
    user: v.string(),
    reaction: v.string(),
    createdAt: v.number(),
  })
    .index("by_comment", ["repositoryId", "commentId"])
    .index("by_finding", ["findingId"])
    .index("by_org_time", ["organizationId", "createdAt"]),
  findingFeedback: defineTable({
    organizationId: org,
    findingId: v.id("findings"),
    userId: v.optional(v.id("users")),
    githubLogin: v.optional(v.string()),
    value: v.string(),
    comment: v.string(),
    createdAt: v.number(),
  })
    .index("by_org", ["organizationId"])
    .index("by_finding", ["findingId"]),
  // Learning from commits: one outcome per finding. "addressed" = a later commit changed the flagged
  // lines and the fix was verified; "ignored" = merged while still open with no human feedback.
  findingSignals: defineTable({
    organizationId: org,
    repositoryId: repo,
    findingId: v.id("findings"),
    prNumber: v.number(),
    signal: v.string(), // addressed | ignored
    category: v.string(),
    severity: v.string(),
    author: v.optional(v.string()),
    commitSha: v.string(),
    createdAt: v.number(),
  })
    .index("by_finding", ["findingId"])
    .index("by_repo_category", ["repositoryId", "category", "createdAt"])
    .index("by_org_time", ["organizationId", "createdAt"]),
  learnedPreferences: defineTable({
    organizationId: org,
    repositoryId: repo,
    category: v.string(),
    instruction: v.string(),
    source: v.string(),
    findingId:v.optional(v.id("findings")),
    conversationId:v.optional(v.id("conversations")),
    feedbackId:v.optional(v.id("findingFeedback")),
    sourceReviewId:v.optional(review),
    updatedAt:v.optional(v.number()),
    // Scope beyond the source repository: "team" (its team) or "workspace" (every repository).
    scope:v.optional(v.string()),
    teamId:v.optional(v.id("teams")),
    enabled: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_repo", ["repositoryId"])
    .index("by_source", ["repositoryId", "source"])
    .index("by_org_scope", ["organizationId", "scope"]),
  customRules: defineTable({
    organizationId: org,
    // Scope (K4): none = workspace, repositoryId = one repository, teamId = the team's repositories,
    // repositoryPattern = repositories whose full name matches the glob.
    repositoryId: v.optional(repo),
    teamId: v.optional(v.id("teams")),
    repositoryPattern: v.optional(v.string()),
    title: v.string(),
    instructions: v.string(),
    category: v.string(),
    severity: v.string(),
    globs: v.array(v.string()),
    enabled: v.boolean(),
    createdAt: v.number(),
    // Last edit or activation change (the Custom Context table's LAST UPDATED); absent on older rules.
    updatedAt: v.optional(v.number()),
  })
    .index("by_org", ["organizationId"])
    .index("by_repo", ["repositoryId"]),
  // AI rule assistant: admin-requested runs and the suggestions they produce. Nothing changes a rule
  // until an admin approves the suggestion.
  ruleAssistantRuns: defineTable({
    organizationId: org,
    kind: v.string(), // draft | refine | suggest
    status: v.string(), // pending | completed | failed
    description: v.optional(v.string()),
    repositoryId: v.optional(repo),
    teamId: v.optional(v.id("teams")),
    repositoryPattern: v.optional(v.string()),
    suggestions: v.optional(v.number()),
    rejected: v.optional(v.array(v.object({ title: v.string(), reason: v.string() }))),
    error: v.optional(v.string()),
    requestedBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_org_time", ["organizationId", "createdAt"]),
  ruleSuggestions: defineTable({
    organizationId: org,
    runId: v.id("ruleAssistantRuns"),
    kind: v.string(), // draft | refine | suggest | flag
    status: v.string(), // suggested | approved | rejected | stale
    title: v.string(),
    instructions: v.string(),
    category: v.string(),
    severity: v.string(),
    globs: v.array(v.string()),
    repositoryId: v.optional(repo),
    teamId: v.optional(v.id("teams")),
    repositoryPattern: v.optional(v.string()),
    targetRuleId: v.optional(v.id("customRules")),
    base: v.optional(v.object({ title: v.string(), instructions: v.string() })),
    rationale: v.string(),
    issues: v.array(v.object({ kind: v.string(), detail: v.string(), ruleId: v.optional(v.string()) })),
    sources: v.array(v.object({ kind: v.string(), label: v.string(), ids: v.array(v.string()), detail: v.optional(v.string()) })),
    ruleId: v.optional(v.id("customRules")),
    decidedBy: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_org_status", ["organizationId", "status"])
    .index("by_run", ["runId"]),
  // Feature tips shown in review footers (one per review); drives the per-repository cooldown.
  featureTips: defineTable({ organizationId: org, repositoryId: repo, reviewId: review, key: v.string(), ticket: v.optional(v.string()), shownAt: v.number() })
    .index("by_repo_time", ["repositoryId", "shownAt"])
    .index("by_review", ["reviewId"]),
  reviewComments: defineTable({
    organizationId: org,
    reviewId: review,
    githubId: v.union(v.number(),v.string()),
    fingerprint: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_review", ["reviewId"])
    .index("by_github", ["githubId"]),
  conversations: defineTable({
    organizationId: org,
    repositoryId: repo,
    prNumber: v.number(),
    githubCommentId: v.union(v.number(),v.string()),
    nativeP4:v.optional(v.object({reviewId:review,identityId:v.id("p4Identities"),identityGeneration:v.number(),revision:v.string(),polling:p4PollingReference,answerText:v.optional(v.string()),citations:v.optional(v.array(v.object({filePath:v.string(),startLine:v.number(),quote:v.string(),sha:v.string(),url:v.string()}))),lease:v.optional(v.object({id:v.string(),expiresAt:v.number()})),scheduledId:v.optional(v.id("_scheduled_functions")),replyId:v.optional(v.number()),command:v.optional(v.object({kind:v.union(v.literal('ignore-pattern'),v.literal('rereview')),preferenceId:v.optional(v.id('learnedPreferences')),inputStorageId:v.optional(v.id('_storage')),requestedReviewId:v.optional(review)}))})),
    author: v.string(),
    question: v.string(),
    answer: v.optional(v.string()),
    error: v.optional(v.string()),
    attempts: v.optional(v.number()),
    inline: v.optional(v.boolean()),
    parentCommentId: v.optional(v.union(v.number(),v.string())),
    updatedAt: v.optional(v.number()),
    status: v.string(),
    createdAt: v.number(),
  })
    .index("by_pr", ["repositoryId", "prNumber"])
    .index("by_org_created", ["organizationId", "createdAt"])
    .index("by_org_updated", ["organizationId", "updatedAt"])
    .index("by_comment", ["githubCommentId"])
    .index("by_repository_comment", ["repositoryId", "githubCommentId"])
    .index("by_native_review", ["nativeP4.reviewId"])
    .index("by_status", ["status"]),
  usageEvents: defineTable({
    organizationId: org,
    repositoryId: repo,
    reviewId: v.optional(review),
    kind: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    estimatedCost: v.number(),
    durationMs: v.number(),
    createdAt: v.number(),
  })
    .index("by_org", ["organizationId"])
    .index("by_repo", ["repositoryId"])
    .index("by_org_time", ["organizationId", "createdAt"]),
  modelCalls: defineTable({
    error: v.optional(v.string()),
    organizationId: org,
    reviewId: review,
    task: v.string(),
    provider: v.string(),
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
    estimatedCost: v.number(),
    cached: v.boolean(),
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_review", ["reviewId"]),
  webhookDeliveries: defineTable({
    deliveryId: v.string(),
    event: v.string(),
    payloadStorageId: v.id("_storage"),
    status: v.string(),
    attempts: v.number(),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_delivery", ["deliveryId"])
    .index("by_status", ["status"])
    .index("by_updated", ["updatedAt"]),
  // OAuth for the remote MCP endpoint. Secrets (codes, tokens) are stored only as SHA-256 hashes.
  oauthClients: defineTable({ clientId: v.string(), name: v.string(), redirectUris: v.array(v.string()), kind: v.string() /* registered | metadata */, fetchedAt: v.optional(v.number()), createdAt: v.number() }).index("by_client", ["clientId"]),
  oauthCodes: defineTable({ hash: v.string(), clientId: v.string(), clientName: v.string(), redirectUri: v.string(), codeChallenge: v.string(), resource: v.string(), scopes: v.array(v.string()), organizationId: org, userId: v.id("users"), expiresAt: v.number(), used: v.boolean(), grantId: v.optional(v.id("oauthGrants")) }).index("by_hash", ["hash"]),
  oauthGrants: defineTable({ organizationId: org, userId: v.id("users"), clientId: v.string(), clientName: v.string(), scopes: v.array(v.string()), resource: v.string(), revoked: v.boolean(), createdAt: v.number(), refreshedAt: v.optional(v.number()) }).index("by_org_user", ["organizationId", "userId"]).index("by_org", ["organizationId"]),
  oauthTokens: defineTable({ hash: v.string(), grantId: v.id("oauthGrants"), kind: v.string() /* access | refresh */, expiresAt: v.number(), used: v.optional(v.boolean()) }).index("by_hash", ["hash"]).index("by_grant", ["grantId"]),
  apiKeys: defineTable({
    organizationId: org,
    userId: v.id("users"),
    hash: v.string(),
    name: v.string(),
    prefix: v.string(),
    createdAt: v.number(),
    revoked: v.boolean(),
    // read | write | admin; absent on keys created before scopes (they keep full access).
    scopes: v.optional(v.array(v.string())),
    // Passes only the Perforce routes (app/api/p4/*), which work on every plan; creatable without api.access.
    perforce: v.optional(v.boolean()),
  })
    .index("by_hash", ["hash"])
    .index("by_org", ["organizationId"]),
  cliSessions: defineTable({
    userId: v.id("users"),
    expiresAt: v.number(),
    createdAt: v.number(),
  }).index("by_user", ["userId"]),
  // Reviews of a developer's local commits sent by the CLI (convex/cliReviews.ts). The uploaded diff and
  // files live in storage until the review ends; the row and its result are removed after a day.
  cliReviews: defineTable({
    organizationId: org,
    repositoryId: repo,
    userId: v.id("users"),
    status: v.union(v.literal("queued"), v.literal("running"), v.literal("completed"), v.literal("failed")),
    stage: v.optional(v.string()),
    baseSha: v.string(),
    headSha: v.string(),
    title: v.string(),
    mode: v.optional(v.string()),
    security: v.boolean(),
    instructions: v.optional(v.string()),
    inputStorageId: v.optional(v.id("_storage")),
    result: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_org", ["organizationId"]),
});
