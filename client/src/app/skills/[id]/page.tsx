"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { SkillsWorkspace } from "../_components/SkillsWorkspace/SkillsWorkspace";

/* Route: /skills/:id — skill list + editor (?tab=config|preview).
   /skills/new opens the editor in create mode. */
export default function SkillPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <Suspense>
      <SkillsWorkspace selectedId={id} />
    </Suspense>
  );
}
