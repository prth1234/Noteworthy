import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { connectQuickSearch, hideQuickSearch, quickAction, requestQuickSearch } from "./lib/desktopSearch";
import { SearchPanel, type SearchResult } from "./SearchPalette";
import type { Tag } from "./lib/blocks";

export type QuickSearchReply = { results: SearchResult[]; tags: Tag[] };

export function QuickSearch() {
  const [reply, setReply] = useState<QuickSearchReply | null>(null);
  const [query, setQuery] = useState("");
  const [fresh, setFresh] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const pending = useRef(0);

  const search = useCallback((value: string) => {
    setQuery(value);
    setReply(null);
    pending.current = requestQuickSearch(value);
  }, []);

  const dismiss = useCallback(() => {
    pending.current = 0;
    setReply(null);
    hideQuickSearch();
  }, []);

  useEffect(() => {
    const disconnect = connectQuickSearch<QuickSearchReply>(() => {
      setFresh((value) => value + 1);
      search("");
      requestAnimationFrame(() => inputRef.current?.focus());
    }, ({ sequence, result }) => {
      if (sequence === pending.current) setReply(result);
    });
    const onFocus = () => {
      setFresh((value) => value + 1);
      search("");
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    document.documentElement.classList.add("quick");
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", dismiss);
    return () => {
      disconnect();
      document.documentElement.classList.remove("quick");
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", dismiss);
    };
  }, [dismiss, search]);

  return (
    <div class="quick-search" onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") dismiss();
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === "n") {
          event.preventDefault();
          quickAction({ action: "create" });
          dismiss();
        } else if (key === "e" && !event.shiftKey) {
          event.preventDefault();
          quickAction({ action: "open-empty" });
        } else if (key === "w" && !event.shiftKey) {
          event.preventDefault();
          dismiss();
        }
      }}>
      <SearchPanel key={fresh} palInputRef={inputRef} palQ={query} palResults={reply?.results ?? []}
        tags={reply?.tags ?? []} onQuery={search} loading={!reply}
        onOpen={(id) => quickAction({ action: "open", id })} onDismiss={dismiss} />
    </div>
  );
}
