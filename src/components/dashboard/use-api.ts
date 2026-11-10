"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Mode } from "@/lib/contracts/domain";
import type { ModeReadSuccessDto } from "@/lib/contracts/read-models";
import { ApiReadError, readApi } from "./api";

export type ReadState<T> =
  | { status: "loading" }
  | { status: "error"; error: ApiReadError }
  | { status: "success"; response: ModeReadSuccessDto<T> };

export function useApi<T>(
  path: string | null,
  mode: Mode,
  validate: (value: unknown) => value is T,
  generation = 0,
) {
  const [result, setResult] = useState<{ key: string; state: ReadState<T> }>();
  const [retry, setRetry] = useState(0);
  const key = `${mode}:${path}:${generation}:${retry}`;
  const validator = useRef(validate);
  validator.current = validate;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    readApi(path, mode, validator.current, { signal: controller.signal }).then(
      (response) => {
        if (!controller.signal.aborted) setResult({ key, state: { status: "success", response } });
      },
      (error) => {
        if (!controller.signal.aborted) setResult({ key, state: { status: "error", error: error instanceof ApiReadError ? error : new ApiReadError("request_failed", 0) } });
      },
    );
    return () => controller.abort();
  }, [key, mode, path]);
  const refresh = useCallback(() => setRetry((value) => value + 1), []);
  return { state: result?.key === key ? result.state : { status: "loading" } as ReadState<T>, refresh };
}
