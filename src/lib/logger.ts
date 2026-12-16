// Copyright 2026 The Kubeflow Authors
// SPDX-License-Identifier: Apache-2.0

import * as core from '@actions/core';

export interface Logger {
  info(message: string): void;
  notice(message: string): void;
  warning(message: string): void;
}

export const actionsLogger: Logger = {
  info: (message) => core.info(message),
  notice: (message) => core.notice(message),
  warning: (message) => core.warning(message),
};
