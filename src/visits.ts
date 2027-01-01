import { None, Option } from "@bodil/opt";
import { config, ConfigItem } from "./config";
import { isFolder, statIfExists } from "./files";
import { Path } from "./path";

/** At most this many folders are kept to go back to. */
const MAX_HISTORY = 100;

/**
 * The folders to go back and forward to (like a web browser). Kept while the window is open, so
 * that Alt+← still works after the list was closed and opened again.
 */
export const history = {
  /** The folder listed last. */
  visited: undefined as Path | undefined,
  back: [] as Path[],
  forward: [] as Path[],
  /** The item selected in each folder when leaving it. */
  selected: new Map<string, string>(),
};

/** What is searched in the subfolders: the names of files and folders, or text in files. */
export type SearchKind = "names" | "contents";

/** A search, and what was typed for it. */
export interface Search {
  kind: SearchKind;
  text: string;
}

/** Where the list was when it was closed last. */
let closed: { folder: Path; search?: Search } | undefined;

export function rememberClosed(folder: Path, search?: Search) {
  closed = { folder: folder.clone(), search };
}

/** Where to open the list again, unless the user wants the file in the editor or it is gone. */
export async function whereClosed(): Promise<
  { folder: Path; file: Option<string>; search?: Search } | undefined
> {
  const start = config<string>(ConfigItem.StartIn);
  if (!closed || start === "currentFile") {
    return undefined;
  }
  const { folder, search } = closed;
  if (!isFolder(await statIfExists(folder.uri).catch(() => undefined))) {
    return undefined;
  }
  if (start === "lastSearch" && search) {
    return { folder: folder.clone(), file: None, search };
  }
  return {
    folder: folder.clone(),
    file: Option.from(history.selected.get(folder.id)),
  };
}

/** Add the folder listed before to the back history when another folder is listed. */
export function recordVisit(here: Path, isStep: boolean) {
  if (!isStep && history.visited && !history.visited.equals(here)) {
    history.back.push(history.visited);
    if (history.back.length > MAX_HISTORY) {
      history.back.shift();
    }
    history.forward = [];
  }
  history.visited = here.clone();
}
