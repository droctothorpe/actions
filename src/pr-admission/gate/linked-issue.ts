// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import type { PullRequestLinks } from '../../lib/github.js';

const CLOSING_REFERENCE =
  /^\s*(?:[-*]\s+)?(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:(?<repository>[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(?<number>[1-9][0-9]*)\b/i;

function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Returns the same-repository issue a pull request closes, or undefined.
 *
 * GitHub links closing keywords only for pull requests that target the
 * default branch, so for other branches a closing keyword at the start of a
 * description line is accepted instead.
 */
export function admissionIssue(
  pr: PullRequestLinks,
  repository: string,
  defaultBranch: string,
): number | undefined {
  const linked = pr.closingIssues.find((issue) =>
    sameRepository(`${issue.owner}/${issue.repo}`, repository),
  );
  if (linked) return linked.number;

  if (pr.baseRefName === defaultBranch) return undefined;
  for (const line of pr.body.split(/\r?\n|\r/)) {
    const groups = CLOSING_REFERENCE.exec(line)?.groups;
    if (groups && (!groups.repository || sameRepository(groups.repository, repository))) {
      return Number(groups.number);
    }
  }
  return undefined;
}
