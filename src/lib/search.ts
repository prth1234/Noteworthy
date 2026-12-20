export interface SearchableNote {
  id: string;
  title: string;
  bodyText: string;
  tagNames: string[];
  updatedAt: number;
  pinned?: boolean;
  favorite?: boolean;
}

export interface SearchHit {
  score: number;
  snippet: string;
  matchTerm: string;
}

function isAcronymMatch(words: string[], q: string): boolean {
  if (q.length < 2 || words.length < q.length) return false;
  const initials = words.map((w) => w[0]).join("");
  return initials.includes(q);
}

/**
 * Tight fuzzy check: only allows subsequence matching when characters stay
 * reasonably close together (avoids matching across 4 unrelated words).
 */
function tightTitleFuzzy(titleLow: string, q: string): boolean {
  if (q.length < 3) return false;
  let qi = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < titleLow.length && qi < q.length; i++) {
    if (titleLow[i] === q[qi]) {
      if (first < 0) first = i;
      last = i;
      qi++;
    }
  }
  if (qi < q.length) return false;
  return last - first <= q.length * 2 + 2;
}

export function scoreNoteSearch(note: SearchableNote, rawQuery: string): SearchHit | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { score: 0, snippet: "", matchTerm: "" };

  const terms = q.split(/\s+/).filter(Boolean);
  const titleClean = (note.title || "").trim();
  const titleLow = titleClean.toLowerCase();
  const titleWords = titleLow.split(/[^a-z0-9]+/).filter(Boolean);
  const tagLow = note.tagNames.join(" ").toLowerCase();
  const bodyClean = note.bodyText.replace(/\s+/g, " ").trim();
  const bodyLow = bodyClean.toLowerCase();

  let tier = -1;
  let sub = 0;

  if (titleLow === q) {
    tier = 0;
  } else if (titleLow.startsWith(q)) {
    tier = 10;
    sub = titleLow.length;
  } else if (titleWords.some((w) => w === q)) {
    tier = 20;
    sub = titleLow.indexOf(q);
  } else if (titleWords.some((w) => w.startsWith(q))) {
    tier = 30;
    const idx = titleWords.findIndex((w) => w.startsWith(q));
    sub = idx * 10 + (titleWords[idx]?.length ?? 0);
  } else if (isAcronymMatch(titleWords, q)) {
    tier = 40;
    sub = titleWords.length;
  } else if (titleLow.includes(q)) {
    tier = 50;
    sub = titleLow.indexOf(q);
  } else if (terms.length > 1 && terms.every((t) => titleLow.includes(t))) {
    tier = 55;
    sub = titleLow.length;
  } else if (note.tagNames.some((t) => t.toLowerCase() === q)) {
    tier = 60;
  } else if (note.tagNames.some((t) => t.toLowerCase().includes(q)) || (terms.length > 1 && terms.every((t) => tagLow.includes(t)))) {
    tier = 65;
  }

  const bodyExactIdx = bodyLow.indexOf(q);
  const allTermsCombined =
    terms.length > 1 && terms.every((t) => titleLow.includes(t) || tagLow.includes(t) || bodyLow.includes(t));

  const titleCompact = titleLow.replace(/[^a-z0-9]+/g, "");
  const qCompact = q.replace(/[^a-z0-9]+/g, "");

  if (tier < 0) {
    if (bodyExactIdx >= 0) {
      // Whole-word body match ranks above mid-word substring match
      const before = bodyExactIdx === 0 ? " " : bodyLow[bodyExactIdx - 1];
      const after = bodyExactIdx + q.length >= bodyLow.length ? " " : bodyLow[bodyExactIdx + q.length];
      const isWholeWord = !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
      tier = isWholeWord ? 70 : 75;
      sub = Math.min(999, bodyExactIdx);
    } else if (allTermsCombined) {
      tier = 80;
    } else if (qCompact.length >= 2 && titleCompact.includes(qCompact)) {
      tier = 85;
      sub = titleCompact.indexOf(qCompact);
    } else if (tightTitleFuzzy(titleLow, q)) {
      tier = 90;
      sub = titleLow.length;
    } else {
      return null;
    }
  }

  let hitTerm = "";
  let snippetIdx = -1;
  if (bodyExactIdx >= 0) {
    hitTerm = q;
    snippetIdx = bodyExactIdx;
  } else {
    for (const t of terms) {
      const idx = bodyLow.indexOf(t);
      if (idx >= 0) {
        hitTerm = t;
        snippetIdx = idx;
        break;
      }
    }
  }

  let snippet = "";
  if (snippetIdx >= 0) {
    const start = Math.max(0, snippetIdx - 32);
    const end = Math.min(bodyClean.length, snippetIdx + 84);
    snippet = `${start > 0 ? "…" : ""}${bodyClean.slice(start, end).trim()}${end < bodyClean.length ? "…" : ""}`;
  }

  // Combine tier + position/length subscore (bounded < 10_000)
  const score = tier * 10000 + Math.min(9999, Math.max(0, sub));
  return { score, snippet, matchTerm: hitTerm };
}
