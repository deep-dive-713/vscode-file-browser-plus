import * as OS from "os";
import * as OSPath from "path";
import * as vscode from "vscode";
import { FileItem } from "./fileitem";
import { endsWithPathSeparator, Path } from "./path";
import { places } from "./places";

/** `a.ts:12` or `a.ts:12:5`: the file, and the position (counted from 0). */
export function splitLine(
  value: string,
): { file: string; position: vscode.Position } | undefined {
  const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(value);
  if (!match) {
    return undefined;
  }
  const [, file, line, column] = match;
  const position = new vscode.Position(
    Math.max(0, +line - 1),
    Math.max(0, (+column || 1) - 1),
  );
  return { file, position };
}

/** The path that the typed text means when it starts with the short name of a place. */
export function placeOf(value: string, items: FileItem[]): Path | undefined {
  const [, name, rest] = /^([^\\/]+)[\\/](.*)$/.exec(value) ?? [];
  if (name === undefined || items.some((item) => item.name === name)) {
    return undefined;
  }
  const below = endsWithPathSeparator(rest).getOr(rest);
  const place = places().get(name);
  return place && below ? place.append(below) : place;
}

/**
 * The path meant by the typed text: absolute, under a place or the home folder, or in this
 * folder.
 */
export function typedPath(
  value: string,
  folder: Path,
  items: FileItem[],
): Path {
  const place = placeOf(value, items);
  if (place) {
    return place;
  }
  if (/^~[\\/]/.test(value)) {
    return Path.fromFilePath(OSPath.join(OS.homedir(), value.slice(2)));
  }
  if (folder.uri.scheme === "file") {
    // On Windows, this takes `/` as the root of the current drive.
    return Path.fromFilePath(OSPath.resolve(folder.fsPath, value));
  }
  const name = endsWithPathSeparator(value).getOr(value);
  return value.startsWith("/")
    ? new Path(folder.uri.with({ path: name || "/" }))
    : folder.append(name);
}
