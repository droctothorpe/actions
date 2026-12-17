// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import type { PullRequestLinks } from '../../lib/github.js';

const CLOSING_REFERENCE =
  /^\s*(?:[-*]\s+)?(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+(?:(?<repository>[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(?<number>[1-9][0-9]*)\b/i;

function sameRepository(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Returns the same-repository issues a pull request closes, in order and
 * without duplicates.
 *
 * GitHub links closing keywords only for pull requests that target the
 * default branch, so for other branches closing keywords at the start of
 * description lines are used instead.
 */
export function linkedIssues(
  pr: PullRequestLinks,
  repository: string,
  defaultBranch: string,
): number[] {
  const numbers = pr.closingIssues
    .filter((issue) => sameRepository(`${issue.owner}/${issue.repo}`, repository))
    .map((issue) => issue.number);
  if (numbers.length === 0 && pr.baseRefName !== defaultBranch) {
    for (const line of pr.body.split(/\r?\n|\r/)) {
      const groups = CLOSING_REFERENCE.exec(line)?.groups;
      if (groups && (!groups.repository || sameRepository(groups.repository, repository))) {
        numbers.push(Number(groups.number));
      }
    }
  }
  return [...new Set(numbers)];
}
