/* SkillsTab — attach workspace skills to the agent and order them. Checkbox =
   linked (specs/skills/spec.md D1); drag a linked row, or focus its
   handle and press ↑/↓, to change the prompt order. Every change saves at once. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge, Checkbox, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { SkillTypeBadge } from "@/components/skill-type-badge/SkillTypeBadge";
import { useAgentSkillLinks, useSetAgentSkills, useSkills } from "@/lib/hooks/skills";
import { moveBy, moveTo, toggleLink } from "@/lib/reorder";
import { buildRows, linkedIds } from "./helpers";
import { s } from "./styles";

export function SkillsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("agents");
  const router = useRouter();
  const skills = useSkills();
  const links = useAgentSkillLinks(agent.id);
  const setSkills = useSetAgentSkills(agent.id);
  const [filter, setFilter] = React.useState("");
  const [dragId, setDragId] = React.useState<string | null>(null);

  if (skills.isLoading || links.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={44} />
        <Skeleton height={44} />
      </div>
    );
  }
  if (skills.isError || links.isError) {
    return (
      <ErrorState
        body={t("skills.loadError")}
        onRetry={() => {
          void skills.refetch();
          void links.refetch();
        }}
      />
    );
  }
  const all = skills.data ?? [];
  if (all.length === 0) {
    return (
      <EmptyState
        icon="Sparkles"
        title={t("skills.emptyTitle")}
        body={t("skills.emptyBody")}
        cta={t("skills.emptyCta")}
        onCta={() => router.push("/skills")}
      />
    );
  }

  const ids = linkedIds(links.data ?? []);
  const rows = buildRows(all, ids, filter);
  const save = (next: string[]) => {
    if (next !== ids) setSkills.mutate(next);
  };

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("skills.title")}</h2>
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {t("skills.enabledCount", { linked: ids.length, total: all.length })}
        </Badge>
        <div style={s.filter}>
          <Icon.Search size={13} style={s.filterIcon} />
          <input
            aria-label={t("skills.filterPlaceholder")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("skills.filterPlaceholder")}
            style={s.filterInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("skills.orderHint")}</p>

      {rows.length === 0 && <p style={s.hint}>{t("skills.noMatch")}</p>}
      <ul style={s.list} aria-label={t("skills.title")}>
        {rows.map(({ skill, linked }) => (
          <li
            key={skill.id}
            data-testid={`skill-row-${skill.name}`}
            draggable={linked}
            onDragStart={(e) => {
              setDragId(skill.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (linked && dragId) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId) save(moveTo(ids, dragId, skill.id));
              setDragId(null);
            }}
            onDragEnd={() => setDragId(null)}
            style={s.row(linked, dragId === skill.id)}
          >
            <button
              type="button"
              aria-label={t("skills.dragHandle", { name: skill.name })}
              disabled={!linked}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  save(moveBy(ids, skill.id, e.key === "ArrowUp" ? -1 : 1));
                }
              }}
              style={s.handle(linked)}
            >
              <Icon.Menu size={14} />
            </button>
            <Checkbox
              checked={linked}
              onChange={() => save(toggleLink(ids, skill.id))}
              label={<span style={s.srOnly}>{t("skills.attach", { name: skill.name })}</span>}
            />
            <span className="mono" style={s.name(linked)}>
              {skill.name}
            </span>
            {!skill.enabled && (
              <span title={t("skills.globallyDisabledTitle")}>
                <Badge color="var(--text-muted)">{t("skills.globallyDisabled")}</Badge>
              </span>
            )}
            <span style={s.type}>
              <SkillTypeBadge type={skill.type} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
