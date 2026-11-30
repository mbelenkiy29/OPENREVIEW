import {changeMetadataSchema,catalogPageSize,numberedPage,validateChangePage,type ChangeMetadata,type ChangePage} from "./change-metadata";
import { findingIssueBody, findingIssueMarker, findingIssueMarkerOf, findingIssueTitle, issuesWriteHelp, type FindingIssueDraft } from "./create-issue";
import { fixAgentButtons, safeFixBranch } from "./fix-command";
import {githubWebOrigin} from "./github-enterprise";
import { reviewLinkItems, reviewLinks, inlineFindings } from "./review-summary";
import { createHmac, timingSafeEqual } from "node:crypto";
import { repositorySourceUrl } from "./source-url";
import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import type { ChangedFile, Finding, SourceFile } from "./engine/types";
import {changedLines} from "./engine/diff";
import {commentRange} from "./engine/patch-lines";
import { fetchActionsHistory, type ActionsHistoryOptions } from "./ci-audit-github";
import {findingComment} from "./review-summary";
import {compactLayout,disclosureLayout,threadLinks,withDescriptionSummary,withoutDescriptionSummary} from "./summary-layout";
import {githubMergeStatus,type MergeStatusSnapshot} from "./merge-status";

export function verifyWebhook(
  body: string,
  signature: string | null,
  secret: string,
): boolean {
  if (!secret || !signature) return false;
  // GitHub Apps send X-Hub-Signature-256. Older GitHub Enterprise deliveries may send only the
  // legacy SHA-1 X-Hub-Signature header; both are HMAC of the exact body with the webhook secret.
  if (/^sha256=[a-f0-9]{64}$/.test(signature)) {
    const expected = Buffer.from(
      createHmac("sha256", secret).update(body).digest("hex"),
      "hex",
    );
    return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
  }
  if (/^sha1=[a-f0-9]{40}$/.test(signature)) {
    const expected = Buffer.from(
      createHmac("sha1", secret).update(body).digest("hex"),
      "hex",
    );
    return timingSafeEqual(expected, Buffer.from(signature.slice(5), "hex"));
  }
  return false;
}
const repoSchema = z.object({
  id: z.number().int(),
  full_name: z.string(),
  name: z.string(),
  default_branch: z.string(),
  private: z.boolean(),
  owner: z.object({ login: z.string(),id:z.number().int().positive().optional(),type:z.string().optional() }),
});
export type GithubRepository = z.infer<typeof repoSchema>;
export function findingFingerprint(body:string){
  if(/<!-- openreview:conversation:[^>]+ -->\s*$/.test(body))return undefined;
  return [...body.matchAll(/<!-- openreview-finding:([a-f0-9]+) -->/g)].at(-1)?.[1];
}
import type {CheckConclusion} from "./check-run";
export {checkConclusion,type CheckConclusion} from "./check-run";
export const summaryMarker = "<!-- openreview:summary -->";
const summaryPointer = "## OpenReview\n\nThe review summary for this pull request is in its description and is updated on every review.\n\n" + summaryMarker;
// Where the review summary goes on GitHub: the pull request description (between hidden markers,
// the author's text kept) or one issue comment (the default here; review settings choose). Both are
// edited in place on every review.
// fixLabel: the inline "Fix with …" link text on hosts with a single fix link (GitHub shows one per agent instead).
// sectionLayout: per-section plain/open/collapsed placement in the GitHub summary.
export type PublishOptions = { placement?: "description" | "comment"; fixLabel?: string; sectionLayout?: Record<string, string> };
// GitHub rejects pull request bodies longer than 65,536 characters; past that the comment is used.
const descriptionLimit = 65000;
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string(), size: z.number().optional(), mode: z.string().optional() })),
});
export class GithubApiError extends Error {
 constructor(message:string,readonly status:number,readonly planRestricted=false,readonly rateLimited=status===429){super(message);}
}
export class Github {
  readonly supportsApproval:boolean = true;
  // permissions: granted installation permissions (from the token response), used to enable
  // optional features such as check runs without changing the required-permission validation.
  constructor(private token: string, private base = "https://api.github.com", private appSlug?:()=>Promise<string>, readonly permissions?: Record<string, string>) {}
  protected async publisherLogin(){return this.appSlug?(await this.appSlug())+"[bot]":(await this.request("/user",z.object({login:z.string().min(1)}))).login;}
  // GitHub's per-review comment list reports only the diff position, without line or start_line, so published findings are matched against the pull request's comment list, filtered to the review. Gitea's per-review list carries the new-file line as position.
  protected readonly positionIsLine: boolean = false;
  sourceUrl(repository:string,revision:string,file:string) {
    const origin=githubWebOrigin(this.base);
    return repositorySourceUrl("github",origin,repository,revision,file);
  }
  static async installation(id: number, configuration?: {appId:string;privateKey:string;base:string}): Promise<Github> {
    const appId = configuration?.appId ?? process.env.GITHUB_APP_ID,
      pem = (configuration?.privateKey ?? process.env.GITHUB_APP_PRIVATE_KEY)?.replace(/\\n/g, "\n");
    if (!appId || !pem)
      throw new Error("Configure GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY");
    const key = await importPKCS8(pem, "RS256");
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(appId)
      .setIssuedAt(now - 30)
      .setExpirationTime(now + 540)
      .sign(key);
    const app = new Github(jwt, configuration?.base);
    const token = await app.request(
      `/app/installations/${id}/access_tokens`,
      z.object({ token: z.string(), permissions: z.record(z.string(), z.string()) }),
      { method: "POST", body: "{}" },
    );
    if (
      (token.permissions.contents !== "read" &&
        token.permissions.contents !== "write") ||
      token.permissions.pull_requests !== "write"
    )
      throw new Error(
        "GitHub App requires contents:read and pull_requests:write",
      );
    if (
      !["read", "write"].includes(token.permissions.issues ?? "") ||
      !["read", "write"].includes(token.permissions.checks ?? "")
    )
      throw new Error(
        "GitHub App requires issues:read and checks:read for follow-ups and CI context",
      );
    return new Github(token.token, configuration?.base, async()=> (await app.request(`/app/installations/${id}`,z.object({app_slug:z.string().min(1)}))).app_slug, token.permissions);
  }
  async request<T>(
    endpoint: string,
    schema: z.ZodType<T>,
    options: RequestInit = {},
  ): Promise<T> {
    const response = await this.send(endpoint, options);
    if (response.status === 204) return schema.parse(null);
    return schema.parse(await response.json());
  }
  // Authenticated fetch with GitHub's retry and error handling; the caller reads the body.
  protected async send(endpoint: string, options: RequestInit = {}): Promise<Response> {
    if (
      !endpoint.startsWith("/") ||
      endpoint.startsWith("//") ||
      endpoint.includes("://")
    )
      throw new Error("Invalid GitHub API path");
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetch(this.base + endpoint, {
        ...options,
        redirect: "error",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${this.token}`,
          "x-github-api-version": "2022-11-28",
          "user-agent": "OpenReview",
          "content-type": "application/json",
          ...options.headers,
        },
        signal: AbortSignal.timeout(60000),
      });
      console.log(
        JSON.stringify({
          event: "github.request",
          path: endpoint.split("?")[0],
          method: options.method ?? "GET",
          status: response.status,
          attempt: attempt + 1,
        }),
      );
      if (!response.ok) {
        if (
          (response.status === 429 || response.status >= 500) &&
          attempt < 2 &&
          (!options.method || options.method === "GET")
        ) {
          await new Promise((r) =>
            setTimeout(
              r,
              Math.min(
                15000,
                Number(response.headers.get("retry-after") ?? 2 ** attempt) *
                  1000,
              ),
            ),
          );
          continue;
        }
        const errorBody=await response.json().catch(()=>null) as {message?:unknown}|null;
        throw new GithubApiError(
          `GitHub ${options.method ?? "GET"} ${endpoint.split("?")[0]}: HTTP ${response.status}`,
          response.status,response.status===403&&errorBody?.message==="Upgrade to GitHub Pro or make this repository public to enable this feature.",
          // GitHub reports primary and secondary rate limits as 403 too.
          response.status===429||response.status===403&&(response.headers.get("x-ratelimit-remaining")==="0"||/rate limit/i.test(String(errorBody?.message??""))),
        );
      }
      return response;
    }
    throw new Error("GitHub retries exhausted");
  }
  async paginate<T>(endpoint: string, schema: z.ZodType<T>): Promise<T[]> {
    const result: T[] = [];
    for (let page = 1; page <= 100; page++) {
      const items = await this.request(
        `${endpoint}${endpoint.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
        z.array(schema),
      );
      result.push(...items);
      if (items.length < 100) return result;
    }
    throw new Error("GitHub pagination exceeds safe limit");
  }
  async repositories(): Promise<GithubRepository[]> {
    const result: GithubRepository[] = [];
    for (let page = 1; page <= 100; page++) {
      const response = await this.request(
        `/installation/repositories?per_page=100&page=${page}`,
        z.object({ repositories: z.array(repoSchema) }),
      );
      result.push(...response.repositories);
      if (response.repositories.length < 100) return result;
    }
    throw new Error(
      "Installation repository count exceeds supported pagination",
    );
  }
  async installationInfo(id: number) {
    return this.request(
      `/app/installations/${id}`,
      z.object({
        id: z.number(),
        account: z.object({
          id: z.number(),
          login: z.string(),
          type: z.string(),
        }),
        permissions: z.record(z.string(), z.string()),
      }),
    );
  }
  async head(repository:string,branch:string) {return (await this.request("/repos/"+repository+"/commits/"+encodeURIComponent(branch),z.object({sha:z.string()}))).sha;}
  async canReply(repository:string,author:string){const permission=await this.request(`/repos/${repository}/collaborators/${encodeURIComponent(author)}/permission`,z.object({permission:z.string()}));return ["admin","maintain","write"].includes(permission.permission);}
  async approvalSnapshot(repository:string,number:number,extraChecks:{name:string;appId?:number}[]=[]){
    const pr=await this.pullRequest(repository,number),prefix=`/repos/${repository}`;
    const [branch,rules,reviews,installation]=await Promise.all([
      this.request(prefix+"/branches/"+encodeURIComponent(pr.base.ref),z.object({protected:z.boolean()})),
      this.paginate(prefix+"/rules/branches/"+encodeURIComponent(pr.base.ref),z.object({type:z.string(),parameters:z.unknown().optional()})).catch(error=>{if(error instanceof GithubApiError&&error.planRestricted)return error;throw error;}),
      this.paginate(prefix+"/pulls/"+number+"/reviews",z.object({id:z.number(),body:z.string().nullable(),commit_id:z.string(),state:z.string(),user:z.object({login:z.string(),type:z.string()})})),
      this.appSlug ? this.appSlug().then(app_slug=>({app_slug})) : Promise.reject(new Error("Installing App identity unavailable for approval")),
    ]);
    const required:{name:string;appId?:number}[]=[];
    if(rules instanceof GithubApiError&&branch.protected)throw rules;
    if(branch.protected){
      // A permission error or ambiguous 404 must not mean "no required checks".
      const protection=await this.request(prefix+"/branches/"+encodeURIComponent(pr.base.ref)+"/protection",z.object({required_status_checks:z.object({contexts:z.array(z.string()),checks:z.array(z.object({context:z.string(),app_id:z.number().nullable()})).optional()}).nullable()}));
      for(const c of protection.required_status_checks?.checks??[])required.push({name:c.context,...(c.app_id&&c.app_id>0?{appId:c.app_id}:{})});
      for(const name of protection.required_status_checks?.contexts??[])if(!required.some(c=>c.name===name))required.push({name});
    }
    // Native feature unavailable on Free private repositories + unprotected branch proves no active branch rules.
    // Other permission errors remain fatal; never infer absence from a generic 403 or 404.
    for(const rule of rules instanceof GithubApiError?[]:rules)if(rule.type==="required_status_checks"){
      const parameters=z.object({required_status_checks:z.array(z.object({context:z.string(),integration_id:z.number().nullable().optional()}))}).parse(rule.parameters);
      for(const c of parameters.required_status_checks)required.push({name:c.context,...(c.integration_id&&c.integration_id>0?{appId:c.integration_id}:{})});
    }
    const checks:{name:string;appId?:number;status:string;conclusion:string|null}[]=[];
    for(let page=1;;page++){
      if(page>100)throw new Error("Approval check pagination exceeds safe limit");
      const result=await this.request(prefix+"/commits/"+pr.head.sha+"/check-runs?filter=latest&per_page=100&page="+page,z.object({check_runs:z.array(z.object({id:z.number(),name:z.string(),status:z.string(),conclusion:z.string().nullable(),app:z.object({id:z.number()})}))}));
      checks.push(...result.check_runs.map(c=>({name:c.name,appId:c.app.id,status:c.status,conclusion:c.conclusion})));
      if(result.check_runs.length<100)break;
    }
    const statuses=[...required,...extraChecks].some(c=>c.appId===undefined)?await this.paginate(prefix+"/commits/"+pr.head.sha+"/statuses",z.object({context:z.string(),state:z.string()})):[],seen=new Set<string>();
    for(const s of statuses){if(seen.has(s.context))continue;seen.add(s.context);checks.push({name:s.context,status:s.state==="pending"?"in_progress":"completed",conclusion:s.state});}
    const latestHuman=new Map<string,string>();
    for(const r of reviews)if(r.user.type!=="Bot"&&["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(r.state))latestHuman.set(r.user.login,r.state);
    return {pr,checks,nativeRequiredChecks:required,humanChangeRequested:[...latestHuman.values()].includes("CHANGES_REQUESTED"),reviews,botLogin:installation.app_slug+"[bot]"};
  }
  async approve(repository:string,number:number,head:string,marker:string,botLogin:string){
    if(!/^[a-f0-9]{40}$/.test(head)||!marker.startsWith("<!-- openreview:approval:")||!botLogin.endsWith("[bot]"))throw new Error("Invalid approval identity or revision");
    const previous=await this.paginate(`/repos/${repository}/pulls/${number}/reviews`,z.object({id:z.number(),body:z.string().nullable(),commit_id:z.string(),state:z.string(),user:z.object({login:z.string()})}));
    const old=previous.find(r=>r.commit_id===head&&r.body?.includes(marker)&&r.user.login===botLogin&&r.state==="APPROVED");
    if(old)return {id:old.id,reused:true};
    const current=await this.request(`/repos/${repository}/pulls/${number}`,z.object({state:z.string(),draft:z.boolean(),head:z.object({sha:z.string()})}));
    if(current.head.sha!==head||current.state!=="open"||current.draft)throw new Error("Approval revision changed");
    const review=await this.request(`/repos/${repository}/pulls/${number}/reviews`,z.object({id:z.number(),commit_id:z.string(),state:z.literal("APPROVED")}),{method:"POST",body:JSON.stringify({event:"APPROVE",commit_id:head,body:"OpenReview approved this exact revision after all configured approval gates passed. No merge was performed.\n\n"+marker})});
    if(review.commit_id!==head)throw new Error("Provider returned an approval for another revision");
    return {id:review.id,reused:false};
  }
  // CI on one revision for the dashboard: latest check runs plus the newest status per context.
  // shortcut: first 100 of each; page further if a repository runs more checks than that per commit.
  async checks(repository:string,sha:string){
    if(!/^[a-f0-9]{40}$/.test(sha))throw new Error("Checks need an exact Git commit");
    const prefix=`/repos/${repository}/commits/${sha}`;
    const [runs,statuses]=await Promise.all([
      this.request(prefix+"/check-runs?filter=latest&per_page=100",z.object({check_runs:z.array(z.object({name:z.string(),status:z.string(),conclusion:z.string().nullable(),html_url:z.string().nullable()}))})),
      this.request(prefix+"/statuses?per_page=100",z.array(z.object({context:z.string(),state:z.string(),target_url:z.string().nullable(),description:z.string().nullable()}))),
    ]);
    const seen=new Set<string>();
    return [
      ...runs.check_runs.map(c=>({name:c.name,status:c.status,conclusion:c.conclusion,url:c.html_url??undefined,description:undefined as string|undefined})),
      ...statuses.filter(s=>!seen.has(s.context)&&Boolean(seen.add(s.context))).map(s=>({name:s.context,status:s.state==="pending"?"in_progress":"completed",conclusion:s.state==="pending"?null:s.state,url:s.target_url??undefined,description:s.description??undefined})),
    ];
  }
  // Dashboard merge-status panel: mergeability, required reviews, latest human reviews and CI. Read-only.
  async mergeStatus(repository:string,number:number):Promise<MergeStatusSnapshot>{
    if(!Number.isSafeInteger(number)||number<1)throw new Error("Invalid pull request identity");
    const prefix=`/repos/${repository}`;
    const pr=await this.request(`${prefix}/pulls/${number}`,z.object({
      number:z.number(),
      state:z.string(),
      draft:z.boolean(),
      mergeable:z.boolean().nullable(),
      mergeable_state:z.string(),
      head:z.object({sha:z.string(),ref:z.string()}),
      base:z.object({ref:z.string()}),
      requested_reviewers:z.array(z.object({login:z.string()})).nullish(),
      requested_teams:z.array(z.object({slug:z.string(),name:z.string().optional()})).nullish(),
    }));
    if(pr.number!==number)throw new Error("GitHub change identity mismatch");
    const [checks,reviews,requiredApprovals]=await Promise.all([
      /^[a-f0-9]{40}$/.test(pr.head.sha)?this.checks(repository,pr.head.sha):Promise.resolve([]),
      this.paginate(`${prefix}/pulls/${number}/reviews`,z.object({id:z.number(),state:z.string(),user:z.object({login:z.string(),type:z.string()})})),
      this.requiredApprovingReviews(repository,pr.base.ref),
    ]);
    const requested=[
      ...(pr.requested_reviewers??[]).map(r=>r.login),
      ...(pr.requested_teams??[]).map(t=>t.name?`${t.name} team`:`${t.slug} team`),
    ];
    return githubMergeStatus({mergeable:pr.mergeable,mergeableState:pr.mergeable_state,draft:pr.draft,checks,reviews,requestedReviewers:requested,requiredApprovals});
  }
  // Required approving-review count from rulesets and classic branch protection. A 403 is "unknown",
  // never "zero required": the dashboard must not hide a gate the App cannot read.
  private async requiredApprovingReviews(repository:string,branch:string):Promise<{required:number|null;known:boolean}>{
    const prefix=`/repos/${repository}`;
    const rules=await this.paginate(`${prefix}/rules/branches/${encodeURIComponent(branch)}`,z.object({type:z.string(),parameters:z.unknown().optional()})).catch(error=>{
      if(error instanceof GithubApiError&&error.planRestricted)return [];
      if(error instanceof GithubApiError&&[403,404].includes(error.status))return "unknown" as const;
      throw error;
    });
    let required=0,readable=false,incomplete=false;
    if(rules==="unknown")incomplete=true;
    else {
      readable=true;
      for(const rule of rules){
        if(rule.type!=="pull_request")continue;
        const parameters=z.object({required_approving_review_count:z.number().int().nonnegative().optional()}).safeParse(rule.parameters);
        if(parameters.success&&parameters.data.required_approving_review_count!==undefined)required=Math.max(required,parameters.data.required_approving_review_count);
      }
    }
    const protection=await this.request(`${prefix}/branches/${encodeURIComponent(branch)}/protection`,z.object({
      required_pull_request_reviews:z.object({required_approving_review_count:z.number().int().nonnegative()}).nullable().optional(),
    })).catch(error=>{
      if(error instanceof GithubApiError&&error.status===404)return "unprotected" as const;
      if(error instanceof GithubApiError&&error.status===403)return "unknown" as const;
      throw error;
    });
    if(protection==="unknown")incomplete=true;
    else {
      readable=true;
      if(protection!=="unprotected")required=Math.max(required,protection.required_pull_request_reviews?.required_approving_review_count??0);
    }
    // A 403 is unknown, never a claimed zero: only report 0 when every readable source actually said 0.
    if(!readable || (incomplete && required===0))return {required:null,known:false};
    return {required,known:true};
  }
  // The pull request conversation for the dashboard: comments, reviews, and review threads with resolved state.
  async discussion(repository:string,number:number){
    const [owner,name]=repository.split("/"),author=z.object({login:z.string(),__typename:z.string()}).nullable();
    const comment=z.object({databaseId:z.number().nullable(),author,body:z.string(),createdAt:z.string(),url:z.string()});
    const data=await this.graphql(`query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){
      comments(last:100){nodes{databaseId author{login __typename} body createdAt url}}
      reviews(last:100){nodes{databaseId author{login __typename} state body createdAt url}}
      reviewThreads(last:100){nodes{id isResolved path line comments(first:50){nodes{databaseId author{login __typename} body createdAt url}}}}}}}`,{owner,name,number},
      z.object({repository:z.object({pullRequest:z.object({comments:z.object({nodes:z.array(comment)}),reviews:z.object({nodes:z.array(comment.extend({state:z.string()}))}),reviewThreads:z.object({nodes:z.array(z.object({id:z.string(),isResolved:z.boolean(),path:z.string(),line:z.number().nullable(),comments:z.object({nodes:z.array(comment)})}))})})})}));
    const pr=data.repository.pullRequest,who=(a:z.infer<typeof author>)=>({author:a?.login??"ghost",bot:a?.__typename==="Bot"});
    return [
      ...pr.comments.nodes.map(c=>({kind:"comment" as const,...who(c.author),body:c.body,createdAt:c.createdAt,url:c.url})),
      ...pr.reviews.nodes.filter(r=>r.body.trim()||r.state!=="COMMENTED").map(r=>({kind:"review" as const,...who(r.author),state:r.state,body:r.body,createdAt:r.createdAt,url:r.url})),
      ...pr.reviewThreads.nodes.filter(t=>t.comments.nodes.length).map(t=>({kind:"thread" as const,...who(t.comments.nodes[0].author),threadId:t.id,resolved:t.isResolved,path:t.path,line:t.line??undefined,createdAt:t.comments.nodes[0].createdAt,url:t.comments.nodes[0].url,replyTo:t.comments.nodes[0].databaseId??undefined,comments:t.comments.nodes.map(c=>({...who(c.author),body:c.body,createdAt:c.createdAt}))})),
    ].sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  }
  async dismissApproval(repository:string,number:number,id:number){
    const review=await this.request(`/repos/${repository}/pulls/${number}/reviews/${id}`,z.object({state:z.string()}));
    if(review.state==="DISMISSED")return;
    await this.request(`/repos/${repository}/pulls/${number}/reviews/${id}/dismissals`,z.unknown(),{method:"PUT",body:JSON.stringify({message:"OpenReview approval invalidated: revision or trusted approval policy changed."})});
  }
  async archive(repository:string,sha:string):Promise<Uint8Array>{
    if(!/^[a-f0-9]{40}$/.test(sha))throw new Error("Runtime archive requires an exact Git commit");
    const response=await fetch(this.base+`/repos/${repository}/tarball/${sha}`,{headers:{authorization:`Bearer ${this.token}`,accept:"application/vnd.github+json"},redirect:"manual",signal:AbortSignal.timeout(60000)});
    let archive=response;
    if([301,302,307,308].includes(response.status)){
      const location=new URL(response.headers.get("location")??"",this.base),base=new URL(this.base);
      if(location.protocol!=="https:"||location.username||location.password||![base.hostname,"codeload.github.com"].includes(location.hostname))throw new Error("Runtime archive redirects to an unauthorized host");
      archive=await fetch(location,{redirect:"error",headers:location.origin===base.origin?{authorization:`Bearer ${this.token}`}:{},signal:AbortSignal.timeout(60000)});
    }
    if(!archive.ok||Number(archive.headers.get("content-length")??0)>20000000)throw new Error("Runtime archive unavailable or too large");
    const reader=archive.body?.getReader();if(!reader)throw new Error("Runtime archive missing");
    const parts:Uint8Array[]=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>20000000)throw new Error("Runtime archive exceeds 20 MB");parts.push(value);}}finally{await reader.cancel();}
    const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}return bytes;
  }
  async changeMetadata(repository:string,number:number):Promise<ChangeMetadata>{
    const pr=await this.request(`/repos/${repository}/pulls/${number}`,changeMetadataSchema);
    if(pr.number!==number)throw new Error("GitHub change identity mismatch");return pr;
  }
  async openChanges(repository:string,cursor:string|null):Promise<ChangePage>{
    const page=numberedPage(cursor),rows=await this.request(`/repos/${repository}/pulls?state=open&sort=created&direction=asc&per_page=${catalogPageSize}&page=${page}`,z.array(z.object({number:z.number().int().positive().safe()})).max(catalogPageSize));
    return validateChangePage({numbers:rows.map(r=>r.number),next:rows.length===catalogPageSize?String(page+1):null},cursor);
  }
  async pullRequest(repository: string, number: number) {
    const prefix = `/repos/${repository}`;
    const pr = await this.request(
      `${prefix}/pulls/${number}`,
      z.object({
        number: z.number(),
        title: z.string(),
        body: z.string().nullable(),
        draft: z.boolean(),
        state: z.string(),
        html_url: z.string(),
        user: z.object({ id:z.number().int().positive().optional(),login: z.string() }),
        head: z.object({ sha: z.string(), ref: z.string() }),
        base: z.object({ sha: z.string(), ref: z.string() }),
        changed_files: z.number().int().nonnegative().optional(),
        labels: z.array(z.object({ name: z.string() })).optional(),
      }),
    );
    const files = await this.paginate(
      `${prefix}/pulls/${number}/files`,
      z.object({
        filename: z.string(),
        previous_filename: z.string().optional(),
        status: z.string(),
        patch: z.string().optional(),
        changes: z.number(),
      }),
    );
    // Degrade instead of failing: GitHub omits patches for very large diffs and lists at most
    // 3,000 files. Those files stay visible as skipped with a reason; grounding never anchors on them.
    const omitted = files
      .filter((f) => !f.patch && f.changes > 0 && !/\.(png|jpg|gif|pdf|zip|ico|woff2?)$/.test(f.filename))
      .map((f) => ({ path: f.filename, reason: "GitHub omitted the text diff (too large to display)" }));
    if (pr.changed_files !== undefined && pr.changed_files > files.length)
      omitted.push({ path: `(${pr.changed_files - files.length} more files)`, reason: "GitHub lists at most 3,000 changed files per pull request" });
    const diff: ChangedFile[] = files.map((f) => ({
      path: f.filename,
      previousPath: f.previous_filename,
      patch: f.patch ?? "",
      status: f.status,
    }));
    const [comments, reviews, commits, checks] = await Promise.all([
      this.paginate(
        `${prefix}/pulls/${number}/comments`,
        z.object({
          id: z.number(),
          body: z.string(),
          path: z.string(),
          line: z.number().nullable(),
          user: z.object({ login: z.string() }),
        }),
      ),
      this.paginate(
        `${prefix}/pulls/${number}/reviews`,
        z.object({
          id: z.number(),
          body: z.string().nullable(),
          commit_id: z.string(),
          state: z.string(),
        }),
      ),
      // Commit messages are kept (trimmed) for explicit Co-Authored-By trailers.
      this.paginate(
        `${prefix}/pulls/${number}/commits`,
        z.object({ sha: z.string(), commit: z.object({ message: z.string() }).optional() }).transform((c) => ({ sha: c.sha, ...(c.commit ? { message: c.commit.message.slice(0, 4000) } : {}) })),
      ),
      this.request(
        `${prefix}/commits/${pr.head.sha}/check-runs?per_page=100`,
        z.object({
          check_runs: z.array(
            z.object({
              name: z.string(),
              status: z.string(),
              conclusion: z.string().nullable(),
            }),
          ),
        }),
      ),
    ]);
    const { labels, ...fields } = pr;
    return {
      ...fields,
      ...(labels?.length ? { labels: labels.map((l) => l.name) } : {}),
      // The description may carry OpenReview's own summary block; reviews read only the author's text.
      body: pr.body === null ? null : withoutDescriptionSummary(pr.body),
      ...(pr.user.id?{authorExternalId:String(pr.user.id)}:{}),
      diff,
      ...(omitted.length ? { omitted: omitted as { path: string; reason: string }[] | undefined } : {}),
      comments,
      reviews,
      commits,
      checks: checks.check_runs,
    };
  }
  // Ancestry and changes between two commits; "ahead" means base is an ancestor of head.
  async compare(repository: string, base: string, head: string) {
    const result = await this.request(
      `/repos/${repository}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
      z.object({
        status: z.enum(["ahead", "behind", "diverged", "identical"]),
        total_commits: z.number().int().nonnegative().optional(),
        files: z.array(z.object({ filename: z.string(), previous_filename: z.string().optional(), status: z.string(), patch: z.string().optional(), changes: z.number() })).optional(),
      }),
    );
    const files = result.files ?? [];
    // The compare API lists at most 300 files and omits large patches; incremental review then falls back.
    const complete = files.length < 300 && files.every((f) => f.patch !== undefined || f.changes === 0 || /\.(png|jpg|gif|pdf|zip|ico|woff2?)$/.test(f.filename));
    return { status: result.status, commits: result.total_commits ?? 0, complete, files: files.map((f): ChangedFile => ({ path: f.filename, previousPath: f.previous_filename, patch: f.patch ?? "", status: f.status })) };
  }
  private graphqlUrl() { return /\/api\/v3\/?$/.test(this.base) ? this.base.replace(/\/api\/v3\/?$/, "/api/graphql") : this.base.replace(/\/$/, "") + "/graphql"; }
  async graphql<T>(query: string, variables: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    const response = await fetch(this.graphqlUrl(), { method: "POST", redirect: "error", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", "user-agent": "OpenReview" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new GithubApiError(`GitHub GraphQL: HTTP ${response.status}`, response.status);
    const body = z.object({ data: z.unknown().optional(), errors: z.array(z.object({ message: z.string() })).optional() }).parse(await response.json());
    if (body.errors?.length) throw new Error("GitHub GraphQL error: " + body.errors.map((e) => e.message).join("; ").slice(0, 300));
    return schema.parse(body.data);
  }
  // Replies to and resolves review threads that OpenReview itself started for findings now fixed.
  // Threads started by anyone else are never touched; already-resolved threads are skipped.
  async resolveFindingThreads(repository: string, number: number, items: { commentId: number; body: string; marker: string }[]) {
    if (!items.length) return { resolved: 0, skipped: 0 };
    const [owner, name] = repository.split("/");
    const publisher = await this.publisherLogin();
    const threadSchema = z.object({ repository: z.object({ pullRequest: z.object({ reviewThreads: z.object({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }), nodes: z.array(z.object({ id: z.string(), isResolved: z.boolean(), comments: z.object({ nodes: z.array(z.object({ databaseId: z.number().nullable(), author: z.object({ login: z.string() }).nullable() })) }) })) }) }).nullable() }).nullable() });
    const threads: { id: string; isResolved: boolean; first?: { databaseId: number | null; author: { login: string } | null } }[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const data: z.infer<typeof threadSchema> = await this.graphql(`query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage endCursor} nodes{id isResolved comments(first:1){nodes{databaseId author{login}}}}}}}}`, { owner, name, number, cursor }, threadSchema);
      const connection = data.repository?.pullRequest?.reviewThreads;
      if (!connection) break;
      threads.push(...connection.nodes.map((n) => ({ id: n.id, isResolved: n.isResolved, first: n.comments.nodes[0] })));
      if (!connection.pageInfo.hasNextPage) break;
      cursor = connection.pageInfo.endCursor;
    }
    const isPublisher = (login?: string) => !!login && (login === publisher || login + "[bot]" === publisher);
    let resolved = 0, skipped = 0;
    for (const item of items) {
      const thread = threads.find((t) => t.first?.databaseId === item.commentId);
      if (!thread || thread.isResolved || !isPublisher(thread.first?.author?.login)) { skipped++; continue; }
      await this.reply(repository, number, item.body, item.commentId, item.marker);
      await this.graphql(`mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}`, { id: thread.id }, z.object({ resolveReviewThread: z.object({ thread: z.object({ id: z.string(), isResolved: z.boolean() }) }) }));
      resolved++;
    }
    return { resolved, skipped };
  }
  // Reactions on a pull request comment (pull_requests:write covers both kinds); GitHub returns the
  // existing reaction when it is already there, so repeats are harmless.
  async react(repository: string, commentId: number, inline: boolean, content: "eyes" | "+1" | "confused") {
    if (!Number.isSafeInteger(commentId) || commentId < 1) return;
    await this.request(`/repos/${repository}/${inline ? "pulls" : "issues"}/comments/${commentId}/reactions`, z.object({ id: z.number() }), { method: "POST", body: JSON.stringify({ content }) });
  }
  // Check runs need checks:write; without it the feature is skipped (returns null), never an error.
  async startCheckRun(repository: string, sha: string, externalId: string, detailsUrl?: string): Promise<number | null> {
    if (this.permissions?.checks !== "write") {
      console.warn(JSON.stringify({ event: "review.check_run_skipped", reason: "GitHub App installation does not have Checks: write" }));
      return null;
    }
    const run = await this.request(`/repos/${repository}/check-runs`, z.object({ id: z.number() }), { method: "POST", body: JSON.stringify({ name: "OpenReview", head_sha: sha, status: "in_progress", started_at: new Date().toISOString(), external_id: externalId, ...(detailsUrl ? { details_url: detailsUrl } : {}), output: { title: "Review in progress", summary: "OpenReview is reviewing this revision." } }) });
    return run.id;
  }
  async completeCheckRun(repository: string, id: number, result: { conclusion: CheckConclusion; title: string; summary: string; detailsUrl?: string }) {
    if (this.permissions?.checks !== "write") return;
    await this.request(`/repos/${repository}/check-runs/${id}`, z.object({ id: z.number() }), { method: "PATCH", body: JSON.stringify({ status: "completed", conclusion: result.conclusion, completed_at: new Date().toISOString(), ...(result.detailsUrl ? { details_url: result.detailsUrl } : {}), output: { title: result.title.slice(0, 255), summary: result.summary.slice(0, 60000) } }) });
  }
  // Filing a GitHub issue from a finding needs issues:write; without it the feature is skipped
  // with a clear reason, never an error. Issues: read stays required for comment webhooks.
  get canWriteIssues() { return this.permissions?.issues === "write"; }
  issuesWriteBlocker(): string | null {
    return this.canWriteIssues ? null : issuesWriteHelp;
  }
  webOrigin() { return githubWebOrigin(this.base); }
  pullRequestUrl(repository: string, number: number) { return `${this.webOrigin()}/${repository}/pull/${number}`; }
  reviewCommentUrl(repository: string, number: number, commentId: number) { return `${this.webOrigin()}/${repository}/pull/${number}#discussion_r${commentId}`; }
  async createFindingIssue(repository: string, number: number, finding: FindingIssueDraft, links: { comment?: string; dashboard?: string } = {}): Promise<{ url: string; identifier: string; reused: boolean } | { skipped: string }> {
    const blocked = this.issuesWriteBlocker();
    if (blocked) return { skipped: blocked };
    const web = this.webOrigin();
    const marker = findingIssueMarker(finding.fingerprint);
    const listed = await this.request(`/repos/${repository}/issues?state=all&per_page=50&sort=created`, z.array(z.object({ number: z.number(), html_url: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional() })));
    const existing = marker ? listed.find((item) => !item.pull_request && findingIssueMarkerOf(item.body ?? "") === finding.fingerprint) : undefined;
    if (existing) return { url: existing.html_url, identifier: `#${existing.number}`, reused: true };
    const created = await this.request(`/repos/${repository}/issues`, z.object({ number: z.number().int().positive(), html_url: z.string().url() }), { method: "POST", body: JSON.stringify({ title: findingIssueTitle(finding), body: findingIssueBody(finding, { pullRequest: this.pullRequestUrl(repository, number), comment: links.comment, dashboard: links.dashboard }) }) });
    const url = new URL(created.html_url);
    if (url.origin !== web || url.username || url.password || !url.pathname.endsWith(`/issues/${created.number}`)) throw new Error("GitHub returned an invalid issue URL");
    return { url: created.html_url, identifier: `#${created.number}`, reused: false };
  }
  // Fix pull requests need contents:write; without it the feature is skipped, never an error.
  // Only a new namespaced branch is created and written, from the reviewed head; the pull
  // request's own branch (and its base) is never written. Retries reuse the branch or open PR.
  // CI audit (src/ci-audit.ts): Actions history read with this installation's token, which needs the
  // optional Actions: Read permission. Read-only; the token never leaves this client.
  get canReadActions() { return ["read", "write"].includes(this.permissions?.actions ?? ""); }
  async actionsHistory(repository: string, options: Omit<ActionsHistoryOptions, "repository" | "token" | "base"> = {}) {
    if (!this.canReadActions) throw new Error("The GitHub App does not have Actions: Read permission on this installation");
    return fetchActionsHistory({ ...options, repository, token: this.token, base: this.base });
  }
  // Why fix pull requests cannot be opened with this client, or null when they can.
  protected fixPullRequestBlocker(): string | null {
    return this.permissions?.contents === "write" ? null : "the GitHub App does not have Contents: Read and write permission";
  }
  async openFixPullRequest(repository: string, number: number, fix: { branch: string; expectedHead: string; files: { path: string; content: string; mode: string }[]; title: string; body: string; message: string }): Promise<{ url: string; reused: boolean } | { skipped: string }> {
    const blocked = this.fixPullRequestBlocker();
    if (blocked) return { skipped: blocked };
    const prefix = `/repos/${repository}`;
    const pr = await this.request(`${prefix}/pulls/${number}`, z.object({ state: z.string(), head: z.object({ sha: z.string(), ref: z.string(), repo: z.object({ full_name: z.string() }).nullable() }), base: z.object({ ref: z.string() }) }));
    if (pr.state !== "open") return { skipped: "the pull request is not open" };
    if (pr.head.repo?.full_name.toLowerCase() !== repository.toLowerCase()) return { skipped: "fix pull requests are not opened for changes from forks" };
    if (pr.head.sha !== fix.expectedHead) return { skipped: "the pull request changed while the fix was prepared; ask again" };
    if (!safeFixBranch(fix.branch, [pr.head.ref, pr.base.ref])) throw new Error("Unsafe fix branch");
    const open = await this.request(`${prefix}/pulls?state=open&head=${encodeURIComponent(repository.split("/")[0] + ":" + fix.branch)}&base=${encodeURIComponent(pr.head.ref)}`, z.array(z.object({ html_url: z.string() })));
    if (open.length) return { url: open[0].html_url, reused: true };
    const branch = fix.branch.split("/").map(encodeURIComponent).join("/");
    const ref = `${prefix}/git/ref/heads/${branch}`;
    let commit = true;
    try {
      await this.request(`${prefix}/git/refs`, z.object({ ref: z.string() }), { method: "POST", body: JSON.stringify({ ref: `refs/heads/${fix.branch}`, sha: fix.expectedHead }) });
    } catch (error) {
      if (!(error instanceof GithubApiError) || error.status !== 422) throw error;
      // The branch survives from an earlier attempt: continue only if it is still at the reviewed
      // head, or holds exactly one fix commit on top of it.
      const existing = await this.request(ref, z.object({ object: z.object({ sha: z.string() }) }));
      if (existing.object.sha !== fix.expectedHead) {
        const head = await this.request(`${prefix}/git/commits/${existing.object.sha}`, z.object({ parents: z.array(z.object({ sha: z.string() })) }));
        if (head.parents.length !== 1 || head.parents[0].sha !== fix.expectedHead) return { skipped: `branch ${fix.branch} already exists with other commits; delete it to open a new fix pull request` };
        commit = false;
      }
    }
    if (commit) {
      // Every file lands in one commit on the reviewed head; the ref update is a fast-forward, so it fails if the branch moved.
      const tree = await this.request(`${prefix}/git/trees`, z.object({ sha: z.string() }), { method: "POST", body: JSON.stringify({ base_tree: fix.expectedHead, tree: fix.files.map((f) => ({ path: f.path, mode: f.mode, type: "blob", content: f.content })) }) });
      const fixCommit = await this.request(`${prefix}/git/commits`, z.object({ sha: z.string() }), { method: "POST", body: JSON.stringify({ message: fix.message, tree: tree.sha, parents: [fix.expectedHead] }) });
      await this.request(`${prefix}/git/refs/heads/${branch}`, z.object({ ref: z.string() }), { method: "PATCH", body: JSON.stringify({ sha: fixCommit.sha }) });
    }
    const created = await this.request(`${prefix}/pulls`, z.object({ html_url: z.string() }), { method: "POST", body: JSON.stringify({ title: fix.title, head: fix.branch, base: pr.head.ref, body: fix.body }) });
    return { url: created.html_url, reused: false };
  }
  // 👍/👎 reactions on review comments (GitHub sends no reaction webhooks, so callers poll).
  async reactions(repository: string, commentIds: number[]) {
    const out: { commentId: string; user: string; reaction: "+1" | "-1"; createdAt: number }[] = [];
    for (const id of commentIds.slice(0, 200)) {
      const rows = await this.paginate(`/repos/${repository}/pulls/comments/${id}/reactions`, z.object({ content: z.string(), created_at: z.string(), user: z.object({ login: z.string(), type: z.string() }).nullable() }));
      for (const r of rows) if ((r.content === "+1" || r.content === "-1") && r.user && r.user.type !== "Bot") out.push({ commentId: String(id), user: r.user.login, reaction: r.content, createdAt: Date.parse(r.created_at) || Date.now() });
    }
    return out;
  }
  // Human (non-bot) review comments on pull requests merged after `mergedAfter` (ms), oldest
  // first, bounded per call; the returned cursor is the newest merge time processed.
  async mergedReviewComments(repository: string, mergedAfter: number, maxPulls = 10) {
    const pulls = (await this.request(`/repos/${repository}/pulls?state=closed&sort=updated&direction=desc&per_page=50`, z.array(z.object({ number: z.number(), merged_at: z.string().nullable() }))))
      .filter((p) => p.merged_at && Date.parse(p.merged_at) > mergedAfter)
      .sort((a, b) => Date.parse(a.merged_at!) - Date.parse(b.merged_at!))
      .slice(0, maxPulls);
    const comments: { body: string; path?: string; author: string; url: string; prNumber: number }[] = [];
    for (const pr of pulls)
      for (const c of await this.paginate(`/repos/${repository}/pulls/${pr.number}/comments`, z.object({ body: z.string(), path: z.string().optional(), html_url: z.string(), user: z.object({ login: z.string(), type: z.string() }).nullable() })))
        if (c.user && c.user.type === "User") comments.push({ body: c.body, path: c.path, author: c.user.login, url: c.html_url, prNumber: pr.number });
    return { comments, cursor: pulls.length ? Date.parse(pulls.at(-1)!.merged_at!) : mergedAfter };
  }
  async branches(repository: string) {
    const schema = z.array(
      z.object({
        name: z.string(),
        commit: z.object({ sha: z.string() }),
        protected: z.boolean(),
      }),
    );
    const branches: z.infer<typeof schema> = [];
    // ponytail: bounded metadata snapshot; use a paginated branch table when more than 200 need browsing.
    for (let page = 1; page <= 3; page++) {
      const values = await this.request(
        `/repos/${repository}/branches?per_page=100&page=${page}`,
        schema,
      );
      if (page === 3)
        return {
          branches: branches.map((branch) => ({
            name: branch.name,
            sha: branch.commit.sha,
            protected: branch.protected,
          })),
          limited: values.length > 0,
        };
      branches.push(...values);
      if (values.length < 100) break;
    }
    return {
      branches: branches.map((branch) => ({
        name: branch.name,
        sha: branch.commit.sha,
        protected: branch.protected,
      })),
      limited: false,
    };
  }
  async tree(repository: string, sha: string) {
    const result = await this.request(
      `/repos/${repository}/git/trees/${encodeURIComponent(sha)}?recursive=1`,
      treeSchema,
    );
    if (!result.truncated) return result.tree.filter(f => f.type === "blob");
    // GitHub truncates recursive listings (~100k entries / 7 MB); walk subtrees instead.
    return this.walkTree(repository, sha, "", { requests: 1, entries: 0 });
  }
  private async walkTree(repository: string, sha: string, prefix: string, budget: { requests: number; entries: number }): Promise<z.infer<typeof treeSchema>["tree"]> {
    const take = (n: number) => {
      budget.requests += n;
      if (budget.requests > 3000) throw new Error("Repository tree exceeds 3,000 subtree requests; add ignored paths or index a smaller repository");
    };
    take(1);
    const listing = await this.request(`/repos/${repository}/git/trees/${encodeURIComponent(sha)}`, treeSchema);
    const out: z.infer<typeof treeSchema>["tree"] = [];
    const add = (entries: z.infer<typeof treeSchema>["tree"]) => {
      budget.entries += entries.length;
      if (budget.entries > 1_000_000) throw new Error("Repository tree exceeds 1,000,000 files");
      out.push(...entries);
    };
    for (const entry of listing.tree) {
      const path = prefix + entry.path;
      if (entry.type === "blob") add([{ ...entry, path }]);
      else if (entry.type === "tree") {
        take(1);
        const sub = await this.request(`/repos/${repository}/git/trees/${encodeURIComponent(entry.sha)}?recursive=1`, treeSchema);
        if (sub.truncated) out.push(...await this.walkTree(repository, entry.sha, path + "/", budget));
        else add(sub.tree.filter(f => f.type === "blob").map(f => ({ ...f, path: path + "/" + f.path })));
      }
    }
    return out;
  }

  async blob(
    repository: string,
    path: string,
    sha: string,
  ): Promise<SourceFile> {
    const endpoint = `/repos/${repository}/git/blobs/${sha}`;
    // Gitea overrides request and has no raw blob media type, so it keeps the base64 JSON API.
    if (this.request !== Github.prototype.request) {
      const blob = await this.request(endpoint, z.object({ content: z.string(), encoding: z.literal("base64"), size: z.number() }));
      if (blob.size > 200000) return {path,sha,size:blob.size,content:""};
      return { path, sha, content: Buffer.from(blob.content.replace(/\n/g, ""), "base64").toString("utf8") };
    }
    const response = await this.send(endpoint, { headers: { accept: "application/vnd.github.raw" } });
    const reader = response.body?.getReader();
    if (!reader) throw new Error("GitHub source body missing");
    // Raw bytes read only up to the 200 KB review limit, so a huge file is never downloaded in full.
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 200000) return { path, sha, size: Number(response.headers.get("content-length")) || size, content: "" };
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    return { path, sha, content: Buffer.concat(chunks).toString("utf8") };
  }
  async publish(
    repository: string,
    number: number,
    sha: string,
    summary: string,
    findings: Finding[],
    marker: string,
    style: string = "detailed",
    _revisionKey?: string,
    unresolvedCount = findings.length,
    options: PublishOptions = {},
  ): Promise<{
    id: number;
    reused: boolean;
    comments?: { id: number; fingerprint: string; url?: string }[];
  }> {
    const prefix=`/repos/${repository}/pulls/${number}`;
    // Findings outside the changed lines live in the summary only; never post them inline.
    findings=inlineFindings(findings);
    // Each head check also reads the description, so placing the summary there needs no extra read.
    let description: string | null = null;
    const current=async()=>{const pr=await this.request(prefix,z.object({head:z.object({sha:z.string()}),state:z.string(),body:z.string().nullish()}));if(pr.head.sha!==sha||pr.state!=="open")throw new Error("Review is obsolete; pull request head changed or closed");description=pr.body??null;};
    await current();
    const publisher=await this.publisherLogin();
    const existing = await this.paginate(
      `/repos/${repository}/pulls/${number}/reviews`,
      z.object({ id: z.number(), body: z.string().nullable(),commit_id:z.string(),state:z.string(),user:z.object({login:z.string()}) }),
    );
    const prior = existing.find((r) =>
      r.body?.trimEnd().endsWith(`<!-- openreview:${marker} -->`) && r.commit_id===sha && r.state==="COMMENTED" && r.user.login===publisher,
    );
    // Inline findings go in a review (idempotent per run marker); the summary is one issue
    // comment per pull request, edited in place on every run.
    let review: { id: number; reused: boolean; comments: { id: number; fingerprint: string; url?: string }[] } | undefined;
    if (prior) review = { id: prior.id, reused: true, comments: await this.findingComments(repository, number, prior.id, findings, sha) };
    else if (findings.length) {
      const patches=new Map<string,string>();
      const files=await this.paginate(prefix+"/files",z.object({filename:z.string(),patch:z.string().optional()}));for(const file of files)patches.set(file.filename,file.patch??"");for(const f of findings)if(f.commitSha!==sha||!changedLines(patches.get(f.filePath)??"").has(f.startLine))throw new Error("Finding line not in complete current diff");
      await current();
      const comments = findings.map((f) => {
        // Ranges inside one hunk become multi-line comments (start_line…line); others stay single-line.
        const range = commentRange(patches.get(f.filePath) ?? "", f.startLine, f.endLine);
        return {
          path: f.filePath,
          line: range.end,
          side: "RIGHT",
          ...(range.start < range.end ? { start_line: range.start, start_side: "RIGHT" } : {}),
          body: findingComment(f, style, { syntax: "github", start: range.start, end: range.end }, { agentPrompt: true }) + fixAgentButtons(process.env.APP_URL, marker, f.fingerprint),
        };
      });
      const result = await this.request(
        `/repos/${repository}/pulls/${number}/reviews`,
        z.object({ id: z.number(),commit_id:z.string(),user:z.object({login:z.string()}) }),
        {
          method: "POST",
          body: JSON.stringify({
            commit_id: sha,
            event: "COMMENT",
            body: `OpenReview posted ${findings.length} inline finding${findings.length === 1 ? "" : "s"} on \`${sha.slice(0, 7)}\`. The review summary for this pull request is updated in place.\n\n<!-- openreview:${marker} -->`,
            comments,
          }),
        },
      );
      if(result.commit_id!==sha||result.user.login!==publisher)throw new Error("GitHub returned another publication identity or revision");
      review = { id: result.id, reused: false, comments: await this.findingComments(repository, number, result.id, findings, sha) };
    }
    await current();
    const commit = `${githubWebOrigin(this.base)}/${repository.split("/").map(encodeURIComponent).join("/")}/commit/${sha}`;
    const threads = summary.includes("<!-- openreview-thread:") ? await this.findingThreads(repository, number, publisher) : new Map<string, string>();
    const link = (fingerprint: string) => threads.get(fingerprint);
    const body = (style === "compact"
      ? threadLinks(compactLayout(summary, `[\`${sha.slice(0, 7)}\`](${commit})`, reviewLinks(marker,unresolvedCount)), link)
      : threadLinks(disclosureLayout(summary, [`Last reviewed commit: [\`${sha.slice(0, 7)}\`](${commit})`, ...reviewLinkItems(marker, unresolvedCount, "View in OpenReview")], options.sectionLayout), link)) + `\n\n${summaryMarker}\n<!-- openreview:${marker} -->`;
    const note = (options.placement === "description" && await this.upsertDescriptionSummary(repository, number, body, publisher, description)) || await this.upsertSummary(repository, number, body, publisher, description);
    await current();
    return review ?? { id: note.id, reused: note.reused, comments: [] };
  }
  // Latest inline thread per finding fingerprint that OpenReview started on this pull request.
  async findingThreads(repository: string, number: number, publisher: string) {
    const threads = new Map<string, string>();
    const comments = await this.paginate(`/repos/${repository}/pulls/${number}/comments`, z.object({ id: z.number(), body: z.string(), html_url: z.string(), user: z.object({ login: z.string() }), in_reply_to_id: z.number().optional() }));
    for (const c of [...comments].sort((a, b) => a.id - b.id)) {
      const fingerprint = c.user.login === publisher && c.in_reply_to_id === undefined ? findingFingerprint(c.body) : undefined;
      if (fingerprint) threads.set(fingerprint, c.html_url);
    }
    return threads;
  }
  // The summary block in the pull request description, replaced in place between hidden markers.
  // Returns null (so the caller posts the summary comment instead) when the description cannot hold
  // it or GitHub refuses the edit. An older summary comment is turned into a pointer, not left stale.
  async upsertDescriptionSummary(repository: string, number: number, block: string, publisher: string, description: string | null): Promise<{ id: number; reused: boolean } | null> {
    const next = withDescriptionSummary(description, block);
    if (next.length > descriptionLimit) return null;
    const reused = next === (description ?? "");
    try {
      if (!reused) await this.request(`/repos/${repository}/pulls/${number}`, z.object({ number: z.number() }), { method: "PATCH", body: JSON.stringify({ body: next }) });
    } catch (error) {
      if (error instanceof GithubApiError && [403, 404, 422].includes(error.status)) return null;
      throw error;
    }
    // The summary is in place; retiring the old comment is best effort.
    try {
      const comments = await this.paginate(`/repos/${repository}/issues/${number}/comments`, z.object({ id: z.number(), body: z.string().nullable(), user: z.object({ login: z.string() }) }));
      const old = comments.filter((c) => c.user.login === publisher && c.body?.includes(summaryMarker)).at(-1);
      if (old && old.body !== summaryPointer) await this.request(`/repos/${repository}/issues/comments/${old.id}`, z.object({ id: z.number() }), { method: "PATCH", body: JSON.stringify({ body: summaryPointer }) });
    } catch (error) {
      console.error(JSON.stringify({ event: "github.summary_pointer_failed", repository, number, error: error instanceof Error ? error.message.slice(0, 200) : "failed" }));
    }
    return { id: 0, reused };
  }
  // One summary comment per pull request, found by its hidden marker and edited in place.
  async upsertSummary(repository: string, number: number, body: string, publisher: string, description?: string | null) {
    const comments = await this.paginate(`/repos/${repository}/issues/${number}/comments`, z.object({ id: z.number(), body: z.string().nullable(), user: z.object({ login: z.string() }) }));
    const target = comments.filter((c) => c.user.login === publisher && c.body?.includes(summaryMarker)).at(-1);
    // Back in the comment: drop a summary block an earlier review left in the description.
    if (description) await this.removeDescriptionSummary(repository, number, description);
    if (target) {
      if (target.body === body) return { id: target.id, reused: true };
      await this.request(`/repos/${repository}/issues/comments/${target.id}`, z.object({ id: z.number() }), { method: "PATCH", body: JSON.stringify({ body }) });
      return { id: target.id, reused: false };
    }
    const created = await this.request(`/repos/${repository}/issues/${number}/comments`, z.object({ id: z.number(), user: z.object({ login: z.string() }) }), { method: "POST", body: JSON.stringify({ body }) });
    if (created.user.login !== publisher) throw new Error("GitHub returned another publication identity");
    return { id: created.id, reused: false };
  }
  // Best effort: a description that cannot be edited never blocks the summary comment.
  async removeDescriptionSummary(repository: string, number: number, description: string) {
    const next = withoutDescriptionSummary(description);
    if (next === description) return;
    try {
      await this.request(`/repos/${repository}/pulls/${number}`, z.object({ number: z.number() }), { method: "PATCH", body: JSON.stringify({ body: next }) });
    } catch (error) {
      console.error(JSON.stringify({ event: "github.description_cleanup_failed", repository, number, error: error instanceof Error ? error.message.slice(0, 200) : "failed" }));
    }
  }
  async findingComments(repository: string, number: number, reviewId: number,findings?:Finding[],sha?:string) {
    const publisher=await this.publisherLogin();
    const comments = await this.paginate(
      this.positionIsLine ? `/repos/${repository}/pulls/${number}/reviews/${reviewId}/comments` : `/repos/${repository}/pulls/${number}/comments`,
      z.object({ id: z.number(), body: z.string(),html_url:z.string().optional(),user:z.object({login:z.string()}),path:z.string(),line:z.number().nullable().optional(),start_line:z.number().nullable().optional(),position:z.number().nullable().optional(),commit_id:z.string(),pull_request_review_id:z.number().nullable(),in_reply_to_id:z.number().optional() }),
    );
    const mapped=comments.flatMap((c) => {
      if(c.user.login!==publisher||c.pull_request_review_id!==reviewId||c.in_reply_to_id!==undefined||(sha!==undefined&&c.commit_id!==sha))return [];
      const fingerprint=findingFingerprint(c.body);
      // Multi-line comments report their first line as start_line and their last as line.
      const first=c.start_line??(c.line===undefined?c.position:c.line);
      return fingerprint&&(!findings||findings.some(f=>f.fingerprint===fingerprint&&f.filePath===c.path&&f.startLine===first)) ? [{ id: c.id, fingerprint, ...(c.html_url ? { url: c.html_url } : {}) }] : [];
    });
    if(findings&&findings.some(f=>!mapped.some(c=>c.fingerprint===f.fingerprint)))throw new Error("Finding publication incomplete; retry or re-review the current revision");return mapped;
  }
  async reply(
    repository: string,
    number: number,
    body: string,
    reviewCommentId?: string | number,
    marker?: string,
  ) {
    if(reviewCommentId!==undefined&&(typeof reviewCommentId!=="number"||!Number.isSafeInteger(reviewCommentId)||reviewCommentId<1))throw new Error("Invalid GitHub review comment identity");
    const publisher=await this.publisherLogin();
    if (marker) {
      const comments = await this.paginate(
        reviewCommentId
          ? `/repos/${repository}/pulls/${number}/comments`
          : `/repos/${repository}/issues/${number}/comments`,
        z.object({ id: z.number(), body: z.string(),user:z.object({login:z.string()}),in_reply_to_id:z.number().optional() }),
      );
      const previous = comments.find((c) =>
        c.user.login===publisher&&c.body.trimEnd().endsWith(`<!-- openreview:${marker} -->`)&&(!reviewCommentId||c.in_reply_to_id===Number(reviewCommentId)),
      );
      if (previous) return { id: previous.id };
      body += `\n\n<!-- openreview:${marker} -->`;
    }
    const endpoint = reviewCommentId
      ? `/repos/${repository}/pulls/${number}/comments/${reviewCommentId}/replies`
      : `/repos/${repository}/issues/${number}/comments`;
    const result=await this.request(endpoint, z.object({ id: z.number(),user:z.object({login:z.string()}) }), {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    if(result.user.login!==publisher)throw new Error("GitHub returned another reply author");return {id:result.id};
  }
}

export {findingComment} from "./review-summary";
