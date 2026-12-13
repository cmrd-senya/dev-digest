"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@devdigest/ui";
import { useRepoIntelStatus, useResyncRepoIntel } from "@/lib/hooks/repo-intel";
import { blastKeys } from "@/lib/hooks/blast";
import { RESYNC_WAIT_MS } from "./constants";

interface ResyncButtonProps {
  repoId: string;
  prId: string;
}

/** POST /repos/:id/resync, then poll the index state until a new index row lands
    and refetch the map. Rendered only while the map is degraded for a reason a
    resync can fix. Some resync outcomes never write a new row (no clone, failed
    enqueue), so waiting stops after RESYNC_WAIT_MS and the map is refetched anyway. */
export function ResyncButton({ repoId, prId }: ResyncButtonProps) {
  const t = useTranslations("blast.degraded");
  const qc = useQueryClient();
  const [baseline, setBaseline] = React.useState<string | null>(null);
  const waiting = baseline !== null;
  const { data: state } = useRepoIntelStatus(repoId, waiting);
  const resync = useResyncRepoIntel(repoId);

  const finish = React.useCallback(() => {
    setBaseline(null);
    qc.invalidateQueries({ queryKey: blastKeys.pull(prId) });
  }, [prId, qc]);

  React.useEffect(() => {
    if (waiting && state && state.updatedAt !== baseline) finish();
  }, [waiting, state, baseline, finish]);

  React.useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(finish, RESYNC_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, finish]);

  return (
    <Button
      size="sm"
      icon="RefreshCw"
      loading={resync.isPending || waiting}
      disabled={resync.isPending || waiting}
      onClick={() => {
        const before = state?.updatedAt ?? "";
        resync.mutate(undefined, { onSuccess: () => setBaseline(before) });
      }}
    >
      {waiting ? t("resyncing") : t("resync")}
    </Button>
  );
}
