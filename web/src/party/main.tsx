import {
  CheckIcon,
  ConfettiIcon,
  MagnifyingGlassIcon,
  MusicNoteIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SkipBackIcon,
  SkipForwardIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { openDb } from "../lib/cloud";
import {
  NAME_MAX,
  openLine,
  PARTY_ID,
  QUERY_MAX,
  watchParty,
  watchResults,
  type GuestLine,
  type PartyCommand,
  type PartyMode,
  type PartyNow,
  type PartyResults,
  type PartySong,
} from "../lib/party";
import "./party.css";
import { t } from "./strings";

/**
 * Party mode's page for guests: opened by the QR code in FastMusike (components/Party.tsx), on Android or iPhone,
 * with nothing to install. It only talks to Firebase (lib/party.ts); searching and playing happen in the host's app.
 */
const NAME_KEY = "fastmusike-party:name";
/** No answer from the host for this long: say so. */
const SLOW = 8000;

const readId = () => location.hash.slice(1).trim();
const readName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};

function Message({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="grid size-16 place-items-center rounded-[18px] bg-surface-2 text-accent-text">
        <ConfettiIcon size={32} weight="fill" />
      </span>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {body && <p className="text-sm text-fg-2">{body}</p>}
      {children}
    </main>
  );
}

const big = "h-12 w-full rounded-full bg-accent px-6 font-semibold text-accent-ink disabled:opacity-50";

function Join({ onJoin, initial }: { onJoin: (name: string) => void; initial: string }) {
  const [name, setName] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = name.trim().slice(0, NAME_MAX);
    if (clean) onJoin(clean);
  };
  return (
    <Message title={t.join} body={t.joinBody}>
      <form onSubmit={submit} className="mt-4 flex w-full flex-col gap-3 text-left">
        <label className="flex flex-col gap-1.5">
          <span className="px-1 text-sm font-medium">{t.yourName}</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={NAME_MAX}
            autoComplete="given-name"
            className="h-12 rounded-[14px] bg-surface-2 px-4 text-base ring-1 ring-line outline-none focus:ring-accent"
          />
          <span className="px-1 text-xs text-fg-2">{t.nameHint}</span>
        </label>
        <button type="submit" disabled={!name.trim()} className={big}>
          {t.enter}
        </button>
      </form>
    </Message>
  );
}

function Cover({ song, className }: { song: PartySong; className: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden bg-surface-3 text-fg-3 ${className}`}>
      {song.thumb && !broken ? (
        <img src={song.thumb} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
      ) : (
        <MusicNoteIcon size={20} />
      )}
    </span>
  );
}

function Song({ song, me, onPick, children }: { song: PartySong; me: string; onPick?: () => void; children?: ReactNode }) {
  const text = (
    <>
      <Cover song={song} className="size-12 rounded-[10px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{song.title}</span>
        <span className="block truncate text-[13px] text-fg-2">
          {song.by && <span className="font-medium text-accent-text">{song.by === me ? t.mine : t.by(song.by)} · </span>}
          {song.artist}
        </span>
      </span>
    </>
  );
  return (
    <li className="flex items-center gap-2">
      {onPick ? (
        <button type="button" onClick={onPick} aria-label={t.jump(song.title)} className="flex min-w-0 flex-1 items-center gap-3 py-1.5 text-left">
          {text}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-3 py-1.5">{text}</span>
      )}
      {children}
    </li>
  );
}

const round = "grid size-11 shrink-0 place-items-center rounded-full";

function Party({ id, name, onRename }: { id: string; name: string; onRename: () => void }) {
  const [party, setParty] = useState<{ mode: PartyMode; now: PartyNow } | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [results, setResults] = useState<PartyResults | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [since, setSince] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const line = useRef<GuestLine | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let stops: (() => void)[] = [];
    let gone = false;
    setFailed(false);
    const late = setTimeout(() => setFailed(true), 15_000);
    openDb()
      .then(({ db, uid }) => {
        if (gone) return;
        let greeted = false;
        stops = [
          watchParty(db, id, (p) => {
            clearTimeout(late);
            setFailed(false);
            setParty(p);
            if (!p || greeted) return;
            greeted = true;
            const l = openLine(db, id, uid, setSince);
            line.current = l;
            stops.push(l.stop, watchResults(db, id, uid, setResults));
            void l.send(name, "hello");
          }),
        ];
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      clearTimeout(late);
      line.current = null;
      for (const stop of stops) stop();
    };
  }, [id, name, attempt]);

  useEffect(() => {
    setSlow(false);
    if (since === null) return;
    const timer = setTimeout(() => setSlow(true), Math.max(0, since + SLOW - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);

  // Everything answered: from here the queue itself says what's in it (and a song already played can be asked again).
  useEffect(() => {
    if (since !== null) return;
    const timer = setTimeout(() => setSent((s) => (s.size ? new Set() : s)), 3000);
    return () => clearTimeout(timer);
  }, [since]);

  const say = (words: string) => {
    setNote(words);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(""), 3500);
  };
  const send = async (cmd: PartyCommand, arg = "") => {
    const ok = (await line.current?.send(name, cmd, arg)) ?? false;
    if (!ok) say(cmd === "add" || cmd === "search" ? t.refused : t.notAllowed);
    return ok;
  };

  if (party === null) return <Message title={t.over} body={t.overBody} />;
  if (failed && !party) {
    return (
      <Message title={t.offline}>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={`${big} mt-4`}>
          {t.retry}
        </button>
      </Message>
    );
  }
  if (!party) return <Message title={`${t.connecting}…`} />;

  const { now, mode } = party;
  const full = mode === "full";
  const current = now.current;
  const queued = new Set([...(current ? [current.id] : []), ...now.next.filter((s) => s.by).map((s) => s.id)]);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const q = text.trim().slice(0, QUERY_MAX);
    if (!q) return;
    (document.activeElement as HTMLElement | null)?.blur();
    setResults(null);
    setAsked(q);
    if (!(await send("search", q))) setAsked("");
  };
  const add = async (song: PartySong) => {
    setSent((s) => new Set(s).add(song.id));
    if (await send("add", song.id)) say(t.sent(song.title));
    else setSent((s) => new Set([...s].filter((x) => x !== song.id)));
  };
  // The answer to an older search isn't the answer to this one.
  const answer = results && results.q === asked ? results : null;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(96px+env(safe-area-inset-bottom))]">
      <header className="flex items-center gap-2 text-accent-text">
        <ConfettiIcon size={22} weight="fill" />
        <h1 className="flex-1 text-lg font-semibold tracking-tight text-fg">{t.title}</h1>
        <button type="button" onClick={onRename} aria-label={t.rename(name)} className="h-9 max-w-[45%] truncate rounded-full bg-surface-2 px-4 text-[13px] text-fg-2">
          {name}
        </button>
      </header>

      <section className="flex flex-col gap-3 rounded-[18px] bg-surface-1 p-4 ring-1 ring-line">
        {current ? (
          <>
            <div className="flex items-center gap-4">
              <Cover song={current} className="size-20 rounded-[14px]" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-fg-3">{now.playing ? t.playing : t.paused}</p>
                <p className="line-clamp-2 font-semibold tracking-tight">{current.title}</p>
                <p className="truncate text-sm text-fg-2">{current.artist}</p>
                {current.by && <p className="truncate text-xs font-medium text-accent-text">{current.by === name ? t.mine : t.by(current.by)}</p>}
              </div>
            </div>
            {full && (
              <div className="flex items-center justify-center gap-5">
                <button type="button" onClick={() => void send("prev", current.id)} aria-label={t.back} className={`${round} bg-surface-3`}>
                  <SkipBackIcon size={20} weight="fill" />
                </button>
                <button
                  type="button"
                  onClick={() => void send(now.playing ? "pause" : "play")}
                  aria-label={now.playing ? t.pause : t.play}
                  className="grid size-14 place-items-center rounded-full bg-accent text-accent-ink"
                >
                  {now.playing ? <PauseIcon size={24} weight="fill" /> : <PlayIcon size={24} weight="fill" />}
                </button>
                <button type="button" onClick={() => void send("next", current.id)} aria-label={t.skip} className={`${round} bg-surface-3`}>
                  <SkipForwardIcon size={20} weight="fill" />
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-fg-2">{t.nothing}</p>
        )}
      </section>

      {slow && (
        <p role="status" className="rounded-[14px] bg-surface-2 px-4 py-3 text-[13px] text-fg-2">
          {t.waiting}
        </p>
      )}

      <section className="flex flex-col gap-2">
        <form onSubmit={(e) => void search(e)} className="flex items-center gap-2 rounded-full bg-surface-2 pr-1 pl-4 ring-1 ring-line focus-within:ring-accent">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={QUERY_MAX}
            enterKeyHint="search"
            aria-label={t.search}
            placeholder={t.search}
            className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-fg-3"
          />
          {text && (
            <button
              type="button"
              aria-label={t.clear}
              onClick={() => {
                setText("");
                setAsked("");
              }}
              className="grid size-10 place-items-center rounded-full text-fg-2"
            >
              <XIcon size={18} />
            </button>
          )}
          <button type="submit" aria-label={t.searchGo} className="grid size-10 place-items-center rounded-full bg-accent text-accent-ink">
            <MagnifyingGlassIcon size={20} weight="bold" />
          </button>
        </form>
        {asked && !answer && <p className="px-2 py-3 text-sm text-fg-2">{t.searching}…</p>}
        {asked && answer && !answer.songs.length && <p className="px-2 py-3 text-sm text-fg-2">{answer.failed ? t.searchFailed : t.none}</p>}
        {asked && answer && (
          <ul>
            {answer.songs.map((song) => {
              const done = queued.has(song.id) || sent.has(song.id);
              return (
                <Song key={song.id} song={song} me={name}>
                  <button
                    type="button"
                    disabled={done}
                    onClick={() => void add(song)}
                    aria-label={done ? t.added : t.add(song.title)}
                    className={`${round} ${done ? "text-accent-text" : "bg-surface-3"}`}
                  >
                    {done ? <CheckIcon size={20} weight="bold" /> : <PlusIcon size={20} weight="bold" />}
                  </button>
                </Song>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="pb-1 text-sm font-semibold">{t.next}</h2>
        {now.next.length ? (
          <ul>
            {now.next.map((song, i) => (
              <Song key={`${song.id}-${i}`} song={song} me={name} onPick={full ? () => void send("jump", song.id) : undefined}>
                {full && (
                  <button type="button" onClick={() => void send("remove", song.id)} aria-label={t.remove(song.title)} className={`${round} text-fg-2`}>
                    <XIcon size={18} />
                  </button>
                )}
              </Song>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-2">{t.empty}</p>
        )}
        {now.more > 0 && <p className="pt-2 text-[13px] text-fg-3">{t.more(now.more)}</p>}
      </section>

      {note && (
        <p
          role="status"
          className="fixed inset-x-4 bottom-[calc(20px+env(safe-area-inset-bottom))] mx-auto max-w-sm rounded-[14px] bg-surface-4 px-4 py-3 text-center text-sm shadow-lg"
        >
          {note}
        </p>
      )}
    </main>
  );
}

function Page() {
  const [id, setId] = useState(readId);
  const [name, setName] = useState(readName);
  const [naming, setNaming] = useState(!name);
  // Another party's code read with this page open: only what's after the # changes.
  useEffect(() => {
    const onHash = () => setId(readId());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  if (!PARTY_ID.test(id)) return <Message title={t.noCode} body={t.noCodeBody} />;
  if (naming) {
    return (
      <Join
        initial={name}
        onJoin={(n) => {
          try {
            localStorage.setItem(NAME_KEY, n);
          } catch {
            /* private mode: asked again next time */
          }
          setName(n);
          setNaming(false);
        }}
      />
    );
  }
  return <Party key={id} id={id} name={name} onRename={() => setNaming(true)} />;
}

createRoot(document.getElementById("root")!).render(<Page />);
