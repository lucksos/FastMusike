import {
  ArrowLeftIcon,
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CheckIcon,
  FileArrowUpIcon,
  InfoIcon,
  ListBulletsIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { memo, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { create } from "zustand";
import { Artwork } from "../components/Artwork";
import { EmptyState, PageHeader } from "../components/Page";
import { SelectableRow, SelectedCount, SelectionBar } from "../components/Selection";
import { pendingHeight, useProgressive } from "../hooks/useProgressive";
import { api } from "../lib/api";
import { useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import { ImportFileError, parseImportFile, playlistIdFromUrl, queryOf, rankFor, type ImportedFile, type Wanted } from "../lib/importList";
import { paths } from "../lib/routes";
import type { Track } from "../lib/types";
import { usePlayer } from "../player/player";
import { toast } from "../stores/ui";

/** Typed lists stay short; imported files and playlist links have no such limit (see MAX_IMPORT). */
const MAX_TERMS = 50;
/** Results kept per term, so a wrong first match can be swapped for the right one. */
const OPTIONS = 5;
const CONCURRENCY = 3;

/** "a, b\nc, a" → ["a", "b", "c"]. Commas or line breaks separate songs; repeats are dropped. */
export function parseList(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split(/[,\n]+/)
    .map((s) => s.trim())
    .filter((s) => {
      const key = s.toLocaleLowerCase("pt-BR");
      if (!s || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_TERMS);
}

interface Entry {
  query: string;
  /** From a file: the song as the other service lists it, to pick the result that fits it best. */
  want?: Wanted;
  status: "loading" | "ok" | "empty" | "error";
  options: Track[];
  pick: number;
  selected: boolean;
  /** Even the best result may be another recording: worth a look before saving. */
  doubtful?: boolean;
  /** Read from a YouTube playlist, or by its video id: the song itself, nothing guessed. */
  exact?: boolean;
  /** Shown already from the file's own data; its cover and length are still being fetched. */
  refining?: boolean;
}

interface BatchState {
  text: string;
  entries: Entry[];
  /** The name of the list being imported, offered for the new playlist. */
  name: string;
  /** Bumped on every new list, so the rows render progressively again. */
  runKey: number;
  link: "idle" | "loading" | "error";
  setText: (text: string) => void;
  run: (terms: string[]) => Promise<void>;
  runFile: (file: ImportedFile) => Promise<void>;
  runLink: (id: string) => Promise<void>;
  retry: (i: number) => void;
  update: (i: number, patch: Partial<Entry>) => void;
  selectAll: (on: boolean) => void;
}

// Bumped on every new run, so slow answers from an older list never land in the new one.
let runId = 0;

// Module-level store: the list survives leaving the page to play or check a playlist and coming back.
const useBatch = create<BatchState>((set, get) => {
  const lookup = async (id: number, i: number) => {
    const entry = get().entries[i];
    if (!entry) return;
    const videoId = entry.want?.videoId;
    // A row with the file's own title stays on screen while its details arrive; the others show as loading.
    const provisional = !!(videoId && entry.want?.title);
    if (!provisional) get().update(i, { status: "loading" });
    try {
      if (videoId) {
        // The file names the video: ask for that song, nothing to search or guess.
        const track = await api.trackInfo(videoId);
        if (id !== runId) return;
        const now = get().entries[i];
        if (track) {
          get().update(i, { status: "ok", options: [track], pick: 0, exact: true, refining: false, selected: now?.status === "ok" ? now.selected : true });
        } else get().update(i, provisional ? { refining: false } : { status: "empty", options: [], selected: false });
        return;
      }
      const results = await api.search(entry.want ? queryOf(entry.want) : entry.query, "song");
      if (id !== runId) return;
      const { options, doubtful } = entry.want ? rankFor(results, entry.want) : { options: results, doubtful: false };
      const top = options.slice(0, OPTIONS);
      get().update(i, top.length ? { status: "ok", options: top, pick: 0, selected: true, doubtful } : { status: "empty", options: top, selected: false });
    } catch {
      if (id === runId) get().update(i, provisional ? { refining: false } : { status: "error", selected: false });
    }
  };

  /** Searches every entry, a few at a time: fast enough, without hammering YouTube with hundreds of searches at once. */
  const searchAll = async (id: number) => {
    const total = get().entries.length;
    let next = 0;
    const worker = async () => {
      while (id === runId && next < total) await lookup(id, next++);
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
  };

  const start = (entries: Entry[], name: string) => {
    const id = ++runId;
    set((s) => ({ entries, name, link: "idle", runKey: s.runKey + 1 }));
    return id;
  };

  return {
    text: "",
    entries: [],
    name: "",
    runKey: 0,
    link: "idle",
    setText: (text) => set({ text }),
    update: (i, patch) => set((s) => ({ entries: s.entries.map((e, j) => (j === i ? { ...e, ...patch } : e)) })),
    selectAll: (on) => set((s) => ({ entries: s.entries.map((e) => (e.status === "ok" ? { ...e, selected: on } : e)) })),
    retry: (i) => void lookup(runId, i),
    run: async (terms) => {
      const id = start(
        terms.map((query): Entry => ({ query, status: "loading", options: [], pick: 0, selected: false })),
        "",
      );
      await searchAll(id);
    },
    runFile: async (file) => {
      const id = start(
        file.items.map((want): Entry => {
          const query = [want.title, want.artist].filter(Boolean).join(" · ") || `youtu.be/${want.videoId}`;
          // Google Takeout's library file has the video id and the title: show the song at once, exact, and
          // fetch its square cover and length behind it.
          if (want.videoId && want.title) {
            return { query, want, status: "ok", options: [fromFile(want)], pick: 0, selected: true, exact: true, refining: true };
          }
          return { query, want, status: "loading", options: [], pick: 0, selected: false };
        }),
        file.name,
      );
      await searchAll(id);
    },
    runLink: async (playlistId) => {
      const id = ++runId;
      set((s) => ({ entries: [], name: "", link: "loading", runKey: s.runKey + 1 }));
      try {
        const list = await api.ytPlaylist(playlistId);
        if (id !== runId) return;
        start(
          list.tracks.map((t): Entry => ({ query: t.title, status: "ok", options: [t], pick: 0, selected: true, exact: true })),
          list.title,
        );
      } catch (e) {
        if (id !== runId) return;
        set({ link: "error" });
        toast((e as Error).message, "error");
      }
    },
  };
});

/** A song from a file that names its video, made from the file's own columns until YouTube's details arrive. */
const fromFile = (w: Wanted): Track => ({
  id: w.videoId!,
  title: w.title,
  artist: w.artist,
  album: w.album,
  duration: w.duration,
  thumb: `https://i.ytimg.com/vi/${w.videoId}/mqdefault.jpg`,
  art: `https://i.ytimg.com/vi/${w.videoId}/hq720.jpg`,
  kind: "song",
});

/** The chosen track of each found (or only each selected) entry, without repeats: two names can find the same song. */
function pickedTracks(entries: Entry[], onlySelected: boolean): Track[] {
  const seen = new Set<string>();
  return entries
    .filter((e) => e.status === "ok" && (e.selected || !onlySelected))
    .map((e) => e.options[e.pick])
    .filter((t): t is Track => !!t && !seen.has(t.id) && !!seen.add(t.id));
}

/** Rows that need a look: an uncertain match, nothing found, or a failed search. */
const needsReview = (e: Entry) => e.status === "empty" || e.status === "error" || (e.status === "ok" && !!e.doubtful);

export default function BatchSearch() {
  const { text, entries, name, runKey, link, setText, run, runFile, runLink, selectAll } = useBatch();
  const location = useLocation();
  const navigate = useNavigate();
  const input = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [reviewing, setReviewing] = useState(false);
  const t = useT();

  const playlistId = playlistIdFromUrl(text);
  const terms = playlistId ? [] : parseList(text);
  const chosen = pickedTracks(entries, true);
  const found = pickedTracks(entries, false);
  const done = entries.reduce((n, e) => n + (e.status === "loading" || e.refining ? 0 : 1), 0);
  const pending = done < entries.length;
  const allSelected = found.length > 0 && entries.every((e) => e.status !== "ok" || e.selected);
  const imported = entries.some((e) => e.want || e.exact);
  const toReview = entries.reduce((n, e) => n + (needsReview(e) ? 1 : 0), 0);

  // The rows on screen, each with its place in the full list (updates go by that index).
  const visible = entries.map((e, i) => ({ e, i })).filter(({ e }) => !reviewing || needsReview(e));
  const shown = useProgressive(visible.length, 16, 24, `${runKey}-${reviewing}`);

  useEffect(() => {
    if (reviewing && !toReview) setReviewing(false);
  }, [reviewing, toReview]);

  const submit = () => {
    input.current?.blur();
    setReviewing(false);
    if (playlistId) void runLink(playlistId);
    else if (terms.length) void run(terms);
  };

  const openFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const parsed = parseImportFile(f.name, await f.text());
      if (!parsed.items.length) return toast(t.batch.fileEmpty, "error");
      setReviewing(false);
      setText("");
      toast(t.batch.fromFile(parsed.name, parsed.items.length));
      void runFile(parsed);
    } catch (e) {
      toast(e instanceof ImportFileError ? t.batch.takeoutIndex : t.batch.fileFailed, "error");
    }
  };

  // Arriving from the regular search with a comma-separated query or a playlist link: go right away.
  useEffect(() => {
    const incoming = (location.state as { text?: string } | null)?.text;
    if (!incoming) return;
    setText(incoming);
    const id = playlistIdFromUrl(incoming);
    if (id) void runLink(id);
    else void run(parseList(incoming));
    navigate(".", { replace: true, state: null });
  }, []);

  return (
    <div className="pb-8">
      <PageHeader
        title={t.batch.title}
        actions={
          <Link
            to={paths.search}
            className="flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-fg-2 hover:bg-surface-3 hover:text-fg"
          >
            <ArrowLeftIcon size={16} /> {t.batch.simple}
          </Link>
        }
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-3 px-4 pt-1 md:px-6"
      >
        <label htmlFor="batch-input" className="text-sm text-fg-2">
          {t.batch.label}
        </label>
        <textarea
          id="batch-input"
          ref={input}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter searches; Shift+Enter keeps the line break for one-per-line lists.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t.batch.placeholder}
          className="scroll-area min-h-24 w-full resize-y rounded-[20px] border border-line-strong bg-surface-2 px-5 py-3.5 text-[16px] placeholder:text-fg-3 focus:border-accent focus:bg-surface-1 focus:outline-none"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => file.current?.click()}
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-surface-3 px-4 text-sm font-medium hover:bg-surface-4"
          >
            <FileArrowUpIcon size={18} /> {t.batch.openFile}
          </button>
          <input
            ref={file}
            type="file"
            accept=".csv,.tsv,.txt,.m3u,.m3u8,text/csv,text/plain,text/tab-separated-values,audio/x-mpegurl"
            className="hidden"
            onChange={(e) => {
              void openFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <span className="min-w-0 flex-1 truncate text-right text-sm text-fg-3">
            {playlistId
              ? t.batch.playlistLink
              : terms.length === MAX_TERMS
                ? t.batch.max(MAX_TERMS)
                : terms.length
                  ? t.common.songs(terms.length)
                  : ""}
          </span>
          <button
            type="submit"
            disabled={(!playlistId && !terms.length) || link === "loading"}
            className="h-11 shrink-0 rounded-full bg-accent px-6 text-sm font-semibold text-accent-ink transition-transform active:scale-[0.97] disabled:opacity-40"
          >
            {playlistId ? t.batch.importLink : terms.length > 1 ? t.batch.searchN(terms.length) : t.batch.search}
          </button>
        </div>
        <p className="text-[13px] leading-snug text-fg-3">{t.batch.fileHint}</p>
        <details className="group rounded-[16px] bg-surface-2 ring-1 ring-line">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <InfoIcon size={18} className="shrink-0 text-accent-text" />
            <span className="flex-1">{t.batch.helpTitle}</span>
            <CaretDownIcon size={14} className="text-fg-3 transition-transform group-open:rotate-180" />
          </summary>
          <div className="flex flex-col gap-4 px-4 pb-4">
            {t.batch.help.map((section) => (
              <section key={section.head}>
                <h3 className="text-[13px] font-semibold">{section.head}</h3>
                <ul className="mt-1 flex list-disc flex-col gap-1 pl-4 text-[13px] leading-snug text-fg-2">
                  {section.body.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </details>
      </form>

      {link === "loading" && (
        <p className="flex items-center gap-2 px-4 pt-6 text-sm text-fg-2 md:px-6">
          <span className="skeleton size-4 rounded-full" /> {t.batch.readingLink}
        </p>
      )}

      {entries.length > 0 && (
        <>
          <SelectionBar
            className="mt-4"
            chosen={chosen}
            all={found}
            allSelected={allSelected}
            onToggleAll={() => selectAll(!allSelected)}
            playlistName={name || undefined}
            label={
              pending ? (
                imported ? t.batch.importing(done, entries.length) : t.batch.searching(done, entries.length)
              ) : (
                <SelectedCount n={chosen.length} total={entries.length} />
              )
            }
          />
          {pending && (
            <div className="h-0.5 bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={entries.length} aria-valuenow={done}>
              <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${(done / entries.length) * 100}%` }} />
            </div>
          )}

          {(toReview > 0 || reviewing) && (
            <div className="flex gap-2 px-4 pt-3 md:px-6">
              <button
                type="button"
                onClick={() => setReviewing((r) => !r)}
                aria-pressed={reviewing}
                className={cn(
                  "flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors",
                  reviewing ? "bg-fg text-bg" : "bg-surface-3 text-fg-2 hover:text-fg",
                )}
              >
                <WarningCircleIcon size={16} /> {reviewing ? t.batch.showAll : t.batch.review(toReview)}
              </button>
            </div>
          )}

          <ul className="mt-2 flex flex-col px-2 md:px-3">
            {visible.slice(0, shown).map(({ e, i }) => (
              <EntryRow key={`${runKey}-${i}`} entry={e} index={i} />
            ))}
          </ul>
          <div style={{ height: pendingHeight(visible.length, shown) }} />
        </>
      )}

      {entries.length === 0 && link !== "loading" && (
        <EmptyState
          icon={<ListBulletsIcon size={28} />}
          title={t.batch.emptyTitle}
          body={t.batch.emptyBody}
        />
      )}
    </div>
  );
}

// Memo: a long import updates one row at a time, and the other few hundred rows needn't render again.
const EntryRow = memo(function EntryRow({ entry, index }: { entry: Entry; index: number }) {
  const update = useBatch((s) => s.update);
  const retry = useBatch((s) => s.retry);
  const playTrack = usePlayer((s) => s.playTrack);
  const [open, setOpen] = useState(false);
  const track = entry.options[entry.pick];
  const t = useT();

  if (entry.status === "loading") {
    return (
      <li className="flex items-center gap-3 px-2 py-1.5 md:px-3">
        <span className="size-6 shrink-0" />
        <span className="skeleton size-11 shrink-0 rounded-[10px]" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="truncate text-[15px] text-fg-3">{entry.query}</span>
          <span className="skeleton h-3 w-1/4 rounded-full" />
        </span>
      </li>
    );
  }

  if (!track) {
    return (
      <li className="flex items-center gap-3 px-2 py-1.5 md:px-3">
        <span className="size-6 shrink-0" />
        <span className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-surface-2 text-fg-3">
          <WarningCircleIcon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{entry.query}</span>
          <span className="block text-[13px] text-fg-2">
            {entry.status === "error" ? t.batch.failed : entry.want?.videoId ? t.batch.gone : t.batch.notFound}
          </span>
        </span>
        <button
          type="button"
          onClick={() => retry(index)}
          className="h-9 rounded-full bg-surface-3 px-4 text-sm font-medium hover:bg-surface-4"
        >
          {t.common.retry}
        </button>
      </li>
    );
  }

  return (
    <li className="flex flex-col">
      <SelectableRow
        track={track}
        selected={entry.selected}
        onToggle={() => update(index, { selected: !entry.selected })}
        onPlay={() => playTrack(track)}
        note={
          entry.exact ? undefined : (
            <span className="text-fg-3">
              {entry.doubtful && <span className="font-medium text-danger"> · {t.batch.doubtful}</span>}
              {t.batch.searched(entry.query)}
              {entry.want?.duration ? t.batch.listed(formatTime(entry.want.duration)) : ""}
            </span>
          )
        }
        trailing={
          entry.options.length > 1 && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              title={t.batch.swap}
              className="flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm text-fg-2 hover:bg-surface-3 hover:text-fg"
            >
              <ArrowsClockwiseIcon size={16} />
              <span className="hidden sm:inline">{t.batch.swapShort}</span>
              <CaretDownIcon size={12} className={cn("transition-transform", open && "rotate-180")} />
            </button>
          )
        }
      />

      {open && (
        <ul className="mb-2 ml-11 flex flex-col border-l border-line pl-2 md:ml-12">
          {entry.options.map((opt, j) => (
            <li key={opt.id}>
              <button
                type="button"
                onClick={() => {
                  update(index, { pick: j, selected: true });
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-surface-2"
              >
                <Artwork src={opt.thumb} className="size-9 rounded-[8px]" />
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-sm font-medium", j === entry.pick && "text-accent-text")}>{opt.title}</span>
                  <span className="block truncate text-[13px] text-fg-2">
                    {[opt.artist, opt.album].filter(Boolean).join(" · ") || t.common.youtube}
                  </span>
                </span>
                {j === entry.pick && <CheckIcon size={16} className="text-accent-text" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
});
