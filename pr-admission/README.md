# PR admission

Two actions that admit pull requests from external contributors only for work
maintainers have agreed to:

1. A maintainer comments `/ready` on an issue, and the **ready command** labels
   it `ready`.
2. The **gate** closes pull requests from non-exempt authors unless they close
   an issue in the same repository that has the `ready` label.

## Gate

```yaml
# .github/workflows/pr-admission.yml
name: PR Admission

on:
  pull_request_target:
    types: [opened, reopened, synchronize, labeled]

permissions: {}

jobs:
  gate:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      issues: read
      pull-requests: write
    steps:
      - uses: droctothorpe/actions/pr-admission/gate@<commit-sha> # v0.1.0
        with:
          exempt-users: dependabot[bot]
          closure-message: |
            Pull requests from external contributors must close an issue in this
            repository that a maintainer has labeled `ready`. See CONTRIBUTING.md.
```

### Inputs

| Input                  | Default        | Description                                                                                                                                                                                                                 |
| ---------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closure-message`      | required       | Comment posted before closing a pull request. Link your contribution guide.                                                                                                                                                 |
| `label`                | `ready`        | Label the linked issue must have.                                                                                                                                                                                           |
| `exempt-authors-from`  | `kubeflow-acl` | `kubeflow-acl` exempts admins and members in [kubeflow/internal-acls](https://github.com/kubeflow/internal-acls). `repo-permission` exempts authors with write, maintain or admin on the repository. `none` exempts nobody. |
| `exempt-users`         |                | Extra exempt logins, such as bots. Newline- or comma-separated.                                                                                                                                                             |
| `admit-labels`         |                | Labels added to admitted pull requests, such as `ok-to-test`.                                                                                                                                                               |
| `remove-labels`        |                | Labels removed from admitted pull requests, such as `needs-ok-to-test`.                                                                                                                                                     |
| `approve-pending-runs` | `false`        | Approve this pull request's workflow runs that wait for approval. Requires `actions: write`.                                                                                                                                |
| `github-token`         | `github.token` | Token used for API calls.                                                                                                                                                                                                   |

### Outputs

| Output   | Description                                     |
| -------- | ----------------------------------------------- |
| `result` | `exempt`, `admitted` or `closed`.               |
| `issue`  | The admitting issue number, when one was found. |

### Behavior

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
  polls for about a minute and approves runs for the admitted head. Before each
  round, it checks that the head is unchanged, that every `admit-labels` label is
  still present and every `remove-labels` label is still absent, and that the
  head belongs to exactly one open pull request.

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
    # Skip the job for unrelated comments.
    if: ${{ !github.event.issue.pull_request && contains(github.event.comment.body, '/ready') }}
    runs-on: ubuntu-latest
    timeout-minutes: 5
    # Answer every command, one at a time per issue.
    concurrency:
      group: ready-command-${{ github.event.issue.number }}
      cancel-in-progress: false
    permissions:
      contents: read
      issues: write
    steps:
      - uses: droctothorpe/actions/pr-admission/ready@<commit-sha> # v0.1.0
```

### Inputs

| Input            | Default        | Description                                                                                                                                                                                                                               |
| ---------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approvers-from` | `owners`       | `owners` accepts `approvers` from every `OWNERS` file on the default branch, including entries under `filters` and aliases from the root `OWNERS_ALIASES`. `repo-permission` accepts triage, write, maintain and admin on the repository. |
| `command`        | `/ready`       | Command that must appear alone on a line.                                                                                                                                                                                                 |
| `label`          | `ready`        | Label applied to the issue.                                                                                                                                                                                                               |
| `github-token`   | `github.token` | Token used for API calls.                                                                                                                                                                                                                 |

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
- `OWNERS` files are read through the API at the commit the workflow runs on,
  which for `issue_comment` is the default branch. Malformed `OWNERS` files fail
  the workflow instead of denying the commenter.

## Security

Both triggers run with a write token for events anyone can cause. The actions
never check out or run pull request code, never pass event text to a shell,
and never log comment or pull request text. Keep your workflows the same way:

- Grant only the permissions shown above, at the job level.
- Pin the action to a full commit SHA.
- Do not add steps that check out the pull request head to these jobs.
