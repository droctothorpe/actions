// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import type { PullRequestLinks } from '../../src/lib/github.js';
import { admissionIssue } from '../../src/pr-admission/gate/linked-issue.js';

const REPO = 'kubeflow/pipelines';

function pr(overrides: Partial<PullRequestLinks>): PullRequestLinks {
  return { baseRefName: 'release-2.18', body: '', closingIssues: [], ...overrides };
}

describe('admissionIssue', () => {
  it.each([
    'Fixes #14557 for release-2.18',
    '- Resolves kubeflow/pipelines#14557',
    'CLOSES Kubeflow/Pipelines#14557',
    'Intro\r\n  * closed #14557\r\n',
  ])('accepts an explicit same-repository reference on a release branch: %j', (body) => {
    expect(admissionIssue(pr({ body }), REPO, 'master')).toBe(14557);
  });

  it.each(['See #14557', 'The docs say Fixes #14557', 'Fixes other/project#14557', 'Fixes #0'])(
    'rejects mentions and other repositories on a release branch: %j',
    (body) => {
      expect(admissionIssue(pr({ body }), REPO, 'master')).toBeUndefined();
    },
  );

  it('requires a GitHub link on the default branch', () => {
    expect(
      admissionIssue(pr({ baseRefName: 'master', body: 'Fixes #14557' }), REPO, 'master'),
    ).toBeUndefined();
  });

  it('prefers a same-repository link over the description', () => {
    const links = pr({
      body: 'Fixes #14557',
      closingIssues: [{ owner: 'kubeflow', repo: 'pipelines', number: 42 }],
    });
    expect(admissionIssue(links, REPO, 'master')).toBe(42);
  });

  it('ignores links to other repositories', () => {
    const links = pr({ closingIssues: [{ owner: 'other', repo: 'project', number: 42 }] });
    expect(admissionIssue(links, REPO, 'master')).toBeUndefined();
  });
});
