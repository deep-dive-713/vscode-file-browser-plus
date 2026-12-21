import * as ChildProcess from "child_process";
import * as FS from "fs";
import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType } from "vscode";
import type { ContentMatch, SearchEnd, SearchLimits } from "./search";

/** Undefined until looked for, null when there is none. */
let found: string | null | undefined;

/** The ripgrep that comes with VS Code, if there is one where this extension runs. */
export function ripgrep(): string | undefined {
    if (found === undefined) {
        found = lookForRipgrep() ?? null;
    }
    return found ?? undefined;
}

function lookForRipgrep(): string | undefined {
    const exe = process.platform === "win32" ? "rg.exe" : "rg";
    const platform = `${process.platform}-${process.arch}`;
    for (const modules of ["node_modules.asar.unpacked", "node_modules"]) {
        const root = OSPath.join(vscode.env.appRoot, modules);
        // Since VS Code 1.105 or so, with a folder for each platform.
        const universal = OSPath.join(root, "@vscode", "ripgrep-universal", "bin");
        const platforms = readFolder(universal)
            .filter((name) => name.startsWith(platform))
            .sort((left, right) => left.length - right.length);
        const candidates = [
            ...platforms.map((name) => OSPath.join(universal, name, exe)),
            OSPath.join(root, "@vscode", "ripgrep", "bin", exe),
            OSPath.join(root, "vscode-ripgrep", "bin", exe),
        ];
        const path = candidates.find((candidate) => FS.existsSync(candidate));
        if (path) {
            return path;
        }
    }
    return undefined;
}

function readFolder(path: string): string[] {
    try {
        return FS.readdirSync(path);
    } catch {
        return [];
    }
}

export interface RipgrepOptions {
    /** Names of files and folders to leave out, wherever they are. */
    exclude: string[];
    /** Whether to leave out what `.gitignore`, `.ignore` and `.rgignore` files list. */
    useIgnoreFiles: boolean;
    /** Whether to include dotfiles. */
    hidden: boolean;
    /** Search only files that match these patterns, such as `*.ts`. */
    globs: string[];
}

/** `name` as a glob that matches only that name. */
function literalGlob(name: string): string {
    return name.replace(/[*?[\]{}!\\]/g, (char) => `[${char}]`);
}

function optionArgs(options: RipgrepOptions): string[] {
    return [
        "--no-config",
        "--no-messages",
        "--path-separator",
        "/",
        "--no-require-git",
        "--glob-case-insensitive",
        ...(options.hidden ? ["--hidden"] : []),
        ...(options.useIgnoreFiles ? [] : ["--no-ignore"]),
        ...options.exclude.flatMap((name) => ["--glob", `!${literalGlob(name)}`]),
        ...options.globs.flatMap((glob) => ["--glob", glob]),
    ];
}

/**
 * Run ripgrep in `folder` and pass its output to `onLine`, line by line, until `onLine` returns
 * an end, or the limits or `isCancelled()` stop it. Rejects if ripgrep can't be started.
 */
function run(
    folder: string,
    args: string[],
    timeLimitMs: number,
    onLine: (line: string) => SearchEnd | undefined,
    onBatch: () => void,
    isCancelled: () => boolean,
): Promise<SearchEnd> {
    return new Promise((resolve, reject) => {
        let end: SearchEnd | undefined;
        let started = false;
        // `.` keeps ripgrep from reading its input, which it does when it is not a terminal.
        const child = ChildProcess.spawn(ripgrep()!, [...args, "."], {
            cwd: folder,
            stdio: ["ignore", "pipe", "ignore"],
            windowsHide: true,
        });
        const stop = (reason: SearchEnd) => {
            end ??= reason;
            child.kill();
        };
        const watch = setInterval(() => {
            if (isCancelled()) {
                stop("cancelled");
            }
        }, 100);
        const deadline = timeLimitMs > 0 ? setTimeout(() => stop("timeLimit"), timeLimitMs) : 0;
        let rest = "";
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => {
            started = true;
            if (end) {
                return;
            }
            const lines = (rest + chunk).split("\n");
            rest = lines.pop() ?? "";
            for (const line of lines) {
                const reason = onLine(line.endsWith("\r") ? line.slice(0, -1) : line);
                if (reason) {
                    stop(reason);
                    break;
                }
            }
            onBatch();
        });
        const finish = () => {
            clearInterval(watch);
            clearTimeout(deadline);
        };
        child.on("error", (error) => {
            finish();
            if (started) {
                resolve(end ?? "complete");
            } else {
                reject(error);
            }
        });
        child.on("close", () => {
            finish();
            if (!end && rest) {
                end = onLine(rest);
            }
            onBatch();
            resolve(end ?? "complete");
        });
    });
}

/** A path from ripgrep, relative to the folder that it searched, without `./`. */
function relative(path: string): string {
    return path.startsWith("./") ? path.slice(2) : path;
}

/**
 * List the files under `folder` with ripgrep, and the folders that they are in, in no particular
 * order. Empty folders and symbolic links are not listed.
 */
export function listWithRipgrep(
    folder: string,
    options: RipgrepOptions,
    limits: SearchLimits,
    onEntries: (entries: [string, FileType][]) => void,
    isCancelled: () => boolean,
): Promise<SearchEnd> {
    const folders = new Set<string>();
    let batch: [string, FileType][] = [];
    let count = 0;
    const add = (entry: [string, FileType]): SearchEnd | undefined => {
        if (count >= limits.maxItems) {
            return "maxItems";
        }
        count++;
        batch.push(entry);
        return undefined;
    };
    const onLine = (line: string): SearchEnd | undefined => {
        if (!line) {
            return undefined;
        }
        const path = relative(line);
        // The folders on the way, each once.
        for (let slash = path.indexOf("/"); slash > 0; slash = path.indexOf("/", slash + 1)) {
            const parent = path.slice(0, slash);
            if (!folders.has(parent)) {
                folders.add(parent);
                const end = add([parent, FileType.Directory]);
                if (end) {
                    return end;
                }
            }
        }
        return add([path, FileType.File]);
    };
    const onBatch = () => {
        if (batch.length > 0) {
            onEntries(batch);
            batch = [];
        }
    };
    const args = [...optionArgs(options), "--files"];
    return run(folder, args, limits.timeLimitMs, onLine, onBatch, isCancelled);
}

/**
 * Find the lines that contain `text` in the files under `folder`, ignoring case unless `text` has
 * capitals.
 */
export function grepWithRipgrep(
    folder: string,
    text: string,
    options: RipgrepOptions,
    limits: SearchLimits,
    onMatches: (matches: ContentMatch[]) => void,
    isCancelled: () => boolean,
): Promise<SearchEnd> {
    let batch: ContentMatch[] = [];
    let count = 0;
    const onLine = (line: string): SearchEnd | undefined => {
        // `path\0line:column:text`
        const nul = line.indexOf("\0");
        const match = nul > 0 ? /^(\d+):(\d+):([\s\S]*)$/.exec(line.slice(nul + 1)) : null;
        if (!match) {
            return undefined;
        }
        if (count >= limits.maxItems) {
            return "maxItems";
        }
        count++;
        batch.push({
            file: relative(line.slice(0, nul)),
            line: Number(match[1]) - 1,
            column: Number(match[2]) - 1,
            text: match[3],
        });
        return undefined;
    };
    const onBatch = () => {
        if (batch.length > 0) {
            onMatches(batch);
            batch = [];
        }
    };
    const args = [
        ...optionArgs(options),
        "--null",
        "--line-number",
        "--column",
        "--no-heading",
        "--color",
        "never",
        "--smart-case",
        "--fixed-strings",
        "--max-columns",
        "300",
        "--max-columns-preview",
        "--max-count",
        "100",
        "--max-filesize",
        "10M",
        "--regexp",
        text,
    ];
    return run(folder, args, limits.timeLimitMs, onLine, onBatch, isCancelled);
}
