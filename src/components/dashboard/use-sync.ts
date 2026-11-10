"use client";

import { useRef, useState } from "react";
import type { Mode } from "@/lib/contracts/domain";
import type { ModeReadSuccessDto, SyncJobData } from "@/lib/contracts/read-models";
import { ApiReadError, isJob, readApi } from "./api";

export function useSync({
  mode, targetId, disabled, refresh,
}: {
  mode: Mode;
  targetId: string | undefined;
  disabled: boolean;
  refresh: () => void;
}) {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [result, setResult] = useState<ModeReadSuccessDto<SyncJobData>>();
  const [error, setError] = useState<ApiReadError>();
  const [jobId, setJobId] = useState("");
  const [expanded, setExpanded] = useState(false);

  async function run(readOnly = false) {
    if (!targetId || disabled || busy.current) return;
    if (readOnly && !/^[a-zA-Z0-9_-]{1,128}$/.test(jobId)) {
      setError(new ApiReadError("invalid_input", 400));
      return;
    }
    busy.current = true;
    setPending(true);
    setExpanded(true);
    setError(undefined);
    setResult(undefined);
    try {
      const response = await readApi(
        readOnly ? `/api/sync/${encodeURIComponent(jobId)}?mode=${mode}&targetId=${encodeURIComponent(targetId)}` : "/api/sync",
        mode, isJob,
        readOnly ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, targetId }) },
      );
      if (response.coverage.jobStatus && response.coverage.jobStatus !== response.data.status) throw new ApiReadError("invalid_response", 200);
      setResult(response);
      setJobId(response.data.jobId);
      if (response.data.status !== "running") refresh();
    } catch (caught) {
      const failure = caught instanceof ApiReadError ? caught : new ApiReadError("request_failed", 0);
      setError(failure);
      if (failure.jobId) { setJobId(failure.jobId); refresh(); }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return { pending, result, error, jobId, setJobId, expanded, setExpanded, run };
}
