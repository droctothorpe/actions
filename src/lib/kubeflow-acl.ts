// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// Kubeflow organization membership as declared in kubeflow/internal-acls.

import { parse } from 'yaml';
import type { GitHubApi } from './github.js';

const ACL_REPOSITORY = { owner: 'kubeflow', repo: 'internal-acls' };
const ACL_PATH = 'github-orgs/kubeflow/org.yaml';
const ACL_REF = 'master';

/** GitHub login syntax: alphanumerics and single hyphens, at most 39 characters. */
const LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/**
 * Parses YAML that grants access, so ambiguous documents are rejected:
 * duplicate keys and merge keys could let a later entry silently override
 * an earlier one.
 */
function parseAccessYaml(text: string, source: string): unknown {
  try {
    return parse(text, { uniqueKeys: true, merge: false, strict: true });
  } catch (error) {
    throw new Error(`Invalid YAML in ${source}.`, { cause: error });
  }
}

/** Returns lowercase logins, or throws when the value is not a list of logins. */
function loginList(value: unknown, description: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((login) => typeof login === 'string' && LOGIN_PATTERN.test(login))
  ) {
    throw new Error(`Expected a list of GitHub usernames for ${description}.`);
  }
  return value.map((login: string) => login.toLowerCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
