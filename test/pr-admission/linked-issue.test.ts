// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import type { PullRequestLinks } from '../../src/lib/github.js';
import { linkedIssues } from '../../src/pr-admission/gate/linked-issue.js';

const REPO = 'kubeflow/pipelines';

function pr(overrides: Partial<PullRequestLinks>): PullRequestLinks {
  return { baseRefName: 'release-2.18', body: '', closingIssues: [], ...overrides };
}

describe('linkedIssues', () => {
  it.each([
    'Fixes #14557 for release-2.18',
    '- Resolves kubeflow/pipelines#14557',
    'CLOSES Kubeflow/Pipelines#14557',
    'Intro\r\n  * closed #14557\r\n',
  ])('accepts an explicit same-repository reference on a release branch: %j', (body) => {
    expect(linkedIssues(pr({ body }), REPO, 'master')).toEqual([14557]);
  });

  it.each(['See #14557', 'The docs say Fixes #14557', 'Fixes other/project#14557', 'Fixes #0'])(
    'rejects mentions and other repositories on a release branch: %j',
    (body) => {
      expect(linkedIssues(pr({ body }), REPO, 'master')).toEqual([]);
    },
  );

  it('requires a GitHub link on the default branch', () => {
    expect(
      linkedIssues(pr({ baseRefName: 'master', body: 'Fixes #14557' }), REPO, 'master'),
    ).toEqual([]);
  });

  it('prefers a same-repository link over the description', () => {
    const links = pr({
      body: 'Fixes #14557',
      closingIssues: [{ owner: 'kubeflow', repo: 'pipelines', number: 42 }],
    });
    expect(linkedIssues(links, REPO, 'master')).toEqual([42]);
  });

  it('returns every same-repository link, in order', () => {
    const links = pr({
      closingIssues: [
        { owner: 'kubeflow', repo: 'pipelines', number: 10 },
        { owner: 'other', repo: 'project', number: 15 },
        { owner: 'kubeflow', repo: 'pipelines', number: 20 },
      ],
    });
    expect(linkedIssues(links, REPO, 'master')).toEqual([10, 20]);
  });

  it('returns every closing reference in a release-branch description, once each', () => {
    const body = 'Fixes #10\nResolves #20\nCloses #10';
    expect(linkedIssues(pr({ body }), REPO, 'master')).toEqual([10, 20]);
  });

  it('ignores links to other repositories', () => {
    const links = pr({ closingIssues: [{ owner: 'other', repo: 'project', number: 42 }] });
    expect(linkedIssues(links, REPO, 'master')).toEqual([]);
  });
});
