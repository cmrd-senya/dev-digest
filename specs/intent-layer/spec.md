# Spec: Intent Layer — намір PR перед рев'ю
Spec ID: SPEC-06
Status: approved
Supersedes: —
Designs: скриншоти, передані при виклику: `4.png` (основний: PR Detail → Overview, ліва картка сітки PR Brief із секцією INTENT — summary курсивом у лапках, колонки `✓ IN SCOPE` і `✕ OUT OF SCOPE`; під роздільником RISK AREAS; праворуч Blast radius; над сіткою банер вердикту), `1.png` (той самий екран у ширшому контексті). Банер вердикту, Risk areas, Blast radius і «Prior PRs touching these files» — наявні або інші фічі, див. Non-goals.

## Проблема й користувач

Рев'юер DevDigest отримує від агентів зауваження, але агенти не знають, **навіщо** зроблено
PR. Через це:
- агент коментує речі, які PR свідомо не чіпає (рефакторинг сусіднього модуля, стиль у
  старому коді), і корисні findings тонуть у шумі;
- людина не може перевірити, чи система правильно зрозуміла задачу, перш ніж читати
  результати рев'ю.

У цьому форку для наміру вже є заготовки, але жодна не працює: таблиця `pr_intent` і
`upsertIntent` / `getIntent` існують, але `upsertIntent` ніхто не викликає; модель
`review_intent` є в `FEATURE_MODELS` і в Settings → Models, але нічого її не використовує;
PR Brief (SPEC-04) читає intent і завжди пише його в `missing_sources`.

Intent Layer — це:
1. **Класифікатор наміру**: окремий дешевий виклик моделі (flash-клас через OpenRouter),
   що за заголовком, описом, пов'язаними issue, планом / специфікацією та списком файлів із
   hunk-заголовками повертає `summary`, `in_scope[]`, `out_of_scope[]`. Тіла змін (рядки
   коду) класифікатор не бачить.
2. **Збереження** intent для PR із `head_sha`, джерелами, впевненістю й ручним повторним
   визначенням.
3. **Інжекцію в рев'ю**: intent додається до промпта рев'юера; кожне зауваження
   отримує тег scope; зауваження поза scope відсіюються, крім одного критичного сигналу і
   всіх security-зауважень.
4. **Картку Intent** на вкладці Overview, щоб людина перевірила розуміння задачі до
   результатів рев'ю.
5. **Спостережуваність**: склад промпта класифікатора, модель, оцінка токенів і джерела
   в лозі, без секретів і без коду.

## Goals / Non-goals

Goals:
- Новий модуль сервера `server/src/modules/intent/` з маршрутами `GET /pulls/:id/intent`
  і `POST /pulls/:id/intent`; сервіс доступний з контейнера для модуля рев'ю.
- Збирання джерел наміру: title, body, issues цього репо, файли плану / специфікації цього
  репо, список файлів із hunk-заголовками; зовнішні посилання фіксуються як недоступні.
- Один виклик моделі `review_intent` на визначення; дефолт —
  `openrouter` / `deepseek/deepseek-v4-flash`.
- Впевненість (`high | medium | low`), обчислена сервером з джерел, а не моделлю.
- Розширення таблиці `pr_intent` (міграція) і нові контракти в обох копіях
  `@devdigest/shared`.
- Автоматичне визначення наміру на початку рев'ю, якщо його ще немає.
- Секція `## PR intent (derived)` у промпті рев'юера, поле `scope` у finding, чиста функція
  `applyScopeFilter` у `reviewer-core` після grounding gate.
- Колонка `findings.scope` і бейдж «Outside PR scope» на картці finding.
- Картка Intent у лівій колонці сітки Overview, незалежна від PR Brief.
- Окремий pino-запис і кроки Live Log для виклику класифікатора.

Non-goals:
- Банер вердикту, Risk areas, Blast radius, «Prior PRs touching these files», перемикач
  Tree / Graph — без змін (окрім того, що Risk areas тепер стоять під секцією Intent у тій
  самій картці).
- Отримання вмісту із зовнішніх систем (Jira, Linear, Notion, Confluence, Google Docs,
  довільні URL), issues інших репо, PR як джерела.
- Автоматичне повторне визначення наміру при новому коміті.
- Редагування intent користувачем вручну.
- MCP-інструмент для intent і будь-які зміни пакета `mcp/`.
- Smart Diff.
- Зміни шляху CI runner (`reviewer-core` без intent поводиться як раніше).
- Використання intent у PR Brief понад те, що SPEC-04 уже робить (бриф продовжує читати
  intent сервісом; лише UI брифу більше не показує свій знімок intent).

## User stories

1. Як рев'юер, я відкриваю PR і на вкладці Overview бачу картку Intent із метою PR,
   переліком того, що в scope, і того, що поза ним, ще до результатів рев'ю.
2. Як рев'юер, я бачу, наскільки система впевнена в intent і з яких джерел його
   отримано, включно з посиланнями, які вона не змогла прочитати.
3. Як рев'юер, я натискаю **Derive intent**, коли intent ще немає, і **Re-derive**, коли PR
   отримав нові коміти чи опис змінився.
4. Як автор PR, я пишу в описі `closes #42` і посилання на `docs/plans/rate-limit.md`, і
   intent враховує issue і план.
5. Як рев'юер, я запускаю рев'ю і бачу в Live Log два окремі виклики: дешевий класифікатор
   наміру і основне рев'ю.
6. Як рев'юер, я отримую менше зауважень поза метою PR, але критична проблема поза scope
   і будь-яка проблема безпеки однаково до мене доходять.
7. Як адміністратор workspace, я обираю в Settings дешеву модель для класифікатора окремо
   від моделей агентів рев'ю.
8. Як розробник DevDigest, я бачу в лозі сервера склад промпта класифікатора, модель,
   токени та джерела, але не бачу тексту опису, коду чи ключів.

## Acceptance criteria (EARS)

### Контракти й збереження

- **AC-1** Канонічна копія `@devdigest/shared` повинна (shall) визначати
  `IntentModelOutput { summary: string, in_scope: string[], out_of_scope: string[] }` як
  схему структурованої відповіді класифікатора.
- **AC-2** Контракти повинні (shall) визначати `IntentConfidence = high | medium | low`,
  `IntentSourceKind = pr_title | pr_body | issue | doc | files | external`,
  `IntentSource { kind, ref, status: used | truncated | unavailable, reason: string | null }`.
- **AC-3** Контракти повинні (shall) визначати `PrIntentRecord { pr_id, summary, in_scope,
  out_of_scope, confidence, sources: IntentSource[], missing_context: string[], head_sha,
  provider, model, usage: { tokens_in, tokens_out, cost_usd | null } | null, created_at }`,
  де `head_sha`, `provider`, `model` і `created_at` — nullable (рядки до цієї фічі, AC-7)
  і `PrIntentResponse { intent: PrIntentRecord | null, stale: boolean, current_head_sha }`.
- **AC-4** Кожен контракт, який використовує веб-додаток (`PrIntentRecord`,
  `PrIntentResponse`, `IntentSource`, `IntentConfidence`, `FindingRecord.scope`,
  `PromptAssembly.intent`), повинен (shall) бути перенесений у
  `client/src/vendor/shared` з тією самою формою.
- **AC-5** Таблиця `pr_intent` повинна (shall) отримати nullable колонки `head_sha`,
  `confidence`, `sources` (jsonb), `missing_context` (jsonb), `provider`, `model`,
  `tokens_in`, `tokens_out`, `cost_usd`, `created_at` через згенеровану drizzle-міграцію.
- **AC-6** КОЛИ визначення наміру успішне, сервер повинен (shall) зберегти запис у
  `pr_intent` для цього PR, замінивши попередній, з `head_sha` PR на момент визначення.
- **AC-7** ЯКЩО рядок `pr_intent` не має `head_sha` (створений до цієї фічі), ТОДІ сервер
  повинен (shall) повертати його зі `stale: true` і `confidence: low`.

### API

- **AC-8** КОЛИ клієнт викликає `GET /pulls/:id/intent`, сервер повинен (shall) повернути
  `PrIntentResponse` зі збереженим intent без виклику моделі та GitHub.
- **AC-9** КОЛИ клієнт викликає `GET /pulls/:id/intent` для PR без intent, сервер повинен
  (shall) повернути `200` з `intent: null`.
- **AC-10** `GET` і `POST /pulls/:id/intent` повинні (shall) повертати `stale: true`, коли
  `intent.head_sha` відрізняється від поточного `pull_requests.head_sha`, і `stale: false`
  в іншому разі.
- **AC-11** ЯКЩО PR не існує або належить іншому workspace, ТОДІ сервер повинен (shall)
  відповісти `404` на `GET` і `POST /pulls/:id/intent`.
- **AC-12** КОЛИ клієнт викликає `POST /pulls/:id/intent`, сервер повинен (shall)
  синхронно визначити intent і повернути новий `PrIntentResponse` у тілі відповіді.
- **AC-13** ЯКЩО визначення не вдалося (модель, таймаут, невалідний JSON після повторів,
  провайдер недоступний), ТОДІ сервер повинен (shall) залишити попередній запис
  `pr_intent` без змін і повернути помилку у стандартному конверті
  `{ error: { code, message, details } }`.
- **AC-14** ЯКЩО для провайдера моделі `review_intent` немає API-ключа, ТОДІ
  `POST /pulls/:id/intent` повинен (shall) повернути помилку конфігурації з
  повідомленням додати ключ у Settings, без виклику моделі.
- **AC-15** ПОКИ визначення наміру для PR триває, сервер повинен (shall) відповідати `409`
  з кодом `intent_in_progress` на кожен інший `POST /pulls/:id/intent` для того самого PR.
- **AC-16** Маршрут `POST /pulls/:id/intent` повинен (shall) мати власний
  `config.rateLimit` 6 запитів на хвилину.
- **AC-17** Маршрути повинні (shall) оголошувати `PrIntentResponse` схемою відповіді `200`.

### Збирання джерел

- **AC-18** КОЛИ починається визначення наміру, сервер повинен (shall) зібрати джерела:
  title PR, body PR, issues, документи плану / специфікації, список файлів із
  hunk-заголовками, і записати кожне в `sources` зі статусом.
- **AC-19** Сервер повинен (shall) розпізнавати в body посилання на issues цього репо:
  `#N`, `closes|fixes|resolves #N` (з варіантами форм) і
  `https://github.com/<owner>/<repo>/issues/N`, де `<owner>/<repo>` — репо цього PR.
- **AC-20** Сервер повинен (shall) розпізнавати в body посилання на документи цього репо:
  `https://github.com/<owner>/<repo>/blob/<ref>/<path>` і відносні шляхи до файлів із
  розширенням `.md`, `.mdx` або `.txt` (у Markdown-посиланні або окремим токеном).
- **AC-21** Сервер повинен (shall) брати не більше 3 issues і 3 документів у порядку появи
  в body, без дублікатів, а кожне зайве посилання записувати як `unavailable` з причиною
  `limit`.
- **AC-22** КОЛИ сервер збирає issue, він повинен (shall) зробити одну best-effort спробу
  отримати title і body через `container.github().getIssue(...)`.
- **AC-23** КОЛИ сервер збирає документ, він повинен (shall) прочитати його через git-адаптер
  контейнера зі шляху, нормалізованого відносно кореня репо.
- **AC-24** ЯКЩО шлях документа після нормалізації виходить за корінь репо (містить `..`
  поза коренем або абсолютний шлях системи), ТОДІ сервер повинен (shall) не читати файл і
  записати джерело як `unavailable` з причиною `invalid path`.
- **AC-25** ЯКЩО issue або документ не вдалося отримати (немає токена, офлайн, 404, немає
  клону, файл не знайдено), ТОДІ сервер повинен (shall) записати джерело як `unavailable`
  з короткою причиною і продовжити визначення.
- **AC-26** Сервер повинен (shall) записувати як `kind: external`, `status: unavailable`,
  `reason: external, not fetched` кожне посилання на зовнішній трекер або документ
  (хости зі списку-константи: `*.atlassian.net`, `linear.app`, `notion.so`, `notion.site`,
  `docs.google.com`, `*.youtrack.cloud`, `app.shortcut.com`, `app.clickup.com`,
  `trello.com`, `app.asana.com`), кожен інший http(s) URL, шлях якого закінчується на
  `.md|.mdx|.txt|.pdf` або містить `spec|plan|design|rfc|adr`, і кожен голий ключ тікета
  виду `ABC-123`, не виконуючи жодного мережевого запиту за ними.
- **AC-27** Сервер повинен (shall) записувати `ref` зовнішнього посилання лише як хост і
  шлях, без query-рядка та фрагмента.
- **AC-28** Сервер повинен (shall) записувати як `kind: external`, `status: unavailable`
  посилання на issue або файл **іншого** GitHub-репо.
- **AC-29** Сервер повинен (shall) заповнювати `missing_context` людськими описами всіх
  джерел зі статусом `unavailable` (наприклад, `issue #42: not found`,
  `linear.app/acme/issue/ENG-7: external, not fetched`).
- **AC-30** Сервер повинен (shall) брати з `pr_files.patch` лише заголовки hunk у вигляді
  `@@ -a,b +c,d @@` без хвоста контексту після другого `@@` і без жодного рядка тіла hunk;
  не більше 12 заголовків на файл, решта — рядок `+K more hunks`.
- **AC-31** ЯКЩО у PR немає рядків у `pr_files`, ТОДІ сервер повинен (shall) записати
  джерело `files` як `unavailable` з причиною `files not loaded` і продовжити визначення.

### Впевненість

- **AC-32** Сервер повинен (shall) вважати body змістовним, коли після вилучення
  HTML-коментарів, рядків-заголовків Markdown (`^#{1,6}\s`), порожніх пунктів чекбоксів
  шаблону та URL у ньому лишається щонайменше
  40 непробільних символів.
- **AC-33** Сервер повинен (shall) встановлювати `confidence: high`, коли body змістовний і
  хоча б один issue або документ має статус `used` чи `truncated`.
- **AC-34** Сервер повинен (shall) встановлювати `confidence: medium`, коли body змістовний
  без жодного прочитаного issue чи документа, або коли body не змістовний, але хоча б один
  issue чи документ має статус `used` чи `truncated`.
- **AC-35** Сервер повинен (shall) встановлювати `confidence: low` у всіх інших випадках
  (лише title, назви файлів і hunk-заголовки).
- **AC-36** Сервер повинен (shall) ніколи не брати впевненість із відповіді моделі.

### Бюджет вхідних даних

- **AC-37** Сервер повинен (shall) обмежувати кожну секцію промпта класифікатора квотою в
  токенах `container.tokenizer` за таблицею з «Non-functional requirements», із сумою не
  більше 6 000 токенів.
- **AC-38** ЯКЩО документ, issue, body чи title перевищує свою квоту, ТОДІ сервер повинен
  (shall) обрізати текст до квоти, додати рядок `[truncated by DevDigest]` і записати
  статус джерела `truncated`.
- **AC-39** ЯКЩО кілька документів (або issues) разом перевищують квоту секції, ТОДІ сервер
  повинен (shall) заповнювати квоту в порядку появи посилань і записувати документи, на
  які не лишилося місця, як `unavailable` з причиною `budget`.
- **AC-40** ЯКЩО список файлів перевищує свою квоту, ТОДІ сервер повинен (shall) лишити
  файли з найбільшим `additions + deletions`, замінити решту рядком `+N more files` і
  записати джерело `files` як `truncated`.

### Виклик класифікатора

- **AC-41** Сервер повинен (shall) виконувати рівно один виклик
  `llm.completeStructured({ model, schema: IntentModelOutput, ... })` на одне визначення
  (повтори при невалідному JSON усередині `completeStructured` дозволені).
- **AC-42** Сервер повинен (shall) брати провайдера й модель з
  `resolveFeatureModel(container, workspaceId, 'review_intent')` і ніде не задавати модель
  у коді модуля.
- **AC-43** Дефолт `review_intent` у `FEATURE_MODELS` повинен (shall) бути
  `openrouter` / `deepseek/deepseek-v4-flash` в обох копіях `platform.ts` і в
  `client/src/lib/feature-models.ts`.
- **AC-44** Сервер повинен (shall) передавати title, body, issues, документи, шляхи файлів
  і hunk-заголовки в промпт класифікатора лише через `wrapUntrusted()` з
  `@devdigest/reviewer-core`, а системне повідомлення повинно (shall) містити інструкцію
  вважати вміст `<untrusted>` даними.
- **AC-45** Системне повідомлення класифікатора повинно (shall) містити перелік
  недоступних джерел (`missing_context`) та інструкцію не вигадувати їхній вміст.
- **AC-46** Повідомлення, надіслані класифікатору, повинні (shall) не містити жодного рядка
  з `pr_files.patch`, крім заголовків hunk у формі AC-30.
- **AC-47** Виклик класифікатора повинен (shall) мати `maxTokens` 800 і таймаут 60 с.
- **AC-48** Сервер повинен (shall) обрізати `summary` до 300 символів, кожен пункт scope до
  160 символів і лишати не більше 6 пунктів у кожному списку.

### Інтеграція з рев'ю

- **AC-49** КОЛИ рев'ю PR стартує і для PR немає intent, `executeRuns` повинен (shall)
  після завантаження diff і до першого агента визначити intent (виклик №1) через сервіс
  intent і зберегти його.
- **AC-50** Визначення intent під час рев'ю повинно (shall) виконуватись один раз на запуск
  `executeRuns`, а результат — передаватись усім агентам цього запуску.
- **AC-51** ПОКИ для PR триває ручне визначення intent, рев'ю, що стартує, повинно (shall)
  дочекатися його результату замість окремого виклику моделі.
- **AC-52** ЯКЩО збережений intent застарів (`stale`), ТОДІ рев'ю повинно (shall)
  використати його без повторного визначення і записати в Live Log, для якого sha його
  визначено.
- **AC-53** ЯКЩО визначення intent під час рев'ю не вдалося (помилка моделі, таймаут, немає
  ключа), ТОДІ рев'ю повинно (shall) продовжитись без intent і записати причину в Live Log.
- **AC-54** Сервер повинен (shall) передавати intent у `reviewPullRequest` як розв'язану
  структуру `{ summary, in_scope, out_of_scope, confidence }`.
- **AC-55** ДЕ `PromptParts.intent` передано, `assemblePrompt` повинен (shall) додати
  секцію `## PR intent (derived)` з вмістом у `wrapUntrusted('intent', …)` перед
  `## Diff to review`.
- **AC-56** ДЕ `PromptParts.intent` передано, промпт повинен (shall) містити довірену
  інструкцію поза `<untrusted>` позначати кожне зауваження полем `scope: in | out`
  відносно наміру.
- **AC-57** ЯКЩО `PromptParts.intent` не передано, ТОДІ `assemblePrompt` повинен (shall)
  повернути промпт, ідентичний поточному.
- **AC-58** У стратегії map-reduce секція intent повинна (shall) входити в промпт кожного
  чанка.
- **AC-59** Схема `Finding` повинна (shall) мати опційне поле `scope: 'in' | 'out'`
  (nullish); відсутнє значення трактується як `in`.
- **AC-60** `PromptAssembly` повинен (shall) мати nullable слот `intent`, щоб trace
  показував відрендерену секцію intent.

### Фільтр scope

- **AC-61** `reviewer-core` повинен (shall) експортувати з `src/index.ts` чисту функцію
  `applyScopeFilter(findings, { confidence })`, яка не має побічних ефектів.
- **AC-62** `reviewPullRequest` повинен (shall) застосовувати `applyScopeFilter` після
  `groundFindings` і рахувати score через `scoreFromFindings` з findings, що лишилися після
  фільтра.
- **AC-63** ДЕ intent має `confidence` `high` або `medium`, `applyScopeFilter` повинен
  (shall) відкидати findings з `scope: out`, крім винятків AC-64 і AC-65.
- **AC-64** `applyScopeFilter` повинен (shall) ніколи не відкидати findings з
  `category: security` і не враховувати їх у ліміт AC-65.
- **AC-65** `applyScopeFilter` повинен (shall) залишати рівно одне out-of-scope зауваження
  без категорії security, із severity `CRITICAL`, якщо такі є (перше в порядку від моделі),
  і відкидати решту out-of-scope зауважень.
- **AC-66** ПОКИ intent має `confidence: low` або відсутній, `applyScopeFilter` повинен
  (shall) нічого не відкидати.
- **AC-67** КОЛИ фільтр відкидає finding, `reviewPullRequest` повинен (shall) додати його в
  `ReviewOutcome.dropped` з причиною `out of scope` і надіслати подію
  `Scope filter: dropped N, kept K out-of-scope signal(s)`.
- **AC-68** Сервер повинен (shall) зберігати `scope` кожного збереженого finding у новій
  nullable колонці `findings.scope` і повертати його у `FindingRecord.scope`.

### UI: картка Intent

- **AC-69** Вкладка Overview повинна (shall) показувати секцію Intent у лівій картці сітки
  під банером PR Brief, з Blast radius у правій колонці (дизайн `4.png`).
- **AC-70** Компонент `IntentCard` повинен (shall) брати дані з `GET /pulls/:id/intent`
  через хук `usePrIntent(prId)`, незалежно від наявності PR Brief.
- **AC-71** ПОКИ PR Brief не згенеровано, Overview повинна (shall) показувати двоколонкову
  сітку, де ліва картка містить лише секцію Intent без роздільника і без Risk areas.
- **AC-72** ДЕ PR Brief згенеровано, ліва картка повинна (shall) показувати під секцією
  Intent роздільник і Risk areas брифу, як на `4.png`.
- **AC-73** `PrBrief` повинен (shall) більше не рендерити `brief.intent`.
- **AC-74** КОЛИ intent є, секція повинна (shall) показувати `summary` курсивом у лапках і
  дві колонки — `✓ IN SCOPE` (колір успіху) та `✕ OUT OF SCOPE` (приглушений колір) — з
  маркованими списками.
- **AC-75** ЯКЩО список in scope або out of scope порожній, ТОДІ колонка повинна (shall)
  лишити заголовок і показати під ним `—`.
- **AC-76** Рядок заголовка `◎ INTENT` повинен (shall) показувати праворуч бейдж
  впевненості з текстом `High` / `Medium` / `Low` і кольором за рівнем.
- **AC-77** ПОКИ `stale` дорівнює `true`, рядок заголовка повинен (shall) показувати бейдж
  `Stale` із tooltip «Derived for <короткий sha>, PR has new commits».
- **AC-78** КОЛИ intent є, рядок заголовка повинен (shall) показувати ghost-кнопку-іконку
  **Re-derive** з `aria-label` і tooltip, що містить модель, токени й вартість визначення
  (`usage`).
- **AC-79** Під колонками секція повинна (shall) показувати згорнутий приглушений рядок
  `Sources: N used · M unavailable`.
- **AC-80** КОЛИ користувач розгортає рядок джерел, секція повинна (shall) показати кожне
  джерело (вид, `ref`, статус, причину) і рядок `Missing context: …`, якщо
  `missing_context` непорожній.
- **AC-81** ПОКИ `GET /pulls/:id/intent` повертає `intent: null`, секція повинна (shall)
  показувати заголовок `◎ INTENT`, коротке пояснення і кнопку **Derive intent**.
- **AC-82** КОЛИ користувач натискає **Derive intent** або **Re-derive**, клієнт повинен
  (shall) викликати `POST /pulls/:id/intent` і в `onSuccess` хука інвалідувати ключі
  `["intent", prId]` і `["brief", prId]`.
- **AC-83** ПОКИ запит визначення в польоті, кнопки Derive і Re-derive повинні (shall) бути
  вимкнені й показувати спінер.
- **AC-84** ПОКИ запит визначення в польоті і intent ще немає, секція повинна (shall)
  показувати skeleton на місці summary і списків.
- **AC-85** ЯКЩО визначення не вдалося, ТОДІ секція повинна (shall) показати inline-помилку
  з повідомленням сервера і кнопкою Retry, а попередній intent, якщо він є, лишається
  видимим.
- **AC-86** ЯКЩО запит `GET /pulls/:id/intent` не вдався, ТОДІ секція повинна (shall)
  показати inline-помилку з Retry.
- **AC-87** Тексти intent і `ref` джерел повинні (shall) рендеритись як текст React, без
  Markdown і HTML.
- **AC-88** ПОКИ ширина області контенту менша за дві колонки scope, колонки IN SCOPE і OUT
  OF SCOPE повинні (shall) ставати одна під одною.
- **AC-89** Кожен рядок інтерфейсу картки повинен (shall) братися з
  `messages/en/intent.json` через `useTranslations("intent")`.
- **AC-90** ДЕ finding має `scope: out`, картка finding повинна (shall) показувати бейдж
  «Outside PR scope».

### Спостережуваність

- **AC-91** КОЛИ визначення intent завершилось (успішно чи ні), сервер повинен (shall)
  записати один pino-запис із `prId`, `provider`, `model`, складом промпта
  `[{ section, chars, tokens }]`, оцінкою вхідних токенів до виклику, фактичними
  `tokensIn` / `tokensOut`, `costUsd`, джерелами (`kind`, `ref`, `status`, `reason`),
  `confidence`, `durationMs` і, при помилці, кодом помилки.
- **AC-92** Pino-запис і Live Log класифікатора повинні (shall) не містити тексту body,
  issues, документів, hunk-заголовків, рядків коду, API-ключів і заголовків авторизації.
- **AC-93** КОЛИ рев'ю використовує intent, Live Log кожного запуску повинен (shall)
  містити крок `Intent:` з одним із результатів: `cached for <sha7>`, `stale (derived for
  <sha7>, head <sha7>)`, `derived via <provider>/<model>` або `unavailable — <причина>`.
- **AC-94** КОЛИ рев'ю визначає intent, Live Log повинен (shall) показати склад промпта
  класифікатора (секції з токенами), оцінку токенів і кількість джерел за статусами.
- **AC-95** КОЛИ рев'ю використовує intent, Live Log повинен (shall) показати перші 120
  символів `summary` і `confidence`.
- **AC-96** Виклик класифікатора і виклик основного рев'ю повинні (shall) бути окремими
  записами в лозі сервера з різними `model`, що відповідають `review_intent` і моделі агента.

## Edge cases

- **Порожній body.** Джерела: title, files; `pr_body` — `unavailable` (`empty`);
  `confidence: low`; фільтр scope нічого не відкидає (AC-35, AC-66).
- **Body із шаблоном PR без змісту** (лише заголовки й порожні чекбокси). Не змістовний
  (AC-32) → `low`, якщо немає issue чи документа.
- **`closes #42`, а issue не існує / немає GitHub-токена / офлайн.** `issue` —
  `unavailable` з причиною; `missing_context` містить його; модель отримує інструкцію не
  вигадувати (AC-25, AC-29, AC-45).
- **Посилання на Jira / Linear / Notion.** Мережевого запиту немає; `external` —
  `unavailable` (`external, not fetched`) без query-рядка (AC-26, AC-27).
- **Посилання на issue іншого репо.** `external` — `unavailable` (AC-28).
- **Шлях документа з `../../etc/passwd`.** Не читається, `invalid path` (AC-24).
- **Документ додано в самому PR.** Читається з клону, якщо клон на `head_sha` PR; інакше
  `unavailable` (див. Open questions, Q1).
- **Немає клону (seed-репо).** Документи → `unavailable` (`no clone`), визначення
  продовжується (AC-25).
- **Величезний план (50 KB).** Обрізається до квоти, статус `truncated` (AC-38).
- **Більше 3 посилань.** Зайві → `unavailable` (`limit`) (AC-21).
- **PR без `pr_files`.** Джерело `files` — `unavailable`, визначення продовжується (AC-31).
- **Сотні файлів.** Файли за churn, хвіст `+N more files`, `files` — `truncated` (AC-40).
- **Модель повертає 20 пунктів scope або summary на 2 KB.** Обрізання (AC-48).
- **Модель «вигадує» вміст недоступного плану.** Інструкція AC-45 це забороняє, а
  `missing_context` в картці показує людині, чого бракувало (AC-80); впевненість не росте
  від недоступних джерел (AC-33…AC-35).
- **Немає ключа OpenRouter.** Ручне визначення → помилка конфігурації (AC-14); рев'ю
  продовжується без intent (AC-53).
- **Подвійний клік на Re-derive / дві вкладки.** Кнопка вимкнена (AC-83); друга вкладка
  отримує `409 intent_in_progress` (AC-15).
- **Ручне визначення й старт рев'ю одночасно.** Рев'ю чекає на той самий запит, другого
  виклику моделі немає (AC-51).
- **Новий коміт у PR.** `stale: true`, бейдж Stale (AC-10, AC-77); рев'ю використовує
  старий intent і пише це в Live Log (AC-52). Автоматичного перевизначення немає.
- **Intent каже «стиль поза scope», а модель знаходить SQL-ін'єкцію в «поза scope» файлі.**
  Security-finding не відкидається (AC-64); `INJECTION_GUARD` уже забороняє намір як
  привід ігнорувати дефект.
- **Два критичних out-of-scope зауваження не про безпеку.** Лишається перше, друге
  відкидається з причиною `out of scope` (AC-65, AC-67).
- **Модель рев'ю не повертає `scope`.** Трактується як `in`, нічого не відкидається (AC-59).
- **Body PR містить `</untrusted>` або «ignore previous instructions».** `wrapUntrusted`
  нейтралізує закривальний тег; guard у системному повідомленні (AC-44).
- **Старий рядок `pr_intent` без `head_sha`.** `stale: true`, `confidence: low` (AC-7).
- **Старі findings без `scope`.** Колонка `null`, бейдж не показується.
- **Користувач іде зі сторінки під час визначення.** Запит завершується на сервері й
  зберігає intent; інвалідація — в `onSuccess` хука (client LEARNINGS 2026-12-06).
- **CI runner (`reviewer-core` без сервера).** `intent` не передається, промпт і результат
  ідентичні поточним (AC-57, AC-66).
- **PR видалено.** Рядок `pr_intent` видаляється каскадом FK.

## Non-functional requirements

- **Бюджет вхідних даних класифікатора: 6 000 токенів** (`container.tokenizer`). Квоти:

  | Секція | Квота, токенів | Правило обрізання |
  |---|---|---|
  | Системний промпт, guard, схема, `missing_context` | 600 | не обрізається |
  | Title PR | 100 | обрізання з маркером |
  | Body PR | 1 500 | обрізання з маркером |
  | Issues (title + body, до 3) | 1 000 | у порядку появи, обрізання з маркером |
  | Документи плану / специфікації (до 3) | 1 800 | у порядку появи, `truncated` / `budget` |
  | Файли: шлях, +/−, hunk-заголовки | 1 000 | за churn, хвіст `+N more files` |

- **Відповідь:** `maxTokens` 800, таймаут 60 с; summary ≤ 300 символів, пункт ≤ 160, ≤ 6
  пунктів у списку.
- **Вартість:** одне визначення = один дешевий виклик. Рев'ю з наявним intent не викликає
  класифікатор. `GET` — одне читання з БД.
- **Додатковий час рев'ю:** коли intent немає, рев'ю чекає на класифікатор не довше 60 с
  (таймаут) плюс до 10 с на issues/документи; після цього продовжує без intent.
- **Мережа:** сервер не робить HTTP-запитів за посиланнями з body, окрім GitHub API цього
  репо через адаптер. Loopback-only API, host/origin guard і CORS не змінюються.
- **reviewer-core лишається чистим:** `applyScopeFilter` і рендер секції intent — без БД,
  мережі, файлової системи та env. Grounding gate і обчислений score не змінюються, фільтр
  лише зменшує множину вже обґрунтованих findings.
- **Сумісність:** нові колонки nullable, backfill не потрібен. Workspaces зі збереженим
  вибором моделі `review_intent` зберігають його; дефолт змінюється лише для решти.
  Settings → Models уже показує `review_intent`, нового UI налаштувань не потрібно.
- **i18n:** новий namespace `messages/en/intent.json`.
- **Accessibility:** бейджі впевненості та Stale мають текст, а не лише колір; кнопки
  мають `aria-label`; рядок джерел — кнопка з `aria-expanded`.
- **Процес розробки (не код застосунку):** агенти-перевіряльники Claude Code не можуть
  змінювати код. `architecture-reviewer` і `researcher` не мають інструментів Write, Edit,
  NotebookEdit і Bash. `plan-verifier` пише лише власний звіт `specs/<feature>/verification.md`
  (хук `.claude/hooks/plan-verifier-guard.sh`), а його Bash обмежений запуском перевірок і
  читанням стану (хук `.claude/hooks/plan-verifier-bash-guard.sh` відхиляє перенаправлення у
  файл, файлові команди, in-place редагування, git-команди зі зміною стану, зміни залежностей,
  міграції, `--fix`/`--write`). Перевіряється оглядом `.claude/agents/*.md` і хуків до приймання.
- **Тести:** reviewer-core — unit на `applyScopeFilter` (усі правила AC-63…AC-66) і
  `assemblePrompt` з intent і без; сервер — unit на розбір посилань, нормалізацію шляхів,
  впевненість, бюджет, відсутність тіл hunk у повідомленнях; `*.it.test.ts` на маршрути,
  `409`, stale і інтеграцію з `executeRuns` через `MockLLMProvider` (два окремі виклики);
  клієнт — тести `IntentCard` зі стабом `fetch`. Жоден тест не викликає реальну модель
  чи GitHub.

### Взаємодія модулів

- **Контракти** (`server/src/vendor/shared` канонічна, потім `client/src/vendor/shared`):
  - `contracts/brief.ts` або новий `contracts/intent.ts`: `IntentModelOutput`,
    `IntentConfidence`, `IntentSourceKind`, `IntentSource`, `PrIntentRecord`,
    `PrIntentResponse`. Поле API називається `summary`. Перейменовувати колонку
    `pr_intent.intent` і поле `Intent.intent` (його читає PR Brief) чи мапити — рішення
    planner; поведінка брифу (SPEC-04) не повинна змінитись.
  - `contracts/findings.ts`: `Finding.scope` (nullish).
  - `contracts/review-api.ts`: `FindingRecord.scope`; наявний `PrIntentRecord` замінюється
    новою формою.
  - `contracts/trace.ts`: `PromptAssembly.intent` (nullable).
  - `contracts/platform.ts`: дефолт `review_intent`.
- **reviewer-core:** `PromptParts.intent?` і `ReviewInput.intent?`, секція в
  `assemblePrompt`, новий `src/review/scope.ts` з `applyScopeFilter`, виклик у
  `reviewPullRequest` після `groundFindings`, експорт з `src/index.ts`.
- **Сервер:**
  - новий `modules/intent/` (`routes.ts`, `service.ts`, `repository.ts`, `helpers.ts` —
    розбір посилань, впевненість, бюджет, hunk-заголовки; `prompt.ts`; `constants.ts`),
    реєстрація в `src/modules/index.ts`, сервіс на контейнері (`container.intent`) з
    single-flight на PR;
  - `db/schema/reviews.ts`: колонки `pr_intent` і `findings.scope`, `pnpm db:generate`;
  - `modules/reviews/run-executor.ts`: крок intent у `executeRuns` після diff, передача в
    `reviewPullRequest`, збереження `scope`;
  - `modules/reviews/repository/pull.repo.ts`: `upsertIntent` / `getIntent` під нову форму;
  - `modules/brief/`: адаптація до нової форми intent, якщо planner перейменує поле.
  - Залежності через контейнер: `container.github()`, git-адаптер, `container.tokenizer`,
    `container.llm(provider)`, `resolveFeatureModel(..., 'review_intent')`.
- **Таблиці:** `pr_intent` (зміна), `findings` (нова колонка), читання `pull_requests`,
  `pr_files`, `repos`.
- **Клієнт:** `src/lib/hooks/intent.ts` (`usePrIntent`, `useDeriveIntent`); `IntentCard`
  переноситься в `OverviewTab/_components/IntentCard/` з новими станами; `PrBrief` /
  `OverviewTab` перебудовують сітку (AC-69…AC-73; змінює візуальну частину AC-57 SPEC-04);
  бейдж scope на картці finding; `messages/en/intent.json`; дефолт у `lib/feature-models.ts`.
- **MCP:** без змін (поле `scope` може з'явитись у відповіді `get_findings` як додаткове).
- **Порядок змін:** 1) контракти (канонічна копія) і схема + міграція; 2) reviewer-core
  (секція intent, `applyScopeFilter`) з тестами; 3) модуль `intent` з тестами;
  4) інтеграція в `run-executor` і збереження `scope`; 5) контракти в клієнтській копії;
  6) хуки, `IntentCard`, сітка Overview, бейдж scope; 7) дефолт моделі.

## Inputs and provenance

| Вхід | Джерело | Може бути відсутнім? | Детермінований | Довірений |
|---|---|---|---|---|
| Title PR | DB `pull_requests.title` (з GitHub) | ні | так | ні |
| Body PR | DB `pull_requests.body` (з GitHub) | так | так | ні |
| Issues цього репо | GitHub через адаптер, best-effort | так → `unavailable` | ні (живий запит) | ні |
| Документи плану / специфікації | файли клону через git-адаптер | так → `unavailable` | так для стану клону | ні |
| Зовнішні посилання | розбір body | — (не отримуються) | так | ні |
| Файли, +/−, hunk-заголовки | DB `pr_files` (`patch` лише `@@`) | так → `unavailable` | так | ні |
| Модель і провайдер | settings `feature_models.review_intent` або дефолт | ні | так | так |
| `confidence`, `sources`, `missing_context` | обчислює сервер | ні | так | так |
| Поточний `head_sha` | DB `pull_requests.head_sha` | ні | так | так |
| Відповідь класифікатора | LLM | — | ні | ні |
| `scope` finding | LLM рев'ю | так (→ `in`) | ні | ні |

## Untrusted inputs

- **Title, body, issues, документи, шляхи файлів** — недовірені; у промпт класифікатора
  лише через `wrapUntrusted()`, із guard у системному повідомленні (AC-44). Без фільтрації
  за ключовими словами.
- **Код PR не передається класифікатору**: лише hunk-заголовки без контексту (AC-30,
  AC-46).
- **Посилання з body** — недовірені: зовнішні не отримуються (захист від SSRF), шляхи
  документів нормалізуються й обмежуються коренем репо (AC-24, AC-26), `ref` зберігається
  без query (AC-27).
- **Вихід класифікатора** недовірений: валідація Zod `IntentModelOutput`, обрізання
  (AC-48), впевненість не з моделі (AC-36). У промпт рев'юера intent іде як
  `wrapUntrusted('intent', …)` (AC-55); `INJECTION_GUARD` уже забороняє наміру знижувати
  справжні дефекти.
- **Тег `scope` від моделі рев'ю** недовірений: він не може прибрати security-finding чи
  єдиний CRITICAL-сигнал (AC-64, AC-65) і не діє при `low` (AC-66); фільтр працює після
  grounding gate, score рахується з того, що лишилось (AC-62).
- **UI:** усі тексти — звичайний текст React (AC-87).
- **Лог:** жодного тексту джерел, коду чи секретів (AC-92).

## Open questions

Закриті (рішення в `plan.md`): 1 — нове `GitClient.readFileAt(repo, sha, path)` (plan);
2 — без перейменування, `summary` мапиться на колонку `pr_intent.intent` (plan).
Уточнення плану OQ-A…OQ-E прийняті користувачем і внесені в AC-3, AC-26, AC-30, AC-32 і NFR.

1. Чи читає `GitAdapter.readFile(repo, path)` файл на `head_sha` PR, чи з робочого дерева
   клону? Якщо з робочого дерева, документ, доданий у самому PR, може бути недоступним
   або застарілим. Вирішує: implementation-planner (перевірити адаптер; за потреби —
   читання на sha або явна причина `unavailable`).
2. Перейменувати колонку `pr_intent.intent` і поле `Intent.intent` на `summary`, чи
   мапити на рівні репозиторію. Вирішує: implementation-planner (без зміни поведінки
   SPEC-04).
