// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

// Approvers declared in Prow-style OWNERS files.

import type { GitHubApi } from './github.js';
import { isRecord, LOGIN_PATTERN, loginList, parseAccessYaml } from './yaml.js';

const OWNERS_FILE = /(^|\/)OWNERS$/;

/** Parses the root OWNERS_ALIASES file into lowercase alias → logins. */
export function parseAliases(text: string | undefined): Map<string, string[]> {
  const aliases = new Map<string, string[]>();
  if (text === undefined) return aliases;
  const document = parseAccessYaml(text, 'OWNERS_ALIASES');
  const entries = isRecord(document) ? (document.aliases ?? {}) : undefined;
  if (!isRecord(entries)) {
    throw new Error('Expected an aliases mapping in OWNERS_ALIASES.');
  }
  for (const [alias, logins] of Object.entries(entries)) {
    aliases.set(alias.toLowerCase(), loginList(logins, `alias ${alias} in OWNERS_ALIASES`));
  }
  return aliases;
}

/**
 * Returns the approvers in one OWNERS file, including approvers under
 * `filters`, with aliases expanded. Reviewer-only files return nothing.
 */
export function parseOwnersApprovers(
  text: string,
  path: string,
  aliases: Map<string, string[]>,
): string[] {
  const document = parseAccessYaml(text, path) ?? {};
  if (!isRecord(document)) {
    throw new Error(`Expected a mapping in ${path}.`);
  }
  const sections: Record<string, unknown>[] = [document];
  if (document.filters !== undefined) {
    if (!isRecord(document.filters) || !Object.values(document.filters).every(isRecord)) {
      throw new Error(`Expected filters to map patterns to owners in ${path}.`);
    }
    sections.push(...(Object.values(document.filters) as Record<string, unknown>[]));
  }

  const approvers: string[] = [];
  for (const section of sections) {
    const entries = section.approvers ?? [];
    if (!Array.isArray(entries)) {
      throw new Error(`Expected a list of GitHub usernames for approvers in ${path}.`);
    }
    for (const entry of entries) {
      const alias = typeof entry === 'string' ? aliases.get(entry.toLowerCase()) : undefined;
      if (alias) {
        approvers.push(...alias);
      } else if (typeof entry === 'string' && LOGIN_PATTERN.test(entry)) {
        approvers.push(entry.toLowerCase());
      } else {
        throw new Error(`Expected a list of GitHub usernames for approvers in ${path}.`);
      }
    }
  }
  return approvers;
}

/**
 * Collects approvers from every OWNERS file in the repository at ref.
 * Malformed files throw so a parsing problem fails the workflow instead of
 * being reported to a commenter as a denial.
 */
export async function loadOwnersApprovers(api: GitHubApi, ref: string): Promise<Set<string>> {
  const paths = (await api.listFiles(ref)).filter((path) => OWNERS_FILE.test(path)).sort();
  const aliases = parseAliases(await api.fileText('OWNERS_ALIASES', ref));
  const approvers = new Set<string>();
  for (const path of paths) {
    const text = await api.fileText(path, ref);
    if (text === undefined) throw new Error(`Could not read ${path} at ${ref}.`);
    for (const login of parseOwnersApprovers(text, path, aliases)) approvers.add(login);
  }
  if (approvers.size === 0) {
    throw new Error(`No OWNERS approvers found at ${ref}.`);
  }
  return approvers;
}
