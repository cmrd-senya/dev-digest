# Spec: LLM call deadlines — виклики моделі не висять вічно
Spec ID: SPEC-05
Status: draft
Supersedes: —
Designs: — (UI не змінюється; помилка показується наявним полем `error` запуску в таймлайні та Live Log)

## Проблема й користувач

Користувач DevDigest запускає рев'ю PR кількома агентами і чекає на результат у Live Log.
Зараз виклик моделі може висіти без кінця, і запуск (`agent_runs`) назавжди лишається у
статусі `running`.

Підтверджено 2026-12-15 на робочому застосунку: PR #4937 і #5035 репо
`portrait-pics/portrait-pics` мали по 4 `agent_runs`, що висіли в `running` від 15 до 75
хвилин (провайдер `openrouter`, модель `deepseek/deepseek-v4-flash`). Останній рядок
логу General Reviewer — `Reviewing all files in one pass`, тобто виклик моделі. Diff,
repo map, skills і Project Context завершились за одну секунду. Решта 3 агенти показали
лише «Diff ready», бо `ReviewRunExecutor.executeRuns` запускає агентів **послідовно**, і
один завислий виклик блокує всю партію.

Причини:
- `reviewer-core/src/llm/openrouter.ts` створює `new OpenAI({ timeout, maxRetries: 2 })`.
  У `openai` SDK 4.104.0 `fetchWithTimeout` знімає таймер, щойно `fetch` повернув
  відповідь, тобто **на заголовках**. OpenRouter одразу шле `200` і тримає з'єднання
  відкритим, поки генерує, тож читання тіла **не має дедлайну**.
- `OpenRouterProvider.completeStructured` ігнорує `req.timeoutMs` (таймаут береться лише
  з конструктора). `complete` — заглушка, що кидає помилку, мережі не торкається.
- `OpenAIProvider` і `AnthropicProvider` у `server/src/adapters/llm/` обгортають виклик у
  `withTimeout` (`server/src/platform/resilience.ts`). Він перегонить увесь проміс разом
  із читанням тіла, тож вічно не висить, але **не перериває HTTP-запит**: сокет лишається
  відкритим, а провайдер продовжує генерувати й рахувати токени. Крім того, поверх SDK
  (`maxRetries` за замовчуванням 2) стоїть ще `withRetry` (3 повтори) — два шари повторів.
- Виклик рев'ю (`reviewPullRequest`) не задає `max_tokens`, тож вироджена генерація
  нічим не обмежена.
- Run executor має бюджет часу лише на кроки збагачення (`ENRICHMENT_TIMEOUT_MS`), а на
  модельний крок агента — ні. Cancel (`POST /runs/:id/cancel`) перевіряється лише між
  кроками і завислий виклик не зупиняє. Більше того, `cancelRun` викликає
  `runBus.complete`, що очищує позначку скасування, а `completeAgentRun` не перевіряє
  поточний статус, тож пізній результат перезаписує `cancelled`.
- PR Brief (SPEC-04, AC-7 / AC-34) передає `timeoutMs: BRIEF_TIMEOUT_MS` (60 с) і
  `maxTokens`, але з OpenRouter таймаут мовчки ігнорується. Гарантія 60 с трималась лише
  в тестах завдяки `MockLLMProvider`.
- Єдине відновлення сьогодні — перезапуск API, після якого `reapStaleRunningRuns` позначає
  запуски `failed`.

## Goals / Non-goals

Goals:
- Справжній дедлайн кожної HTTP-спроби, що покриває і очікування заголовків, і читання
  тіла, у всіх LLM-провайдерах (`OpenRouterProvider` у `reviewer-core`, `OpenAIProvider`
  і `AnthropicProvider` у `server`), реалізований через `AbortSignal`, переданий у SDK як
  опція запиту, щоб HTTP-запит справді переривався.
- Провайдери поважають `req.timeoutMs` і необов'язковий `req.signal` того, хто викликає.
- Чітка семантика: `timeoutMs` — на одну HTTP-спробу; загальну межу задає `signal`
  викликача; кількість спроб обмежена.
- `max_tokens` за замовчуванням для викликів рев'ю, з можливістю перевизначити.
- Дедлайн модельного кроку кожного агента в run executor: після нього запуск `failed` з
  чіткою помилкою, а наступні агенти партії виконуються.
- Cancel перериває виклик моделі, що в польоті, тим самим сигналом.
- PR Brief і Conventions Extractor отримують виправлення без змін логіки; 60 с з SPEC-04
  AC-34 тримаються для справжніх провайдерів.
- Тести без мережі: фейковий `fetch`, що шле заголовки і зависає на тілі.

Non-goals:
- Перехід на streaming-відповіді.
- Паралельний запуск агентів.
- Heartbeat запусків, reaping у кількох інстансах, періодичний reaper без перезапуску.
- Зміна моделей за замовчуванням чи вибір моделі.
- Збереження часткових результатів map-reduce, коли один файл не вклався в дедлайн.
- Налаштування дедлайнів чи `max_tokens` в UI (Agent editor, Settings) або через env.
- Зміни клієнта, MCP і e2e.
- Перенесення `OpenRouterProvider` з `reviewer-core` у сервер.

## User stories

1. Як рев'юер, я запускаю рев'ю, і якщо модель зависла, через обмежений час бачу
   запуск у статусі `failed` з повідомленням `Model call timed out after 180 s`, а не
   нескінченне `running`.
2. Як рев'юер, я запускаю партію з 4 агентів, і завислий перший агент не заважає
   решті трьох завершитися.
3. Як рев'юер, я натискаю Cancel на запуску, що чекає на модель, і запуск одразу
   зупиняється зі статусом `cancelled`, без пізнього перезапису.
4. Як рев'юер, я натискаю Generate brief, і за ~60 с отримую або бриф, або помилку,
   навіть якщо OpenRouter тримає з'єднання відкритим.
5. Як розробник, я бачу в Live Log і в trace запуску, який дедлайн діяв і що саме його
   перевищило.
6. Як власник API-ключа, я не плачу за генерацію, яку DevDigest уже покинув: запит
   до провайдера справді переривається.

## Acceptance criteria (EARS)

### Контракт провайдера

- **AC-1** Канонічна копія `@devdigest/shared` (`server/src/vendor/shared/adapters.ts`)
  повинна (shall) мати необов'язкове поле `signal?: AbortSignal` у `CompletionRequest` і
  `StructuredRequest`, а JSDoc полів `timeoutMs` і `signal` повинен (shall) описувати
  семантику: `timeoutMs` — дедлайн однієї HTTP-спроби, `signal` — загальна межа від
  викликача.

### Дедлайн HTTP-спроби в провайдерах

- **AC-2** Кожен HTTP-запит `OpenRouterProvider.completeStructured`,
  `OpenAIProvider.complete` / `completeStructured` / `embed` і
  `AnthropicProvider.complete` / `completeStructured` повинен (shall) передавати в SDK
  опцію запиту `signal`, що спрацьовує через дедлайн спроби від початку цієї спроби.
- **AC-3** Дедлайн спроби повинен (shall) дорівнювати `req.timeoutMs`, а без нього —
  наявному значенню за замовчуванням провайдера: 90 000 мс для `OpenRouterProvider`,
  60 000 мс для `OpenAIProvider` і `AnthropicProvider`.
- **AC-4** `OpenRouterProvider.completeStructured` повинен (shall) застосовувати
  `req.timeoutMs`, коли його передано, замість таймауту з конструктора.
- **AC-5** ЯКЩО заголовки відповіді прийшли, але тіло не дочитане до дедлайну спроби,
  ТОДІ провайдер повинен (shall) перервати HTTP-запит (сигнал, переданий у `fetch`,
  стає `aborted`).
- **AC-6** ЯКЩО спроба перервана своїм дедлайном, ТОДІ провайдер повинен (shall)
  відхилити виклик помилкою з `name: 'LlmTimeoutError'` і повідомленням
  `Model call timed out after <N> s`, де `<N>` — дедлайн спроби в цілих секундах.
- **AC-7** ЯКЩО спроба перервана своїм дедлайном, ТОДІ провайдер повинен (shall)
  відхилити виклик без наступних HTTP-спроб: ні повтору SDK, ні `withRetry`, ні
  schema-repair.
- **AC-8** Кожен провайдер повинен (shall) мати один шар повторів транспортних помилок
  (429, 5xx, мережеві), так що одна спроба схеми робить не більше 3 HTTP-запитів.
- **AC-9** ДЕ викликач передав `req.signal`, провайдер повинен (shall) об'єднати його з
  дедлайном спроби для кожної HTTP-спроби, включно з повторами SDK і schema-repair.
- **AC-10** КОЛИ `req.signal` стає `aborted` під час виклику, провайдер повинен (shall)
  перервати HTTP-запит і відхилити виклик з `req.signal.reason` (а не з
  `LlmTimeoutError`), без наступних спроб.
- **AC-11** ЯКЩО `req.signal` уже `aborted` на момент виклику, ТОДІ провайдер повинен
  (shall) відхилити виклик з `req.signal.reason`, не надсилаючи HTTP-запиту.
- **AC-12** `listModels` кожного провайдера (включно з прямим `fetch` на `/models` в
  `OpenRouterProvider`) повинен (shall) переривати запит через 15 000 мс і відхиляти
  виклик з `LlmTimeoutError`.
- **AC-13** `OpenRouterProvider`, `OpenAIProvider` і `AnthropicProvider` повинні (shall)
  приймати в конструкторі необов'язкову реалізацію `fetch`, яку передають у SDK і в
  прямий `fetch` на `/models`, щоб тести могли підставити фейкову мережу.

### `max_tokens` для рев'ю

- **AC-14** `reviewPullRequest` повинен (shall) передавати `maxTokens` у кожен виклик
  `completeStructured` (single-pass і кожен файл map-reduce): `ReviewInput.maxTokens`,
  а без нього `DEFAULT_REVIEW_MAX_TOKENS` = 8 192.
- **AC-15** Run executor повинен (shall) передавати в `reviewPullRequest`
  `maxTokens: REVIEW_MAX_TOKENS` із `server/src/modules/reviews/constants.ts`.
- **AC-16** ЯКЩО остання спроба схеми не пройшла валідацію і відповідь моделі обрізана
  лімітом (`finish_reason: 'length'` для OpenAI-сумісних, `stop_reason: 'max_tokens'` для
  Anthropic), ТОДІ повідомлення помилки провайдера повинно (shall) містити
  `output truncated at max_tokens=<N>`.

### Передача сигналу в `reviewer-core`

- **AC-17** `reviewPullRequest` повинен (shall) приймати в `ReviewInput` необов'язкові
  `timeoutMs` і `signal` і передавати їх без змін у кожен виклик `completeStructured`.
- **AC-18** ЯКЩО `input.signal` став `aborted` до виклику моделі для наступного chunk,
  ТОДІ `reviewPullRequest` повинен (shall) відхилити виклик з `input.signal.reason`, не
  викликаючи модель.

### Дедлайн агента в run executor

- **AC-19** Run executor повинен (shall) передавати в `reviewPullRequest`
  `timeoutMs: REVIEW_LLM_TIMEOUT_MS` (180 000 мс) і `signal`, що спрацьовує через
  `AGENT_MODEL_DEADLINE_MS` (900 000 мс) від початку модельного кроку або при cancel
  цього запуску.
- **AC-20** КОЛИ починається модельний крок агента, run executor повинен (shall) записати
  в Live Log рядок `info` з обома дедлайнами, наприклад
  `Model deadline: 180 s per call, 900 s per agent`.
- **AC-21** ЯКЩО модельний крок відхилено з `LlmTimeoutError`, ТОДІ run executor повинен
  (shall) завершити запуск зі статусом `failed` і `error`, що дорівнює повідомленню
  помилки (`Model call timed out after 180 s`).
- **AC-22** ЯКЩО спливає `AGENT_MODEL_DEADLINE_MS`, ТОДІ run executor повинен (shall)
  завершити запуск зі статусом `failed` і `error`
  `Agent run exceeded the 900 s model deadline`.
- **AC-23** ЯКЩО провайдер не реагує на сигнал і не повертається після
  `AGENT_MODEL_DEADLINE_MS`, ТОДІ run executor повинен (shall) перестати чекати на виклик
  і завершити запуск за AC-22 не пізніше ніж через 1 с після дедлайну.
- **AC-24** ЯКЩО запуск завершено таймаутом чи дедлайном, а провайдер пізніше все ж
  повернув результат, ТОДІ run executor не повинен (shall) зберігати review, findings чи
  змінювати рядок `agent_runs`.
- **AC-25** КОЛИ запуск завершено таймаутом чи дедлайном, run executor повинен (shall)
  записати в Live Log подію `error` з текстом помилки і зберегти trace, чий `log`
  містить цю подію.
- **AC-26** Запуск, завершений таймаутом чи дедлайном, повинен (shall) мати
  `costUsd: null`, `tokensIn: 0`, `tokensOut: 0`, `findingsCount: 0` (наявний шлях
  збою).
- **AC-27** КОЛИ запуск агента завершився таймаутом чи дедлайном, run executor повинен
  (shall) почати наступного агента партії.

### Cancel

- **AC-28** КОЛИ клієнт викликає `POST /runs/:id/cancel`, поки модельний крок запуску в
  польоті, run executor повинен (shall) перервати сигнал цього запуску, і провайдер
  перериває HTTP-запит за AC-10.
- **AC-29** КОЛИ виклик моделі відхилено через cancel, run executor повинен (shall)
  обробити це як `RunCancelledError` (статус `cancelled`, `error: 'Cancelled by user'`),
  а не як `failed`.
- **AC-30** ЯКЩО рядок `agent_runs` уже не має статусу `running` (скасований), ТОДІ
  фінальний запис run executor не повинен (shall) змінювати його `status` і `error`.

### PR Brief і Conventions

- **AC-31** `BriefService` повинен (shall) передавати в `completeStructured`, крім
  наявних `timeoutMs: BRIEF_TIMEOUT_MS` і `maxTokens: BRIEF_MAX_TOKENS`,
  `signal: AbortSignal.timeout(BRIEF_TIMEOUT_MS)` як загальну межу генерації, включно з
  повторами.
- **AC-32** ЯКЩО провайдер `risk_brief` (OpenRouter, OpenAI чи Anthropic) не дочитав
  відповідь за `BRIEF_TIMEOUT_MS`, ТОДІ `POST /pulls/:id/brief` повинен (shall) відповісти
  помилкою у стандартному конверті `{ error: { code, message, details } }` не пізніше
  ніж через `BRIEF_TIMEOUT_MS` + 5 с, залишивши попередній `pr_brief` без змін
  (SPEC-04 AC-7).
- **AC-33** КОЛИ генерація брифу завершилась таймаутом, наступний
  `POST /pulls/:id/brief` для того самого PR не повинен (shall) отримувати
  `409 brief_in_progress`.
- **AC-34** ЯКЩО провайдер не дочитав відповідь Conventions Extractor за
  `EXTRACT_TIMEOUT_MS` на спробу, ТОДІ екстракція повинна (shall) завершитись помилкою
  з `Model call timed out after 120 s` у тексті.

### Тести

- **AC-35** Тести `reviewer-core` повинні (shall) доводити AC-5 і AC-6 для
  `OpenRouterProvider` через фейковий `fetch`, що віддає `200` із заголовками, а тіло
  не закриває, доки не перервано сигнал: виклик відхиляється за `timeoutMs` + 1 с, а
  фейк фіксує `signal.aborted === true`.
- **AC-36** Unit-тести сервера повинні (shall) доводити те саме для `OpenAIProvider` і
  `AnthropicProvider` через фейковий `fetch`.
- **AC-37** `*.it.test.ts` сервера повинен (shall) доводити AC-21, AC-25 і AC-27: перший
  агент партії зависає до перерваного сигналу, отримує `failed` з помилкою таймауту, а
  другий агент завершується `done`.
- **AC-38** `*.it.test.ts` сервера повинен (shall) доводити AC-23: провайдер, що ігнорує
  сигнал, не блокує партію довше за дедлайн агента + 1 с.
- **AC-39** `*.it.test.ts` сервера повинен (shall) доводити AC-28…AC-30: cancel під час
  завислого виклику дає статус `cancelled`, що не перезаписується пізніше.

## Edge cases

- **Заголовки є, тіло зависло (OpenRouter-сценарій з доказів).** Спроба переривається
  через `timeoutMs`, запуск `failed` з `Model call timed out after 180 s` (AC-5, AC-6,
  AC-21).
- **Заголовки не прийшли взагалі.** Той самий дедлайн спроби покриває і це (AC-2).
- **Повільна, але жива генерація довша за дедлайн.** Переривається так само; це
  свідомий компроміс без streaming (Non-goals). Межу видно в Live Log (AC-20).
- **429 / 5xx.** Повторюється одним шаром повторів, не більше 3 HTTP-запитів на спробу
  схеми (AC-8); кожен повтор має свій дедлайн спроби і загальну межу `signal` (AC-9).
- **Невалідний JSON після успішного HTTP.** Schema-repair працює як раніше; кожна
  repair-спроба має свій дедлайн і загальну межу (AC-9).
- **Обрізана за `max_tokens` відповідь.** Repair як раніше; якщо всі спроби не пройшли
  схему, помилка називає причину (AC-16).
- **Провайдер відхиляє `max_tokens` (модель з меншим лімітом виводу, `400`).** Запуск
  `failed` з повідомленням провайдера; тихого зменшення ліміту немає. Перевизначення —
  через `REVIEW_MAX_TOKENS` (AC-15).
- **Map-reduce: один файл не вклався.** Увесь запуск агента `failed` (як і для будь-якої
  помилки зараз); часткові результати не зберігаються (Non-goals). Загальний дедлайн
  агента покриває всі файли (AC-19).
- **Партія з кількох агентів, перший завис.** Через ≤ 180 с (спроба) або ≤ 900 с (агент)
  він `failed`, решта виконуються (AC-27).
- **Провайдер ігнорує сигнал (сторонній чи mock).** Executor припиняє чекати за AC-23;
  пізній результат відкидається (AC-24).
- **Cancel під час виклику моделі.** Запит переривається, статус `cancelled` не
  перезаписується (AC-28…AC-30).
- **Cancel до модельного кроку.** Наявні перевірки `isCancelled` між кроками лишаються;
  сигнал уже `aborted`, провайдер не надсилає запит (AC-11).
- **Збіг cancel і дедлайну.** Перемагає те, що перервало сигнал першим; статус
  визначається `signal.reason` (AC-10, AC-29).
- **Перезапуск API під час виклику.** Без змін: `reapStaleRunningRuns` на старті.
- **Старі запуски, що вже висять у БД.** Виправлення їх не чіпає; їх, як і раніше, знімає
  boot reaper або cancel.
- **`OpenRouterProvider.complete` і `embed`.** Лишаються заглушками без мережі.
- **Test connection у Settings (`listModels`).** Мертвий endpoint дає помилку за 15 с
  замість зависання (AC-12).
- **PR Brief зі schema-repair.** Загальна межа 60 с охоплює всі спроби (AC-31).

## Non-functional requirements

- **Значення за замовчуванням** (константи, не env, не UI):

  | Константа | Де | Значення | Сенс |
  |---|---|---|---|
  | `REVIEW_LLM_TIMEOUT_MS` | `server/src/modules/reviews/constants.ts` | 180 000 | дедлайн однієї HTTP-спроби рев'ю |
  | `AGENT_MODEL_DEADLINE_MS` | там само | 900 000 | загальна межа модельного кроку агента |
  | `REVIEW_MAX_TOKENS` | там само | 8 192 | `max_tokens` відповіді рев'ю |
  | `DEFAULT_REVIEW_MAX_TOKENS` | `reviewer-core/src/review/run.ts` | 8 192 | дефолт рушія для інших викликачів |
  | `LIST_MODELS_TIMEOUT_MS` | кожен провайдер | 15 000 | `listModels` |
  | дефолт провайдера | `OpenRouterProvider` / `OpenAIProvider`, `AnthropicProvider` | 90 000 / 60 000 | без `req.timeoutMs` (як зараз) |
  | `BRIEF_TIMEOUT_MS` | `modules/brief/constants.ts` | 60 000 (без змін) | спроба і загальна межа брифу |
  | `EXTRACT_TIMEOUT_MS` | `modules/conventions/constants.ts` | 120 000 (без змін) | спроба екстракції |

- **Межа часу партії:** один агент блокує партію не довше за `AGENT_MODEL_DEADLINE_MS`
  плюс наявні бюджети збагачення.
- **Вартість:** перерваний запит закриває сокет, тож DevDigest не тримає з'єднання і не
  чекає на токени, що генеруються після дедлайну. Тайм-аутна спроба не повторюється
  (AC-7), щоб не платити двічі за вироджену генерацію.
- **Без витоків:** після завершення виклику (успіх, помилка, abort) провайдер не лишає
  активних таймерів і слухачів на сигналі викликача.
- **Сумісність:** нові поля (`signal`, `ReviewInput.timeoutMs`, `ReviewInput.signal`,
  `ReviewInput.maxTokens`, опція `fetch`) необов'язкові; наявні виклики компілюються без
  змін. Міграцій немає. Node ≥ 22 дає `AbortSignal.timeout` і `AbortSignal.any`.
- **Тестованість:** дедлайни executor мають перевизначатися в тестах (наприклад,
  параметром конструктора `ReviewRunExecutor` чи опцією контейнера), щоб it-тести
  працювали з десятками мілісекунд, а не 15 хвилинами. Таймери в тестах справжні,
  без реальної мережі; ліміт часу тесту ≤ 5 с.
- **Purity `reviewer-core`:** рушій лише передає `signal` / `timeoutMs` / `maxTokens`
  інжектованому провайдеру; дедлайн реалізовано всередині провайдера. Жодних БД,
  GitHub, файлової системи чи env у рушії. `OpenRouterProvider` лишається тим самим
  інжектованим провайдером, що й зараз.
- **i18n / доступність:** UI не змінюється; текст помилки англійською, як і наявні
  помилки запусків.

### Взаємодія модулів

- **Контракти:** `server/src/vendor/shared/adapters.ts` (канонічна копія) —
  `signal?: AbortSignal` у `CompletionRequest` і `StructuredRequest`, JSDoc для
  `timeoutMs`. Клієнтська копія `client/src/vendor/shared/adapters.ts` веб-застосунком не
  використовується (лише вендорений файл), тож не змінюється (див. Open questions).
- **`reviewer-core`:**
  - `src/llm/openrouter.ts` — сигнал на спробу, `req.timeoutMs`, `req.signal`,
    `LlmTimeoutError`, опція `fetch`, дедлайн `listModels`, повідомлення про
    `max_tokens`;
  - `src/review/run.ts` — `ReviewInput.timeoutMs` / `signal` / `maxTokens`,
    `DEFAULT_REVIEW_MAX_TOKENS`, перевірка сигналу перед chunk;
  - `src/index.ts` — експорт нових публічних імен (`LlmTimeoutError` чи предикат
    `isLlmTimeout`, `DEFAULT_REVIEW_MAX_TOKENS`). Місце класу помилки — рішення плану
    (див. Open questions).
- **`server`:**
  - `src/adapters/llm/openai.ts`, `anthropic.ts` — сигнал замість `withTimeout`, один шар
    повторів, опція `fetch`, дедлайн `listModels` / `embed`;
  - `src/platform/resilience.ts` — за потреби хелпер для «дедлайн спроби + сигнал
    викликача → об'єднаний сигнал і класифікація причини»;
  - `src/modules/reviews/run-executor.ts` — `AbortController` на запуск, дедлайн агента,
    гонка з дедлайном (AC-23), відкидання пізнього результату, обробка cancel;
  - `src/modules/reviews/constants.ts` — нові константи;
  - `src/modules/reviews/service.ts` / `src/platform/sse.ts` — cancel має перервати
    контролер запуску (наприклад, `RunBus` тримає `AbortController` на `runId`);
  - `src/modules/reviews/repository/run.repo.ts` — `completeAgentRun` не перезаписує
    рядок, що вже не `running` (AC-30);
  - `src/modules/brief/service.ts` — `signal: AbortSignal.timeout(BRIEF_TIMEOUT_MS)`;
  - `src/modules/conventions/service.ts` — без змін коду (успадковує AC-2…AC-7);
  - `src/adapters/mocks.ts` — `MockLLMProvider` отримує опцію, що тримає виклик до
    `req.signal` abort і відхиляє з `signal.reason`, і режим, що ігнорує сигнал.
- **Таблиці:** `agent_runs`, `run_traces` — без змін схеми.
- **Маршрути:** нових немає; поведінка `POST /runs/:id/cancel`,
  `POST /pulls/:id/brief`, `POST /repos/:id/conventions/extract` змінюється за AC.
- **MCP, client, e2e:** без змін.
- **Порядок змін:**
  1. канонічний контракт (`signal`, JSDoc);
  2. `reviewer-core`: `OpenRouterProvider` + тести з фейковим `fetch`; потім
     `reviewPullRequest` (`timeoutMs`, `signal`, `maxTokens`) + тести;
  3. `server`: `OpenAIProvider`, `AnthropicProvider` + unit-тести;
  4. `MockLLMProvider`, run executor, cancel, guard у `completeAgentRun` + it-тести;
  5. PR Brief (`signal`) + it-тест на таймаут.

## Inputs and provenance

| Вхід | Джерело | Детермінований |
|---|---|---|
| `timeoutMs`, `maxTokens` для рев'ю | константи сервера (`modules/reviews/constants.ts`) | так |
| `AGENT_MODEL_DEADLINE_MS` | константа сервера | так |
| `BRIEF_TIMEOUT_MS`, `BRIEF_MAX_TOKENS`, `EXTRACT_TIMEOUT_MS` | константи модулів | так |
| Сигнал cancel | користувач через `POST /runs/:id/cancel` | ні (час натискання) |
| Модель і провайдер | DB (`agents.provider` / `model`, `feature_models`) | так |
| HTTP-відповідь провайдера (заголовки, тіло, `finish_reason`, `usage`) | LLM (OpenRouter, OpenAI, Anthropic) | ні |
| Момент спрацювання дедлайну | годинник процесу | ні |

## Untrusted inputs

- **Відповідь моделі** недовірена і не впливає на дедлайни: дедлайн рахується від
  початку спроби, тож модель, що тримає з'єднання відкритим чи генерує нескінченно,
  обмежена `timeoutMs` і `max_tokens` (AC-5, AC-14).
- **Текст помилки провайдера** (з тіла відповіді) потрапляє в `agent_runs.error` і Live
  Log як звичайний текст, як і зараз; клієнт рендерить його як текст React.
- **PR-вміст** (diff, title, body, код) не змінює шляху: як і раніше, у промпт лише через
  `wrapUntrusted()`. Grounding gate і обчислений score не змінюються; результат, що
  прийшов після дедлайну, відкидається до grounding і не зберігається (AC-24).

## Open questions

1. Значення за замовчуванням: 180 с на HTTP-спробу рев'ю, 900 с на модельний крок агента,
   `max_tokens` 8 192 (для reasoning-моделей на OpenRouter ліміт включає reasoning-токени
   і може бути тісним). Вирішує: користувач.
2. Чи повторювати один раз спробу, що вперлась у дедлайн (зараз — ні, AC-7)? Вирішує:
   користувач.
3. Чи потрібен per-agent `max_tokens` / таймаут в Agent editor (зараз — Non-goal)?
   Вирішує: користувач.
4. Чи писати в Live Log періодичний рядок «Waiting for model… 60 s elapsed» під час
   довгого виклику? Вирішує: користувач.
5. Чи оновлювати клієнтську копію `adapters.ts` полем `signal` лише заради зменшення
   дрейфу (веб-застосунок її не використовує)? Вирішує: користувач.
6. Де живе `LlmTimeoutError`: у `reviewer-core` (експорт з `src/index.ts`, сервер
   імпортує звідти) чи в `@devdigest/shared`; і чи мапити таймаут брифу на `504`, а не на
   поточний код `ExternalServiceError`. Вирішує: `implementation-planner`, з
   підтвердженням користувача.
