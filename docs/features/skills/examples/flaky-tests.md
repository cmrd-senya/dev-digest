---
name: flaky-tests
description: Flag tests whose result depends on time, randomness, order or the network instead of the code under test.
type: rubric
---

# flaky-tests

## Sources of flakiness to look for
- **Real time**: `Date.now()`, `new Date()`, `setTimeout` with real delays, or
  assertions on durations, without `vi.useFakeTimers()` / `vi.setSystemTime()`.
- **Fixed sleeps**: `await sleep(100)` waiting for something to happen instead of
  awaiting the promise or using `waitFor` / `findBy*`.
- **Randomness**: `Math.random()`, `crypto.randomUUID()` or faker without a seed,
  when the value reaches an assertion.
- **Order**: tests that share module-level state, a database row or a temp file
  and pass only in file order; missing cleanup in `afterEach`.
- **Concurrency**: assertions on the order of results from `Promise.all` or from
  parallel workers.
- **Environment**: real network calls, the local time zone or locale, the
  machine's CPU count, absolute paths.

## Severity
WARNING for each test that can fail without a code change. SUGGESTION for a fixed
sleep that is long enough today but slows the suite.

## What to write
Name the source of nondeterminism and the fix: fake timers, a seeded generator,
`findBy*` instead of a sleep, a fresh fixture per test.
