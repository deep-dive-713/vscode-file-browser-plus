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
