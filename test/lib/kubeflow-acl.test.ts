// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';
import { isKubeflowMember, parseKubeflowMembers } from '../../src/lib/kubeflow-acl.js';
import { fakeGitHub } from '../fake-github.js';

const ACL = `
orgs:
  kubeflow:
    admins: [Admin-One]
    members:
      - member-two
`;

describe('parseKubeflowMembers', () => {
  it('returns lowercase admins and members', () => {
    expect(parseKubeflowMembers(ACL)).toEqual(new Set(['admin-one', 'member-two']));
  });

  it.each([
    ['duplicate keys', 'orgs:\n  kubeflow:\n    admins: [a]\n    members: [b]\n    members: [c]\n'],
    ['merge keys', 'base: &b {admins: [a], members: [b]}\norgs:\n  kubeflow:\n    <<: *b\n'],
    ['a missing org', 'orgs: {}\n'],
    ['a scalar member list', 'orgs:\n  kubeflow:\n    admins: [a]\n    members: b\n'],
    ['an invalid login', 'orgs:\n  kubeflow:\n    admins: [a]\n    members: ["-bad"]\n'],
    ['no members at all', 'orgs:\n  kubeflow:\n    admins: []\n    members: []\n'],
    ['invalid YAML', 'orgs: [\n'],
  ])('rejects %s', (_case, text) => {
    expect(() => parseKubeflowMembers(text)).toThrow();
  });
});

describe('isKubeflowMember', () => {
  it('reads the ACL from kubeflow/internal-acls', async () => {
    const { api } = fakeGitHub({
      files: { 'kubeflow/internal-acls:github-orgs/kubeflow/org.yaml': ACL },
    });
    await expect(isKubeflowMember(api, 'MEMBER-two')).resolves.toBe(true);
    await expect(isKubeflowMember(api, 'stranger')).resolves.toBe(false);
  });

  it('throws rather than reporting non-membership when the ACL is missing', async () => {
    const { api } = fakeGitHub();
    await expect(isKubeflowMember(api, 'stranger')).rejects.toThrow(/Could not find/);
  });
});
