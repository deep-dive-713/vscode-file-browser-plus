import * as vscode from "vscode";
import { FileType, Uri } from "vscode";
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
