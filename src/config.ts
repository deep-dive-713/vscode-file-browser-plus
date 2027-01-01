import * as vscode from "vscode";

export enum ConfigItem {
  RemoveIgnoredFiles = "removeIgnoredFiles",
  HideDotfiles = "hideDotfiles",
  HideIgnoreFiles = "hideIgnoredFiles",
  IgnoreFileTypes = "ignoreFileTypes",
  LabelIgnoredFiles = "labelIgnoredFiles",
  ShowPermissions = "showPermissions",
  ShowOwner = "showOwner",
  ShowSize = "showSize",
  ShowModified = "showModified",
  DateFormat = "dateFormat",
  SortBy = "sortBy",
  StartIn = "startIn",
  PreviewFiles = "previewFiles",
  RecentMaxItems = "recentMaxItems",
  ShowLinkTarget = "showLinkTarget",
  FolderSizeTimeLimit = "folderSizeTimeLimit",
  Places = "places",
  SearchExclude = "searchExclude",
  SearchUseIgnoreFiles = "searchUseIgnoreFiles",
  SearchMaxItems = "searchMaxItems",
  SearchTimeLimit = "searchTimeLimit",
}

/**
 * The settings read since VS Code could last change them. Reading one takes long enough to notice
 * when it is done for each of thousands of files.
 */
let settings: Map<string, unknown> | undefined;

export function setting<A>(section: string, name: string): A | undefined {
  if (!settings) {
    settings = new Map();
    setImmediate(() => (settings = undefined));
  }
  const key = `${section}.${name}`;
  if (!settings.has(key)) {
    settings.set(key, vscode.workspace.getConfiguration(section).get(name));
  }
  return settings.get(key) as A | undefined;
}

export function config<A>(item: ConfigItem): A | undefined {
  return setting("file-browser-plus", item);
}

/** After this, the settings are read again. */
export function forgetSettings() {
  settings = undefined;
}
