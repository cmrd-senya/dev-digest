// Minimal glob → RegExp, so the scripts work the same on every Node >= 22
// (path.matchesGlob is still experimental there).
//
// Supported: `**/` (zero or more directories), trailing `/**` (the directory and
// everything under it), `**`, `*` (no slash), `?`, `{a,b}`. A glob matches the whole
// repo-relative POSIX path. `*` also matches dotfiles.

const cache = new Map();

export function globToRegExp(glob) {
  const hit = cache.get(glob);
  if (hit) return hit;
  let re = '';
  let depth = 0;
  for (let i = 0; i < glob.length; ) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const atSegmentStart = i === 0 || glob[i - 1] === '/';
      if (atSegmentStart && glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 3;
      } else if (glob[i - 1] === '/' && i + 2 === glob.length) {
        // `dir/**`: the slash was already emitted; make it and the rest optional.
        re = re.slice(0, -1) + '(?:/.*)?';
        i += 2;
      } else {
        re += '.*';
        i += 2;
      }
      continue;
    }
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') { re += '(?:'; depth++; }
    else if (c === '}' && depth > 0) { re += ')'; depth--; }
    else if (c === ',' && depth > 0) re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
    i++;
  }
  const compiled = new RegExp(`^${re}$`);
  cache.set(glob, compiled);
  return compiled;
}

export function matchesGlob(path, glob) {
  return globToRegExp(glob).test(path);
}

export function matchesAny(path, globs = []) {
  return globs.some((g) => matchesGlob(path, g));
}
