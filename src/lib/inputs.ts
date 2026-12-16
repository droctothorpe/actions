// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import * as core from '@actions/core';

/** Reads a newline- or comma-separated list input, dropping blank entries. */
export function listInput(name: string): string[] {
  return core
    .getInput(name)
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Reads an input that must be one of the allowed values. */
export function choiceInput<T extends string>(name: string, allowed: readonly T[]): T {
  const value = core.getInput(name, { required: true }).trim();
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Input ${name} must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
}
