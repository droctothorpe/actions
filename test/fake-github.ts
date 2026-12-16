// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import type {
  GitHubApi,
  Issue,
  PullRequestHead,
  PullRequestLinks,
  WorkflowRun,
} from '../src/lib/github.js';
import type { Logger } from '../src/lib/logger.js';

export type Call = [method: string, ...args: unknown[]];

/** Writes that change GitHub state; reads are not recorded. */
const WRITES = new Set([
  'addLabels',
  'removeLabel',
  'comment',
  'closePullRequest',
  'reactToComment',
  'approveRun',
]);

export interface FakeState {
  links: PullRequestLinks;
  issues: Record<number, Issue>;
  roles: Record<string, string>;
  /** Files by `path` or `owner/repo:path` for other repositories. */
  files: Record<string, string>;
  pull: PullRequestHead;
  headPulls: PullRequestHead[];
  /** Runs returned by each successive runsAwaitingApproval call; the last repeats. */
  runBatches: WorkflowRun[][];
  failing: Partial<Record<keyof GitHubApi, Error>>;
}

export function fakeGitHub(state: Partial<FakeState> = {}) {
  const s: FakeState = {
    links: { baseRefName: 'main', body: '', closingIssues: [] },
    issues: {},
    roles: {},
    files: {},
    pull: {
      number: 0,
      state: 'open',
      headSha: '',
      headRepoId: undefined,
      headRef: '',
      labels: [],
    },
    headPulls: [],
    runBatches: [[]],
    failing: {},
    ...state,
  };
  const calls: Call[] = [];
  let runCall = 0;

  const handlers: GitHubApi = {
    pullRequestLinks: async () => s.links,
    issue: async (number) => {
      const issue = s.issues[number];
      if (!issue) throw Object.assign(new Error('Not Found'), { status: 404 });
      return issue;
    },
    addLabels: async () => {},
    removeLabel: async () => {},
    comment: async () => {},
    closePullRequest: async () => {},
    reactToComment: async () => {},
    roleOf: async (login) => s.roles[login.toLowerCase()] ?? 'none',
    listFiles: async () => Object.keys(s.files).filter((path) => !path.includes(':')),
    fileText: async (path, _ref, repository) =>
      s.files[repository ? `${repository.owner}/${repository.repo}:${path}` : path],
    pullRequest: async () => s.pull,
    openPullRequestsForHead: async () => s.headPulls,
    runsAwaitingApproval: async () =>
      s.runBatches[Math.min(runCall++, s.runBatches.length - 1)] ?? [],
    approveRun: async () => {},
  };

  const api = Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      async (...args: unknown[]) => {
        const failure = s.failing[name as keyof GitHubApi];
        if (failure) throw failure;
        if (WRITES.has(name)) calls.push([name, ...args]);
        return (handler as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as GitHubApi;

  return { api, calls, state: s };
}

export function recordingLogger() {
  const lines: string[] = [];
  const log: Logger = {
    info: (message) => lines.push(`info: ${message}`),
    notice: (message) => lines.push(`notice: ${message}`),
    warning: (message) => lines.push(`warning: ${message}`),
  };
  return { log, lines };
}
