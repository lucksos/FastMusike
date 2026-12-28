import { CaretRightIcon } from "@phosphor-icons/react";
import { Link, useLocation } from "react-router";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { selectCurrent, usePlayer } from "../player/player";
import { describeSource } from "../player/source";
import { useLibrary } from "../stores/library";
import { useUi } from "../stores/ui";

/** What the current song is playing from, or null when that isn't known. */
export function useSourceLine() {
  const source = usePlayer((s) => s.source);
  const trackId = usePlayer((s) => selectCurrent(s)?.id);
  const playlists = useLibrary((s) => s.playlists);
  const t = useT();
  return describeSource(source, trackId, playlists, t);
}

/**
 * "Playing from: Road trip". Tapping it opens that playlist, album, search... Nothing at all when the origin isn't
 * known. `onCloseSheet`: inside the phone's full-screen player, whose place in the history the page then takes.
 */
export function SourceLine({ onCloseSheet, className }: { onCloseSheet?: () => void; className?: string }) {
  const line = useSourceLine();
  const location = useLocation();
  const closeDrawer = useUi((s) => s.closePanel);
  if (!line) return null;
  if (!line.to) return <p className={cn("truncate font-medium text-fg-2", className)}>{line.text}</p>;
  return (
    <Link
      to={line.to}
      replace={!!onCloseSheet}
      title={line.text}
      onClick={(e) => {
        closeDrawer();
        if (onCloseSheet && location.pathname + location.search === line.to) {
          // Already on that page, under the player: just close the player.
          e.preventDefault();
          onCloseSheet();
        }
      }}
      className={cn("flex min-w-0 items-center gap-1 font-medium text-fg-2 hover:text-fg", className)}
    >
      <span className="truncate">{line.text}</span>
      <CaretRightIcon size={12} weight="bold" className="shrink-0" />
    </Link>
  );
}
