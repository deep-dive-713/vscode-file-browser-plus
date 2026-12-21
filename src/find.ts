import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType, Uri } from "vscode";
import { config, ConfigItem } from "./config";
import {
  describe,
  dotfilesHidden,
  FileItem,
  isDotfile,
  itemIsDir,
  markButton,
} from "./fileitem";
import { errorMessage } from "./files";
import { Path } from "./path";
import { recentFiles } from "./recent";
import { grepWithRipgrep, ripgrep, RipgrepOptions } from "./ripgrep";
import {
  ContentMatch,
  grepBelow,
  matchesGlob,
  parseQuery,
  SearchEnd,
  SearchLimits,
} from "./search";
import { canUseNodeFs, isWindows } from "./stat";

/** At most this many items are listed for a pattern such as `*.ts`. */
const MAX_SHOWN = 5000;

/** An item for a line found in a file of `folder`, to open the file there. */
export function matchItem(
  match: ContentMatch,
  folder: Uri,
  text: string,
): FileItem {
  const item = new FileItem(
    [match.file, FileType.File],
    folder,
    match.line + 1,
  );
  describe(item, match.text.trim());
  item.buttons = item.buttons?.filter((button) => button !== markButton);
  item.alwaysShow = true;
  // ripgrep counts bytes, but an editor counts characters.
  const ignoreCase = text === text.toLowerCase();
  const column = (ignoreCase ? match.text.toLowerCase() : match.text).indexOf(
    text,
  );
  item.position = new vscode.Position(
    match.line,
    column >= 0 ? column : match.column,
  );
  return item;
}

export function searchLimits(maxItems: number): SearchLimits {
  return {
    exclude: config<string[]>(ConfigItem.SearchExclude) ?? [],
    maxItems,
    timeLimitMs: (config<number>(ConfigItem.SearchTimeLimit) ?? 5) * 1000,
  };
}

export function ripgrepOptions(globs: string[]): RipgrepOptions {
  return {
    exclude: config<string[]>(ConfigItem.SearchExclude) ?? [],
    useIgnoreFiles: config<boolean>(ConfigItem.SearchUseIgnoreFiles) ?? true,
    hidden: !dotfilesHidden(),
    globs,
  };
}

/**
 * The recent files under `folder`, by their paths relative to it, with `/`, each with its
 * place in the recent files (0 for the latest).
 */
export function recentBelow(folder: Path): Map<string, number> {
  if (folder.uri.scheme !== "file") {
    return new Map();
  }
  const base = folder.fsPath.endsWith(OSPath.sep)
    ? folder.fsPath
    : folder.fsPath + OSPath.sep;
  const fold = (path: string) => (isWindows ? path.toLowerCase() : path);
  const below = new Map<string, number>();
  recentFiles().forEach((file, index) => {
    if (fold(file).startsWith(fold(base))) {
      below.set(file.slice(base.length).split(OSPath.sep).join("/"), index);
    }
  });
  return below;
}

/**
 * While searching names, for a pattern such as `*.ts` or for folders only (`lib/`), the
 * items that match, which VS Code can't choose itself.
 */
export function matchingPattern(
  items: FileItem[],
  value: string,
): FileItem[] | undefined {
  const { globs, words, foldersOnly } = parseQuery(value);
  if (globs.length === 0 && !foldersOnly) {
    return undefined;
  }
  const parts = words.map((word) => word.toLowerCase().replace(/\\/g, "/"));
  // For `lib/`, folders named like `lib`, not all those in it.
  const last =
    foldersOnly && !parts[parts.length - 1]?.includes("/") ? parts.pop() : "";
  const shown: FileItem[] = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (
      item.action === undefined &&
      !(foldersOnly && !itemIsDir(item)) &&
      globs.every((glob) => matchesGlob(item.name, glob)) &&
      parts.every((part) => name.includes(part)) &&
      (!last || name.slice(name.lastIndexOf("/") + 1).includes(last))
    ) {
      shown.push({ ...item, alwaysShow: true });
      if (shown.length >= MAX_SHOWN) {
        break;
      }
    }
  }
  return shown;
}

/** Find the lines that contain `text`, with ripgrep if possible. */
export async function findText(
  path: Path,
  text: string,
  globs: string[],
  limits: SearchLimits,
  onMatches: (matches: ContentMatch[]) => void,
  isStale: () => boolean,
): Promise<SearchEnd> {
  if (canUseNodeFs(path.uri) && ripgrep()) {
    try {
      const options = ripgrepOptions(globs);
      return await grepWithRipgrep(
        path.fsPath,
        text,
        options,
        limits,
        onMatches,
        isStale,
      );
    } catch (error) {
      console.warn(`Can't run ripgrep: ${errorMessage(error)}`);
    }
  }
  return grepBelow(
    path.uri,
    text,
    globs,
    limits,
    (name) => !(dotfilesHidden() && isDotfile(name)),
    onMatches,
    isStale,
  );
}
