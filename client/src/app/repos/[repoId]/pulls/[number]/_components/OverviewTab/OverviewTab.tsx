"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import type { PrFile, ReviewRecord } from "@devdigest/shared";
import { PrBrief } from "./_components/PrBrief/PrBrief";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  headSha: string;
  files: PrFile[];
  /** The PR's reviews, newest first (brief verdict headline). */
  reviews?: ReviewRecord[];
}

/** PR Brief (which also renders Blast radius) above the Description (specs/pr-brief AC-48). */
export function OverviewTab({ prBody, prId, repoId, repoFullName, headSha, files, reviews }: OverviewTabProps) {
  return (
    <>
      {prId && (
        <PrBrief
          prId={prId}
          repoId={repoId}
          repoFullName={repoFullName}
          headSha={headSha}
          files={files}
          reviews={reviews}
        />
      )}
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
