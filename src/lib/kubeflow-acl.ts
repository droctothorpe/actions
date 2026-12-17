// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// Kubeflow organization membership as declared in kubeflow/internal-acls.

import type { GitHubApi } from './github.js';
import { isRecord, loginList, parseAccessYaml } from './yaml.js';

const ACL_REPOSITORY = { owner: 'kubeflow', repo: 'internal-acls' };
const ACL_PATH = 'github-orgs/kubeflow/org.yaml';
const ACL_REF = 'master';

/** Returns lowercase admins and members, throwing on any malformed data. */
export function parseKubeflowMembers(text: string): Set<string> {
  const document = parseAccessYaml(text, ACL_PATH);
  const org = isRecord(document) && isRecord(document.orgs) ? document.orgs.kubeflow : undefined;
  if (!isRecord(org)) {
    throw new Error(`Invalid Kubeflow ACL: ${ACL_PATH} has no orgs.kubeflow entry.`);
  }
  const members = new Set([
    ...loginList(org.admins, 'Kubeflow ACL admins'),
    ...loginList(org.members, 'Kubeflow ACL members'),
  ]);
  if (members.size === 0) {
    throw new Error('Invalid Kubeflow ACL: no admins or members.');
  }
  return members;
}

/**
 * Checks membership against the authoritative ACL. Lookup failures throw;
 * they are never reported as non-membership.
 */
export async function isKubeflowMember(api: GitHubApi, login: string): Promise<boolean> {
  const text = await api.fileText(ACL_REPOSITORY, ACL_PATH, ACL_REF);
  if (text === undefined) {
    throw new Error(`Could not find ${ACL_PATH} in kubeflow/internal-acls.`);
  }
  return parseKubeflowMembers(text).has(login.toLowerCase());
}
