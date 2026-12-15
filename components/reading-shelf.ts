import { browserList } from "./browser-list";
import { positionUrl } from "./transcript-reader";
export const shelfKey = "openeval.excerpts.v1";
export type Clip = {
  source: string;
  session: string;
  key: string;
  text: string;
  note: string;
  at: number;
};
export const {
  read: readShelf,
  write: writeShelf,
  useRows: useClips,
} = browserList(
  shelfKey,
  (value): Clip[] => {
    const items = value as Clip[];
    if (
      !Array.isArray(items) ||
      items.length > 100 ||
      items.some(
        (x) =>
          !x ||
          ![x.source, x.session, x.key, x.text, x.note].every(
            (v) => typeof v === "string",
          ) ||
          !x.key.includes("@") ||
          !positionUrl(x.source, x.session, x.key) ||
          !Number.isFinite(x.at),
      )
    )
      throw Error();
    return items;
  },
  "oe-excerpts",
);
export function saveClip(clip: Clip, remove = false) {
  const items = readShelf().filter(
    (x) =>
      x.source !== clip.source ||
      x.session !== clip.session ||
      x.key !== clip.key,
  );
  if (!remove) items.unshift(clip);
  return writeShelf(items);
}
