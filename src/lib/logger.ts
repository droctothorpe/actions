// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

/** The subset of `@actions/core` logging the actions use; tests record it. */
export interface Logger {
  info(message: string): void;
  notice(message: string): void;
  warning(message: string): void;
}
