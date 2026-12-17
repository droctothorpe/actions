# PR admission

Two actions that admit pull requests from external contributors only for work
maintainers have agreed to:

1. A maintainer comments `/ready` on an issue, and the **ready command** labels
   it `ready`.
2. The **gate** closes pull requests from non-exempt authors unless they close
   an issue in the same repository that has the `ready` label.

Set up the ready command first and label the issues you want contributors to
work on. Then add the gate. If the gate runs before any issue is labeled
`ready`, it closes every new pull request from a non-exempt author.

## Prerequisite: allow `pull_request_target` for the gate

The gate runs on `pull_request_target`, which gives it a token that can comment
on, label and close pull requests from forks. GitHub
[blocks `pull_request_target` in public repositories by default](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target)
because workflows that check out and run pull request code with that token have
caused supply-chain compromises. The gate never checks out or runs pull request
code, so it is safe to allow.

Without an exception, every gate run ends in a startup failure with this error:

> GitHub restricts `pull_request_target` on public repositories by default. To
> allow the event trigger, configure an Actions policy.

The ready command runs on `issue_comment`, which this default does not block.

### Create the policy

Create an Actions policy with these settings:

| Setting     | Value                                                    |
| ----------- | -------------------------------------------------------- |
| Target      | Actions                                                  |
| Condition   | Workflow path is `.github/workflows/pr-admission.yml`    |
| Rule        | Restrict workflow events, allowing `pull_request_target` |
| Enforcement | Active                                                   |

Scope the policy to the gate's workflow file. A policy that allows
`pull_request_target` for every workflow also allows it for workflows added
later, including unsafe ones.

You can create the policy for one repository or for the whole organization:

- **One repository.** A repository admin opens the repository's **Settings →
  Actions → Policies** and creates the policy there. Each repository that uses
  the gate needs its own policy.
- **The whole organization.** An organization owner opens the organization's
  **Settings → Actions → Policies** and creates the policy there. It covers
  every repository whose gate workflow is at
  `.github/workflows/pr-admission.yml`, so those repositories need no policy of
  their own. Use that exact path in every repository.

To create the policy with the
[REST API](https://docs.github.com/en/rest/actions/policies), post the policy to
`repos/<owner>/<repo>/actions/policies` for one repository or
`orgs/<org>/actions/policies` for the organization:

```sh
gh api --method POST \
  -H 'X-GitHub-Api-Version: 2026-03-10' \
  repos/<owner>/<repo>/actions/policies \
  --input - <<'EOF'
{
  "name": "Allow pull_request_target for PR admission",
  "target": "actions",
  "enforcement": "active",
  "conditions": {
    "workflow_path": { "include": [".github/workflows/pr-admission.yml"], "exclude": [] }
  },
  "rules": [
    { "type": "restrict_action_events", "parameters": { "allowed_events": ["pull_request_target"] } }
  ]
}
EOF
```

Keep these points in mind:

- If a policy already restricts events for the gate's workflow, add
  `pull_request_target` to its allowed events rather than creating a second
  policy.
- Renaming the workflow file breaks the gate until the policy's path is
  updated.
- The policy checks the workflow's path, not its contents. Require maintainer
  review (for example, through `OWNERS` or `CODEOWNERS`) for changes to the
  gate workflow so nobody adds a step that runs pull request code.

## Gate

```yaml
# .github/workflows/pr-admission.yml
name: PR Admission

on:
  pull_request_target:
    # Add synchronize when using approve-pending-runs.
    types: [opened, reopened]

permissions: {}

jobs:
  gate:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read # Read kubeflow/internal-acls for exempt-authors-from: kubeflow-acl.
      issues: read
      pull-requests: write
    steps:
      - uses: droctothorpe/actions/pr-admission/gate@<commit-sha>
        with:
          exempt-users: dependabot[bot]
          closure-message: |
            Pull requests from external contributors must close an issue in this
            repository that a maintainer has labeled `ready`. See CONTRIBUTING.md.
```

### Inputs

| Input                  | Default        | Description                                                                                                       |
| ---------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------- |
| `closure-message`      | required       | Comment posted before closing a pull request. Link your contribution guide.                                       |
| `label`                | `ready`        | Label the linked issue must have.                                                                                 |
| `exempt-authors-from`  | `kubeflow-acl` | Where exempt authors come from: `kubeflow-acl`, `repo-permission` or `none`. See [Who is exempt](#who-is-exempt). |
| `exempt-users`         |                | Extra exempt logins, such as bots. Newline- or comma-separated.                                                   |
| `gated-users`          |                | Logins that are never exempt. Newline- or comma-separated. See [Who is exempt](#who-is-exempt).                   |
| `admit-labels`         |                | Labels added to admitted pull requests, such as `ok-to-test`.                                                     |
| `remove-labels`        |                | Labels removed from admitted pull requests, such as `needs-ok-to-test`.                                           |
| `approve-pending-runs` | `false`        | Approve this pull request's workflow runs that wait for approval. Requires `actions: write`.                      |
| `github-token`         | `github.token` | Token used for API calls.                                                                                         |

### Outputs

| Output   | Description                                     |
| -------- | ----------------------------------------------- |
| `result` | `skipped`, `exempt`, `admitted` or `closed`.    |
| `issue`  | The admitting issue number, when one was found. |

### Who is exempt

The gate checks the pull request's author, not the user whose action triggered
the event. A maintainer who pushes to or labels someone else's pull request
does not exempt it. An author is exempt if either of these holds:

- **The author is in `exempt-users`.** Logins match exactly, ignoring case. Use
  this for bots such as `dependabot[bot]`.
- **The author passes the `exempt-authors-from` check:**

  | Value                    | Exempt authors                                                                                                                                                                                          |
  | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `kubeflow-acl` (default) | Admins and members listed in [`github-orgs/kubeflow/org.yaml`](https://github.com/kubeflow/internal-acls/blob/master/github-orgs/kubeflow/org.yaml) on the `master` branch of `kubeflow/internal-acls`. |
  | `repo-permission`        | Authors with the write, maintain or admin role on the repository. Triage and read do not count.                                                                                                         |
  | `none`                   | Nobody except `exempt-users`.                                                                                                                                                                           |

Kubeflow repositories need no configuration: the default reads the Kubeflow
organization's ACL through the API on every run, so membership changes apply
immediately. The ACL location is fixed in the action. The job needs
`contents: read` to read it.

**Repositories outside the Kubeflow organization should set
`exempt-authors-from: repo-permission`.** With the default, they would exempt
Kubeflow organization members and nobody else. See
[Outside the Kubeflow organization](#outside-the-kubeflow-organization).

**`gated-users` overrides both.** An author listed there must link a ready
issue even if they are in `exempt-users` or pass the `exempt-authors-from`
check. Logins match exactly, ignoring case. Use it to try the gate as a
maintainer: add your own login, open a pull request, and check that it is
closed until it links a ready issue.

Exempt pull requests skip the rest of the gate: no `admit-labels` are added and
no pending runs are approved.

### Behavior

- **Events.** The gate admits or closes pull requests only on `opened` and
  `reopened` events. Installing the gate therefore leaves pull requests that are
  already open alone; an existing pull request is gated only if it is closed and
  reopened. With `approve-pending-runs`, a `synchronize` event (a push to the
  pull request) approves pending runs if the pull request still links a ready
  issue. It never comments, closes or changes labels. The gate skips every
  other event, such as `labeled` or `edited`, even when the workflow subscribes
  to it.
- **Linked issue.** The gate uses the issues GitHub links through closing
  keywords, such as `Fixes #123`, and accepts only issues in the same
  repository. GitHub links closing keywords only for pull requests that target
  the default branch. For other branches, the gate accepts a closing keyword at
  the start of a description line, optionally after a list marker.
- **Closing.** If no issue is linked, or the issue lacks the label, the gate
  comments `closure-message`, closes the pull request and fails. The author
  can reopen the pull request after fixing the link, which runs the gate again.
- **Lookup failures.** If a membership lookup fails, the gate fails without
  closing the pull request. It never treats a failed lookup as non-membership.
- **Pending runs.** A label added with `GITHUB_TOKEN` does not release fork
  workflow runs that wait for approval. With `approve-pending-runs`, the gate
  approves the pull request's pending runs when it admits the pull request and
  again after each push, while the pull request still links a ready issue.
  Subscribe the workflow to `synchronize` and grant `actions: write`. The gate
  polls for about a minute. Before each round, it checks that the head is
  unchanged, that every `admit-labels` label is still present and every
  `remove-labels` label is still absent, and that the head belongs to exactly
  one open pull request. Approval continues on every push while the pull
  request links any issue labeled ready, and the author can edit the
  description to link a different one. Removing an `admit-labels` label stops
  approval only until the next `reopened` event adds it back.

## Ready command

```yaml
# .github/workflows/ready-command.yml
name: Ready Command

on:
  issue_comment:
    types: [created]

permissions: {}

jobs:
  ready:
    # Skip the job for unrelated comments. Match your `command` input if you set one.
    if: ${{ !github.event.issue.pull_request && contains(github.event.comment.body, '/ready') }}
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read # Read kubeflow/internal-acls for approvers-from: kubeflow-acl.
      issues: write
    steps:
      - uses: droctothorpe/actions/pr-admission/ready@<commit-sha>
```

### Inputs

| Input            | Default        | Description                                                                                                                                                                                                                                                                                                   |
| ---------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approvers-from` | `kubeflow-acl` | `kubeflow-acl` accepts admins and members listed in [`github-orgs/kubeflow/org.yaml`](https://github.com/kubeflow/internal-acls/blob/master/github-orgs/kubeflow/org.yaml) on the `master` branch of `kubeflow/internal-acls`. `repo-permission` accepts triage, write, maintain and admin on the repository. |
| `command`        | `/ready`       | Command that must appear alone on a line.                                                                                                                                                                                                                                                                     |
| `label`          | `ready`        | Label applied to the issue.                                                                                                                                                                                                                                                                                   |
| `github-token`   | `github.token` | Token used for API calls.                                                                                                                                                                                                                                                                                     |

### Outputs

| Output   | Description                       |
| -------- | --------------------------------- |
| `result` | `ignored`, `denied` or `labeled`. |

### Behavior

- The command must be alone on its line, so prose such as "is this /ready?"
  does nothing. Comments on pull requests are ignored.
- An approver's command adds the label and a 👍 reaction. Anyone else gets a 👎
  reaction and no reply, so unauthorized users cannot make the bot post
  comments.
- Approvers are read from GitHub on every command. If the lookup fails or the
  ACL is malformed, the workflow fails instead of denying the commenter.

## Outside the Kubeflow organization

The defaults assume a Kubeflow repository: the gate exempts, and the ready
command accepts, members listed in `kubeflow/internal-acls`. In any other
repository, base both on the people who maintain it, using their role on the
repository:

| Action               | Setting                                | Who counts                                            |
| -------------------- | -------------------------------------- | ----------------------------------------------------- |
| `pr-admission/gate`  | `exempt-authors-from: repo-permission` | Write, maintain and admin. They skip the gate.        |
| `pr-admission/ready` | `approvers-from: repo-permission`      | Triage, write, maintain and admin. They may `/ready`. |

The ready command also accepts triage because triagers can already label issues
in GitHub. The gate does not exempt them because they cannot push to the
repository.

Roles are read from GitHub on every run, so changes in **Settings →
Collaborators and teams** apply immediately. A role can come from a direct
invitation, a team, or the organization's base permission. If your
organization's base permission is write, every organization member is exempt
from the gate.

The gate still needs the
[`pull_request_target` policy](#prerequisite-allow-pull_request_target-for-the-gate).

```yaml
# .github/workflows/pr-admission.yml
name: PR Admission

on:
  pull_request_target:
    types: [opened, reopened]

permissions: {}

jobs:
  gate:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      issues: read
      pull-requests: write
    steps:
      - uses: droctothorpe/actions/pr-admission/gate@<commit-sha>
        with:
          exempt-authors-from: repo-permission
          exempt-users: dependabot[bot]
          closure-message: |
            Pull requests from external contributors must close an issue in this
            repository that a maintainer has labeled `ready`. See CONTRIBUTING.md.
```

```yaml
# .github/workflows/ready-command.yml
name: Ready Command

on:
  issue_comment:
    types: [created]

permissions: {}

jobs:
  ready:
    if: ${{ !github.event.issue.pull_request && contains(github.event.comment.body, '/ready') }}
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      issues: write
    steps:
      - uses: droctothorpe/actions/pr-admission/ready@<commit-sha>
        with:
          approvers-from: repo-permission
```

Neither job needs `contents: read` here: that permission is only for reading
`kubeflow/internal-acls`.

## Security

Both triggers run with a write token for events anyone can cause. The actions
never check out or run pull request code, never pass event text to a shell,
and never log comment or pull request text. Keep your workflows the same way:

- Grant only the permissions shown above, at the job level.
- Pin the action to a full commit SHA.
- Do not add steps that check out the pull request head to these jobs.
