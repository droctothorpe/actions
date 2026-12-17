# Kubeflow GitHub Actions

Shared GitHub Actions for Kubeflow subprojects. They work in any other
repository too; see
[Outside the Kubeflow organization](pr-admission/README.md#outside-the-kubeflow-organization).

| Action                                                       | Purpose                                                                                  |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [`pr-admission/gate`](pr-admission/README.md#gate)           | Closes pull requests from non-exempt authors unless they close an issue labeled `ready`. |
| [`pr-admission/ready`](pr-admission/README.md#ready-command) | Labels an issue `ready` when an approver comments `/ready`.                              |

### Who the PR admission gate exempts

The gate checks a pull request's author. Exempt authors skip the
linked-issue requirement entirely:

- Logins listed in the `exempt-users` input, such as `dependabot[bot]`.
- Authors who pass the `exempt-authors-from` check:
  - `kubeflow-acl` (default): admins and members of the Kubeflow organization,
    read from
    [`kubeflow/internal-acls`](https://github.com/kubeflow/internal-acls/blob/master/github-orgs/kubeflow/org.yaml)
    on every run. Kubeflow repositories need no configuration.
  - `repo-permission`: authors with the write, maintain or admin role on the
    repository. Use this outside the Kubeflow organization; see
    [Outside the Kubeflow organization](pr-admission/README.md#outside-the-kubeflow-organization).
  - `none`: nobody except `exempt-users`.

Logins in the `gated-users` input are never exempt, even if they match either
rule above. Use it to test the gate as a maintainer.

The ready command decides who may run `/ready` from the same sources:
`kubeflow-acl` (default) or `repo-permission`. See
[Ready command](pr-admission/README.md#ready-command) for details.

## Using an action

Reference an action by its directory and pin it to a full commit SHA from
`main`:

```yaml
- uses: droctothorpe/actions/pr-admission/gate@<commit-sha>
```

Do not reference a branch or a mutable tag. These actions run with your
workflow's token, often on `pull_request_target` or `issue_comment`.

Some actions need a repository or organization setting before they can run.
For example, `pr-admission/gate` needs an Actions policy that allows
`pull_request_target`. Each action's README lists its prerequisites.

## Versioning

There are no release tags yet. Callers pin a commit on `main`, and every
commit covers every action, so moving the pin for one action moves it for all
of them.

Actions keep their inputs and outputs backward compatible. When an action
needs an incompatible change, add a new action next to it (for example,
`pr-admission/gate-v2`) rather than breaking existing callers.

## Development

Requires Node.js 24.

```sh
npm ci
npm run all   # format check, typecheck, tests, build
```

Each action is a directory containing `action.yml` and a bundled
`dist/index.js`. Its source lives in `src/<action>/index.ts`; shared code lives
in `src/lib/`. `npm run build` bundles every `src/**/index.ts` outside
`src/lib/` into the matching `<action>/dist/index.js`. The build fails if an
entry point has no Node `action.yml` or a Node `action.yml` has no entry point,
and it deletes old bundles first.

Commit the rebuilt `dist/` with every source change. CI fails when the
committed bundles do not match the source.

Dependabot's npm updates change the bundles too, so their CI fails until
someone rebuilds them. Dependabot groups npm updates into one pull request a
month. To finish one, check it out, rebuild and push a signed-off commit:

```sh
gh pr checkout <number>
npm ci && npm run build
git commit -s -am "build: rebuild dist" && git push
```

CI does not rebuild the bundles itself. That would run newly downloaded
dependency code with a token that can push, and pushes made with the workflow
token do not start CI again.

All GitHub API calls go through the `GitHubApi` interface in
`src/lib/github.ts`. Tests substitute the in-memory fake in
`test/fake-github.ts`.

### Adding an action

1. Add `src/<action>/index.ts` and the logic it calls.
2. Add `<action>/action.yml` with `runs.using: node24` and `main: dist/index.js`.
3. Add tests under `test/`, document the action, and add it to the table above.
4. Run `npm run all` and commit the generated `dist/`.

## License

[Apache License 2.0](LICENSE)
