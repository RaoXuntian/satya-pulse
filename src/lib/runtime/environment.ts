import "server-only";

import { ConfigValidationError } from "../contracts/config";
import type { Mode } from "../contracts/domain";

export type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;

export function readRuntimeMode(
  environment: RuntimeEnvironment = process.env,
): Mode {
  const mode = environment.SATYA_PULSE_MODE;
  if (mode === undefined) return "demo";
  if (mode === "demo" || mode === "live") return mode;
  throw new ConfigValidationError("mode");
}
