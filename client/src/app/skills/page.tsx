import { Suspense } from "react";
import { SkillsWorkspace } from "./_components/SkillsWorkspace/SkillsWorkspace";

/* Route: /skills — skill list with no skill selected. Suspense: the workspace
   reads ?tab= via useSearchParams. */
export default function SkillsPage() {
  return (
    <Suspense>
      <SkillsWorkspace selectedId={null} />
    </Suspense>
  );
}
