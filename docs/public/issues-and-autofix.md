# Issues and Autofix

## Issues

**Issues** (the button on the Pull Requests tab) turns findings into tickets. Every verified finding belongs to an issue, and the same problem found on several pull requests in a repository is one issue. Security findings carry a **Security** tag; the **Security issues** link filters to them.

Each issue has:
- A number (`#12`), priority, category and status: **open**, **in progress**, **resolved**, **won't fix** or **false positive**.
- An assignee: any workspace member with write access to the repository.
- Its occurrences: every pull request it was found on, with that pull request's state.
- An activity log: when it was found, seen again, assigned, commented on, fixed or closed, and by whom.

Issues move on their own:
- A commit that fixes the latest occurrence resolves the issue.
- Closing that pull request without merging resolves it.
- Merging it while the issue is open keeps the issue open and marks it **merged**, because the problem is now in the target branch.
- A resolved issue reopens when a review reports the problem again. **Won't fix** and **false positive** stand.

When you set an issue to resolved, won't fix or false positive, every open occurrence gets the same feedback, so pull request threads and learned preferences follow. Feedback on a single finding moves its issue once no other occurrence is still open.

Issues are on every plan. Changing an issue needs write access to its repository; viewers can read them.

## File a tracker issue

**Create issue** on a finding (the review page, Bugs Caught, or an OpenReview issue's latest occurrence) opens a ticket in GitHub or, when the operator has enabled it, Linear. That is separate from OpenReview Issues above: OpenReview Issues group findings inside the workspace; a GitHub or Linear issue is a tracker ticket in that system.

The GitHub Issue uses the GitHub App's installation token in the pull request's repository. Its title includes severity, and the body quotes the finding, the file and line, evidence, and links back to the pull request, the review comment when one was posted, and the dashboard. One tracker issue is opened per finding; later clicks reuse it and the finding shows the link.

This needs the App's **Issues: Read and write** permission, accepted by the owner of the GitHub account. **Code Providers** shows which installations have it. Without that permission OpenReview does not open an issue and says so. GitHub.com and GitHub Enterprise repositories are supported; Gitea, GitLab and other hosts are not.

Reply `@openreview create issue` (or `file issue` / `open issue`) in the finding's pull-request thread for the same action. Add `in linear` to target Linear when filing is configured; `in github` keeps GitHub. If the finding cites another repository, only a signed-in workspace member with access to those repositories can file from the dashboard; a commenter who is not that member gets a skip instead of a ticket that would quote the other repository.

Linear filing is off by default. A self-hosted or operator deployment can enable it with `LINEAR_ISSUE_FILING=true`, `LINEAR_API_KEY` and `LINEAR_ISSUE_TEAM_ID` on the Convex backend (see [Linear](../linear.md)). Multi-workspace hosts should also set `LINEAR_ISSUE_ORGANIZATION_IDS` so only listed OpenReview workspaces can file into that Linear team. The hosted cloud does not turn this on unless those settings are present. This is not the read-only Linear OAuth connection used for requirements context.

## Autofix

Autofix opens fix pull requests without anyone asking. When a review completes, OpenReview's fix agent starts for each of its critical and high findings, at most three per review and one per issue. Each run is the same as **Fix with OpenReview** (see [Fix with agents](/docs/fix-with-agents)): the agent edits the code and opens a pull request from a new `openreview/fix-*` branch that targets your pull request's branch, for the pull request's author. Your branch is never written, and no tests are run.

Turn it on per repository under **Code Review Settings → Autofix**. It needs:
- **Fix pull requests** on for the repository, and the GitHub App's **Contents: Read and write** permission.
- The **Starter** or **Pro** plan on the hosted cloud. Each Autofix run counts toward the plan's monthly agent fixes, and Autofix stops for the month when they run out. Self-hosted installs have it without a plan.

The issue links to the fix pull request, and its activity log says Autofix opened it. No fix pull request opens when the pull request moved since the review, the author lacks write access, or the agent made no change; the workspace audit log records each run.
