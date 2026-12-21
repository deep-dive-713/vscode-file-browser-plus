import * as vscode from "vscode";
import { FileType, Uri } from "vscode";
import { TextDecoder } from "util";
import { fileRecordCompare } from "./fileitem";

export interface SearchLimits {
    /** Names of files and folders to leave out, wherever they are. */
    exclude: string[];
    maxItems: number;
    /** 0 means no limit. */
    timeLimitMs: number;
}

/** How a walk ended. Anything but `complete` means that entries are missing. */
export type SearchEnd = "complete" | "cancelled" | "maxItems" | "timeLimit";

/**
 * List everything under `root`, nearest folders first, and report the entries of each few
 * folders as they are read. Names are relative to `root`, with `/`. Symbolic links to folders
 * are listed but not followed, and folders that can't be read are skipped.
 */
export async function listBelow(
    root: Uri,
    limits: SearchLimits,
    onEntries: (entries: [string, FileType][]) => void,
    isCancelled: () => boolean,
): Promise<SearchEnd> {
    const exclude = new Set(limits.exclude);
    const deadline = Date.now() + limits.timeLimitMs;
    let count = 0;
    let level = [""];
    while (level.length > 0) {
        const nextLevel: string[] = [];
        for (let i = 0; i < level.length; i += 16) {
            if (isCancelled()) {
                return "cancelled";
            }
            if (limits.timeLimitMs > 0 && Date.now() > deadline) {
                return "timeLimit";
            }
            const listings = await Promise.all(
                level.slice(i, i + 16).map(async (folder) => {
                    const records = await vscode.workspace.fs
                        .readDirectory(folder ? Uri.joinPath(root, folder) : root)
                        .then(undefined, () => [] as [string, FileType][]);
                    return records
                        .filter(([name]) => !exclude.has(name))
                        .sort(fileRecordCompare)
                        .map(([name, type]): [string, FileType] => [
                            folder ? `${folder}/${name}` : name,
                            type,
                        ]);
                }),
            );
            const all = listings.flat();
            const entries = all.slice(0, limits.maxItems - count);
            count += entries.length;
            onEntries(entries);
            if (entries.length < all.length) {
                return "maxItems";
            }
            for (const [name, type] of entries) {
                if (type === FileType.Directory) {
                    nextLevel.push(name);
                }
            }
        }
        level = nextLevel;
    }
    return "complete";
}

/** A line that contains the text searched for. Lines and columns count from 0. */
export interface ContentMatch {
    file: string;
    line: number;
    column: number;
    text: string;
}

/** What was typed while searching, taken apart. */
export interface Query {
    /** Patterns such as `*.ts`: the words with `*` or `?`. */
    globs: string[];
    /** The other words. */
    words: string[];
    /** True when the text ends with `/`, which asks for folders only. */
    foldersOnly: boolean;
}

export function parseQuery(value: string): Query {
    const foldersOnly = /[\\/]$/.test(value);
    const tokens = value
        .replace(/[\\/]+$/, "")
        .split(/\s+/)
        .filter((token) => token);
    return {
        globs: tokens.filter((token) => /[*?]/.test(token)),
        words: tokens.filter((token) => !/[*?]/.test(token)),
        foldersOnly,
    };
}

const globCache = new Map<string, RegExp>();

/**
 * Whether the relative path `name` matches `glob`. A glob without `/` is matched against the last
 * part of the path only, as in `.gitignore`. Case is ignored.
 */
export function matchesGlob(name: string, glob: string): boolean {
    let regExp = globCache.get(glob);
    if (!regExp) {
        const source = glob
            .replace(/\\/g, "/")
            .replace(/^\//, "")
            .split(/(\*\*\/|\*\*|\*|\?)/)
            .map((part) =>
                part === "**/"
                    ? "(?:.*/)?"
                    : part === "**"
                      ? ".*"
                      : part === "*"
                        ? "[^/]*"
                        : part === "?"
                          ? "[^/]"
                          : part.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
            )
            .join("");
        regExp = new RegExp(`^${source}$`, "i");
        globCache.set(glob, regExp);
    }
    const path = glob.includes("/") ? name : name.slice(name.lastIndexOf("/") + 1);
    return regExp.test(path);
}

const MAX_FILE_SIZE = 1024 * 1024;

/**
 * Find the lines that contain `text` in the files under `root`, without ripgrep: slower, but it
 * works on any file system. Case is ignored unless `text` has capitals.
 */
export async function grepBelow(
    root: Uri,
    text: string,
    globs: string[],
    limits: SearchLimits,
    isListed: (name: string) => boolean,
    onMatches: (matches: ContentMatch[]) => void,
    isCancelled: () => boolean,
): Promise<SearchEnd> {
    const files: string[] = [];
    const deadline = Date.now() + limits.timeLimitMs;
    // Half of the time for listing, so that some is left for reading.
    const listing = await listBelow(
        root,
        { ...limits, maxItems: Number.MAX_SAFE_INTEGER, timeLimitMs: limits.timeLimitMs / 2 },
        (entries) => {
            for (const [name, type] of entries) {
                if (
                    (type & FileType.File) === FileType.File &&
                    isListed(name) &&
                    globs.every((glob) => matchesGlob(name, glob))
                ) {
                    files.push(name);
                }
            }
        },
        isCancelled,
    );
    if (listing === "cancelled") {
        return listing;
    }
    const ignoreCase = text === text.toLowerCase();
    const wanted = ignoreCase ? text.toLowerCase() : text;
    let count = 0;
    for (const name of files) {
        if (isCancelled()) {
            return "cancelled";
        }
        if (limits.timeLimitMs > 0 && Date.now() > deadline) {
            return "timeLimit";
        }
        const uri = Uri.joinPath(root, name);
        const bytes = await vscode.workspace.fs.stat(uri).then(
            (stat) => (stat.size > MAX_FILE_SIZE ? undefined : vscode.workspace.fs.readFile(uri)),
            () => undefined,
        );
        // Leave out what can't be read, and binary files.
        if (!bytes || bytes.subarray(0, 8000).includes(0)) {
            continue;
        }
        const matches: ContentMatch[] = [];
        new TextDecoder()
            .decode(bytes)
            .split(/\r?\n/)
            .forEach((line, index) => {
                const column = (ignoreCase ? line.toLowerCase() : line).indexOf(wanted);
                if (column >= 0 && matches.length < 100) {
                    matches.push({ file: name, line: index, column, text: line.slice(0, 300) });
                }
            });
        if (matches.length > 0) {
            const room = limits.maxItems - count;
            onMatches(matches.slice(0, room));
            count += Math.min(room, matches.length);
            if (count >= limits.maxItems) {
                return "maxItems";
            }
        }
    }
    return listing;
}
