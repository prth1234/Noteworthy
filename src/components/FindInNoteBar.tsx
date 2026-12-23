import type { RefObject } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Search, XCircleCrossedClose } from "@openai/apps-sdk-ui/components/Icon";
import { cn } from "@/lib/utils";

interface FindInNoteBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  replaceQuery: string;
  matchCount: number;
  activeIndex: number;
  locked: boolean;
  replaceOpen: boolean;
  translucent: boolean;
  onQueryChange: (value: string) => void;
  onReplaceQueryChange: (value: string) => void;
  onToggleReplace: () => void;
  onPrev: () => void;
  onNext: () => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export function FindInNoteBar({
  inputRef,
  query,
  replaceQuery,
  matchCount,
  activeIndex,
  locked,
  replaceOpen,
  translucent,
  onQueryChange,
  onReplaceQueryChange,
  onToggleReplace,
  onPrev,
  onNext,
  onReplaceOne,
  onReplaceAll,
  onClose,
}: FindInNoteBarProps) {
  const hasMatches = matchCount > 0;

  return (
    <div
      className={cn(
        "noto-search-surface fixed right-5 top-12 z-40 w-[290px] overflow-hidden rounded-xl border border-dashed border-[var(--noto-border-strong)] shadow-xl fade-enter",
        translucent && "noto-search-translucent",
      )}
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Find in note"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-1.5">
        {!locked ? (
          <button
            type="button"
            aria-label="Toggle replace"
            onClick={onToggleReplace}
            className="flex h-5 w-4 shrink-0 items-center justify-center rounded text-[var(--noto-text-tertiary)] transition-colors hover:text-[var(--noto-text)]"
          >
            <ChevronDown className={cn("h-3 w-3 transition-transform", !replaceOpen && "-rotate-90")} />
          </button>
        ) : (
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--noto-text-tertiary)]" />
        )}

        <input
          ref={inputRef}
          value={query}
          placeholder="Find in note…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if ((e.key === "Enter" || e.key === "ArrowDown") && hasMatches) {
              e.preventDefault();
              if (e.shiftKey && e.key === "Enter") onPrev();
              else onNext();
            } else if (e.key === "ArrowUp" && hasMatches) {
              e.preventDefault();
              onPrev();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
        />

        {query && (
          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--noto-text-tertiary)]">
            {hasMatches ? `${activeIndex + 1}/${matchCount}` : "0/0"}
          </span>
        )}

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="Previous match"
            disabled={!hasMatches}
            onClick={onPrev}
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)] disabled:opacity-30"
          >
            <ArrowUp className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="Next match"
            disabled={!hasMatches}
            onClick={onNext}
            className="flex h-5 w-5 items-center justify-center rounded text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)] disabled:opacity-30"
          >
            <ArrowDown className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="Close find"
            onClick={onClose}
            className="ml-0.5 flex h-5 w-5 items-center justify-center rounded text-[var(--noto-text-tertiary)] transition-colors hover:text-[var(--noto-text)]"
          >
            <XCircleCrossedClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {replaceOpen && !locked && (
        <div className="flex items-center gap-1.5 border-t noto-border px-2.5 py-1.5 pl-8">
          <input
            value={replaceQuery}
            placeholder="Replace…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => onReplaceQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "Enter") {
                e.preventDefault();
                onReplaceOne();
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--noto-text)] outline-none placeholder:text-[var(--noto-text-tertiary)]"
          />
          <button
            type="button"
            disabled={!hasMatches}
            onClick={onReplaceOne}
            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)] disabled:opacity-30"
          >
            Replace
          </button>
          <button
            type="button"
            disabled={!hasMatches}
            onClick={onReplaceAll}
            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--noto-text-secondary)] transition-colors hover:bg-[var(--noto-hover)] hover:text-[var(--noto-text)] disabled:opacity-30"
          >
            All
          </button>
        </div>
      )}
    </div>
  );
}
