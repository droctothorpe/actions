// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import { parse } from 'yaml';

/** GitHub login syntax: alphanumerics and single hyphens, at most 39 characters. */
export const LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/**
 * Parses YAML that grants access, so ambiguous documents are rejected:
 * duplicate keys and merge keys could let a later entry silently override
 * an earlier one.
 */
export function parseAccessYaml(text: string, source: string): unknown {
  try {
    return parse(text, { uniqueKeys: true, merge: false, strict: true });
  } catch (error) {
    throw new Error(`Invalid YAML in ${source}.`, { cause: error });
  }
}

/** Returns lowercase logins, or throws when the value is not a list of logins. */
export function loginList(value: unknown, description: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((login) => typeof login === 'string' && LOGIN_PATTERN.test(login))
  ) {
    throw new Error(`Expected a list of GitHub usernames for ${description}.`);
  }
  return value.map((login: string) => login.toLowerCase());
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
