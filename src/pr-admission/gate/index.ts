// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import * as core from '@actions/core';
import { context } from '@actions/github';
import { createGitHubApi } from '../../lib/github.js';
import { choiceInput, listInput } from '../../lib/inputs.js';
import { EXEMPT_SOURCES, gateOutputs, runGate } from './gate.js';

async function main(): Promise<void> {
  const pr = context.payload.pull_request;
  if (!pr) {
    throw new Error('pr-admission/gate must run on pull_request_target events.');
  }
  const { owner, repo } = context.repo;
  const api = createGitHubApi(core.getInput('github-token', { required: true }), owner, repo);

  const result = await runGate(
    api,
    {
      repository: `${owner}/${repo}`,
      defaultBranch: context.payload.repository!.default_branch as string,
      eventAction: context.payload.action ?? '',
      pr: {
        number: pr.number,
        author: pr.user.login,
        headSha: pr.head.sha,
        headRepoId: pr.head.repo?.id,
        headRef: pr.head.ref,
        headOwner: pr.head.repo?.owner?.login ?? pr.head.user.login,
      },
      label: core.getInput('label', { required: true }),
      closureMessage: core.getInput('closure-message', { required: true }),
      exemptUsers: listInput('exempt-users'),
      gatedUsers: listInput('gated-users'),
      exemptAuthorsFrom: choiceInput('exempt-authors-from', EXEMPT_SOURCES),
      admitLabels: listInput('admit-labels'),
      removeLabels: listInput('remove-labels'),
      approvePendingRuns: core.getBooleanInput('approve-pending-runs'),
    },
    core,
  );

  const outputs = gateOutputs(result);
  core.setOutput('result', outputs.result);
  core.setOutput('issue', outputs.issue);
  if (outputs.failure) core.setFailed(outputs.failure);
}

main().catch((error: unknown) => {
  core.setFailed(`PR admission failed: ${error instanceof Error ? error.message : String(error)}`);
});
