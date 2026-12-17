// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// Fork pull request runs that wait for approval are not released by labels a
// GITHUB_TOKEN adds, so the gate approves them itself once admission holds.

import type { GitHubApi, PullRequestHead, WorkflowRun } from '../../lib/github.js';
import type { Logger } from '../../lib/logger.js';

export interface AdmittedHead {
  number: number;
  headSha: string;
  headRepoId: number | undefined;
  headRef: string;
  headOwner: string;
}

export interface ApprovalPolicy {
  /** Labels that must still be present before approving. */
  requiredLabels: string[];
  /** Labels that must still be absent before approving. */
  forbiddenLabels: string[];
}

export interface ApprovalTiming {
  attempts: number;
  intervalMs: number;
  sleep: (ms: number) => Promise<void>;
}

export const DEFAULT_TIMING: ApprovalTiming = {
  // Runs for a new head appear over several seconds, so poll for about a minute.
  attempts: 7,
  intervalMs: 10_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type ApprovalResult = { ok: true } | { ok: false; message: string };

function sameHead(current: PullRequestHead, head: AdmittedHead): boolean {
  return (
    current.headSha === head.headSha &&
    current.headRepoId === head.headRepoId &&
    current.headRef === head.headRef
  );
}

function matchesHead(run: WorkflowRun, head: AdmittedHead): boolean {
  return (
    run.event === 'pull_request' &&
    run.headSha === head.headSha &&
    run.headRepoId === head.headRepoId &&
    run.headBranch === head.headRef &&
    // Fork runs can report no pull requests; the head check below covers them.
    (run.pullRequestNumbers.length === 0 || run.pullRequestNumbers.includes(head.number))
  );
}

export async function approvePendingRuns(
  api: GitHubApi,
  head: AdmittedHead,
  policy: ApprovalPolicy,
  log: Logger,
  timing: ApprovalTiming = DEFAULT_TIMING,
): Promise<ApprovalResult> {
  const approved = new Set<number>();

  for (let attempt = 1; attempt <= timing.attempts; attempt++) {
    // Revalidate every round: the head or labels may change while polling.
    const current = await api.pullRequest(head.number);
    if (current.state !== 'open' || !sameHead(current, head)) {
      log.notice('Pull request head changed or closed; skipping approval of the old head.');
      return { ok: true };
    }
    const labels = new Set(current.labels);
    if (
      !policy.requiredLabels.every((label) => labels.has(label)) ||
      policy.forbiddenLabels.some((label) => labels.has(label))
    ) {
      log.notice('Pull request admission labels changed; skipping workflow approval.');
      return { ok: true };
    }

    // A run can omit its pull request, so one head must identify exactly one
    // open pull request before any run on it is approved.
    const sharing = (await api.openPullRequestsForHead(head.headOwner, head.headRef)).filter((pr) =>
      sameHead(pr, head),
    );
    if (sharing.length !== 1 || sharing[0]!.number !== head.number) {
      return {
        ok: false,
        message:
          'The pull request head does not identify exactly one open pull request; ' +
          'pending workflow runs need manual approval.',
      };
    }

    for (const run of (await api.runsAwaitingApproval(head.headSha)).filter((run) =>
      matchesHead(run, head),
    )) {
      if (approved.has(run.id)) continue;
      try {
        await api.approveRun(run.id);
        approved.add(run.id);
        // Run names come from the fork's workflow, so only the ID is logged.
        log.info(`Approved workflow run ${run.id}.`);
      } catch (error) {
        // Another approver may have released the same run.
        log.warning(`Could not approve run ${run.id}: ${(error as Error).message}`);
      }
    }

    if (attempt < timing.attempts) await timing.sleep(timing.intervalMs);
  }

  const unresolved = (await api.runsAwaitingApproval(head.headSha)).filter((run) =>
    matchesHead(run, head),
  );
  if (unresolved.length > 0) {
    return {
      ok: false,
      message: `Workflow runs still awaiting approval: ${unresolved.map((run) => run.id).join(', ')}`,
    };
  }
  if (approved.size === 0) log.warning(`No pending workflow runs found for ${head.headSha}.`);
  return { ok: true };
}
