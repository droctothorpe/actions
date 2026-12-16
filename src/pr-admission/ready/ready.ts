// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import type { GitHubApi } from '../../lib/github.js';
import type { Logger } from '../../lib/logger.js';
import { loadOwnersApprovers } from '../../lib/owners.js';

export const APPROVER_SOURCES = ['owners', 'repo-permission'] as const;
export type ApproverSource = (typeof APPROVER_SOURCES)[number];

// Triage is the lowest role that can label issues through the GitHub UI.
const APPROVER_ROLES = new Set(['admin', 'maintain', 'write', 'triage']);

export interface ReadyConfig {
  command: string;
  label: string;
  approversFrom: ApproverSource;
  /** Commit to read OWNERS files from: the default branch the workflow runs on. */
  ref: string;
  issueNumber: number;
  isPullRequest: boolean;
  commentId: number;
  commentBody: string;
  commenter: string;
}

export type ReadyResult = 'ignored' | 'denied' | 'labeled';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns whether the command appears alone on a line, so prose such as
 * "is this /ready?" does not admit an issue.
 */
export function hasCommand(body: string, command: string): boolean {
  return new RegExp(`^[ \\t]*${escapeRegExp(command)}[ \\t\\r]*$`, 'm').test(body);
}

async function isApprover(api: GitHubApi, config: ReadyConfig): Promise<boolean> {
  const commenter = config.commenter.toLowerCase();
  switch (config.approversFrom) {
    case 'owners':
      return (await loadOwnersApprovers(api, config.ref)).has(commenter);
    case 'repo-permission':
      return APPROVER_ROLES.has(await api.roleOf(commenter));
  }
}

/** Handles one issue comment. The comment body is never logged or echoed. */
export async function runReady(
  api: GitHubApi,
  config: ReadyConfig,
  log: Logger,
): Promise<ReadyResult> {
  if (config.isPullRequest) {
    log.info('Ignoring a pull request comment; only issues can be marked ready.');
    return 'ignored';
  }
  if (!hasCommand(config.commentBody, config.command)) {
    log.info(`No ${config.command} command found.`);
    return 'ignored';
  }
  if (!Number.isSafeInteger(config.issueNumber) || !Number.isSafeInteger(config.commentId)) {
    throw new Error('Issue number and comment ID must be integers.');
  }

  // Deny with a reaction rather than a reply so unauthorized commenters
  // cannot make the bot post comments.
  if (!(await isApprover(api, config))) {
    await api.reactToComment(config.commentId, '-1');
    log.info(`Denied ${config.command} for ${config.commenter}.`);
    return 'denied';
  }

  await api.addLabels(config.issueNumber, [config.label]);
  await api.reactToComment(config.commentId, '+1');
  log.info(`Applied ${config.label} for ${config.commenter}.`);
  return 'labeled';
}
