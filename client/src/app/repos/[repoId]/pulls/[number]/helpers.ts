/* Pure query-param helpers of the PR detail page (specs/pr-brief Q11). */

/** Query string for switching to `tab`; a file / line focus does not survive a tab switch. */
export function tabSearch(search: URLSearchParams, tab: string): string {
  const sp = new URLSearchParams(search.toString());
  sp.set("tab", tab);
  sp.delete("file");
  sp.delete("line");
  return sp.toString();
}

/** The Files changed focus from `?file=&line=`; `line` only when it is a positive integer. */
export function readFocus(search: { get(key: string): string | null }): { file: string | null; line: number | null } {
  const file = search.get("file");
  const raw = search.get("line");
  const line = raw != null && /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
  return { file: file || null, line };
}
