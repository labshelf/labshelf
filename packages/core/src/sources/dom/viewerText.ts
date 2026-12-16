// The words the source viewer shares between its panes: line ranges, places, versions, counts and dates.
import type { LineRange } from "../anchors/index.js";
import type { ViewerPlace, ViewerVersion } from "../viewer/protocol.js";

const SHORT_COMMIT = 7;

export const shortCommit = (commit: string): string => commit.slice(0, SHORT_COMMIT);

export function formatLines(lines: LineRange): string {
  return lines.start === lines.end ? `Line ${lines.start}` : `Lines ${lines.start}–${lines.end}`;
}

export const formatPlace = (place: ViewerPlace): string => `${place.path}, ${formatLines(place.lines).toLowerCase()}`;

export function formatVersion(version: ViewerVersion): string {
  return [version.tag, shortCommit(version.commit), version.year].filter(Boolean).join(" · ");
}

export const formatNoteCount = (count: number): string => `${count} ${count === 1 ? "note" : "notes"}`;

/** The day of an ISO timestamp; a text that is no date is shown as it is. */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString([], { dateStyle: "medium" });
}
