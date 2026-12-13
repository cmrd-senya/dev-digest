"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import { BlastRadius } from "./_components/BlastRadius/BlastRadius";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  headSha: string;
}

export function OverviewTab({ prBody, prId, repoId, repoFullName, headSha }: OverviewTabProps) {
  return (
    <>
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
      {prId && <BlastRadius prId={prId} repoId={repoId} repoFullName={repoFullName} headSha={headSha} />}
    </>
  );
}
