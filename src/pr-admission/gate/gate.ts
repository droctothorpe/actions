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
import { linkedIssues } from './linked-issue.js';

export const EXEMPT_SOURCES = ['kubeflow-acl', 'repo-permission', 'none'] as const;
export type ExemptSource = (typeof EXEMPT_SOURCES)[number];

const EXEMPT_ROLES = new Set(['admin', 'maintain', 'write']);

/**
 * Events that admit or close a pull request. Pull requests opened before the
 * gate was installed are not touched until one of these happens to them.
 */
export const ADMISSION_ACTIONS: readonly string[] = ['opened', 'reopened'];

/**
 * A push to an admitted pull request creates new workflow runs that wait for
 * approval. On this event the gate only approves them; it never comments,
 * closes or changes labels.
 */
export const APPROVAL_ACTION = 'synchronize';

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
  /** Logins that are never exempt, overriding every exemption. */
  gatedUsers: string[];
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

function listed(users: string[], login: string): boolean {
  return users.some((user) => user.toLowerCase() === login);
}

async function isExempt(api: GitHubApi, config: GateConfig, log: Logger): Promise<boolean> {
  const author = config.pr.author.toLowerCase();
  if (listed(config.gatedUsers, author)) {
    log.info(`${config.pr.author} is in gated-users, so the gate applies.`);
    return false;
  }
  if (listed(config.exemptUsers, author)) return true;
  switch (config.exemptAuthorsFrom) {
    case 'kubeflow-acl':
      return isKubeflowMember(api, author);
    case 'repo-permission':
      return EXEMPT_ROLES.has(await api.roleOf(author));
    case 'none':
      return false;
  }
}

type Admission = { issue: number } | { issue?: number; reason: string };

/** Finds a linked same-repository issue labeled ready that admits the pull request. */
async function findAdmission(api: GitHubApi, config: GateConfig): Promise<Admission> {
  const links = await api.pullRequestLinks(config.pr.number);
  const issues = linkedIssues(links, config.repository, config.defaultBranch);
  if (issues.length === 0) {
    return {
      reason:
        `No issue reference found for PR #${config.pr.number}. Add a same-repository ` +
        `closing reference (for example, 'Fixes #123') on its own line in the PR description.`,
    };
  }
  for (const issue of issues) {
    const details = await api.issue(issue);
    if (details && !details.isPullRequest && details.labels.includes(config.label)) {
      return { issue };
    }
  }
  const list = issues.map((issue) => `#${issue}`).join(', ');
  return { issue: issues[0], reason: `No linked issue (${list}) is labeled '${config.label}'.` };
}

async function approve(
  api: GitHubApi,
  config: GateConfig,
  issue: number,
  log: Logger,
  timing: ApprovalTiming,
): Promise<GateResult> {
  const approval = await approvePendingRuns(
    api,
    config.pr,
    { requiredLabels: config.admitLabels, forbiddenLabels: config.removeLabels },
    log,
    timing,
  );
  return approval.ok
    ? { status: 'admitted', issue }
    : { status: 'approval-failed', issue, reason: approval.message };
}

/**
 * Admits, exempts or closes a pull request when it is opened or reopened, and
 * approves pending runs after pushes to an admitted pull request.
 */
export async function runGate(
  api: GitHubApi,
  config: GateConfig,
  log: Logger,
  timing: ApprovalTiming = DEFAULT_TIMING,
): Promise<GateResult> {
  const approvalOnly = config.eventAction === APPROVAL_ACTION && config.approvePendingRuns;
  if (!ADMISSION_ACTIONS.includes(config.eventAction) && !approvalOnly) {
    log.info(`Skipping the '${config.eventAction}' event.`);
    return { status: 'skipped' };
  }
  if (await isExempt(api, config, log)) {
    log.info(`${config.pr.author} is exempt from issue admission.`);
    return { status: 'exempt' };
  }

  const admission = await findAdmission(api, config);
  if (approvalOnly) {
    if ('reason' in admission) {
      log.info(
        `PR #${config.pr.number} is not admitted, so its pending runs need manual approval.`,
      );
      return { status: 'skipped' };
    }
    return approve(api, config, admission.issue, log, timing);
  }

  if ('reason' in admission) {
    await api.comment(config.pr.number, config.closureMessage);
    await api.closePullRequest(config.pr.number);
    return { status: 'closed', issue: admission.issue, reason: admission.reason };
  }

  const { issue } = admission;
  log.notice(`Issue #${issue} has the '${config.label}' label; admitting PR #${config.pr.number}.`);
  if (config.admitLabels.length > 0) await api.addLabels(config.pr.number, config.admitLabels);
  for (const label of config.removeLabels) await api.removeLabel(config.pr.number, label);
  return config.approvePendingRuns
    ? approve(api, config, issue, log, timing)
    : { status: 'admitted', issue };
}

/** The step's outputs, and the failure message for results that fail the step. */
export function gateOutputs(result: GateResult): {
  result: string;
  issue: string;
  failure?: string;
} {
  const issue = 'issue' in result && result.issue !== undefined ? String(result.issue) : '';
  switch (result.status) {
    case 'closed':
      return { result: 'closed', issue, failure: result.reason };
    case 'approval-failed':
      // The pull request was admitted; only approving its runs failed.
      return { result: 'admitted', issue, failure: result.reason };
    default:
      return { result: result.status, issue };
  }
}
