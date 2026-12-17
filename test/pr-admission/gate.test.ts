// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import type { PullRequestHead, WorkflowRun } from '../../src/lib/github.js';
import { gateOutputs, runGate, type GateConfig } from '../../src/pr-admission/gate/gate.js';
import { fakeGitHub, recordingLogger, type FakeState } from '../fake-github.js';

const ACL_FILE = 'kubeflow/internal-acls:github-orgs/kubeflow/org.yaml';
const ACL = 'orgs:\n  kubeflow:\n    admins: [admin]\n    members: [member]\n';
const HEAD = { number: 5, headSha: 'abc', headRepoId: 11, headRef: 'feature', headOwner: 'fork' };
const NO_WAIT = { attempts: 2, intervalMs: 0, sleep: async () => {} };

function config(overrides: Partial<GateConfig> = {}): GateConfig {
  return {
    repository: 'kubeflow/pipelines',
    defaultBranch: 'master',
    eventAction: 'opened',
    pr: { ...HEAD, author: 'contributor' },
    label: 'ready',
    closureMessage: 'Please link a ready issue.',
    exemptUsers: [],
    gatedUsers: [],
    exemptAuthorsFrom: 'kubeflow-acl',
    admitLabels: [],
    removeLabels: [],
    approvePendingRuns: false,
    ...overrides,
  };
}

const linkedTo = (number: number): Partial<FakeState> => ({
  links: {
    baseRefName: 'master',
    body: '',
    closingIssues: [{ owner: 'kubeflow', repo: 'pipelines', number }],
  },
});

async function gate(overrides: Partial<GateConfig> = {}, state: Partial<FakeState> = {}) {
  const github = fakeGitHub({ files: { [ACL_FILE]: ACL }, ...state });
  const { log, lines } = recordingLogger();
  const result = await runGate(github.api, config(overrides), log, NO_WAIT);
  return { result, calls: github.calls, lines };
}

const CLOSED = [
  ['comment', 5, 'Please link a ready issue.'],
  ['closePullRequest', 5],
];

describe('events', () => {
  it.each(['labeled', 'synchronize', 'edited', 'ready_for_review', ''])(
    'skips %j events without any API call, so existing pull requests stay open',
    async (eventAction) => {
      const github = fakeGitHub();
      const result = await runGate(
        github.api,
        config({ eventAction }),
        recordingLogger().log,
        NO_WAIT,
      );
      expect(result).toEqual({ status: 'skipped' });
      expect(github.calls).toEqual([]);
    },
  );

  it.each(['opened', 'reopened'])('gates %j events', async (eventAction) => {
    expect((await gate({ eventAction })).result.status).toBe('closed');
  });
});

describe('exemptions', () => {
  it('exempts Kubeflow ACL members without checking issues', async () => {
    const { result, calls } = await gate({ pr: { ...HEAD, author: 'Member' } });
    expect(result).toEqual({ status: 'exempt' });
    expect(calls).toEqual([]);
  });

  it('exempts listed users such as bots', async () => {
    const { result } = await gate({
      pr: { ...HEAD, author: 'dependabot[bot]' },
      exemptUsers: ['dependabot[bot]'],
    });
    expect(result.status).toBe('exempt');
  });

  it('exempts writers when using repository permissions', async () => {
    const roles = { writer: 'write', triager: 'triage' };
    expect(
      (
        await gate(
          { exemptAuthorsFrom: 'repo-permission', pr: { ...HEAD, author: 'writer' } },
          { roles },
        )
      ).result.status,
    ).toBe('exempt');
    expect(
      (
        await gate(
          { exemptAuthorsFrom: 'repo-permission', pr: { ...HEAD, author: 'triager' } },
          { roles },
        )
      ).result.status,
    ).toBe('closed');
  });

  it.each([
    ['a Kubeflow ACL member', { pr: { ...HEAD, author: 'Member' } }],
    [
      'a repository writer',
      { exemptAuthorsFrom: 'repo-permission' as const, pr: { ...HEAD, author: 'writer' } },
    ],
    ['an exempt user', { exemptUsers: ['member'], pr: { ...HEAD, author: 'member' } }],
  ])('gates %s listed in gated-users, ignoring case', async (_case, overrides) => {
    const { result, calls } = await gate(
      { ...overrides, gatedUsers: ['MEMBER', 'Writer'] },
      { roles: { writer: 'write' } },
    );
    expect(result.status).toBe('closed');
    expect(calls).toEqual(CLOSED);
  });

  it('admits a gated user who links a ready issue', async () => {
    const { result } = await gate(
      { gatedUsers: ['member'], pr: { ...HEAD, author: 'member' } },
      { ...linkedTo(9), issues: { 9: { labels: ['ready'], isPullRequest: false } } },
    );
    expect(result).toEqual({ status: 'admitted', issue: 9 });
  });

  it('gates everyone when exemptions are off', async () => {
    const { result } = await gate({ exemptAuthorsFrom: 'none', pr: { ...HEAD, author: 'member' } });
    expect(result.status).toBe('closed');
  });

  it('fails without closing when the membership lookup fails', async () => {
    const github = fakeGitHub();
    await expect(runGate(github.api, config(), recordingLogger().log, NO_WAIT)).rejects.toThrow();
    expect(github.calls).toEqual([]);
  });
});

describe('admission', () => {
  it('closes a pull request without a linked issue', async () => {
    const { result, calls } = await gate();
    expect(result).toMatchObject({ status: 'closed', reason: expect.stringMatching(/No issue/) });
    expect(calls).toEqual(CLOSED);
  });

  it('closes a pull request whose issue lacks the label', async () => {
    const { result, calls } = await gate(
      {},
      { ...linkedTo(9), issues: { 9: { labels: ['bug'], isPullRequest: false } } },
    );
    expect(result).toMatchObject({ status: 'closed', issue: 9 });
    expect(calls).toEqual(CLOSED);
  });

  it('admits a pull request when any of its linked issues is ready', async () => {
    const state = {
      links: {
        baseRefName: 'master',
        body: '',
        closingIssues: [
          { owner: 'kubeflow', repo: 'pipelines', number: 10 },
          { owner: 'kubeflow', repo: 'pipelines', number: 20 },
        ],
      },
      issues: {
        10: { labels: ['bug'], isPullRequest: false },
        20: { labels: ['ready'], isPullRequest: false },
      },
    };
    expect((await gate({}, state)).result).toEqual({ status: 'admitted', issue: 20 });
  });

  it('closes a pull request whose closing reference names a missing issue', async () => {
    const state = { links: { baseRefName: 'release-1', body: 'Fixes #99999', closingIssues: [] } };
    const { result, calls } = await gate({}, state);
    expect(result).toMatchObject({ status: 'closed', issue: 99999 });
    expect(calls).toEqual(CLOSED);
  });

  it('closes a pull request that references a labeled pull request instead of an issue', async () => {
    const state = {
      links: { baseRefName: 'release-1', body: 'Fixes #9', closingIssues: [] },
      issues: { 9: { labels: ['ready'], isPullRequest: true } },
    };
    expect((await gate({}, state)).result.status).toBe('closed');
  });

  it('admits a pull request linked to a ready issue and adjusts labels', async () => {
    const { result, calls } = await gate(
      { admitLabels: ['ok-to-test'], removeLabels: ['needs-ok-to-test'] },
      { ...linkedTo(9), issues: { 9: { labels: ['ready'], isPullRequest: false } } },
    );
    expect(result).toEqual({ status: 'admitted', issue: 9 });
    expect(calls).toEqual([
      ['addLabels', 5, ['ok-to-test']],
      ['removeLabel', 5, 'needs-ok-to-test'],
    ]);
  });
});

describe('approving pending runs', () => {
  const pull: PullRequestHead = {
    number: 5,
    state: 'open',
    headSha: 'abc',
    headRepoId: 11,
    headRef: 'feature',
    labels: ['ok-to-test'],
  };
  const run = (id: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
    id,
    event: 'pull_request',
    headSha: 'abc',
    headRepoId: 11,
    headBranch: 'feature',
    pullRequestNumbers: [],
    ...overrides,
  });
  const admitted = {
    ...linkedTo(9),
    issues: { 9: { labels: ['ready'], isPullRequest: false } },
    pull,
    headPulls: [pull],
  };
  const approving = { approvePendingRuns: true, admitLabels: ['ok-to-test'] };

  describe('after a push', () => {
    const pushed = { ...approving, eventAction: 'synchronize' };

    it('does nothing for exempt authors', async () => {
      const { result, calls } = await gate(
        { ...pushed, pr: { ...HEAD, author: 'member' } },
        { ...admitted, runBatches: [[run(1)]] },
      );
      expect(result).toEqual({ status: 'exempt' });
      expect(calls).toEqual([]);
    });

    it('approves runs of an admitted pull request without changing labels', async () => {
      const { result, calls } = await gate(
        { ...pushed, removeLabels: ['needs-ok-to-test'] },
        { ...admitted, runBatches: [[run(1)], []] },
      );
      expect(result).toEqual({ status: 'admitted', issue: 9 });
      expect(calls).toEqual([['approveRun', 1]]);
    });

    it('leaves a pull request without a linked issue open and its runs pending', async () => {
      const { result, calls } = await gate(pushed, {
        pull,
        headPulls: [pull],
        runBatches: [[run(1)]],
      });
      expect(result).toEqual({ status: 'skipped' });
      expect(calls).toEqual([]);
    });

    it('leaves a pull request whose issue is not ready open and its runs pending', async () => {
      const { result, calls } = await gate(pushed, {
        ...admitted,
        issues: { 9: { labels: [], isPullRequest: false } },
        runBatches: [[run(1)]],
      });
      expect(result).toEqual({ status: 'skipped' });
      expect(calls).toEqual([]);
    });

    it('skips approval when a maintainer removed an admission label', async () => {
      const { result, calls } = await gate(pushed, {
        ...admitted,
        pull: { ...pull, labels: [] },
        runBatches: [[run(1)]],
      });
      expect(result.status).toBe('admitted');
      expect(calls).toEqual([]);
    });
  });

  it('approves runs for this head only, once each', async () => {
    const { result, calls } = await gate(approving, {
      ...admitted,
      runBatches: [
        [run(1), run(2, { headSha: 'other' }), run(3, { pullRequestNumbers: [6] })],
        [run(1), run(4, { pullRequestNumbers: [5] })],
        [],
      ],
    });
    expect(result.status).toBe('admitted');
    expect(calls.filter(([method]) => method === 'approveRun')).toEqual([
      ['approveRun', 1],
      ['approveRun', 4],
    ]);
  });

  it.each([
    ['from another repository', { headRepoId: 99 }],
    ['for another branch', { headBranch: 'other' }],
    ['for another event', { event: 'push' }],
  ])('ignores runs %s', async (_case, overrides) => {
    const { result, calls } = await gate(approving, {
      ...admitted,
      runBatches: [[run(1, overrides)]],
    });
    expect(result.status).toBe('admitted');
    expect(calls.some(([method]) => method === 'approveRun')).toBe(false);
  });

  it.each([
    ['the pull request was closed', { pull: { ...pull, state: 'closed' } }],
    ['a removal label is back', { pull: { ...pull, labels: ['ok-to-test', 'needs-ok-to-test'] } }],
  ])('skips approval when %s', async (_case, state) => {
    const { result, calls } = await gate(
      { ...approving, removeLabels: ['needs-ok-to-test'] },
      { ...admitted, ...state, runBatches: [[run(1)]] },
    );
    expect(result.status).toBe('admitted');
    expect(calls.some(([method]) => method === 'approveRun')).toBe(false);
  });

  it('skips approval when the head moved', async () => {
    const { result, calls } = await gate(approving, {
      ...admitted,
      pull: { ...pull, headSha: 'newer' },
      runBatches: [[run(1)]],
    });
    expect(result.status).toBe('admitted');
    expect(calls.some(([method]) => method === 'approveRun')).toBe(false);
  });

  it('refuses to approve when the head is shared by several pull requests', async () => {
    const { result } = await gate(approving, {
      ...admitted,
      headPulls: [pull, { ...pull, number: 8 }],
      runBatches: [[run(1)]],
    });
    expect(result).toMatchObject({ status: 'approval-failed' });
  });

  it('fails when runs are still waiting after polling', async () => {
    const { result } = await gate(approving, { ...admitted, runBatches: [[run(1)]] });
    expect(result).toMatchObject({
      status: 'approval-failed',
      reason: expect.stringMatching(/1$/),
    });
  });
});

describe('gateOutputs', () => {
  it.each([
    [{ status: 'skipped' } as const, { result: 'skipped', issue: '' }],
    [{ status: 'exempt' } as const, { result: 'exempt', issue: '' }],
    [{ status: 'admitted', issue: 9 } as const, { result: 'admitted', issue: '9' }],
    [
      { status: 'closed', reason: 'no issue' } as const,
      { result: 'closed', issue: '', failure: 'no issue' },
    ],
    [
      { status: 'approval-failed', issue: 9, reason: 'runs pending' } as const,
      { result: 'admitted', issue: '9', failure: 'runs pending' },
    ],
  ])('maps %j', (result, outputs) => {
    expect(gateOutputs(result)).toEqual(outputs);
  });
});
