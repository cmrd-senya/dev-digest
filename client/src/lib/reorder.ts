/* reorder.ts — ordered-list helpers shared by the attach-and-order lists
   (Agent Skills tab, Project Context tabs). Pure; ids are opaque strings. */

/** Check = append to the end of the prompt order; uncheck = remove. */
export function toggleLink(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** Move `id` to the position currently held by `targetId`. */
export function moveTo(ids: string[], id: string, targetId: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/** Move `id` one step up (-1) or down (+1); no-op at the ends. */
export function moveBy(ids: string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const target = ids[from + delta];
  return from < 0 || target === undefined ? ids : moveTo(ids, id, target);
}
