// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import * as core from '@actions/core';
import { context } from '@actions/github';
import { createGitHubApi } from '../../lib/github.js';
import { choiceInput } from '../../lib/inputs.js';
import { actionsLogger } from '../../lib/logger.js';
import { APPROVER_SOURCES, runReady } from './ready.js';

async function main(): Promise<void> {
  const { issue, comment } = context.payload;
  if (context.eventName !== 'issue_comment' || !issue || !comment) {
    throw new Error('pr-admission/ready must run on issue_comment events.');
  }
  const { owner, repo } = context.repo;
  const api = createGitHubApi(core.getInput('github-token', { required: true }), owner, repo);

  const result = await runReady(
    api,
    {
      command: core.getInput('command', { required: true }).trim(),
      label: core.getInput('label', { required: true }),
      approversFrom: choiceInput('approvers-from', APPROVER_SOURCES),
      // issue_comment workflows run on the default branch's latest commit.
      ref: context.sha,
      issueNumber: issue.number,
      isPullRequest: Boolean(issue.pull_request),
      commentId: comment.id as number,
      commentBody: (comment.body as string | undefined) ?? '',
      commenter: comment.user.login as string,
    },
    actionsLogger,
  );
  core.setOutput('result', result);
}

main().catch((error: unknown) => {
  core.setFailed(`Ready command failed: ${error instanceof Error ? error.message : String(error)}`);
});
