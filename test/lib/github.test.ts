// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// Tests how the real GitHub API adapter maps responses and errors, with
// Octokit replaced by a stub.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const octokit = {
  graphql: vi.fn(),
  rest: {
    issues: { get: vi.fn(), removeLabel: vi.fn() },
    repos: { getCollaboratorPermissionLevel: vi.fn(), getContent: vi.fn() },
  },
};

vi.mock('@actions/github', () => ({ getOctokit: () => octokit }));

const { createGitHubApi } = await import('../../src/lib/github.js');

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('createGitHubApi', () => {
  const api = createGitHubApi('token', 'kubeflow', 'pipelines');

  beforeEach(() => vi.resetAllMocks());

  describe('pullRequestLinks', () => {
    it('maps the base branch, body and closing issue references', async () => {
      octokit.graphql.mockResolvedValue({
        repository: {
          pullRequest: {
            baseRefName: 'master',
            body: null,
            closingIssuesReferences: {
              nodes: [
                { number: 9, repository: { name: 'pipelines', owner: { login: 'kubeflow' } } },
              ],
            },
          },
        },
      });
      await expect(api.pullRequestLinks(5)).resolves.toEqual({
        baseRefName: 'master',
        body: '',
        closingIssues: [{ owner: 'kubeflow', repo: 'pipelines', number: 9 }],
      });
      expect(octokit.graphql).toHaveBeenCalledWith(expect.any(String), {
        owner: 'kubeflow',
        repo: 'pipelines',
        number: 5,
      });
    });
  });

  describe('issue', () => {
    it('maps labels and whether the issue is a pull request', async () => {
      octokit.rest.issues.get.mockResolvedValue({
        data: { labels: ['ready', { name: 'bug' }], pull_request: { url: 'x' } },
      });
      await expect(api.issue(9)).resolves.toEqual({
        labels: ['ready', 'bug'],
        isPullRequest: true,
      });
    });

    it.each([404, 410])('returns undefined for a missing or deleted issue (%i)', async (status) => {
      octokit.rest.issues.get.mockRejectedValue(httpError(status));
      await expect(api.issue(9)).resolves.toBeUndefined();
    });

    it('propagates other errors', async () => {
      octokit.rest.issues.get.mockRejectedValue(httpError(500));
      await expect(api.issue(9)).rejects.toThrow('HTTP 500');
    });
  });

  describe('removeLabel', () => {
    it('ignores a label that is already absent', async () => {
      octokit.rest.issues.removeLabel.mockRejectedValue(httpError(404));
      await expect(api.removeLabel(5, 'needs-ok-to-test')).resolves.toBeUndefined();
    });

    it('propagates other errors', async () => {
      octokit.rest.issues.removeLabel.mockRejectedValue(httpError(403));
      await expect(api.removeLabel(5, 'needs-ok-to-test')).rejects.toThrow('HTTP 403');
    });
  });

  describe('roleOf', () => {
    it('returns the role name, which distinguishes triage from read', async () => {
      octokit.rest.repos.getCollaboratorPermissionLevel.mockResolvedValue({
        data: { permission: 'read', role_name: 'triage' },
      });
      await expect(api.roleOf('alice')).resolves.toBe('triage');
    });

    it('returns none for an unknown user', async () => {
      octokit.rest.repos.getCollaboratorPermissionLevel.mockRejectedValue(httpError(404));
      await expect(api.roleOf('ghost')).resolves.toBe('none');
    });
  });

  describe('fileText', () => {
    it('returns undefined for a missing file and propagates other errors', async () => {
      octokit.rest.repos.getContent.mockRejectedValueOnce(httpError(404));
      const acls = { owner: 'kubeflow', repo: 'internal-acls' };
      await expect(api.fileText(acls, 'missing.yaml', 'master')).resolves.toBeUndefined();
      octokit.rest.repos.getContent.mockRejectedValueOnce(httpError(500));
      await expect(api.fileText(acls, 'org.yaml', 'master')).rejects.toThrow('HTTP 500');
    });
  });
});
