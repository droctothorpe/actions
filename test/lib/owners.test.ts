// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import { loadOwnersApprovers, parseAliases, parseOwnersApprovers } from '../../src/lib/owners.js';
import { fakeGitHub } from '../fake-github.js';

describe('parseOwnersApprovers', () => {
  const none = new Map<string, string[]>();

  it('returns approvers but not reviewers', () => {
    expect(parseOwnersApprovers('approvers: [Alice]\nreviewers: [bob]\n', 'OWNERS', none)).toEqual([
      'alice',
    ]);
  });

  it('accepts reviewer-only and empty files', () => {
    expect(parseOwnersApprovers('reviewers: [bob]\n', 'OWNERS', none)).toEqual([]);
    expect(parseOwnersApprovers('', 'OWNERS', none)).toEqual([]);
  });

  it('collects approvers under filters', () => {
    const text =
      'filters:\n  ".*":\n    approvers: [alice]\n  "\\\\.go$":\n    approvers: [carol]\n';
    expect(parseOwnersApprovers(text, 'OWNERS', none)).toEqual(['alice', 'carol']);
  });

  it('expands aliases, including names that are not valid logins', () => {
    const aliases = parseAliases('aliases:\n  core_approvers: [Alice, bob]\n');
    expect(parseOwnersApprovers('approvers: [core_approvers, carol]\n', 'OWNERS', aliases)).toEqual(
      ['alice', 'bob', 'carol'],
    );
  });

  it.each([
    ['a scalar approver list', 'approvers: alice\n'],
    ['an invalid login', 'approvers: ["not a login"]\n'],
    ['duplicate keys', 'approvers: [alice]\napprovers: [mallory]\n'],
    ['a non-mapping document', '- alice\n'],
    ['malformed filters', 'filters: [alice]\n'],
  ])('rejects %s', (_case, text) => {
    expect(() => parseOwnersApprovers(text, 'OWNERS', none)).toThrow();
  });
});

describe('loadOwnersApprovers', () => {
  it('collects approvers from the root and nested OWNERS files', async () => {
    const { api } = fakeGitHub({
      files: {
        OWNERS: 'approvers: [root-approver]\n',
        'backend/OWNERS': 'approvers: [backend-approver]\nreviewers: [reviewer]\n',
        'docs/README.md': 'approvers: [not-an-owners-file]\n',
        'frontend/NOT_OWNERS': 'approvers: [also-not]\n',
      },
    });
    await expect(loadOwnersApprovers(api, 'sha')).resolves.toEqual(
      new Set(['root-approver', 'backend-approver']),
    );
  });

  it('expands aliases from the root OWNERS_ALIASES file', async () => {
    const { api } = fakeGitHub({
      files: {
        OWNERS: 'approvers: [leads]\n',
        OWNERS_ALIASES: 'aliases:\n  leads: [alice]\n',
      },
    });
    await expect(loadOwnersApprovers(api, 'sha')).resolves.toEqual(new Set(['alice']));
  });

  it('fails when no file declares an approver', async () => {
    const { api } = fakeGitHub({ files: { OWNERS: 'reviewers: [bob]\n' } });
    await expect(loadOwnersApprovers(api, 'sha')).rejects.toThrow(/No OWNERS approvers/);
  });
});
