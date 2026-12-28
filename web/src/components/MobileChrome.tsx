import { BooksIcon, HouseIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { NavLink, useNavigate } from "react-router";
import { cn } from "../lib/format";
import { useT } from "../i18n";
import { NOW_PLAYING_HASH, paths } from "../lib/routes";
import { selectCurrent, usePlayer, useProgress, useStatusText } from "../player/player";
import { useControl } from "../stores/control";
import { Artwork } from "./Artwork";
import { PlayPauseIcon } from "./Controls";
import { DeviceButton, RemoteStrip } from "./RemoteControl";

const tabs = [
  { to: paths.home, key: "home", Icon: HouseIcon, end: true },
  { to: paths.search, key: "search", Icon: MagnifyingGlassIcon, end: false },
  { to: paths.library, key: "library", Icon: BooksIcon, end: false },
] as const;

export function TabBar() {
  const t = useT();
  return (
    <nav
      aria-label={t.nav.main}
      className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-bg/85 backdrop-blur-xl lite:bg-bg lite:backdrop-blur-none"
    >
      <ul className="mx-auto grid h-16 max-w-md grid-cols-3">
        {tabs.map(({ to, key, Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
                  isActive ? "text-fg" : "text-fg-3",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      "absolute top-0 h-[3px] w-8 rounded-b-full bg-accent transition-transform duration-300 ease-out-expo",
                      isActive ? "scale-x-100" : "scale-x-0",
                    )}
                  />
                  <Icon size={24} weight={isActive ? "fill" : "regular"} />
                  {t.nav[key]}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The thin progress line under the mini player: the only part of it that changes several times a second. */
function MiniProgress() {
  const duration = usePlayer((s) => s.duration);
  const position = useProgress((s) => s.position);
  const ratio = duration > 0 ? Math.min(1, position / duration) : 0;
  return (
    <span className="absolute inset-x-3 bottom-0 h-[2px] overflow-hidden rounded-full bg-surface-4">
      {/* scaleX instead of width: the compositor moves it without a layout pass. */}
      <span className="block h-full w-full origin-left rounded-full bg-accent" style={{ transform: `scaleX(${ratio})` }} />
    </span>
  );
}

export function MiniPlayer() {
  const track = usePlayer(selectCurrent);
  const status = usePlayer((s) => s.status);
  const statusText = useStatusText();
  const toggle = usePlayer((s) => s.toggle);
  const t = useT();
  const navigate = useNavigate();
  const controlling = useControl((s) => s.target !== null);
  if (!track && !controlling) return null;
  if (!track) {
    // The other device has nothing to play yet: pick something, and it plays there.
    return (
      <div className="fixed inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20">
        <div className="island p-1!">
          <RemoteStrip />
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-x-2 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20">
      <div className="island p-1! shadow-[0_10px_30px_rgb(0_0_0/0.35)]">
        <RemoteStrip className="mb-1" />
        <div className="island-core relative flex h-14 items-center gap-3 overflow-hidden pr-1 pl-1.5">
          <button
            type="button"
            onClick={() => navigate({ hash: NOW_PLAYING_HASH })}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            aria-label={t.player.openNowPlaying(track.title)}
          >
            <Artwork src={track.thumb} className="size-11 rounded-[10px]" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{track.title}</span>
              <span className={cn("block truncate text-xs", status === "error" ? "text-danger" : "text-fg-2")}>
                {statusText ?? track.artist}
              </span>
            </span>
          </button>
          <DeviceButton size="md" className="-mr-3" />
          <button
            type="button"
            onClick={toggle}
            aria-label={status === "playing" ? t.common.pause : t.common.play}
            className="grid size-11 shrink-0 place-items-center rounded-full text-fg active:scale-90"
          >
            <PlayPauseIcon size={24} />
          </button>
          <MiniProgress />
        </div>
      </div>
    </div>
  );
}
