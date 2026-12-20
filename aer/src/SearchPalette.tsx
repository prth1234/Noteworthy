import { useState } from "preact/hooks";
import type { Ref } from "preact";
import type { Note, Tag } from "./lib/blocks";
import { scoreNoteSearch } from "./lib/search";
import { IconSearch } from "./icons";

type ResultNote = Pick<Note, "id" | "title" | "tags" | "updatedAt">;
export type SearchResult = { note: ResultNote; snippet: string; matchTerm: string; score: number };

const resultNote = ({ id, title, tags, updatedAt }: Note): ResultNote => ({ id, title, tags, updatedAt });

export function searchNotes(notes: Note[], tags: Tag[], query: string): SearchResult[] {
  const raw = query.trim();
  if (!raw) {
    return [...notes]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12)
      .map((n) => ({
        note: resultNote(n),
        snippet: "",
        matchTerm: "",
        score: 0,
      }));
  }
  const out: SearchResult[] = [];
  for (const n of notes) {
    const tagNames = n.tags
      .map((tid) => tags.find((t) => t.id === tid)?.name ?? "")
      .filter(Boolean);
    const hit = scoreNoteSearch(
      {
        id: n.id,
        title: n.title,
        bodyText: n.body.replace(/<\/?copy>/g, ""),
        tagNames,
        updatedAt: n.updatedAt,
        pinned: n.pinned,
        favorite: n.favorite,
      },
      raw,
    );
    if (hit) {
      out.push({ note: resultNote(n), snippet: hit.snippet, matchTerm: hit.matchTerm, score: hit.score });
    }
  }
  return out.sort((a, b) => a.score - b.score || b.note.updatedAt - a.note.updatedAt).slice(0, 25);
}

export function SearchPanel({ palInputRef, palQ, palResults, tags, onQuery, onOpen, onDismiss, loading = false }: {
  palInputRef: Ref<HTMLInputElement>;
  palQ: string;
  palResults: SearchResult[];
  tags: Tag[];
  onQuery: (query: string) => void;
  onOpen: (id: string) => void;
  onDismiss: () => void;
  loading?: boolean;
}) {
  const [palSelectedId, setPalSelectedId] = useState<string | null>(null);
  const palIdx = Math.max(0, palResults.findIndex(({ note }) => note.id === palSelectedId));

  return (
    <div class="palette">
      <div class="palette-in">
        <IconSearch size={14} />
        <input
          ref={palInputRef}
          value={palQ}
          placeholder="Search notes…"
          onInput={(e) => { onQuery(e.currentTarget.value); setPalSelectedId(null); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Escape") onDismiss();
            else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const delta = e.key === "ArrowDown" ? 1 : -1;
              const next = Math.max(0, Math.min(palResults.length - 1, palIdx + delta));
              setPalSelectedId(palResults[next]?.note.id ?? null);
            }
            else if (e.key === "Enter" && palResults[palIdx]) onOpen(palResults[palIdx].note.id);
          }}
        />
        {palQ && (
          <button
            type="button"
            class="palette-clear"
            aria-label="Clear search"
            onClick={() => { onQuery(""); setPalSelectedId(null); }}
          >
            ×
          </button>
        )}
        <button type="button" class="palette-cancel" onClick={onDismiss}>Cancel</button>
      </div>
      <div class="palette-list">
        {palResults.map(({ note: n, snippet, matchTerm }, i) => {
          const hi = matchTerm && snippet ? snippet.toLowerCase().indexOf(matchTerm) : -1;
          return (
            <button
              key={n.id}
              type="button"
              class={`palette-row ${i === palIdx ? "active" : ""}`}
              onClick={() => onOpen(n.id)}
            >
              <div class="palette-row-top">
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{n.title.trim() || "Untitled"}</span>
                {n.tags.length > 0 && (
                  <span style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                    {n.tags.slice(0, 2).map((tid) => {
                      const tag = tags.find((t) => t.id === tid);
                      return tag ? <span key={tid} class="palette-tag">{tag.name}</span> : null;
                    })}
                  </span>
                )}
              </div>
              {snippet && (
                <div class="palette-snip">
                  {hi >= 0 ? (
                    <>
                      {snippet.slice(0, hi)}
                      <mark>{snippet.slice(hi, hi + matchTerm.length)}</mark>
                      {snippet.slice(hi + matchTerm.length)}
                    </>
                  ) : snippet}
                </div>
              )}
            </button>
          );
        })}
        {palResults.length === 0 && (
          <div style={{ padding: "18px 10px", textAlign: "center", fontSize: 12, color: "var(--text-3)" }}>{loading ? "Searching…" : "No matching notes"}</div>
        )}
      </div>
    </div>
  );
}
