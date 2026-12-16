// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import { hasCommand, runReady, type ReadyConfig } from '../../src/pr-admission/ready/ready.js';
import { fakeGitHub, recordingLogger, type FakeState } from '../fake-github.js';

const OWNERS_FILES = {
  OWNERS: 'approvers: [Root-Approver]\nreviewers: [reviewer]\n',
  'backend/OWNERS': 'approvers: [backend-approver]\n',
};

function config(overrides: Partial<ReadyConfig> = {}): ReadyConfig {
  return {
    command: '/ready',
    label: 'ready',
    approversFrom: 'owners',
    ref: 'sha',
    issueNumber: 7,
    isPullRequest: false,
    commentId: 99,
    commentBody: '/ready',
    commenter: 'root-approver',
    ...overrides,
  };
}

async function run(overrides: Partial<ReadyConfig> = {}, state: Partial<FakeState> = {}) {
  const github = fakeGitHub({ files: OWNERS_FILES, ...state });
  const { log, lines } = recordingLogger();
  const result = await runReady(github.api, config(overrides), log);
  return { result, calls: github.calls, lines };
}

describe('hasCommand', () => {
  it.each(['/ready', '  /ready \r\n', 'LGTM\r\n/ready\r\nThanks'])('matches %j', (body) => {
    expect(hasCommand(body, '/ready')).toBe(true);
  });

  it.each(['is this /ready?', 'not /ready', '/ready-ish', '/readyy', '/READY'])(
    'ignores %j',
    (body) => {
      expect(hasCommand(body, '/ready')).toBe(false);
    },
  );

  it('treats regular expression characters in custom commands literally', () => {
    expect(hasCommand('/lgtm+', '/lgtm+')).toBe(true);
    expect(hasCommand('/lgtmmm', '/lgtm+')).toBe(false);
  });
});

describe('runReady', () => {
  it('labels the issue and approves the comment for an OWNERS approver, case-insensitively', async () => {
    for (const commenter of ['ROOT-APPROVER', 'backend-approver']) {
      const { result, calls } = await run({ commenter });
      expect(result).toBe('labeled');
      expect(calls).toEqual([
        ['addLabels', 7, ['ready']],
        ['reactToComment', 99, '+1'],
      ]);
    }
  });

  it('denies reviewers and other users with a reaction only', async () => {
    for (const commenter of ['reviewer', 'stranger']) {
      const { result, calls } = await run({ commenter });
      expect(result).toBe('denied');
      expect(calls).toEqual([['reactToComment', 99, '-1']]);
    }
  });

  it('uses repository roles when configured', async () => {
    const roles = { triager: 'triage', reader: 'read' };
    expect(
      (await run({ approversFrom: 'repo-permission', commenter: 'Triager' }, { roles })).result,
    ).toBe('labeled');
    expect(
      (await run({ approversFrom: 'repo-permission', commenter: 'reader' }, { roles })).result,
    ).toBe('denied');
  });

  it('makes no calls for comments without the command or on pull requests', async () => {
    expect((await run({ commentBody: 'is this /ready?' })).calls).toEqual([]);
    expect((await run({ isPullRequest: true })).calls).toEqual([]);
  });

  it('never logs the comment body', async () => {
    const payload = '::set-output name=x::pwned';
    const { lines } = await run({ commentBody: `/ready\n${payload}`, commenter: 'stranger' });
    expect(lines.join('\n')).not.toContain('pwned');
  });

  it('fails before any write when OWNERS cannot be parsed', async () => {
    const github = fakeGitHub({ files: { OWNERS: 'approvers: alice\n' } });
    await expect(runReady(github.api, config(), recordingLogger().log)).rejects.toThrow();
    expect(github.calls).toEqual([]);
  });

  it('fails before any write when event IDs are not integers', async () => {
    const github = fakeGitHub({ files: OWNERS_FILES });
    await expect(
      runReady(github.api, config({ commentId: Number.NaN }), recordingLogger().log),
    ).rejects.toThrow(/integers/);
    expect(github.calls).toEqual([]);
  });

  it('propagates labeling failures', async () => {
    const github = fakeGitHub({ files: OWNERS_FILES, failing: { addLabels: new Error('boom') } });
    await expect(runReady(github.api, config(), recordingLogger().log)).rejects.toThrow('boom');
  });
});
