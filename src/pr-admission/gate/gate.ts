// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import type { GitHubApi } from '../../lib/github.js';
import { isKubeflowMember } from '../../lib/kubeflow-acl.js';
import type { Logger } from '../../lib/logger.js';
import {
  approvePendingRuns,
  type AdmittedHead,
  type ApprovalTiming,
  DEFAULT_TIMING,
} from './approve-runs.js';
import { admissionIssue } from './linked-issue.js';

export const EXEMPT_SOURCES = ['kubeflow-acl', 'repo-permission', 'none'] as const;
export type ExemptSource = (typeof EXEMPT_SOURCES)[number];

const EXEMPT_ROLES = new Set(['admin', 'maintain', 'write']);

/**
 * Pull request event actions the gate acts on. Other actions, such as
 * `synchronize`, are skipped so that pushes to pull requests opened before
 * the gate was installed never close them.
 */
export const GATED_ACTIONS: readonly string[] = ['opened', 'reopened', 'labeled'];

export interface GateConfig {
  /** `owner/repo` the pull request targets. */
  repository: string;
  defaultBranch: string;
  /** The pull_request_target event's action, such as `opened`. */
  eventAction: string;
  pr: AdmittedHead & { author: string };
  label: string;
  closureMessage: string;
  exemptUsers: string[];
  exemptAuthorsFrom: ExemptSource;
  admitLabels: string[];
  removeLabels: string[];
  approvePendingRuns: boolean;
}

export type GateResult =
  | { status: 'skipped' }
  | { status: 'exempt' }
  | { status: 'admitted'; issue: number }
  | { status: 'closed'; issue?: number; reason: string }
  | { status: 'approval-failed'; issue: number; reason: string };

async function isExempt(api: GitHubApi, config: GateConfig): Promise<boolean> {
  const author = config.pr.author.toLowerCase();
  if (config.exemptUsers.some((user) => user.toLowerCase() === author)) return true;
  switch (config.exemptAuthorsFrom) {
    case 'kubeflow-acl':
      return isKubeflowMember(api, author);
    case 'repo-permission':
      return EXEMPT_ROLES.has(await api.roleOf(author));
    case 'none':
      return false;
  }
}

async function close(
  api: GitHubApi,
  config: GateConfig,
  reason: string,
  issue?: number,
): Promise<GateResult> {
  await api.comment(config.pr.number, config.closureMessage);
  await api.closePullRequest(config.pr.number);
  return { status: 'closed', issue, reason };
}

/** Admits, exempts or closes one pull request. */
export async function runGate(
  api: GitHubApi,
  config: GateConfig,
  log: Logger,
  timing: ApprovalTiming = DEFAULT_TIMING,
): Promise<GateResult> {
  if (!GATED_ACTIONS.includes(config.eventAction)) {
    log.info(
      `Skipping the '${config.eventAction}' event; the gate runs on ${GATED_ACTIONS.join(', ')}.`,
    );
    return { status: 'skipped' };
  }
  if (await isExempt(api, config)) {
    log.info(`${config.pr.author} is exempt from issue admission.`);
    return { status: 'exempt' };
  }

  const links = await api.pullRequestLinks(config.pr.number);
  const issue = admissionIssue(links, config.repository, config.defaultBranch);
  if (issue === undefined) {
    return close(
      api,
      config,
      `No issue reference found for PR #${config.pr.number}. Add a same-repository ` +
        `closing reference (for example, 'Fixes #123') on its own line in the PR description.`,
    );
  }

  const details = await api.issue(issue);
  if (details.isPullRequest || !details.labels.includes(config.label)) {
    return close(api, config, `#${issue} is not an issue labeled '${config.label}'.`, issue);
  }

  log.notice(`Issue #${issue} has the '${config.label}' label; admitting PR #${config.pr.number}.`);
  if (config.admitLabels.length > 0) await api.addLabels(config.pr.number, config.admitLabels);
  for (const label of config.removeLabels) await api.removeLabel(config.pr.number, label);

  if (config.approvePendingRuns) {
    const approval = await approvePendingRuns(
      api,
      config.pr,
      { requiredLabels: config.admitLabels, forbiddenLabels: config.removeLabels },
      log,
      timing,
    );
    if (!approval.ok) return { status: 'approval-failed', issue, reason: approval.message };
  }
  return { status: 'admitted', issue };
}
