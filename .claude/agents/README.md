# Агенти проєкту

Карта субагентів у `.claude/agents/`. Тут лише те, хто що робить, що йому можна і
що він отримує й повертає. Повні інструкції містяться у файлі кожного агента.

## Конвеєр spec-driven development

```mermaid
flowchart LR
  S[specreator] -- spec.md --> P[implementation-planner]
  P -- plan.md --> R[run-plan]
  R -- код --> T[test-writer]
  T -- тести --> R
  R --> A[architecture-reviewer]
  R --> V[plan-verifier]
  A -- знахідки --> V
  V -- verification.md: PASS --> D[doc-writer]
  D --> Docs[(docs/, pkg/docs, README пакетів)]
  X[researcher] -. за потреби, лише читання .-> S & P & R & V
```

Між кроками рішення ухвалює користувач: він переводить спеку в `approved` перед
плануванням і затверджує план перед реалізацією. `test-writer` і
`architecture-reviewer` можна викликати й окремо, поза конвеєром. Агенти, що
пишуть файли, пишуть тільки свої, а решту записів блокує PreToolUse-хук з
`.claude/hooks/`. `researcher` і `architecture-reviewer` не мають Write, Edit і Bash.

## Огляд

| Агент | Модель | Інструменти | Межа запису (хук) |
|---|---|---|---|
| [`specreator`](./specreator.md) | opus | Read, Grep, Glob, Write, Edit, AskUserQuestion | `specreator-guard.sh`: `spec.md` і `specs/README.md` |
| [`implementation-planner`](./implementation-planner.md) | opus | Read, Grep, Glob, Write, Edit, AskUserQuestion | `implementation-planner-guard.sh`: лише `plan.md` |
| [`run-plan`](./run-plan.md) | opus | Read, Grep, Glob, Write, Edit, Bash, AskUserQuestion | `run-plan-guard.sh`: усе, крім заборонених шляхів |
| [`test-writer`](./test-writer.md) | opus | Read, Grep, Glob, Write, Edit, Bash, AskUserQuestion | `test-writer-guard.sh`: лише тести й тестова інфраструктура |
| [`architecture-reviewer`](./architecture-reviewer.md) | opus | Read, Grep, Glob | хука немає; Write, Edit і Bash не видано |
| [`plan-verifier`](./plan-verifier.md) | opus | Read, Grep, Glob, Write, Bash | `plan-verifier-guard.sh`: лише `verification.md` |
| [`doc-writer`](./doc-writer.md) | sonnet | Read, Grep, Glob, Write, Edit, AskUserQuestion | `doc-writer-guard.sh`: `docs/`, `<pkg>/docs/`, `<pkg>/README.md` |
| [`researcher`](./researcher.md) | sonnet | Read, Grep, Glob, WebSearch, WebFetch, AskUserQuestion | хука немає; Write, Edit і Bash не видано |

Шляхи нижче скорочено: `<pkg>` означає пакет (`client`, `server`, `reviewer-core`,
`mcp`, а для planner і verifier ще й `e2e`), `<feature>` означає slug `a-z0-9-`.

## specreator

**Відповідальність:** визначає, *що* будується і *навіщо*. Аналізує дизайни на
пропущені стани, крайні випадки й взаємодію модулів, пропонує UX-покращення, ставить
користувачу питання одним раундом і після цього пише спеку за шаблоном EARS
(українською, з `(shall)`).

**Дозволи:** може писати `<pkg>/specs/<feature>/spec.md`, `specs/<feature>/spec.md`
і `specs/README.md` (кореневий та пакетні), де лише додає рядки. Статус нової спеки
завжди `draft`, а `approved` ставить користувач. Плани й код не пише.

**Вхід:** опис фічі та дизайни (зображення, HTML, markdown) у промпті, а також
`CLAUDE.md`, code map і `LEARNINGS.md` зачеплених пакетів, наявні спеки й код.

**Вихід:** `spec.md` із Spec ID і рядки-посилання в індексах. Якщо спека замінює
стару, у старій змінюється лише статус на `superseded`. Наприкінці звіт: шлях, кількість
AC, відкриті питання.

**Власна спека:** [`specs/specreator/spec.md`](../../specs/specreator/spec.md) (SPEC-01).

## implementation-planner

**Відповідальність:** перетворює затверджену спеку на план, тобто визначає, *як*
будувати. Спершу рецензує вимоги (неоднозначності, прогалини, конфлікти з правилами
та кодом, вартість), готує рекомендації й завжди питає про режим виконання: один
агент або кілька.

**Дозволи:** може писати лише `<pkg>/specs/<feature>/plan.md` і
`specs/<feature>/plan.md`. Shell не має, спеку не редагує, код не пише. Якщо спеки
немає або вона не `approved`, зупиняється.

**Вхід:** `spec.md` зі статусом `approved` (або `draft` з явного дозволу
користувача), пов'язані дизайни, наявний `plan.md`, документація пакетів і код.

**Вихід:** `plan.md` поруч зі спекою. Він містить Decisions, Not in this plan, Phases
або Work streams, таблицю покриття вимог, Risks і Finish. Якщо агент працює як
субагент без `AskUserQuestion`, він замість плану повертає розділ `## Questions for the user`.

**Джерела правил:**

- Кореневий [`CLAUDE.md`](../../CLAUDE.md):
  - **Rules** задають обмеження для розділу Conflicts і для плану: grounding gate,
    `wrapUntrusted()`, чистота `reviewer-core`, loopback-only API, `*.it.test.ts`,
    моки з `server/src/adapters/mocks.ts`;
  - **Commands** дають команди для кожного Checkpoint;
  - **Gotchas** нагадують про дві копії `@devdigest/shared`, міграції через
    `pnpm db:generate` і перевірку `server/src/db/schema/` перед новою таблицею;
  - **Read when** визначає, які документи агент читає й вносить у рядок
    "Before editing, read".
- Документи пакетів: `<pkg>/CLAUDE.md`, `<pkg>/docs/README.md`, `<pkg>/LEARNINGS.md`
  (LEARNINGS вважаються настановами високої довіри), а також `server/README.md`,
  `reviewer-core/README.md`, `client/README.md` і [`TESTING.md`](../../TESTING.md)
  залежно від типу зміни.
- Скіли архітектури: `.claude/skills/onion-architecture` для серверних модулів і
  `.claude/skills/react-code-organization` для клієнта.
- Зразки стилю плану: `client/specs/severity-counters/plan.md` і
  `specs/blast-radius/plan.md`.
- Межу з specreator ("planner не пише `spec.md`") зафіксовано в розділі
  "Взаємодія модулів" спеки [`specs/specreator/spec.md`](../../specs/specreator/spec.md).
- Технічно межу запису забезпечує `.claude/hooks/implementation-planner-guard.sh`.

## run-plan

**Відповідальність:** виконує затверджений план фаза за фазою (або один призначений
work stream у мультиагентному режимі). Пише код і тести, які названо в плані, і
доводить кожен Checkpoint до зеленого стану. Рішень плану не змінює: на блокері
зупиняється й пропонує найменше виправлення.

**Дозволи:** пише код, тести й позначки прогресу в `plan.md` (рядки `Status:` і
`Progress:`). Хук забороняє: `spec.md`, `specs/README.md`,
`server/src/db/migrations/**`, `server/clones/**`, `.claude/{skills,agents,hooks}/**`,
`.env*` і локфайли. Bash має для перевірок і генерації. Без запиту не комітить, не
пушить і не відкриває PR. Тести не послаблює й не пропускає.

**Вхід:** `plan.md` зі статусом `approved` або `in progress`, пов'язаний `spec.md`
і все, що перелічено в рядку плану "Before editing, read".

**Вихід:** змінений код і тести, `plan.md` з прогресом і статусом
`implemented (pending verification)`. Звіт: виконані фази, змінені файли за пакетами,
результати checkpoint-команд, відхилення від плану, а також що лишилось перевірити
вручну.

**Джерела правил:**

- `plan.md` фічі, який написав [`implementation-planner`](./implementation-planner.md):
  у ньому кроки, Checkpoint-и, межі stream-ів і секція Finish. Це головне джерело.
- Кореневий [`CLAUDE.md`](../../CLAUDE.md):
  - **Commands** дають baseline-перевірки до правок;
  - **Rules** і **Do not touch** забороняють ручне редагування міграцій, `clones`,
    `.env`, вендорних скілів і локфайлів;
  - з **Rules** також походять вимоги до тестів (`*.it.test.ts`, моки, жодних
    реальних LLM, GitHub чи git remote) і синхронізація двох копій `@devdigest/shared`.
- Документи пакетів: `<pkg>/CLAUDE.md`, `<pkg>/docs/README.md`, `<pkg>/LEARNINGS.md`,
  документи з "Read when" і скіли, які названо в плані.
- Межа з `plan-verifier`: run-plan не запускає верифікацію сам, це робить той, хто
  його викликав.
- Технічно межу запису забезпечує `.claude/hooks/run-plan-guard.sh`.

## test-writer

**Відповідальність:** пише тести, що доводять поведінку: компонентні тести UI
(Vitest + React Testing Library), unit- та `*.it.test.ts`-тести сервера,
тести `reviewer-core` і `mcp`, e2e-флоу. Перед роботою читає `TESTING.md` і
документи пакета, а через `skills:` має попередньо завантажені
`react-testing-library`, `fastify-best-practices`, `drizzle-orm-patterns`, `zod` і
`typescript-expert`. Доводить, що кожен новий тест здатен впасти.

**Дозволи:** може писати `<pkg>/src/**/*.test.ts(x)`, `client/src/test/**`,
`server/test/**`, `reviewer-core/test/**`, `mcp/test/**` і
`e2e/specs/NN-<name>.flow.json`. Продакшн-код не змінює: якщо тест виявив баг,
лишає червоний тест і повідомляє про нього. Жодних `.skip`/`.only` і послаблених
перевірок; моки лише з `server/src/adapters/mocks.ts`. Bash має лише для запуску
тестів і typecheck.

**Вхід:** крок плану, AC спеки або перелік файлів і поведінок.

**Вихід:** тестові файли й звіт: зіставлення поведінка/AC → `файл:рядок`,
виконані команди з результатом, знайдені баги, свідомо не покрите.

## architecture-reviewer

**Відповідальність:** перевіряє архітектурні межі в diff, модулі чи шляху: кільця
onion-архітектури й composition root на сервері, розміщення коду на клієнті,
чистоту `reviewer-core`, grounding, `wrapUntrusted()`, loopback/CORS-guard,
синхронність двох копій `@devdigest/shared`, відсутність ручних правок міграцій і
вендорних скілів. Правила бере з кореневого `CLAUDE.md` і скілів
`onion-architecture` та `react-code-organization` (попередньо завантажені).

**Дозволи:** лише читання (Read, Grep, Glob). Знахідка без писаного правила
відкидається; загальних порад не дає. `pnpm arch:check` у репо ще немає, тому
імпорти перевіряє через Grep і позначає, що не зміг перевірити.

**Вхід:** перелік змінених файлів, модуль або шлях.

**Вихід:** звіт у фінальному повідомленні: вердикт CLEAN або VIOLATIONS, таблиця
знахідок (ID, severity, правило, джерело правила, доказ `path:line` з цитатою,
найменше виправлення), а також розділи "Checked, no violation" і "Not checked".

## plan-verifier

**Відповідальність:** незалежний аудит після `run-plan` і перед злиттям. Складає
перелік *усіх* пунктів спеки (AC, edge cases, NFR, non-goals, untrusted inputs) і
плану (Decisions, кроки, Not in this plan, Risks, Checkpoints) і кожному дає рівно
один рядок із вердиктом і доказом у коді (`path:line`) та рядком assert-а в тесті.
Перевіряє також незакомічені зміни й зміни поза планом. Загальних порад замість
вердикту не дає: кожен Open item посилається на ID зі спеки чи плану або на правило
з `CLAUDE.md`. Може врахувати звіт `architecture-reviewer`. Нічого не виправляє.

**Дозволи:** може писати лише `<pkg>/specs/<feature>/verification.md` і
`specs/<feature>/verification.md`. Bash використовує тільки для перевірок і читання
git-стану; комітів, встановлення пакетів, міграцій і правок через shell не робить.

**Вхід:** `spec.md`, `plan.md`, `git diff main...HEAD` і команди з секції Finish
плану.

**Вихід:** `verification.md` із вердиктом PASS, PASS WITH GAPS або FAIL, рядком
покриття (`AC n/N · Plan steps m/M · …`), таблицями Checks, Requirements
(Met / Partial / Missing / Manual), Edge cases/NFR/non-goals, Plan steps,
Decisions/risks/checkpoints, Scope (unplanned changes) і Project rules, а також
Open items і Manual checks. Приклад (у попередньому форматі):
[`specs/pr-brief/verification.md`](../../specs/pr-brief/verification.md).

## doc-writer

**Відповідальність:** документує реалізовані функції та перетворює план, спеку,
звіт верифікації, diff чи інші матеріали на документацію з Mermaid-схемами
(sequence для шляху запиту, flowchart для процесу, ER для таблиць). Знає, куди
писати: огляд фічі в `docs/features/<feature>/README.md`, рядки Map/Flows у
`<pkg>/docs/README.md`, маршрути й env у README пакетів, а також `docs/research`,
`docs/audits` і `docs/agent-prompts`. Описує лише те, що є в коді; заплановане, але
не реалізоване, винесено в окремий розділ.

**Дозволи:** може писати `docs/(features|research|audits|agent-prompts)/**/*.md`,
`<pkg>/docs/**/*.md` і `<pkg>/README.md`. Хук забороняє `spec.md`, `plan.md`,
`verification.md`, `CLAUDE.md`, `LEARNINGS.md` (його веде скіл
`engineering-insights`), `.claude/**` і код. Shell не має.

**Вхід:** назва фічі (зі спекою, планом і верифікацією) або інші матеріали.

**Вихід:** сторінки документації, посилання з найближчого індексу та звіт:
змінені файли, твердження без підтвердження в коді, застарілі документи поза
межами запису.

## researcher

**Відповідальність:** відповідає на конкретне дослідницьке питання звітом, у якому
кожен висновок підкріплено доказами. Має два режими: дослідження репозиторію
(посилання `path:line`) та зовнішнє дослідження (документація, changelog-и, issues;
посилання на URL з версією і датою). Якщо питання розмите, спершу уточнює.

**Дозволи:** лише читання, бо Write, Edit і Bash йому не видано. Не запускає
`deep-research` і не створює субагентів. Не читає `server/clones/**` і `.env`. Не
передає ім'я користувача, назву репозиторію чи приватний код у пошукові запити.

**Вхід:** питання з обсягом (пакет, бібліотека, версія) і, за бажанням, метою.

**Вихід:** звіт у фінальному повідомленні (файлів не створює): Answer, Findings
(з доказами й рівнем впевненості), Docs vs code або Options compared, References і
обов'язковий розділ Not found. Якщо питання незрозуміле, повертає лише розділ
Clarification needed.

## Як додати агента

1. Створіть `.claude/agents/<name>.md` із frontmatter (`name`, `description`,
   `tools`, `model`). Якщо агент щось пише, додайте guard-хук у `.claude/hooks/`.
2. Додайте рядок у таблицю "Огляд" і короткий розділ сюди. Якщо агент входить у
   конвеєр, оновіть також схему.
