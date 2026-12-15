# Spec: LLM call deadlines — виклики моделі не висять вічно
Spec ID: SPEC-05
Status: draft
Supersedes: —
Designs: — (UI не змінюється; помилка показується наявним полем `error` запуску в таймлайні та Live Log)
Changelog: 2026-12-15 — рішення користувача: OpenRouter переходить на streaming з idle timeout (60 с між токенами, 120 с до першого токена), загальна межа спроби OpenRouter 900 с, дедлайн агента 1 800 с. Змінено AC-2, AC-3, AC-5, AC-7, AC-8, AC-10, AC-16, AC-19, AC-20, AC-21, AC-22, AC-35; додано AC-40…AC-57. OpenAI і Anthropic без змін (дедлайн спроби 180 с для рев'ю).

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

Фіксований дедлайн на весь виклик погано розрізняє «модель повільна, але працює» і
«модель зависла»: короткий дедлайн вбиває довгі, але живі генерації, а довгий змушує
чекати на завислу. Тому для OpenRouter, де проблема спостерігалась, виклики переходять на
streaming: зависання видно за відсутністю нових токенів, а не за загальним часом.

## Goals / Non-goals

Goals:
- **OpenRouter: streaming з idle timeout.** `OpenRouterProvider.completeStructured`
  (а через нього шлях рев'ю, PR Brief і Conventions) читає відповідь як стрім і падає,
  коли токени перестали надходити: 60 с між токенами, 120 с до першого токена. Повільна,
  але жива генерація не переривається до загальної межі спроби (900 с для рев'ю).
- **OpenAI і Anthropic: дедлайн спроби.** Справжній дедлайн кожної HTTP-спроби, що
  покриває і очікування заголовків, і читання тіла, реалізований через `AbortSignal`,
  переданий у SDK як опція запиту, щоб HTTP-запит справді переривався.
- Усі провайдери поважають `req.timeoutMs` (загальна межа однієї спроби) і
  необов'язковий `req.signal` того, хто викликає (загальна межа виклику, cancel);
  кількість спроб обмежена.
- `max_tokens` за замовчуванням для викликів рев'ю, з можливістю перевизначити.
- Дедлайн модельного кроку кожного агента в run executor: після нього запуск `failed` з
  чіткою помилкою, а наступні агенти партії виконуються.
- Cancel перериває виклик моделі, що в польоті (включно зі стрімом), тим самим сигналом.
- PR Brief і Conventions Extractor отримують виправлення без змін логіки; 60 с з SPEC-04
  AC-34 тримаються для справжніх провайдерів.
- Тести без мережі: фейковий `fetch`, що віддає SSE-стрім (повільні токени, тиша,
  keep-alive, помилка, usage) або заголовки з тілом, що зависло.

Non-goals:
- Streaming для `OpenAIProvider` і `AnthropicProvider`: вони лишаються на дедлайні спроби.
- Streaming до клієнта: UI не показує токени по мірі генерації, Live Log не отримує
  потокових рядків токенів. Streaming живе лише всередині `OpenRouterProvider`.
- Паралельний запуск агентів.
- Heartbeat запусків, reaping у кількох інстансах, періодичний reaper без перезапуску.
- Зміна моделей за замовчуванням чи вибір моделі.
- Збереження часткових результатів map-reduce, коли один файл не вклався в дедлайн, і
  використання частково отриманого тексту стріму після помилки чи таймауту.
- Налаштування дедлайнів чи `max_tokens` в UI (Agent editor, Settings) або через env.
- Зміни клієнта, MCP і e2e.
- Перенесення `OpenRouterProvider` з `reviewer-core` у сервер.

## User stories

1. Як рев'юер, я запускаю рев'ю через OpenRouter, і якщо модель перестала віддавати
   токени, за ~60 с (або 120 с, якщо вона так і не почала) бачу запуск у статусі
   `failed` з повідомленням `Model stopped responding (no tokens for 60 s)`, а не
   нескінченне `running`.
2. Як рев'юер, я запускаю рев'ю повільною моделлю на великому diff, і генерація, що
   триває 5 хвилин, але весь час віддає токени, завершується успішно.
3. Як рев'юер, я запускаю партію з 4 агентів, і завислий перший агент не заважає
   решті трьох завершитися.
4. Як рев'юер, я натискаю Cancel на запуску, що чекає на модель, і запуск одразу
   зупиняється зі статусом `cancelled`, без пізнього перезапису.
5. Як рев'юер, я натискаю Generate brief, і за ~60 с отримую або бриф, або помилку,
   навіть якщо OpenRouter тримає з'єднання відкритим.
6. Як розробник, я бачу в Live Log і в trace запуску, які межі діяли і що саме їх
   перевищило.
7. Як власник API-ключа, я не плачу за генерацію, яку DevDigest уже покинув: запит
   до провайдера справді переривається.

## Acceptance criteria (EARS)

### Контракт провайдера

- **AC-1** Канонічна копія `@devdigest/shared` (`server/src/vendor/shared/adapters.ts`)
  повинна (shall) мати необов'язкове поле `signal?: AbortSignal` у `CompletionRequest` і
  `StructuredRequest`, а JSDoc полів `timeoutMs` і `signal` повинен (shall) описувати
  семантику: `timeoutMs` — загальна межа однієї HTTP-спроби, `signal` — загальна межа від
  викликача.

### Межа HTTP-спроби в провайдерах

- **AC-2** *(змінено)* Кожен HTTP-запит `OpenRouterProvider.completeStructured`,
  `OpenAIProvider.complete` / `completeStructured` / `embed` і
  `AnthropicProvider.complete` / `completeStructured` повинен (shall) передавати в SDK
  опцію запиту `signal`, що спрацьовує через загальну межу спроби від початку цієї
  спроби (для OpenRouter — включно з читанням усього стріму).
- **AC-3** *(змінено)* Загальна межа спроби повинна (shall) дорівнювати `req.timeoutMs`, а
  без нього — значенню за замовчуванням провайдера: 900 000 мс для `OpenRouterProvider`,
  60 000 мс для `OpenAIProvider` і `AnthropicProvider`.
- **AC-4** `OpenRouterProvider.completeStructured` повинен (shall) застосовувати
  `req.timeoutMs`, коли його передано, замість таймауту з конструктора.
- **AC-5** *(змінено)* ЯКЩО заголовки відповіді `OpenAIProvider` чи `AnthropicProvider`
  прийшли, але тіло не дочитане до загальної межі спроби, ТОДІ провайдер повинен (shall)
  перервати HTTP-запит (сигнал, переданий у `fetch`, стає `aborted`).
- **AC-6** ЯКЩО спроба перервана своєю загальною межею, ТОДІ провайдер повинен (shall)
  відхилити виклик помилкою з `name: 'LlmTimeoutError'` і повідомленням
  `Model call timed out after <N> s`, де `<N>` — загальна межа спроби в цілих секундах.
- **AC-7** *(змінено)* ЯКЩО спроба перервана загальною межею або idle timeout (AC-46,
  AC-47), ТОДІ провайдер повинен (shall) відхилити виклик без наступних HTTP-спроб: ні
  повтору SDK, ні `withRetry`, ні schema-repair.
- **AC-8** *(змінено)* Кожен провайдер повинен (shall) мати один шар повторів
  транспортних помилок (429, 5xx, помилка з'єднання), так що одна спроба схеми робить не
  більше 3 HTTP-запитів; для `OpenRouterProvider` повтор дозволено лише до отримання
  першого chunk стріму (AC-53).
- **AC-9** ДЕ викликач передав `req.signal`, провайдер повинен (shall) об'єднати його з
  загальною межею спроби для кожної HTTP-спроби, включно з повторами SDK і schema-repair.
- **AC-10** *(змінено)* КОЛИ `req.signal` стає `aborted` під час виклику (включно з
  читанням стріму OpenRouter), провайдер повинен (shall) одразу перервати HTTP-запит і
  відхилити виклик з `req.signal.reason` (а не з `LlmTimeoutError`), без наступних спроб.
- **AC-11** ЯКЩО `req.signal` уже `aborted` на момент виклику, ТОДІ провайдер повинен
  (shall) відхилити виклик з `req.signal.reason`, не надсилаючи HTTP-запиту.
- **AC-12** `listModels` кожного провайдера (включно з прямим `fetch` на `/models` в
  `OpenRouterProvider`) повинен (shall) переривати запит через 15 000 мс і відхиляти
  виклик з `LlmTimeoutError`.
- **AC-13** `OpenRouterProvider`, `OpenAIProvider` і `AnthropicProvider` повинні (shall)
  приймати в конструкторі необов'язкову реалізацію `fetch`, яку передають у SDK і в
  прямий `fetch` на `/models`, щоб тести могли підставити фейкову мережу.

### OpenRouter: streaming

- **AC-40** `OpenRouterProvider.completeStructured` повинен (shall) надсилати кожну
  спробу з `stream: true`, зберігаючи `response_format` типу `json_schema` (`strict: true`),
  `usage: { include: true }` і додаючи `stream_options: { include_usage: true }`.
- **AC-41** `OpenRouterProvider.completeStructured` повинен (shall) складати `raw` спроби
  з `delta.content` усіх chunk у порядку надходження і повертати той самий
  `StructuredResult` (`data`, `model`, `tokensIn`, `tokensOut`, `costUsd`, `raw`,
  `attempts`), що й до переходу на streaming.
- **AC-42** КОЛИ chunk стріму містить `usage`, провайдер повинен (shall) брати з нього
  `prompt_tokens` / `completion_tokens` для спроби і `usage.cost`, коли це число, а інакше
  рахувати вартість через інжектований `estimateCost`.
- **AC-43** ЯКЩО стрім завершився без `usage`, ТОДІ провайдер повинен (shall) не
  відхиляти виклик через це, рахувати токени спроби як 0 і повертати `costUsd: null`,
  коли жодна спроба виклику не дала ні `usage.cost`, ні кількості токенів (ніколи `0` як
  «немає даних»).
- **AC-44** ЯКЩО складений текст спроби не пройшов `parseWithRepair`, ТОДІ провайдер
  повинен (shall) виконати schema-repair як раніше (додати складений текст як
  `assistant` і `repromptMessage` як `user`) наступною streamed-спробою.

### OpenRouter: idle timeout

- **AC-45** `OpenRouterProvider` повинен (shall) вважати chunk таким, що несе вміст,
  лише якщо в ньому є непорожній `delta.content` або непорожній reasoning-дельта
  (`delta.reasoning` чи `delta.reasoning_details`).
- **AC-46** ЯКЩО після chunk із вмістом наступний chunk із вмістом не надійшов за
  `idleTimeoutMs` (типово 60 000 мс), ТОДІ провайдер повинен (shall) перервати
  HTTP-запит і відхилити виклик з `LlmTimeoutError` і повідомленням
  `Model stopped responding (no tokens for <N> s)`, де `<N>` — `idleTimeoutMs` у цілих
  секундах.
- **AC-47** ЯКЩО від початку спроби перший chunk із вмістом не надійшов за
  `firstTokenTimeoutMs` (типово 120 000 мс), ТОДІ провайдер повинен (shall) перервати
  HTTP-запит і відхилити виклик з `LlmTimeoutError` і повідомленням
  `Model stopped responding (no tokens for <N> s)`, де `<N>` — `firstTokenTimeoutMs` у
  цілих секундах.
- **AC-48** SSE-коментарі keep-alive (`: OPENROUTER PROCESSING`), chunk із порожньою
  дельтою, chunk лише з `role` і chunk лише з `usage` не повинні (shall) скидати таймер
  AC-46 / AC-47.
- **AC-49** ПОКИ chunk із вмістом надходять з інтервалом, меншим за `idleTimeoutMs`,
  `OpenRouterProvider` не повинен (shall) переривати спробу раніше загальної межі спроби
  (AC-3).
- **AC-50** `OpenRouterProviderOptions` повинні (shall) приймати необов'язкові
  `idleTimeoutMs` і `firstTokenTimeoutMs`; спрацьовує та межа (idle, перший токен,
  загальна, `req.signal`), що настала першою, і помилка відповідає саме їй.

### OpenRouter: помилки в стрімі

- **AC-51** ЯКЩО chunk стріму містить об'єкт `error` або `finish_reason: 'error'`, ТОДІ
  `OpenRouterProvider` повинен (shall) перервати HTTP-запит і відхилити виклик з
  повідомленням `OpenRouter stream error: <message>` (`<message>` — `error.message`, або
  `unknown error`, коли його немає), без повтору і без schema-repair.
- **AC-52** ЯКЩО стрім закрився без жодного `finish_reason`, ТОДІ `OpenRouterProvider`
  повинен (shall) відхилити виклик з повідомленням
  `OpenRouter stream ended without a finish reason`, без повтору і без schema-repair.
- **AC-53** ЯКЩО транспортна помилка (429, 5xx, помилка з'єднання) сталася до отримання
  першого chunk стріму, ТОДІ `OpenRouterProvider` повинен (shall) повторити HTTP-запит у
  межах AC-8; після першого chunk помилка з'єднання повинна (shall) відхиляти виклик без
  повтору.

### `max_tokens` для рев'ю

- **AC-14** `reviewPullRequest` повинен (shall) передавати `maxTokens` у кожен виклик
  `completeStructured` (single-pass і кожен файл map-reduce): `ReviewInput.maxTokens`,
  а без нього `DEFAULT_REVIEW_MAX_TOKENS` = 8 192.
- **AC-15** Run executor повинен (shall) передавати в `reviewPullRequest`
  `maxTokens: REVIEW_MAX_TOKENS` із `server/src/modules/reviews/constants.ts`.
- **AC-16** *(змінено)* ЯКЩО остання спроба схеми не пройшла валідацію і відповідь моделі
  обрізана лімітом (`finish_reason: 'length'` в останньому chunk стріму OpenRouter чи у
  відповіді OpenAI, `stop_reason: 'max_tokens'` для Anthropic), ТОДІ повідомлення
  помилки провайдера повинно (shall) містити `output truncated at max_tokens=<N>`.

### Передача сигналу в `reviewer-core`

- **AC-17** `reviewPullRequest` повинен (shall) приймати в `ReviewInput` необов'язкові
  `timeoutMs` і `signal` і передавати їх без змін у кожен виклик `completeStructured`.
- **AC-18** ЯКЩО `input.signal` став `aborted` до виклику моделі для наступного chunk,
  ТОДІ `reviewPullRequest` повинен (shall) відхилити виклик з `input.signal.reason`, не
  викликаючи модель.

### Дедлайн агента в run executor

- **AC-19** *(змінено)* Run executor повинен (shall) передавати в `reviewPullRequest`
  `timeoutMs: REVIEW_STREAM_TIMEOUT_MS` (900 000 мс), коли провайдер агента
  `openrouter`, і `timeoutMs: REVIEW_LLM_TIMEOUT_MS` (180 000 мс) для `openai` і
  `anthropic`, а також `signal`, що спрацьовує через `AGENT_MODEL_DEADLINE_MS`
  (1 800 000 мс) від початку модельного кроку або при cancel цього запуску.
- **AC-20** *(змінено)* КОЛИ починається модельний крок агента, run executor повинен
  (shall) записати в Live Log рядок `info` з межами, що діють для цього провайдера:
  `Model limits: streaming, 60 s idle (120 s to first token), 900 s per call, 1800 s per agent`
  для `openrouter` і `Model limits: 180 s per call, 1800 s per agent` для `openai` /
  `anthropic`.
- **AC-21** *(змінено)* ЯКЩО модельний крок відхилено з `LlmTimeoutError`, ТОДІ run
  executor повинен (shall) завершити запуск зі статусом `failed` і `error`, що дорівнює
  повідомленню помилки (`Model stopped responding (no tokens for 60 s)`,
  `Model call timed out after 180 s` тощо).
- **AC-22** *(змінено)* ЯКЩО спливає `AGENT_MODEL_DEADLINE_MS`, ТОДІ run executor повинен
  (shall) завершити запуск зі статусом `failed` і `error`
  `Agent run exceeded the 1800 s model deadline`.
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
  з `Model call timed out after 120 s` у тексті (для OpenRouter раніше може спрацювати
  idle timeout з AC-46 / AC-47).

### Тести

- **AC-35** *(змінено)* Тести `reviewer-core` повинні (shall) доводити AC-49 через
  фейковий `fetch`, що віддає SSE-стрім `OpenRouterProvider` з токенами через рівні
  проміжки, менші за `idleTimeoutMs`, сумарно довше за масштабований аналог 180 с
  (наприклад, `idleTimeoutMs` 50 мс, токени кожні 20 мс протягом 300 мс): виклик
  повертає складений результат.
- **AC-54** Тести `reviewer-core` повинні (shall) доводити AC-46: стрім віддає кілька
  токенів і замовкає довше за `idleTimeoutMs`; виклик відхиляється з
  `Model stopped responding (no tokens for <N> s)`, а фейк фіксує `signal.aborted === true`.
- **AC-55** Тести `reviewer-core` повинні (shall) доводити AC-47 і AC-48: стрім віддає лише
  keep-alive коментарі та порожні chunk; виклик відхиляється за `firstTokenTimeoutMs`
  з повідомленням idle timeout.
- **AC-56** Тести `reviewer-core` повинні (shall) доводити AC-42 і AC-43: `usage` в
  останньому chunk потрапляє в `tokensIn` / `tokensOut` / `costUsd`, а стрім без `usage`
  завершується успішно з `costUsd: null`.
- **AC-57** Тести `reviewer-core` повинні (shall) доводити AC-51: chunk з об'єктом
  `error` посеред стріму відхиляє виклик з `OpenRouter stream error: <message>` без
  повторного HTTP-запиту.
- **AC-36** Unit-тести сервера повинні (shall) доводити AC-5 і AC-6 для `OpenAIProvider`
  і `AnthropicProvider` через фейковий `fetch`, що віддає `200` із заголовками і не
  закриває тіло: виклик відхиляється за `timeoutMs` + 1 с, а фейк фіксує
  `signal.aborted === true`.
- **AC-37** `*.it.test.ts` сервера повинен (shall) доводити AC-21, AC-25 і AC-27: перший
  агент партії зависає до перерваного сигналу, отримує `failed` з помилкою таймауту, а
  другий агент завершується `done`.
- **AC-38** `*.it.test.ts` сервера повинен (shall) доводити AC-23: провайдер, що ігнорує
  сигнал, не блокує партію довше за дедлайн агента + 1 с.
- **AC-39** `*.it.test.ts` сервера повинен (shall) доводити AC-28…AC-30: cancel під час
  завислого виклику дає статус `cancelled`, що не перезаписується пізніше.

## Edge cases

- **OpenRouter: заголовки є, токенів немає (сценарій з доказів).** Стрім відкрито, але
  chunk із вмістом немає: через 120 с `Model stopped responding (no tokens for 120 s)`,
  запуск `failed` (AC-47, AC-21).
- **OpenRouter: генерація почалась і зупинилась.** Через 60 с після останнього токена —
  `Model stopped responding (no tokens for 60 s)` (AC-46).
- **OpenRouter: лише keep-alive.** `: OPENROUTER PROCESSING` і порожні chunk таймер не
  скидають; результат як у першому пункті (AC-48).
- **OpenRouter: повільна, але жива генерація.** Не переривається, доки токени йдуть
  частіше ніж раз на 60 с, аж до 900 с на спробу рев'ю (AC-49, AC-19).
- **OpenRouter: reasoning-модель довго «думає».** Reasoning-дельти скидають таймер
  (AC-45). Якщо OpenRouter не стрімить reasoning для моделі і вона мовчить довше 120 с до
  першого токена, спроба падає; це свідомий компроміс (Open questions).
- **OpenRouter: помилка посеред стріму** (`error` у chunk, `finish_reason: 'error'`).
  Виклик відхиляється з її текстом, частковий текст відкидається (AC-51).
- **OpenRouter: стрім обірвався без `finish_reason`.** Помилка AC-52; частковий текст не
  парситься.
- **OpenRouter: `usage` не прийшов.** Виклик успішний, `costUsd: null` (AC-43).
- **OpenRouter: 200 без `choices` (обмеження free-tier, модерація).** У стрімі це chunk з
  `error` → AC-51; стрім без жодного chunk → AC-47 або AC-52.
- **OpenAI / Anthropic: заголовки є, тіло зависло.** Спроба переривається за 180 с для
  рев'ю, запуск `failed` з `Model call timed out after 180 s` (AC-5, AC-6, AC-21).
- **OpenAI / Anthropic: повільна, але жива генерація довша за 180 с.** Переривається; це
  свідомий компроміс (streaming для них — Non-goal). Межу видно в Live Log (AC-20).
- **429 / 5xx.** Повторюється одним шаром повторів, не більше 3 HTTP-запитів на спробу
  схеми (AC-8); для OpenRouter лише до першого chunk (AC-53).
- **Невалідний JSON після успішного HTTP.** Schema-repair працює як раніше на складеному
  тексті; кожна repair-спроба має свої межі (AC-9, AC-44).
- **Обрізана за `max_tokens` відповідь.** Repair як раніше; якщо всі спроби не пройшли
  схему, помилка називає причину (AC-16).
- **Провайдер відхиляє `max_tokens` (модель з меншим лімітом виводу, `400`).** Запуск
  `failed` з повідомленням провайдера; тихого зменшення ліміту немає. Перевизначення —
  через `REVIEW_MAX_TOKENS` (AC-15).
- **Map-reduce: один файл не вклався.** Увесь запуск агента `failed` (як і для будь-якої
  помилки зараз); часткові результати не зберігаються (Non-goals). Загальний дедлайн
  агента 1 800 с покриває всі файли (AC-19).
- **Партія з кількох агентів, перший завис.** Він `failed` через ≤ 120 с (OpenRouter без
  токенів), ≤ 180 с (OpenAI / Anthropic) або ≤ 1 800 с (агент), решта виконуються
  (AC-27).
- **Провайдер ігнорує сигнал (сторонній чи mock).** Executor припиняє чекати за AC-23;
  пізній результат відкидається (AC-24).
- **Cancel під час виклику моделі чи читання стріму.** Запит переривається одразу,
  статус `cancelled` не перезаписується (AC-10, AC-28…AC-30).
- **Cancel до модельного кроку.** Наявні перевірки `isCancelled` між кроками лишаються;
  сигнал уже `aborted`, провайдер не надсилає запит (AC-11).
- **Збіг cancel і таймауту.** Перемагає те, що настало першим; статус визначається
  причиною (AC-10, AC-29, AC-50).
- **PR Brief через OpenRouter.** Загальна межа 60 с (`timeoutMs` і `signal`) настає
  раніше за 120 с до першого токена, тож бриф завершується за ~60 с з
  `Model call timed out after 60 s` або помилкою сигналу (AC-31, AC-32).
- **Перезапуск API під час виклику.** Без змін: `reapStaleRunningRuns` на старті.
- **Старі запуски, що вже висять у БД.** Виправлення їх не чіпає; їх, як і раніше, знімає
  boot reaper або cancel.
- **`OpenRouterProvider.complete` і `embed`.** Лишаються заглушками без мережі.
- **Test connection у Settings (`listModels`).** Мертвий endpoint дає помилку за 15 с
  замість зависання (AC-12).

## Non-functional requirements

- **Значення за замовчуванням** (константи, не env, не UI):

  | Константа | Де | Значення | Сенс |
  |---|---|---|---|
  | `idleTimeoutMs` | `OpenRouterProviderOptions` | 60 000 | максимум тиші між chunk із вмістом |
  | `firstTokenTimeoutMs` | `OpenRouterProviderOptions` | 120 000 | максимум до першого chunk із вмістом |
  | дефолт загальної межі спроби | `OpenRouterProvider` | 900 000 | без `req.timeoutMs` |
  | дефолт загальної межі спроби | `OpenAIProvider`, `AnthropicProvider` | 60 000 (як зараз) | без `req.timeoutMs` |
  | `REVIEW_STREAM_TIMEOUT_MS` | `server/src/modules/reviews/constants.ts` | 900 000 | загальна межа спроби рев'ю для `openrouter` |
  | `REVIEW_LLM_TIMEOUT_MS` | там само | 180 000 | межа спроби рев'ю для `openai` / `anthropic` |
  | `AGENT_MODEL_DEADLINE_MS` | там само | 1 800 000 | загальна межа модельного кроку агента |
  | `REVIEW_MAX_TOKENS` | там само | 8 192 | `max_tokens` відповіді рев'ю |
  | `DEFAULT_REVIEW_MAX_TOKENS` | `reviewer-core/src/review/run.ts` | 8 192 | дефолт рушія для інших викликачів |
  | `LIST_MODELS_TIMEOUT_MS` | кожен провайдер | 15 000 | `listModels` |
  | `BRIEF_TIMEOUT_MS` | `modules/brief/constants.ts` | 60 000 (без змін) | спроба і загальна межа брифу |
  | `EXTRACT_TIMEOUT_MS` | `modules/conventions/constants.ts` | 120 000 (без змін) | спроба екстракції |

- **Межа часу партії:** один агент блокує партію не довше за `AGENT_MODEL_DEADLINE_MS`
  плюс наявні бюджети збагачення; завислий OpenRouter-виклик — зазвичай ≤ 120 с.
- **Вартість:** перерваний запит закриває сокет, тож DevDigest не тримає з'єднання і не
  чекає на токени, що генеруються після межі. Спроба, що вперлась у межу, не
  повторюється (AC-7), щоб не платити двічі за вироджену генерацію. Токени перерваного
  стріму без `usage` не враховуються (`costUsd: null` для запуску, що впав).
- **Пам'ять:** складений текст стріму обмежений `max_tokens`; часткові дані перерваної
  спроби відкидаються.
- **Без витоків:** після завершення виклику (успіх, помилка, abort) провайдер не лишає
  активних таймерів (idle, перший токен, загальна межа) і слухачів на сигналі викликача,
  а ітератор стріму закритий.
- **Сумісність:** нові поля (`signal`, `ReviewInput.timeoutMs`, `ReviewInput.signal`,
  `ReviewInput.maxTokens`, опції `fetch`, `idleTimeoutMs`, `firstTokenTimeoutMs`)
  необов'язкові; наявні виклики компілюються без змін. Форма `StructuredResult` не
  змінюється. Міграцій немає. Node ≥ 22 дає `AbortSignal.timeout` і `AbortSignal.any`.
- **Тестованість:** дедлайни executor і таймери OpenRouter мають перевизначатися в тестах
  (параметр конструктора `ReviewRunExecutor` чи опція контейнера; опції
  `OpenRouterProvider`), щоб тести працювали з десятками мілісекунд. Таймери в тестах
  справжні, без реальної мережі; ліміт часу тесту ≤ 5 с.
- **Purity `reviewer-core`:** рушій лише передає `signal` / `timeoutMs` / `maxTokens`
  інжектованому провайдеру; streaming і всі межі реалізовано всередині провайдера.
  Жодних БД, GitHub, файлової системи чи env у рушії. `OpenRouterProvider` лишається тим
  самим інжектованим провайдером, що й зараз.
- **i18n / доступність:** UI не змінюється; текст помилки англійською, як і наявні
  помилки запусків.

### Взаємодія модулів

- **Контракти:** `server/src/vendor/shared/adapters.ts` (канонічна копія) —
  `signal?: AbortSignal` у `CompletionRequest` і `StructuredRequest`, JSDoc для
  `timeoutMs`. Клієнтська копія `client/src/vendor/shared/adapters.ts` веб-застосунком не
  використовується (лише вендорений файл), тож не змінюється (див. Open questions).
- **`reviewer-core`:**
  - `src/llm/openrouter.ts` — streaming (`stream: true`, `stream_options`), складання
    тексту з дельт, `usage` з останнього chunk, idle і first-token таймери, обробка
    `error` / `finish_reason` у стрімі, повтор лише до першого chunk, загальна межа
    спроби через сигнал, `req.timeoutMs`, `req.signal`, `LlmTimeoutError`, опції `fetch`,
    `idleTimeoutMs`, `firstTokenTimeoutMs`, дедлайн `listModels`, повідомлення про
    `max_tokens`;
  - `src/llm/structured.ts` — без змін (`parseWithRepair` працює на складеному тексті);
  - `src/review/run.ts` — `ReviewInput.timeoutMs` / `signal` / `maxTokens`,
    `DEFAULT_REVIEW_MAX_TOKENS`, перевірка сигналу перед chunk;
  - `src/index.ts` — експорт нових публічних імен (`LlmTimeoutError` чи предикат
    `isLlmTimeout`, `DEFAULT_REVIEW_MAX_TOKENS`). Місце класу помилки — рішення плану
    (див. Open questions).
- **`server`:**
  - `src/adapters/llm/openai.ts`, `anthropic.ts` — сигнал замість `withTimeout`, один шар
    повторів, опція `fetch`, дедлайн `listModels` / `embed`; без streaming;
  - `src/platform/container.ts` — `OpenRouterProvider` будується з типовими
    `idleTimeoutMs` / `firstTokenTimeoutMs` (нових налаштувань немає);
  - `src/platform/resilience.ts` — за потреби хелпер для «межа спроби + сигнал
    викликача → об'єднаний сигнал і класифікація причини»;
  - `src/modules/reviews/run-executor.ts` — `AbortController` на запуск, вибір
    `timeoutMs` за провайдером агента, дедлайн агента, гонка з дедлайном (AC-23),
    відкидання пізнього результату, обробка cancel, рядок меж у Live Log;
  - `src/modules/reviews/constants.ts` — нові константи;
  - `src/modules/reviews/service.ts` / `src/platform/sse.ts` — cancel має перервати
    контролер запуску (наприклад, `RunBus` тримає `AbortController` на `runId`);
  - `src/modules/reviews/repository/run.repo.ts` — `completeAgentRun` не перезаписує
    рядок, що вже не `running` (AC-30);
  - `src/modules/brief/service.ts` — `signal: AbortSignal.timeout(BRIEF_TIMEOUT_MS)`;
  - `src/modules/conventions/service.ts` — без змін коду (успадковує AC-2…AC-7 і, для
    OpenRouter, AC-40…AC-53);
  - `src/adapters/mocks.ts` — `MockLLMProvider` отримує опцію, що тримає виклик до
    `req.signal` abort і відхиляє з `signal.reason`, і режим, що ігнорує сигнал.
- **Таблиці:** `agent_runs`, `run_traces` — без змін схеми.
- **Маршрути:** нових немає; поведінка `POST /runs/:id/cancel`,
  `POST /pulls/:id/brief`, `POST /repos/:id/conventions/extract` змінюється за AC.
- **MCP, client, e2e:** без змін.
- **Порядок змін:**
  1. канонічний контракт (`signal`, JSDoc);
  2. `reviewer-core`: `OpenRouterProvider` streaming + idle timeout + тести з фейковим
     SSE-`fetch`; потім `reviewPullRequest` (`timeoutMs`, `signal`, `maxTokens`) + тести;
  3. `server`: `OpenAIProvider`, `AnthropicProvider` + unit-тести;
  4. `MockLLMProvider`, run executor, cancel, guard у `completeAgentRun` + it-тести;
  5. PR Brief (`signal`) + it-тест на таймаут.

## Inputs and provenance

| Вхід | Джерело | Детермінований |
|---|---|---|
| `timeoutMs`, `maxTokens` для рев'ю | константи сервера (`modules/reviews/constants.ts`), вибір за провайдером агента | так |
| `AGENT_MODEL_DEADLINE_MS` | константа сервера | так |
| `idleTimeoutMs`, `firstTokenTimeoutMs` | опції `OpenRouterProvider` (типові значення) | так |
| `BRIEF_TIMEOUT_MS`, `BRIEF_MAX_TOKENS`, `EXTRACT_TIMEOUT_MS` | константи модулів | так |
| Сигнал cancel | користувач через `POST /runs/:id/cancel` | ні (час натискання) |
| Модель і провайдер | DB (`agents.provider` / `model`, `feature_models`) | так |
| SSE-chunk OpenRouter (дельти, reasoning, `finish_reason`, `error`, `usage`, keep-alive) | LLM (OpenRouter) | ні |
| HTTP-відповідь OpenAI / Anthropic (тіло, `finish_reason` / `stop_reason`, `usage`) | LLM | ні |
| Момент спрацювання меж | годинник процесу | ні |

## Untrusted inputs

- **Відповідь моделі, включно з SSE-chunk OpenRouter,** недовірена і не керує межами:
  idle-таймер скидає лише chunk із непорожнім вмістом (AC-45, AC-48), а загальна межа
  спроби рахується від її початку, тож модель, що тримає з'єднання, шле keep-alive чи
  генерує нескінченно, обмежена idle timeout, `timeoutMs` і `max_tokens` (AC-46, AC-47,
  AC-2, AC-14).
- **Складений текст стріму** проходить ту саму Zod-валідацію `parseWithRepair`, що й
  раніше; частковий текст перерваної спроби не парситься і не зберігається.
- **Текст помилки провайдера** (з тіла відповіді чи chunk `error`) потрапляє в
  `agent_runs.error` і Live Log як звичайний текст, як і зараз; клієнт рендерить його як
  текст React.
- **PR-вміст** (diff, title, body, код) не змінює шляху: як і раніше, у промпт лише через
  `wrapUntrusted()`. Grounding gate і обчислений score не змінюються; результат, що
  прийшов після дедлайну, відкидається до grounding і не зберігається (AC-24).

## Open questions

1. Значення за замовчуванням: 60 с idle і 120 с до першого токена для OpenRouter, 900 с на
   спробу рев'ю OpenRouter, 180 с на спробу рев'ю OpenAI / Anthropic, 1 800 с на модельний
   крок агента, `max_tokens` 8 192 (для reasoning-моделей на OpenRouter ліміт включає
   reasoning-токени і може бути тісним). Вирішує: користувач.
2. Чи повторювати один раз спробу, що вперлась у idle timeout чи загальну межу (зараз —
   ні, AC-7)? Вирішує: користувач.
3. Reasoning-моделі, для яких OpenRouter не стрімить reasoning-дельти, можуть мовчати
   довше 120 с до першого токена. Чи потрібна більша first-token межа для таких моделей
   (наприклад, за списком), чи 120 с достатньо? Вирішує: користувач після перших
   запусків.
4. Чи потрібен per-agent `max_tokens` / таймаут в Agent editor (зараз — Non-goal)?
   Вирішує: користувач.
5. Чи писати в Live Log періодичний рядок «Waiting for model… 60 s elapsed» (або
   «streaming, N tokens so far») під час довгого виклику? Вирішує: користувач.
6. Чи оновлювати клієнтську копію `adapters.ts` полем `signal` лише заради зменшення
   дрейфу (веб-застосунок її не використовує)? Вирішує: користувач.
7. Де живе `LlmTimeoutError`: у `reviewer-core` (експорт з `src/index.ts`, сервер
   імпортує звідти) чи в `@devdigest/shared`; і чи мапити таймаут брифу на `504`, а не на
   поточний код `ExternalServiceError`. Вирішує: `implementation-planner`, з
   підтвердженням користувача.
