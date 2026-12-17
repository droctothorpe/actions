// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// The single seam between action logic and the GitHub API. Actions depend on
// the `GitHubApi` interface so tests can substitute an in-memory fake.

import { getOctokit } from '@actions/github';

export type Reaction = '+1' | '-1';

export interface IssueRef {
  owner: string;
  repo: string;
  number: number;
}

export interface PullRequestLinks {
  baseRefName: string;
  body: string;
  closingIssues: IssueRef[];
}

export interface Issue {
  labels: string[];
  isPullRequest: boolean;
}

export interface PullRequestHead {
  number: number;
  state: string;
  headSha: string;
  headRepoId: number | undefined;
  headRef: string;
  labels: string[];
}

export interface WorkflowRun {
  id: number;
  name: string;
  event: string;
  headSha: string;
  headRepoId: number | undefined;
  headBranch: string | null;
  pullRequestNumbers: number[];
}

export interface GitHubApi {
  pullRequestLinks(number: number): Promise<PullRequestLinks>;
  /** The issue, or undefined when it does not exist or was deleted. */
  issue(number: number): Promise<Issue | undefined>;
  addLabels(number: number, labels: string[]): Promise<void>;
  /** Removes a label, ignoring labels that are already absent. */
  removeLabel(number: number, label: string): Promise<void>;
  comment(number: number, body: string): Promise<void>;
  closePullRequest(number: number): Promise<void>;
  reactToComment(commentId: number, reaction: Reaction): Promise<void>;
  /** Repository role name such as `admin`, `write` or `read`, or `none`. */
  roleOf(login: string): Promise<string>;
  /** Paths of every file in the repository tree at ref. */
  listFiles(ref: string): Promise<string[]>;
  /** File contents at ref, or undefined when the file does not exist. */
  fileText(
    path: string,
    ref: string,
    repository?: { owner: string; repo: string },
  ): Promise<string | undefined>;
  pullRequest(number: number): Promise<PullRequestHead>;
  openPullRequestsForHead(owner: string, branch: string): Promise<PullRequestHead[]>;
  runsAwaitingApproval(headSha: string): Promise<WorkflowRun[]>;
  approveRun(runId: number): Promise<void>;
}

const LINKS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        baseRefName
        body
        closingIssuesReferences(first: 50) {
          nodes { number repository { name owner { login } } }
        }
      }
    }
  }`;

interface LinksResponse {
  repository: {
    pullRequest: {
      baseRefName: string;
      body: string | null;
      closingIssuesReferences: {
        nodes: { number: number; repository: { name: string; owner: { login: string } } }[];
      };
    };
  };
}

function isNotFound(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 404;
}

function isGone(error: unknown): boolean {
  return isNotFound(error) || (error as { status?: number } | null)?.status === 410;
}

function labelNames(labels: (string | { name?: string })[]): string[] {
  return labels.map((label) => (typeof label === 'string' ? label : (label.name ?? '')));
}

type PullsListItem = {
  number: number;
  state: string;
  head: { sha: string; ref: string; repo: { id: number } | null };
  labels: { name?: string }[];
};

function toHead(pr: PullsListItem): PullRequestHead {
  return {
    number: pr.number,
    state: pr.state,
    headSha: pr.head.sha,
    headRepoId: pr.head.repo?.id,
    headRef: pr.head.ref,
    labels: labelNames(pr.labels),
  };
}

export function createGitHubApi(token: string, owner: string, repo: string): GitHubApi {
  const octokit = getOctokit(token);
  const base = { owner, repo };

  return {
    async pullRequestLinks(number) {
      const data = await octokit.graphql<LinksResponse>(LINKS_QUERY, { ...base, number });
      const pr = data.repository.pullRequest;
      return {
        baseRefName: pr.baseRefName,
        body: pr.body ?? '',
        closingIssues: pr.closingIssuesReferences.nodes.map((node) => ({
          owner: node.repository.owner.login,
          repo: node.repository.name,
          number: node.number,
        })),
      };
    },

    async issue(number) {
      try {
        const { data } = await octokit.rest.issues.get({ ...base, issue_number: number });
        return { labels: labelNames(data.labels), isPullRequest: Boolean(data.pull_request) };
      } catch (error) {
        if (isGone(error)) return undefined;
        throw error;
      }
    },

    async addLabels(number, labels) {
      await octokit.rest.issues.addLabels({ ...base, issue_number: number, labels });
    },

    async removeLabel(number, label) {
      try {
        await octokit.rest.issues.removeLabel({ ...base, issue_number: number, name: label });
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    },

    async comment(number, body) {
      await octokit.rest.issues.createComment({ ...base, issue_number: number, body });
    },

    async closePullRequest(number) {
      await octokit.rest.pulls.update({ ...base, pull_number: number, state: 'closed' });
    },

    async reactToComment(commentId, reaction) {
      await octokit.rest.reactions.createForIssueComment({
        ...base,
        comment_id: commentId,
        content: reaction,
      });
    },

    async roleOf(login) {
      try {
        const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({
          ...base,
          username: login,
        });
        return data.role_name;
      } catch (error) {
        if (isNotFound(error)) return 'none';
        throw error;
      }
    },

    async listFiles(ref) {
      const { data } = await octokit.rest.git.getTree({
        ...base,
        tree_sha: ref,
        recursive: 'true',
      });
      // A truncated tree would silently drop files such as nested OWNERS.
      if (data.truncated) {
        throw new Error(`The repository tree at ${ref} is too large to list completely.`);
      }
      return data.tree
        .filter((entry) => entry.type === 'blob' && entry.path)
        .map((entry) => entry.path!);
    },

    async fileText(path, ref, repository = base) {
      try {
        const { data } = await octokit.rest.repos.getContent({
          ...repository,
          path,
          ref,
          mediaType: { format: 'raw' },
        });
        return data as unknown as string;
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async pullRequest(number) {
      const { data } = await octokit.rest.pulls.get({ ...base, pull_number: number });
      return toHead(data);
    },

    async openPullRequestsForHead(headOwner, branch) {
      const pulls = await octokit.paginate(octokit.rest.pulls.list, {
        ...base,
        state: 'open',
        head: `${headOwner}:${branch}`,
        per_page: 100,
      });
      return pulls.map(toHead);
    },

    async runsAwaitingApproval(headSha) {
      const runs = await octokit.paginate(octokit.rest.actions.listWorkflowRunsForRepo, {
        ...base,
        event: 'pull_request',
        status: 'action_required',
        head_sha: headSha,
        per_page: 100,
      });
      return runs.map((run) => ({
        id: run.id,
        name: run.name ?? String(run.id),
        event: run.event,
        headSha: run.head_sha,
        headRepoId: run.head_repository?.id,
        headBranch: run.head_branch,
        pullRequestNumbers: (run.pull_requests ?? []).map((pr) => pr.number),
      }));
    },

    async approveRun(runId) {
      await octokit.rest.actions.approveWorkflowRun({ ...base, run_id: runId });
    },
  };
}
