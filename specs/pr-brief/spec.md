# Spec: PR Brief — короткий бриф PR на вкладці Overview
Spec ID: SPEC-04
Status: draft
Supersedes: —
Designs: скриншоти, передані при виклику: `2.png` (Overview з брифом: банер, Intent + Risk areas, Blast radius, Review focus), `3.png` (Files changed після кліку на пункт Review focus), `4.png` (виділений банер), `5.png` (виділені Risk areas і Review focus), `6.png` (Files changed, прокручено до файлу з findings). Елементи дизайну, що не входять у фічу, перелічені в Non-goals.

## Проблема й користувач

Рев'юер DevDigest часто відкриває чужий PR «з нуля»: він не знає, що PR робить, де
в ньому ризик і з якого файлу почати читати. DevDigest уже обчислює частину фактів
(статистику diff, Blast radius, findings останнього рев'ю, документи Project Context),
але вони розкидані по вкладках, і жоден блок не каже «читай спочатку ось це».

PR Brief — одна картка на вкладці **Overview**, що поєднує ці факти з двома новими
частинами, написаними моделлю за одним викликом:
- **Summary**: що робить PR і навіщо;
- **Risk areas**: конкретні ризики з назвою, файлом і severity;
- **Review focus — read these first**: впорядкований список `file:line — reason`, клік
  по пункту відкриває файл у Files changed.

Модель отримує попередньо обчислені факти, а не код. Кожен шлях до файлу, який
повертає модель, проходить серверну перевірку (grounding), тож бриф не містить
вигаданих файлів.

Особливості цього форку, що формують фічу:
- Intent не обчислюється: `upsertIntent` ніхто не викликає, `pr_intent` завжди
  порожня. Intent — джерело, якого зазвичай немає.
- Smart Diff (рольові групи файлів) не реалізовано ні на сервері, ні в клієнті.
- Linked issue не зберігається в БД; його можна отримати лише живим запитом до GitHub.
- Blast Radius і Project Context реалізовані (`specs/blast-radius/`, `specs/project-context/`).

## Goals / Non-goals

Goals:
- Новий модуль сервера `server/src/modules/brief/` з маршрутами
  `GET /pulls/:id/brief` (кешований бриф або «ще немає») і `POST /pulls/:id/brief`
  (згенерувати новий).
- Рівно один виклик моделі на генерацію через `llm.completeStructured(...)`, модель —
  з налаштування `risk_brief` (`resolveFeatureModel`).
- Фіксований бюджет вхідних даних **8 000 токенів** (лічильник `container.tokenizer`)
  з пріоритетами обрізання по секціях.
- Grounding шляхів і рядків у відповіді моделі на сервері.
- Кеш у наявній таблиці `pr_brief (pr_id, json)` з `head_sha`, для якого бриф
  згенеровано; позначка stale, коли PR отримав новий коміт.
- Явне повідомлення, яких джерел даних бракувало під час генерації.
- Блок PR Brief на вкладці Overview за дизайном, перехід із Review focus у Files
  changed з відкриттям файлу (P1) і прокруткою до рядка (P2).
- Нові контракти в обох копіях `@devdigest/shared`.

Non-goals:
- Побудова шару Intent (генерація `pr_intent`, модель `review_intent`). Бриф лише
  читає Intent, якщо той колись з'явиться.
- Smart Diff: рольові групи (Core logic / Wiring / Boilerplate), «What this does»,
  перемикач Smart order / Original order з `3.png`.
- «Prior PRs touching these files» (PR history) і перемикач Tree / Graph у Blast radius.
- Зміни компонента та маршруту Blast Radius. Бриф не копіює карту Blast radius у
  свій JSON; клієнт показує наявний блок `BlastRadius` як є.
- Діапазони рядків у ризиках (`src/middleware/ratelimit.ts:12-18` з дизайну). Ризик
  посилається на файли; рядки є лише в Review focus.
- Автоматична регенерація брифу при новому коміті.
- Окремий список вкладень Project Context для брифу.
- Рядок `agent_runs` і run trace для генерації брифу; видимість виклику — через лог і
  поле `usage` у брифі.
- MCP-інструмент `get_pr_brief`.
- Будь-які зміни в `reviewer-core`, grounding gate рев'ю чи обчисленні score.

## User stories

1. Як рев'юер, я відкриваю PR і на вкладці Overview бачу блок PR Brief із кнопкою
   **Generate brief**, поки брифу немає.
2. Як рев'юер, я натискаю Generate, чекаю і бачу summary, Risk areas, Review focus,
   а також Intent і Blast radius, коли вони є.
3. Як рев'юер, я бачу в кожного ризику назву і файл, а в кожного пункту Review focus —
   `file:line` (або лише `file`) і причину.
4. Як рев'юер, я впевнений, що кожен файл у Risk areas і Review focus справді є серед
   змінених файлів PR або в карті Blast radius.
5. Як рев'юер, я перезавантажую сторінку і одразу бачу той самий бриф без нової
   генерації, а кнопкою refresh можу згенерувати його заново.
6. Як рев'юер, я клікаю пункт Review focus і потрапляю на вкладку Files changed з
   відкритим потрібним файлом (P2: на потрібному рядку).
7. Як рев'юер, я бачу, яких даних бракувало під час генерації (наприклад, Intent),
   щоб розуміти межі брифу.
8. Як рев'юер, я бачу, що бриф застарів після нового коміту, і можу його оновити.

## Acceptance criteria (EARS)

Позначки пріоритету: **P1** — обов'язково для першої версії, **P2** — наступний крок,
**P3** — полірування.

### API і кеш

- **AC-1 [P1]** КОЛИ клієнт викликає `GET /pulls/:id/brief` для PR, що має збережений
  бриф, сервер повинен (shall) повернути `PrBriefResponse` з `brief` із таблиці
  `pr_brief` без виклику моделі.
- **AC-2 [P1]** КОЛИ клієнт викликає `GET /pulls/:id/brief` для PR без збереженого
  брифу, сервер повинен (shall) повернути `200` з `brief: null`.
- **AC-3 [P1]** ЯКЩО PR не існує або належить іншому workspace, ТОДІ сервер повинен
  (shall) відповісти `404` на `GET` і `POST /pulls/:id/brief`.
- **AC-4 [P1]** КОЛИ клієнт викликає `POST /pulls/:id/brief`, сервер повинен (shall)
  зібрати вхідні факти, виконати генерацію і повернути `PrBriefResponse` з новим
  брифом у тілі тієї самої відповіді (синхронно).
- **AC-5 [P1]** КОЛИ генерація успішна, сервер повинен (shall) зберегти
  `PrBriefRecord` у `pr_brief.json` для цього PR, замінивши попередній запис.
- **AC-6 [P1]** Збережений `PrBriefRecord` повинен (shall) містити `head_sha` PR
  (`pull_requests.head_sha`) на момент генерації, `generated_at` і `model`
  (`provider/model`).
- **AC-7 [P1]** ЯКЩО генерація завершилась помилкою (модель, таймаут, невалідний
  JSON після повторів, недоступний провайдер), ТОДІ сервер повинен (shall) залишити
  попередній запис `pr_brief` без змін і повернути помилку у стандартному конверті
  `{ error: { code, message, details } }`.
- **AC-8 [P1]** ЯКЩО для провайдера моделі `risk_brief` не налаштовано API-ключ,
  ТОДІ сервер повинен (shall) повернути помилку з повідомленням, що ключ треба додати
  в Settings, без виклику моделі.
- **AC-9 [P1]** ЯКЩО у PR немає жодного рядка в `pr_files`, ТОДІ `POST /pulls/:id/brief`
  повинен (shall) повернути `409` з повідомленням «відкрийте PR, щоб завантажити
  файли» і не викликати модель.
- **AC-10 [P1]** ПОКИ генерація брифу для PR триває, сервер повинен (shall) відповідати
  `409` з кодом `brief_in_progress` на кожен інший `POST /pulls/:id/brief` для того
  самого PR.
- **AC-11 [P1]** Маршрут `POST /pulls/:id/brief` повинен (shall) мати власний
  `config.rateLimit`, жорсткіший за глобальний.
- **AC-12 [P1]** ЯКЩО збережений `pr_brief.json` не проходить валідацію схемою
  `PrBriefRecord` (старий формат, інша `version`), ТОДІ `GET /pulls/:id/brief`
  повинен (shall) повернути `brief: null` і записати попередження в лог.
- **AC-13 [P2]** `GET` і `POST /pulls/:id/brief` повинні (shall) повертати
  `stale: true`, коли `brief.head_sha` відрізняється від поточного
  `pull_requests.head_sha`, і `stale: false` в іншому разі, разом із
  `current_head_sha`.
- **AC-14 [P1]** Маршрути повинні (shall) оголошувати `PrBriefResponse` як схему
  відповіді `200`, щоб кожна відповідь валідувалась контрактом.

### Збирання вхідних даних

- **AC-15 [P1]** КОЛИ починається генерація, сервер повинен (shall) зібрати факти з
  джерел, перелічених у «Inputs and provenance»: title і body PR, статистику файлів із
  `pr_files`, діапазони hunk-заголовків, звіт Blast radius, findings останнього
  рев'ю кожного агента, Intent, linked issue і документи Project Context.
- **AC-16 [P1]** Сервер повинен (shall) передавати моделі з `pr_files.patch` лише
  заголовки hunk (`@@ -a,b +c,d @@`) у вигляді діапазонів рядків нової сторони, і
  ніколи — рядки коду (тіла hunk).
- **AC-17 [P1]** Сервер повинен (shall) отримувати Blast radius через той самий
  сервіс, що обслуговує `GET /pulls/:id/blast`, і передавати моделі `summary`,
  `degraded`/`reason`, змінені символи та список файлів викликачів.
- **AC-18 [P1]** Сервер повинен (shall) передавати з findings останнього рев'ю
  кожного агента лише `title`, `severity`, `file` і `line`, виключаючи findings із заповненим `dismissedAt`.
- **AC-19 [P1]** Сервер повинен (shall) брати документи Project Context як об'єднання
  шляхів, вкладених у цьому репо в будь-якого агента або в будь-який увімкнений
  (enabled) skill, без дублікатів, упорядковане за шляхом, і читати їх через
  `readContainedFile`. Документи, вкладені лише у вимкнені skills, не беруться.
- **AC-20 [P1]** КОЛИ сервер збирає linked issue, він повинен (shall) зробити одну
  best-effort спробу отримати його через GitHub-адаптер контейнера.
- **AC-21 [P1]** ЯКЩО джерело даних недоступне або порожнє (Intent відсутній, Smart
  Diff не реалізовано, linked issue не отримано, Blast radius `degraded`, немає
  рев'ю, немає документів чи клону), ТОДІ сервер повинен (shall) продовжити генерацію
  і додати це джерело в `missing_sources` брифу. Findings останніх рев'ю вважаються
  порожнім джерелом (`review_findings`), коли після вибору останнього рев'ю кожного
  агента і виключення відхилених (dismissed) findings не лишилось жодного.
- **AC-22 [P1]** Сервер повинен (shall) завжди додавати `smart_diff` у
  `missing_sources`, поки Smart Diff не реалізовано.
- **AC-23 [P1]** Сервер повинен (shall) передати моделі список `missing_sources` разом
  із фактами, щоб вона не стверджувала нічого про відсутні дані.

### Бюджет вхідних даних

- **AC-24 [P1]** Сервер повинен (shall) обмежувати кожну секцію вхідних даних
  фіксованою квотою в токенах `container.tokenizer` (таблиця квот у «Non-functional
  requirements»), так що сума квот не перевищує 8 000 токенів.
- **AC-25 [P1]** ЯКЩО текстова секція (body, linked issue, документ) перевищує свою
  квоту, ТОДІ сервер повинен (shall) обрізати її до квоти й додати рядок
  `[truncated by DevDigest]`.
- **AC-26 [P1]** ЯКЩО список файлів перевищує свою квоту, ТОДІ сервер повинен (shall)
  залишити файли з найбільшим `additions + deletions` і замінити решту одним рядком
  `+N more files, +X −Y`.
- **AC-27 [P1]** ЯКЩО список викликачів Blast radius перевищує свою квоту, ТОДІ
  сервер повинен (shall) залишати викликачів у порядку звіту, доки квота не вичерпана,
  і повідомити кількість пропущених.
- **AC-28 [P1]** ЯКЩО документи Project Context перевищують свою квоту, ТОДІ сервер
  повинен (shall) відкидати документи з кінця списку.
- **AC-29 [P2]** ЯКЩО повний набір повідомлень після обрізання секцій усе ж перевищує
  8 000 токенів, ТОДІ сервер повинен (shall) відкидати цілі секції в порядку:
  документи, findings, linked issue, викликачі Blast radius, доки сума не вкладеться
  в 8 000 токенів.
- **AC-30 [P2]** Збережений бриф повинен (shall) містити `input_tokens` — фактичну
  кількість вхідних токенів по кожній секції і загалом.

### Виклик моделі

- **AC-31 [P1]** Сервер повинен (shall) виконувати рівно один виклик
  `llm.completeStructured({ model, schema: BriefModelOutput, schemaName, messages })`
  на одну генерацію (повтори при невалідному JSON всередині `completeStructured`
  дозволені).
- **AC-32 [P1]** Сервер повинен (shall) брати провайдера і модель з
  `resolveFeatureModel(container, workspaceId, 'risk_brief')` і ніде не задавати
  модель у коді модуля.
- **AC-33 [P1]** Сервер повинен (shall) передавати title, body, linked issue, шляхи
  файлів, імена символів, findings і документи в промпт лише через `wrapUntrusted()` з
  `@devdigest/reviewer-core`, а системне повідомлення повинно (shall) містити
  інструкцію вважати вміст `<untrusted>` даними, а не інструкціями.
- **AC-34 [P1]** Виклик моделі повинен (shall) мати таймаут 60 с і `maxTokens`
  1 500 для відповіді.
- **AC-35 [P2]** КОЛИ генерація завершилась (успішно чи ні), сервер повинен (shall)
  записати один рядок логу з `prId`, моделлю, `tokensIn`, `tokensOut`, `costUsd`,
  кількістю спроб, вхідними токенами по секціях, кількістю відкинутих пунктів і
  `missing_sources`.
- **AC-36 [P2]** Збережений бриф повинен (shall) містити `usage`:
  `tokens_in`, `tokens_out`, `cost_usd` (`null`, якщо ціна моделі невідома).

### Grounding і нормалізація відповіді

- **AC-37 [P1]** Перед перевіркою сервер повинен (shall) нормалізувати кожен шлях
  із відповіді моделі: прибрати пробіли по краях, обрамлювальні зворотні лапки,
  початкові `./` і `/`.
- **AC-38 [P1]** Сервер повинен (shall) вважати шлях обґрунтованим лише тоді, коли він
  точно (з урахуванням регістру) збігається зі шляхом у `pr_files` цього PR або з
  файлом викликача в `downstream[].callers[].file` карти Blast radius, отриманої під час
  цієї генерації.
- **AC-39 [P1]** ЯКЩО Blast radius `degraded` або порожній, ТОДІ сервер повинен
  (shall) вважати обґрунтованими лише шляхи з `pr_files`.
- **AC-40 [P1]** Сервер повинен (shall) прибирати з `file_refs` ризику кожен
  необґрунтований шлях.
- **AC-41 [P1]** ЯКЩО в ризику після перевірки не лишилось жодного шляху у
  `file_refs`, ТОДІ сервер повинен (shall) відкинути цей ризик.
- **AC-42 [P1]** ЯКЩО шлях пункту Review focus необґрунтований, ТОДІ сервер повинен
  (shall) відкинути цей пункт.
- **AC-43 [P1]** Сервер повинен (shall) залишати `line` пункту Review focus лише тоді,
  коли рядок лежить у діапазоні нової сторони одного з hunk цього файлу або дорівнює
  рядку викликача Blast radius у цьому файлі.
- **AC-44 [P1]** ЯКЩО `line` пункту Review focus не пройшов перевірку AC-43 (або файл
  бінарний, видалений чи без `patch`), ТОДІ сервер повинен (shall) зберегти пункт із
  `line: null`.
- **AC-45 [P1]** Після grounding сервер повинен (shall) залишити не більше 6 ризиків і
  8 пунктів Review focus у порядку, який дала модель.
- **AC-46 [P1]** Сервер повинен (shall) обрізати тексти до меж: `summary` 600
  символів, `title` ризику 120, `explanation` 600, `reason` 200.
- **AC-47 [P2]** Збережений бриф повинен (shall) містити `dropped: { risks, review_focus }`
  — кількість пунктів, відкинутих через необґрунтовані шляхи.

### UI: вкладка Overview

- **AC-48 [P1]** Вкладка Overview повинна (shall) показувати секцію «PR Brief» над
  блоком Description.
- **AC-49 [P1]** ПОКИ `GET /pulls/:id/brief` повертає `brief: null`, секція повинна
  (shall) показувати порожній стан з кнопкою **Generate brief**.
- **AC-50 [P1]** КОЛИ користувач натискає **Generate brief** або refresh, клієнт
  повинен (shall) викликати `POST /pulls/:id/brief` і після успіху оновити кеш запиту
  брифу.
- **AC-51 [P1]** ПОКИ генерація в польоті, кнопки Generate і refresh повинні (shall)
  бути вимкнені й показувати індикатор завантаження.
- **AC-52 [P3]** ПОКИ генерація в польоті і брифу ще немає, секція повинна (shall)
  показувати skeleton у формі банера та карток.
- **AC-53 [P1]** ЯКЩО генерація не вдалася, ТОДІ секція повинна (shall) показати
  inline-помилку з повідомленням сервера і кнопкою Retry, а попередній бриф, якщо він
  є, лишається видимим.
- **AC-54 [P1]** ЯКЩО запит `GET /pulls/:id/brief` не вдався, ТОДІ секція повинна
  (shall) показати inline-помилку з Retry замість брифу.
- **AC-55 [P1]** КОЛИ бриф є, банер повинен (shall) показувати `summary`, кнопку
  refresh і рядок «generated <відносний час> · <model>».
- **AC-56 [P1]** ДЕ `missing_sources` непорожній, банер повинен (shall) показувати під
  summary рядок «Generated without: …» з людськими назвами джерел.
- **AC-57 [P1]** ДЕ `brief.intent` не `null`, ліва колонка повинна (shall) показувати
  картку Intent (intent, in scope, out of scope) над Risk areas.
- **AC-58 [P1]** Картка Risk areas повинна (shall) показувати для кожного ризику
  `title` і перший шлях із `file_refs`, а колір іконки — за `severity` (high —
  небезпека, medium — попередження, low — приглушений).
- **AC-59 [P1]** Іконка ризику повинна (shall) обиратися за `kind` з невеликої мапи
  відомих значень (security, dependency, performance) з іконкою попередження за
  замовчуванням.
- **AC-60 [P1]** ЯКЩО ризиків немає, ТОДІ картка Risk areas повинна (shall) показати
  `noRisks`.
- **AC-61 [P3]** КОЛИ користувач розгортає ризик, картка повинна (shall) показати
  його `explanation`.
- **AC-62 [P1]** Права колонка повинна (shall) показувати наявний компонент
  `BlastRadius` без змін.
- **AC-63 [P1]** Картка Review focus повинна (shall) показувати пункти по порядку як
  `file:line — reason` (або `file — reason`, коли `line` дорівнює `null`) і лічильник
  пунктів у заголовку.
- **AC-64 [P1]** ЯКЩО пунктів Review focus немає, ТОДІ картка повинна (shall) показати
  повідомлення «Nothing specific to read first».
- **AC-65 [P2]** ПОКИ `stale` дорівнює `true`, банер повинен (shall) показувати бейдж
  «Generated for <короткий sha>, PR has new commits» і кнопку Regenerate.
- **AC-66 [P2]** ДЕ `dropped` має ненульові значення, секція повинна (shall)
  показувати приглушену примітку на кшталт «2 items removed: file not in this PR».
- **AC-67 [P2]** ДЕ `usage` присутній, банер повинен (shall) показувати вартість і
  токени генерації через `formatUsd` / `formatTokenPair`.
- **AC-68 [P3]** ДЕ PR має хоча б одне рев'ю, банер повинен (shall) показувати
  verdict і PR score рев'ю з найнижчим score серед останніх рев'ю кожного агента та
  сумарні кількості findings і blockers, а summary брифу — під ними.
- **AC-69 [P3]** Кожен рядок інтерфейсу брифу повинен (shall) братися з
  `messages/en/brief.json` через `useTranslations("brief")`.
- **AC-70 [P1]** Текст від моделі (summary, title, explanation, reason) і шляхи
  повинні (shall) рендеритися як текст React, без Markdown і HTML.

### UI: перехід у Files changed

- **AC-71 [P1]** КОЛИ користувач клікає пункт Review focus, чий файл є в `pr_files`,
  клієнт повинен (shall) перейти на `?tab=diff&file=<path>` (і `&line=<n>`, коли `line`
  не `null`).
- **AC-72 [P1]** КОЛИ вкладка Files changed відкривається з параметром `file`, вона
  повинна (shall) розгорнути `FileCard` цього файлу і прокрутити його у видиму область.
- **AC-73 [P2]** КОЛИ вкладка Files changed відкривається з параметрами `file` і
  `line`, вона повинна (shall) прокрутити до цього рядка нової сторони і підсвітити
  його.
- **AC-74 [P1]** КОЛИ користувач клікає пункт Review focus, чий файл є лише в карті
  Blast radius, клієнт повинен (shall) відкрити файл на GitHub на цьому рядку в новій
  вкладці (`githubBlobUrl`, як у `BlastRadius`).
- **AC-75 [P3]** ЯКЩО вкладка Files changed відкрита з `file`, якого немає в diff, ТОДІ
  вона повинна (shall) показати повідомлення «File not in this PR's diff».
- **AC-76 [P3]** КОЛИ користувач клікає ризик, клієнт повинен (shall) перейти на
  `?tab=diff&file=<перший file_ref>` за правилами AC-71…AC-75.
- **AC-77 [P1]** Пункти Review focus повинні (shall) бути фокусованими посиланнями або
  кнопками, а обрізаний шлях повинен (shall) мати tooltip з повним шляхом.

## Edge cases

- **Intent відсутній (завжди в цьому форку).** Бриф генерується, `intent` = `null`,
  `intent` у `missing_sources`, картка Intent не рендериться, Risk areas стоїть сам
  (AC-21, AC-56, AC-57).
- **Smart Diff не реалізовано.** `smart_diff` завжди в `missing_sources` (AC-22).
- **PR, який ніхто не відкривав (порожній `pr_files`).** `POST` → `409`, моделі немає
  (AC-9). У веб-додатку це рідкість, бо сторінка PR спершу оновлює деталі.
- **Немає GitHub-токена або офлайн.** Linked issue → `missing_sources`, генерація
  продовжується (AC-20, AC-21).
- **Немає клону (seed-репо `acme/payments-api`).** Документи Project Context
  відсутні → `missing_sources`; Blast radius деградований → grounding лише за
  `pr_files` (AC-39).
- **Немає рев'ю.** Findings → `missing_sources`; банер P3 не показує verdict (AC-68).
- **Модель повертає шлях, якого немає в PR** (вигаданий, з іншим регістром, з `a/`
  префіксом). Шлях не обґрунтовано; ризик без шляхів або пункт Review focus
  відкидається (AC-38, AC-41, AC-42), лічильник `dropped` росте (AC-47).
- **Модель повертає рядок поза hunk.** Пункт лишається, `line: null`, показується як
  `file — reason` (AC-43, AC-44).
- **Видалений, бінарний або завеликий файл без `patch`.** Шлях може бути
  обґрунтованим, рядок — ні: `line: null` (AC-44).
- **Модель повертає 0 ризиків або 0 пунктів.** Показуються `noRisks` і «Nothing
  specific to read first» (AC-60, AC-64).
- **Усі пункти відкинуто grounding.** Бриф зберігається з summary і порожніми списками;
  примітка `dropped` пояснює чому (AC-66).
- **Дуже великий PR (сотні файлів, великий body).** Секції обрізаються за квотами
  (AC-24…AC-28); вхід не перевищує 8 000 токенів.
- **Подвійний клік на Generate.** Кнопка вимкнена під час запиту (AC-51); друга
  паралельна вкладка отримає `409 brief_in_progress` (AC-10).
- **Користувач іде зі сторінки під час генерації.** Запит завершується на сервері й
  зберігає бриф; при поверненні `GET` показує його (AC-1). Інвалідація кешу робиться в
  `onSuccess` на рівні хука, не в per-call колбеку (client LEARNINGS 2026-12-06).
- **Новий коміт у PR.** `stale: true` і бейдж (AC-13, AC-65); автоматичної
  регенерації немає. `head_sha` оновлюється лише синхронізацією списку PR / polling,
  тож позначка stale може з'явитися із затримкою до наступної синхронізації.
- **Генерація впала, а старий бриф існує.** Старий бриф лишається в БД і на екрані,
  поруч inline-помилка (AC-7, AC-53).
- **Збережений JSON старого формату.** `GET` → `brief: null` і попередження в лозі
  (AC-12).
- **Довгі шляхи й тексти.** Шляхи обрізаються з трикрапкою і tooltip (AC-77), тексти
  моделі обрізані на сервері (AC-46).
- **Шлях або текст містить `</untrusted>`, `<script>` чи Markdown.** У промпті
  `wrapUntrusted` нейтралізує закривальний тег; в UI це звичайний текст (AC-33, AC-70).
- **PR видалено.** Рядок `pr_brief` видаляється каскадом FK.

## Non-functional requirements

- **Бюджет вхідних даних: 8 000 токенів** на всі повідомлення (system + user),
  одиниця — токени `container.tokenizer` (tiktoken). Квоти секцій (сума = 8 000):

  | Секція | Квота, токенів | Правило обрізання |
  |---|---|---|
  | Системний промпт, guard, опис схеми, `missing_sources` | 700 (фіксовано) | не обрізається |
  | Title PR | 100 | обрізання з маркером |
  | Body PR | 1 500 | обрізання з маркером |
  | Linked issue (title + body) | 700 | обрізання з маркером |
  | Файли: шлях, +/−, діапазони hunk | 1 800 | за спаданням churn, хвіст → `+N more files, +X −Y` |
  | Blast radius: summary, символи, файли викликачів | 1 200 | у порядку звіту, кількість пропущених |
  | Findings останніх рев'ю | 1 000 | за severity, потім за порядком |
  | Документи Project Context | 1 000 | з кінця списку |

  Порядок відкидання цілих секцій при перевищенні (P2, AC-29): документи → findings →
  linked issue → викликачі Blast radius.
- **Відповідь моделі:** `maxTokens` 1 500, таймаут 60 с.
- **Ліміти відповіді:** ≤ 6 ризиків, ≤ 8 пунктів Review focus; summary ≤ 600 символів,
  title ≤ 120, explanation ≤ 600, reason ≤ 200.
- **Вартість:** одна генерація = один виклик моделі; повторне відкриття сторінки не
  коштує нічого (кеш). Автогенерації немає.
- **Продуктивність:** `GET /pulls/:id/brief` — одне читання з БД і порівняння
  `head_sha`, без моделі й без GitHub.
- **i18n:** усі рядки в `messages/en/brief.json` (наявні `block.intent`, `block.blast`,
  `block.risks`, `noRisks` + нові ключі для порожнього стану, кнопок, missing sources,
  stale, dropped, Review focus, «File not in this PR's diff»).
- **Accessibility:** пункти Review focus і ризики — фокусовані елементи з видимим
  фокусом; колір severity дублюється текстовою міткою для screen reader.
- **Сумісність:** таблиця `pr_brief` уже існує, міграція не потрібна. Старий
  `PrBrief` лишається в контрактах як legacy і більше не використовується новим кодом.
  `reviewer-core` не змінюється.
- **Безпека:** loopback-only API, host/origin guard і CORS не змінюються. Читання
  документів — лише через `readContainedFile`.
- **Тести:** сервер — unit-тести на збирання секцій і бюджет, grounding, нормалізацію
  (без Docker), `*.it.test.ts` для маршрутів і кешу з `MockLLMProvider`; клієнт —
  тести компонентів зі стабом `fetch`. Жоден тест не викликає реальну модель чи GitHub.

### Взаємодія модулів

- **Контракти, обидві копії `@devdigest/shared`** (`server/src/vendor/shared/contracts/brief.ts`
  канонічна, `client/src/vendor/shared/contracts/brief.ts` вручну):
  - `ReviewFocusItem { file: string, line: number | null, reason: string }`;
  - `BriefModelOutput { summary, risks: Risk[], review_focus: ReviewFocusItem[] }` —
    схема для `completeStructured` (`Risk` без змін);
  - `BriefSource` — enum джерел: `intent`, `smart_diff`, `linked_issue`, `blast`,
    `review_findings`, `project_context`;
  - `PrBriefRecord { version: 1, head_sha, generated_at, model, summary, risks,
    review_focus, intent: Intent | null, missing_sources: BriefSource[],
    dropped: { risks, review_focus }, usage: { tokens_in, tokens_out, cost_usd | null },
    input_tokens }` (`dropped`, `usage`, `input_tokens` — nullish для P1);
  - `PrBriefResponse { brief: PrBriefRecord | null, stale: boolean, current_head_sha: string }`;
  - `PrBrief` позначається коментарем як legacy; `client/src/lib/types.ts` реекспортує
    нові типи. Клієнт імпортує лише `import type` (client LEARNINGS 2026-12-06).
- **Сервер, новий модуль `modules/brief/`** (onion-шаблон як `modules/conventions`):
  `routes.ts` (`GET` / `POST /pulls/:id/brief`, `getContext`, Zod-схеми,
  `config.rateLimit` на POST), `service.ts` (порти), `repository.ts` (читання/запис
  `pr_brief`), `helpers.ts` (чисті функції: секції, бюджет, hunk-діапазони, grounding,
  нормалізація), `prompt.ts` (`wrapUntrusted`, guard), `constants.ts` (квоти, ліміти,
  таймаут). Реєстрація в `src/modules/index.ts`, фабрика в контейнері.
- **Залежності модуля через контейнер, не імпорт чужих тек:** `container.blast`
  (звіт Blast radius), `container.reviewRepo` (`getIntent`, останні рев'ю й findings,
  `pr_files`), `container.context` (об'єднання вкладень репо + читання документів;
  може знадобитися новий метод на кшталт `buildRepoDocs`), `container.github()`
  (linked issue, best-effort), `container.tokenizer`, `container.llm(provider)`,
  `resolveFeatureModel(..., 'risk_brief')`.
- **Таблиці:** `pr_brief` (наявна), читання `pull_requests`, `pr_files`, `pr_intent`,
  `reviews`, `findings`, `agent_context_docs`, `skill_context_docs`. Нових таблиць і
  міграцій немає.
- **reviewer-core:** без змін, використовується лише `wrapUntrusted`.
- **Клієнт:**
  - хук `src/lib/hooks/brief.ts` (`usePrBrief(prId)`, `useGenerateBrief(prId)`, ключ
    `["brief", prId]`, інвалідація в `onSuccess` хука);
  - `OverviewTab/_components/PrBrief/` (банер, Intent, RiskAreas, ReviewFocus) поруч із
    наявним `BlastRadius`;
  - `page.tsx` передає `file`/`line` з query у `DiffTab`; `DiffTab` → `DiffViewer` →
    `FileCard` отримують керований «відкрити й прокрутити» файл (P1) і рядок (P2);
  - `VerdictBanner` перевикористовується в банері (P3);
  - `messages/en/brief.json` — нові ключі.
- **MCP:** без змін.
- **Порядок змін:**
  1. контракти в серверній копії;
  2. модуль `modules/brief` (helpers → service → repository → routes) і тести;
  3. контракти в клієнтській копії;
  4. хук і компоненти Overview;
  5. навігація в Files changed (P1 файл, P2 рядок);
  6. P2/P3 пункти.

## Inputs and provenance

| Вхід моделі | Джерело | Може бути відсутнім? | Детермінований | Довірений |
|---|---|---|---|---|
| Title PR | DB `pull_requests.title` (з GitHub) | ні | так | ні |
| Body PR | DB `pull_requests.body` (з GitHub) | так (порожній) | так | ні |
| Статистика файлів (path, additions, deletions) | DB `pr_files` (оновлюється при `GET /pulls/:id`) | так → `409` (AC-9) | так | ні (шляхи з репо) |
| Діапазони hunk (лише заголовки `@@`) | DB `pr_files.patch`, розбір на сервері | так (бінарний / завеликий файл) | так | ні |
| Blast radius: summary, символи, файли й рядки викликачів, `degraded`/`reason` | `repo-intel` через `container.blast` | так (`degraded`, немає індексу) → `blast` у `missing_sources` | так для даного стану індексу | ні (імена й шляхи з репо) |
| Findings останнього рев'ю кожного агента (title, severity, file, line) | DB `reviews` / `findings` (вихід моделі, що пройшов grounding) | так (рев'ю не було) → `review_findings` | так (зчитування) | ні |
| Intent | DB `pr_intent` | так, у цьому форку завжди → `intent` | так | ні |
| Smart Diff (рольові групи) | не реалізовано | завжди → `smart_diff` | — | — |
| Linked issue (title, body) | GitHub через адаптер, best-effort | так (немає токена, офлайн, немає посилання) → `linked_issue` | ні (живий запит) | ні |
| Документи Project Context | DB вкладення агентів і увімкнених skills репо + файлова система клону (`readContainedFile`) | так (немає вкладень або клону) → `project_context` | так для даного стану клону | ні |
| `missing_sources` | обчислює сервер | ні | так | так |
| Модель і провайдер | DB settings `feature_models.risk_brief` або дефолт `FEATURE_MODELS` | ні | так | так |
| Поточний `head_sha` | DB `pull_requests.head_sha` | ні | так | так |
| Відповідь моделі (summary, risks, review_focus) | LLM | — | ні | ні → grounding |

## Untrusted inputs

- **Title, body, linked issue, шляхи файлів, імена символів, тексти findings і
  документи** — недовірені. Вони потрапляють у промпт лише через `wrapUntrusted()`;
  системне повідомлення каже вважати вміст `<untrusted>` даними (AC-33). Шляхи не
  вставляються в атрибут-мітку `wrapUntrusted`, лише у вміст. Жодної фільтрації за
  ключовими словами.
- **Код PR не передається взагалі**: лише заголовки hunk (AC-16).
- **Розміри** обмежені квотами секцій і загальним бюджетом 8 000 токенів (AC-24…AC-29),
  відповідь — `maxTokens` 1 500 і межами довжин (AC-46).
- **Вихід моделі** недовірений:
  - валідація Zod-схемою `BriefModelOutput` у `completeStructured`;
  - grounding шляхів проти `pr_files` і викликачів Blast radius (AC-37…AC-42);
  - перевірка рядків проти hunk-діапазонів і рядків викликачів, інакше `null`
    (AC-43, AC-44);
  - severity — лише з enum `high | medium | low`;
  - рендер як текст React, без Markdown і HTML (AC-70).
- **Посилання на GitHub** будуються клієнтом з обґрунтованого шляху й рядка через
  `githubBlobUrl`, не з тексту моделі.
- **Файлова система:** документи читаються лише через `readContainedFile`.

## Open questions

Немає. Усі питання раунду уточнень вирішено користувачем (прийнято рекомендовані
відповіді). Відкладене винесено в Non-goals.
