# File Browser Plus

English | [日本語](README.ja.md)

An integrated, keyboard driven file selector for VS Code. Like Emacs's dired, it shows permissions,
owners and sizes, and lets you run `chmod` or work on several marked files at once.

This is a fork of [File Browser](https://github.com/bodil/vscode-file-browser)
(`bodil.file-browser`) by Bodil Stokke, which was inspired by Emacs's
[Helm](https://emacs-helm.github.io/helm/) file selector. The [change log](CHANGELOG.md) lists what
differs from the original.

![Listing a folder, adding up its size, marking two files, and searching subfolders](images/file-browser.gif)

## Getting started

Click the folder icon at the top of the Explorer, or run "File Browser Plus: Open" from the command
palette. The list starts in the folder of the file you are editing, or else in your workspace or home
folder. When you open it again, it starts in the folder where you closed it. The setting `startIn` can
change that.

- Type a part of a name and press `Enter` to open the best match. `Tab` completes the name.
- `→` goes into a folder, and `←` goes up to its parent.
- `Ctrl + A`, or `→` on a file, lists what you can do with the selected item.
- `Ctrl + H` lists all the keys. Everything can be done with the mouse, too.

No key opens the list until you choose one. To use `Ctrl + O` in place of the file dialog of VS Code,
run "Preferences: Open Keyboard Shortcuts (JSON)" and add this to the file (on macOS, with `cmd+o`):

```json
[{ "key": "ctrl+o", "command": "file-browser-plus.open" }]
```

If you're an Emacs expat, you may prefer `ctrl+x ctrl+f` as the key.

The first time you open the list, a tab appears for a moment to measure the font, so that the
columns line up. Run "File Browser Plus: Line Up Columns Again" after you change the font.

## Features

### Go to files and folders

- **Type a path.** `~/` is your home folder and `../` the parent folder. You can also type or paste
  an absolute path, including other drives and `\\server\share\` on Windows.
- **Open at a line.** Type `name:line` or `name:line:column`, as error messages show it.
- **Create files and folders.** Type a new name and choose "Open as new file" or "Create a new
  folder". A new name ending with `/` offers to create that folder and goes into it. There is a
  button for new folders, too.
- **Go back and forward** between the folders you visited, like in a web browser.
- **Bookmarks.** Bookmark a file or folder from its actions. Open it with `Ctrl + B`, or by typing
  its name and a `/`. `@/` is your workspace folder from the start. `Ctrl + B` also lists recent
  folders, recent files, and the folders of a multi-root workspace.
- **Open files that are not text.** Images, notebooks and the like open in their own editors.

### Search

- **Search subfolders** by name with `Ctrl + F`. Type parts of a path, a pattern such as `*.ts`, or
  end with `/` to find folders only. Recent files come first.
- **Search text in files** with `Ctrl + G`. `Enter` opens the file at the line. Add a pattern such
  as `*.ts` to look in those files only. Capitals matter only if you type some.

Both use the ripgrep that comes with VS Code where they can, and leave out `node_modules`, `.git`
and what your ignore files list. You can change this, and the limits on time and number of items, in
the settings.

### See details

- Permissions (`drwxr-xr-x`), owner, group, date, size (`4.0K`) and link target are shown in
  columns. Each can be turned off. Permissions, owner and group are not shown on Windows. An owner
  or group is shown as a number where its name can't be looked up.
- Files have the icons of your file icon theme in VS Code 1.108 or later.
- `Ctrl + S` sorts by name, newest or largest. Names with numbers are in natural order (`Example_2`
  comes before `Example_10`).
- `Ctrl + D` changes the date format, with examples to choose from, or your own.
- `Ctrl + P` previews the selected text file or image in the editor while you move through the
  list.
- `Ctrl + I` hides or shows dotfiles.
- `Ctrl + U` adds up the size of the selected folder in the background. On `.`, it does so for every
  folder in the list, and on `..` it adds up the parent folder. Folder sizes appear in the
  same column as file sizes. They are kept until you close the list, and are used for sorting.
- The list is updated when something in the folder changes.

### Work on files and folders

`Ctrl + A` lists the actions on the selected item. Type a part of one, such as `move`, to find it.

- Open, open to the side, open with another editor, or compare with another file.
- Copy, move, duplicate, rename or delete. To copy or move, go to the target folder and choose "Copy
  … here" or "Move … here". If the name is taken, you can use another name or overwrite.
- Open a folder, also in a new window, or add it to the workspace.
- Change permissions, or calculate the size of a folder.
- Copy the absolute or relative path, open a terminal there, or show the item in the file manager of
  your system.

To act on several items, mark them with `Ctrl + M` and press `Ctrl + A`. You can copy, move, delete
or measure them together.

Deleted items go to the trash. Where there is none, such as over SSH, you are asked before anything
is deleted permanently. Open editors follow files that you rename or move, except when a move goes
to another disk.

To choose the folder of a new, unsaved file from the list, click the button at the top right of the
editor or run "File Browser Plus: Save New File…". To do this with `Ctrl + Shift + S`, in place of
the "Save As" dialog, add this to your `keybindings.json` (on macOS, with `cmd+shift+s`):

```json
{
  "key": "ctrl+shift+s",
  "command": "file-browser-plus.saveNewFile",
  "when": "editorTextFocus && resourceScheme == untitled && !notebookType"
}
```

### Change permissions

"Change permissions" takes an octal mode (`755`) or a symbolic one (`u+x,go-w`), like `chmod`. It is
not available on Windows.

For a folder, choose whether to change only the folder, the folder and everything under it (like
`chmod -R`), or items checked from a list of what is inside. Before a recursive change, you are told
how many items it affects. Symbolic links inside the folder are skipped.

A symbolic mode is worked out from each item's own permissions, so `a+X` adds `x` only to folders
and executables. As with GNU `chmod`, setuid and setgid on folders are kept unless the mode names
them (`g-s`).

## Keys

These work while the list is open. On macOS, they use `Ctrl` too, except where noted.

| Key                  | macOS                          | What it does                                         |
| -------------------- | ------------------------------ | ---------------------------------------------------- |
| `Enter`              |                                | Open the file, or go into the folder                 |
| `→`                  |                                | Go into the folder, or list the actions on the file  |
| `←`                  |                                | Go up to the parent folder, or back from the actions |
| `Alt + ←`, `Alt + →` | `Ctrl + -`, `Ctrl + Shift + -` | Go back and forward                                  |
| `Tab`, `Shift + Tab` |                                | Complete the name, or go through the matches         |
| `Ctrl + Enter`       | `Cmd + Enter`                  | Open the file to the side                            |
| `Ctrl + A`           |                                | Actions on the selected or marked items              |
| `Ctrl + B`           |                                | Bookmarks and recent items (`Delete` removes one)    |
| `Ctrl + D`           |                                | Change the date format                               |
| `Ctrl + F`           |                                | Search subfolders: on/off                            |
| `Ctrl + G`           |                                | Search text in files: on/off                         |
| `Ctrl + H`           |                                | List the keys                                        |
| `Ctrl + I`           |                                | Hide or show dotfiles                                |
| `Ctrl + M`           |                                | Mark or unmark                                       |
| `Ctrl + P`           |                                | Preview: on/off                                      |
| `Ctrl + S`           |                                | Sort by name, newest or largest                      |
| `Ctrl + U`           |                                | Calculate the size of a folder or the marked items   |

All of them can be changed in the keyboard shortcuts of VS Code. Use the context key
`inFileBrowserPlus` for keys that should work only while the list is open.

## Settings

All names start with `file-browser-plus.`.

### What is shown

| Setting           | Default  | Meaning                                                                 |
| ----------------- | -------- | ----------------------------------------------------------------------- |
| `showPermissions` | `true`   | Show permissions such as `drwxr-xr-x` (not on Windows)                  |
| `showOwner`       | `true`   | Show the owner and the group (not on Windows)                           |
| `showSize`        | `true`   | Show file sizes                                                         |
| `showModified`    | `true`   | Show when each item was last changed                                    |
| `showLinkTarget`  | `true`   | Show where symbolic links point to                                      |
| `dateFormat`      | `"auto"` | How to write dates: `auto` is like `ls -l`, or such as `yyyy-MM-dd`     |
| `sortBy`          | `"name"` | How to sort at first: `name`, `modified` or `size`                      |
| `previewFiles`    | `false`  | Preview the selected file from the start                                |
| `recentMaxItems`  | `10`     | How many recent folders, and files, to list. `0` stops remembering them |

### Where the list starts

`startIn` sets where the list starts when you open it again in the same window:

- `"lastFolder"` (default): in the folder where you closed it, with nothing typed.
- `"lastSearch"`: the same, but if you were searching, the search and its text come back.
- `"currentFile"`: in the folder of the file you are editing.

### Bookmarks, search and folder sizes

| Setting                | Default                         | Meaning                                                     |
| ---------------------- | ------------------------------- | ----------------------------------------------------------- |
| `places`               | `{ "@": "${workspaceFolder}" }` | The bookmarks: names, and the paths of files or folders     |
| `searchExclude`        | `[".git", "node_modules"]`      | Names to leave out of searches                              |
| `searchUseIgnoreFiles` | `true`                          | Leave out what `.gitignore`, `.ignore` and `.rgignore` list |
| `searchMaxItems`       | `20000`                         | List at most this many items when searching subfolders      |
| `searchTimeLimit`      | `5`                             | Seconds before a search stops. `0` means no limit           |
| `folderSizeTimeLimit`  | `10`                            | Seconds before a folder size stops. `0` means no limit      |

### Dotfiles and ignored files

These are from the original File Browser.

| Setting              | Default                                         | Meaning                                                                   |
| -------------------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| `hideDotfiles`       | `true`                                          | While you type, leave out dotfiles that don't match                       |
| `hideIgnoredFiles`   | `false`                                         | While you type, leave out ignored files that don't match                  |
| `labelIgnoredFiles`  | `false`                                         | Label ignored files. Needs `hideIgnoredFiles`                             |
| `removeIgnoredFiles` | `false`                                         | Never list what the first two settings hide, even if it matches           |
| `ignoreFileTypes`    | `[".gitignore", ".npmignore", ".vscodeignore"]` | Ignore files to look for, in this order. Only the first one found is used |

## Good to know

- The texts are in English or Japanese, following the display language of VS Code. With any other
  language, they are in English. Next to the Japanese texts of actions and keys, there are short
  English keywords, which find them, too.
- Details, sorting by date or size, permissions and folder sizes work only for files on a disk. That
  includes files on a Remote - SSH host or in WSL, where the extension runs on that side.
- To copy settings and keys from the original File Browser, change `file-browser.` to
  `file-browser-plus.` and `inFileBrowser` to `inFileBrowserPlus`. Both extensions can be installed
  at the same time.

## Credits

Based on [File Browser](https://github.com/bodil/vscode-file-browser) by Bodil Stokke. It also
includes changes adapted from pull requests to the original repository:

- [#57](https://github.com/bodil/vscode-file-browser/pull/57) by niontrix: fix the folder name being
  repeated when stepping into a folder with `Tab`
- [#53](https://github.com/bodil/vscode-file-browser/pull/53) by carlosflorencio: open a file to the
  side from a button or a command
- [#24](https://github.com/bodil/vscode-file-browser/pull/24) by rbadapanda: fewer keystrokes for
  opening existing files, new files from the actions, activation on startup

## Licence

Copyright 2020 Bodil Stokke (original File Browser)

Modifications copyright 2026 deep-dive-713 (File Browser Plus)

This program is free software: you can redistribute it and/or modify it under the terms of the GNU
Lesser General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details.

You should have received a copy of the GNU Lesser General Public License along with this program. If
not, see <https://www.gnu.org/licenses/>.

## Code of Conduct

Please note that this project is released with a [Contributor Code of Conduct][coc]. By
participating in this project you agree to abide by its terms.

[coc]: https://github.com/deep-dive-713/vscode-file-browser-plus/blob/master/CODE_OF_CONDUCT.md
