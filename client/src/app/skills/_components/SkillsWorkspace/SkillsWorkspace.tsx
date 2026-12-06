/* SkillsWorkspace — the Skills page: skill list on the left (search, Add menu
   with Create / Import), editor on the right. `selectedId` comes from the
   route: null = nothing selected, NEW_SKILL_ID = creating. */
"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Dropdown, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell/AppShell";
import { useSkill, useSkills, useUpdateSkill } from "@/lib/hooks/skills";
import { SkillCard } from "../SkillCard/SkillCard";
import { SkillEditor } from "../SkillEditor/SkillEditor";
import { toEditorTab, type EditorTabKey } from "../SkillEditor/constants";
import { ImportSkillModal } from "../ImportSkillModal/ImportSkillModal";
import { NEW_SKILL_ID } from "../../constants";
import { filterSkills } from "./helpers";
import { s } from "./styles";

export function SkillsWorkspace({ selectedId }: { selectedId: string | null }) {
  const t = useTranslations("skills");
  const router = useRouter();
  const search = useSearchParams();
  const { data: skills, isLoading, isError, refetch } = useSkills();
  const creating = selectedId === NEW_SKILL_ID;
  const editId = selectedId && !creating ? selectedId : null;
  const selected = useSkill(editId);
  const toggle = useUpdateSkill();
  const [query, setQuery] = React.useState("");
  const [importing, setImporting] = React.useState(false);

  const tab = toEditorTab(search.get("tab"));
  const open = (id: string, nextTab: EditorTabKey = tab) => router.push(`/skills/${id}?tab=${nextTab}`);
  const setTab = (next: EditorTabKey) => router.replace(`/skills/${selectedId}?tab=${next}`);

  const list = filterSkills(skills ?? [], query);
  const crumb = [
    { label: t("page.crumbLab") },
    { label: t("page.crumbSkills"), href: "/skills" },
    ...(selected.data ? [{ label: selected.data.name }] : []),
  ];

  return (
    <AppShell crumb={crumb}>
      {importing && (
        <ImportSkillModal
          onClose={() => setImporting(false)}
          onImported={(id) => {
            setImporting(false);
            open(id, "config");
          }}
        />
      )}
      <div style={s.layout}>
        <aside style={s.sidebar}>
          <div style={s.sidebarHead}>
            <div style={s.titleRow}>
              <h1 style={s.h1}>{t("page.heading")}</h1>
              <Dropdown
                width={240}
                align="right"
                trigger={
                  <Button kind="primary" size="sm" icon="Plus" iconRight="ChevronDown">
                    {t("page.addSkill")}
                  </Button>
                }
                items={[
                  { label: t("page.menu.create"), icon: "Edit", onClick: () => open(NEW_SKILL_ID, "config") },
                  { label: t("page.menu.import"), icon: "Upload", onClick: () => setImporting(true) },
                ]}
              />
            </div>
            <div style={s.search}>
              <Icon.Search size={13} style={s.searchIcon} />
              <input
                aria-label={t("page.searchPlaceholder")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("page.searchPlaceholder")}
                style={s.searchInput}
              />
            </div>
          </div>
          <div style={s.listScroll}>
            {isLoading && (
              <>
                <Skeleton height={96} />
                <Skeleton height={96} />
              </>
            )}
            {isError && <ErrorState body={t("page.loadError")} onRetry={() => refetch()} />}
            {skills && skills.length > 0 && list.length === 0 && (
              <p style={s.noMatch}>{t("page.noMatch", { query })}</p>
            )}
            {list.map((sk) => (
              <SkillCard
                key={sk.id}
                skill={sk}
                active={sk.id === editId}
                onClick={() => open(sk.id)}
                onToggle={(enabled) => toggle.mutate({ id: sk.id, patch: { enabled } })}
              />
            ))}
          </div>
        </aside>

        <main style={s.main}>
          {creating ? (
            <SkillEditor
              key={NEW_SKILL_ID}
              skill={null}
              tab={tab}
              onTab={setTab}
              onCreated={(id) => open(id, "config")}
              onClose={() => router.push("/skills")}
            />
          ) : editId ? (
            selected.isError ? (
              <ErrorState
                title={t("detail.notFoundTitle")}
                body={t("detail.notFoundBody")}
                onRetry={() => selected.refetch()}
              />
            ) : selected.data ? (
              <SkillEditor
                key={selected.data.id}
                skill={selected.data}
                tab={tab}
                onTab={setTab}
                onCreated={(id) => open(id)}
                onClose={() => router.push("/skills")}
              />
            ) : (
              <div style={s.loading}>
                <Skeleton height={24} width={240} />
                <Skeleton height={300} />
              </div>
            )
          ) : (
            !isLoading &&
            !isError && (
              <div style={s.placeholder}>
                {skills && skills.length === 0 ? (
                  <EmptyState
                    icon="Sparkles"
                    title={t("page.empty.title")}
                    body={t("page.empty.body")}
                    cta={t("page.empty.cta")}
                    onCta={() => open(NEW_SKILL_ID, "config")}
                  />
                ) : (
                  <EmptyState icon="Sparkles" title={t("page.selectPrompt.title")} body={t("page.selectPrompt.body")} />
                )}
              </div>
            )
          )}
        </main>
      </div>
    </AppShell>
  );
}
