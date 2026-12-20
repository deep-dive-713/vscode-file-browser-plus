import * as FS from "fs";
import * as OSPath from "path";
import { Uri } from "vscode";

/** Extra information shown next to each entry. Only available for `file:` URIs. */
export interface EntryDetails {
    mode?: number;
    uid?: number;
    gid?: number;
    size?: number;
    /** When the contents were last changed, in milliseconds since 1970. */
    modified?: number;
    isDirectory: boolean;
    isSymbolicLink: boolean;
    linkTarget?: string;
}

export const isWindows = process.platform === "win32";

export function canUseNodeFs(uri: Uri): boolean {
    return uri.scheme === "file";
}

/** Read `lstat` (and the link target for symbolic links) of one entry. */
export async function readDetails(path: string): Promise<EntryDetails | undefined> {
    try {
        const st = await FS.promises.lstat(path);
        const details: EntryDetails = {
            mode: st.mode,
            uid: st.uid,
            gid: st.gid,
            size: st.size,
            modified: st.mtimeMs,
            isDirectory: st.isDirectory(),
            isSymbolicLink: st.isSymbolicLink(),
        };
        if (details.isSymbolicLink) {
            details.linkTarget = await FS.promises.readlink(path).catch(() => undefined);
            // Show the size and the time of what the link points to, like `ls -lL`.
            const target = await FS.promises.stat(path).catch(() => undefined);
            details.size = target && !target.isDirectory() ? target.size : undefined;
            details.modified = target?.mtimeMs ?? st.mtimeMs;
            details.isDirectory = target ? target.isDirectory() : false;
        }
        return details;
    } catch {
        return undefined;
    }
}

/**
 * Read the details of many entries in parallel, a few at a time, and report each as soon as it
 * is known. One entry that never answers (a dead network mount) does not hold back the others.
 */
export async function readAllDetails(
    dir: string,
    names: string[],
    onDetails: (name: string, details: EntryDetails) => void,
    isCancelled: () => boolean = () => false,
    concurrency = 64,
): Promise<void> {
    let next = 0;
    const worker = async () => {
        while (next < names.length && !isCancelled()) {
            const name = names[next++];
            const details = await readDetails(OSPath.join(dir, name));
            if (details && !isCancelled()) {
                onDetails(name, details);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
}

/** `drwxr-xr-x` style string, as printed by `ls -l`. */
export function modeString(mode: number): string {
    const S_IFMT = 0o170000;
    const types: { [key: number]: string } = {
        0o040000: "d",
        0o120000: "l",
        0o100000: "-",
        0o020000: "c",
        0o060000: "b",
        0o010000: "p",
        0o140000: "s",
    };
    const type = types[mode & S_IFMT] ?? "?";
    const bit = (mask: number, ch: string) => (mode & mask ? ch : "-");
    const special = (exec: boolean, set: boolean, on: string) =>
        set ? (exec ? on : on.toUpperCase()) : exec ? "x" : "-";
    return (
        type +
        bit(0o400, "r") +
        bit(0o200, "w") +
        special(!!(mode & 0o100), !!(mode & 0o4000), "s") +
        bit(0o040, "r") +
        bit(0o020, "w") +
        special(!!(mode & 0o010), !!(mode & 0o2000), "s") +
        bit(0o004, "r") +
        bit(0o002, "w") +
        special(!!(mode & 0o001), !!(mode & 0o1000), "t")
    );
}

/** Permission bits only, as an octal string such as `755` or `4755`. */
export function octalString(mode: number): string {
    const bits = mode & 0o7777;
    const text = bits.toString(8);
    return bits > 0o777 ? text.padStart(4, "0") : text.padStart(3, "0");
}

/** Human readable size, like `ls -lh` (1024 based). */
export function sizeString(size: number): string {
    const units = ["B", "K", "M", "G", "T", "P"];
    let value = size;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    if (unit === 0) {
        return `${size}B`;
    }
    return `${value < 10 ? value.toFixed(1) : Math.round(value)}${units[unit]}`;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const HALF_YEAR = (365.25 / 2) * 24 * 60 * 60 * 1000;

/** The time as in `ls -l`: `Dec 21 10:30`, or `Dec 21 2025` if it is not in the last half year. */
export function timeString(time: number, now = Date.now()): string {
    const date = new Date(time);
    const two = (value: number, fill: string) => String(value).padStart(2, fill);
    // U+2007 is as wide as a digit.
    const day = `${MONTHS[date.getMonth()]} ${two(date.getDate(), "\u2007")}`;
    // A clock that is a little ahead, on a file server, is no reason to show the year.
    const isRecent = time > now - HALF_YEAR && time < now + 60 * 60 * 1000;
    return isRecent
        ? `${day} ${two(date.getHours(), "0")}:${two(date.getMinutes(), "0")}`
        : `${day} ${date.getFullYear()}`;
}

/**
 * Parse a `chmod` mode: either octal (`644`, `0755`, `4755`) or symbolic (`u+x`, `go-w`,
 * `a=rX`, several clauses separated by commas). Returns the new permission bits, or an error
 * message.
 *
 * Like GNU `chmod`, the setuid and setgid bits of a folder are kept unless the mode names them
 * (`2755`, `g-s`) or is octal with five digits (`00755`).
 */
export function parseChmod(
    input: string,
    currentMode: number,
    isDirectory: boolean,
): number | string {
    const text = input.trim();
    if (/^0?[0-7]{1,4}$/.test(text)) {
        const bits = parseInt(text, 8);
        return isDirectory && text.length < 5 ? bits | (currentMode & 0o6000) : bits;
    }
    let mode = currentMode & 0o7777;
    for (const clause of text.split(",")) {
        const match = /^([ugoa]*)([-+=])([rwxXst]*)$/.exec(clause.trim());
        if (!match) {
            return `"${clause.trim()}" is not a valid mode. Use octal (755) or symbolic (u+x,go-w).`;
        }
        const [, whoText, op, permText] = match;
        const who = whoText === "" || whoText.includes("a") ? "ugo" : whoText;
        const anyExec = (mode & 0o111) !== 0;
        let mask = 0;
        for (const w of who) {
            const shift = w === "u" ? 6 : w === "g" ? 3 : 0;
            for (const p of permText) {
                if (p === "r") {
                    mask |= 0o4 << shift;
                } else if (p === "w") {
                    mask |= 0o2 << shift;
                } else if (p === "x" || (p === "X" && (isDirectory || anyExec))) {
                    mask |= 0o1 << shift;
                } else if (p === "s" && w === "u") {
                    mask |= 0o4000;
                } else if (p === "s" && w === "g") {
                    mask |= 0o2000;
                } else if (p === "t" && w === "o") {
                    mask |= 0o1000;
                }
            }
        }
        if (op === "+") {
            mode |= mask;
        } else if (op === "-") {
            mode &= ~mask;
        } else {
            let clear = 0;
            for (const w of who) {
                clear |= w === "u" ? 0o4700 : w === "g" ? 0o2070 : 0o1007;
            }
            if (isDirectory) {
                clear &= ~0o6000;
            }
            mode = (mode & ~clear) | mask;
        }
    }
    return mode;
}

export interface FolderSize {
    bytes: number;
    files: number;
    /** Files and folders that could not be read; when not zero, `bytes` is a lower bound. */
    unreadable: number;
    /** True when the time limit passed; `bytes` is then a lower bound. */
    timedOut: boolean;
    cancelled: boolean;
}

/**
 * Add up the sizes of all files under `root`. Symbolic links are not followed.
 * Stops when `isCancelled()` becomes true or `timeLimitMs` passes.
 */
export async function folderSize(
    root: string,
    timeLimitMs: number,
    isCancelled: () => boolean,
): Promise<FolderSize> {
    const deadline = Date.now() + timeLimitMs;
    const result: FolderSize = {
        bytes: 0,
        files: 0,
        unreadable: 0,
        timedOut: false,
        cancelled: false,
    };
    const countUnreadable = (error: NodeJS.ErrnoException) => {
        // Something deleted during the walk is not a problem.
        if (error.code !== "ENOENT") {
            result.unreadable++;
        }
        return undefined;
    };
    const stack = [root];
    while (stack.length > 0) {
        if (isCancelled()) {
            result.cancelled = true;
            break;
        }
        if (timeLimitMs > 0 && Date.now() > deadline) {
            result.timedOut = true;
            break;
        }
        const dir = stack.pop() as string;
        const entries = await FS.promises
            .readdir(dir, { withFileTypes: true })
            .catch(countUnreadable);
        if (!entries) {
            continue;
        }
        const files: string[] = [];
        for (const entry of entries) {
            const full = OSPath.join(dir, entry.name);
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (entry.isFile()) {
                files.push(full);
            }
        }
        await Promise.all(
            files.map(async (file) => {
                const st = await FS.promises.lstat(file).catch(countUnreadable);
                if (st) {
                    result.bytes += st.size;
                    result.files++;
                }
            }),
        );
    }
    return result;
}

export interface TreeCount {
    folders: number;
    files: number;
    /** False if there may be more, because of the time limit or a folder that can't be read. */
    complete: boolean;
}

/** Count what a recursive `chmodAll` would change: `root` and everything under it but links. */
export async function countTree(root: string, timeLimitMs: number): Promise<TreeCount> {
    const deadline = Date.now() + timeLimitMs;
    const count: TreeCount = { folders: 0, files: 0, complete: true };
    const stack = [root];
    for (let dir = stack.pop(); dir !== undefined; dir = stack.pop()) {
        count.folders++;
        if (Date.now() > deadline) {
            count.complete = false;
            break;
        }
        try {
            for (const entry of await FS.promises.readdir(dir, { withFileTypes: true })) {
                if (entry.isDirectory()) {
                    stack.push(OSPath.join(dir, entry.name));
                } else if (entry.isFile()) {
                    count.files++;
                }
            }
        } catch {
            count.complete = false;
        }
    }
    return count;
}

export interface ChmodResult {
    changed: number;
    /** Paths whose mode could not be changed. */
    failed: string[];
    /** Folders whose contents could not be listed, so nothing under them was changed. */
    unreadable: string[];
}

/**
 * Apply a `chmod` mode to each path, and with `recursive` to everything under it. A symbolic
 * mode (`u+x`, `a+X`) is worked out from each path's own current mode. Symbolic links are never
 * followed; those found inside a folder are skipped.
 */
export async function chmodAll(
    paths: string[],
    input: string,
    recursive = false,
): Promise<ChmodResult> {
    const result: ChmodResult = { changed: 0, failed: [], unreadable: [] };

    const apply = async (path: string, mode: number) => {
        try {
            await FS.promises.chmod(path, mode);
            result.changed++;
        } catch {
            result.failed.push(path);
        }
    };

    const visit = async (path: string) => {
        const st = await FS.promises.lstat(path).catch(() => undefined);
        const mode = st && parseChmod(input, st.mode, st.isDirectory());
        if (!st || st.isSymbolicLink() || typeof mode !== "number") {
            result.failed.push(path);
            return;
        }
        if (!recursive || !st.isDirectory()) {
            await apply(path, mode);
            return;
        }
        // The owner needs `r` and `x` on a folder to reach its contents. When the new mode takes
        // them away, change the folder after its contents; otherwise before, as it may add them.
        const contentsFirst = (mode & 0o500) !== 0o500;
        if (!contentsFirst) {
            await apply(path, mode);
        }
        try {
            for (const entry of await FS.promises.readdir(path, { withFileTypes: true })) {
                if (entry.isDirectory() || entry.isFile()) {
                    await visit(OSPath.join(path, entry.name));
                }
            }
        } catch {
            result.unreadable.push(path);
        }
        if (contentsFirst) {
            await apply(path, mode);
        }
    };

    for (const path of paths) {
        await visit(path);
    }
    return result;
}
