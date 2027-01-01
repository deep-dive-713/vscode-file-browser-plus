# Change Log

All notable changes to the "file-browser-plus" extension (and, before 0.3.0, to the original
"file-browser" extension) will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this
file.

## [0.3.0]

First release as File Browser Plus, a fork of `bodil.file-browser` 0.2.11.

### ADDED

- Files and folders:
  - Copy, move and duplicate files and folders. When the name is taken, choose another name or
    overwrite. Symbolic links on a disk are copied as links.
  - Mark several items with `Ctrl + M`, to copy, move, delete or measure them together.
  - Change permissions (`chmod`) from the actions. For a folder: only the folder, recursively, or
    items checked from a list. Before a recursive change, the number of items is shown.
  - Create a new folder or a new file in the listed folder (title bar button, command, actions).
    To create a folder, you can also type its name.
  - Save a new, unsaved file in a folder chosen from the list, with a button in the editor or a key of
    your choice.
  - More actions: open with another editor, compare with another file, copy the absolute or
    relative path, open a terminal, show in the file manager of the system, add a folder to the
    workspace.
  - Open a file to the side with a button, `Ctrl + Enter` or the `file-browser-plus.openToSide`
    command (adapted from bodil/vscode-file-browser#53).
- Finding and going places:
  - Search subfolders by name with `Ctrl + F`, also with patterns such as `*.ts`.
  - Search text in files with `Ctrl + G`, and open the file at the line found.
  - Bookmarks, recent folders and files, and the folders of the workspace with `Ctrl + B`.
  - Go back and forward between folders with `Alt + Left` and `Alt + Right`.
  - Type or paste an absolute path, including other drives and network paths on Windows.
  - Open a file at a line with `name:line` or `name:line:column`.
  - `.` and `..` are listed, for the listed folder and its parent.
- Details:
  - Permissions, owner, group, date, size and symbolic link target next to each entry, in columns.
    The command `file-browser-plus.measureFont` lines them up again after changing the font.
  - Choose the date format with `Ctrl + D`.
  - Sort by name, date or size with `Ctrl + S`.
  - Calculate the size of a folder with `Ctrl + U`, in the background and with a time limit. On `.`,
    calculate the sizes of all folders in the list, and on `..` that of the parent folder.
  - Show the icons of the file icon theme, in VS Code 1.108 or later.
- The list:
  - Open it with an icon in the Explorer, or with a key of your choice. The README shows how to use
    `Ctrl + O`.
  - Opened again, it starts in the folder where it was closed. The setting
    `file-browser-plus.startIn` can also bring back the last search, or start in the folder of the
    file in the editor.
  - List all keys with `Ctrl + H`. There are buttons for the mouse, too.
  - Preview the selected text file or image with `Ctrl + P`. This is off by default.
  - Hide or show dotfiles with `Ctrl + I`.
  - The list is updated when something in the folder changes.
- Texts in Japanese, when that is the display language of VS Code. The README is in Japanese, too.
  Short English keywords next to the actions find them without switching the keyboard.
- Type a part of an action, such as `move`, to leave only those that match.
- Settings for all of this. See the README.

### CHANGED

- Renamed the extension to File Browser Plus. Commands and settings start with `file-browser-plus.`
  and the context key is `inFileBrowserPlus`.
- VS Code 1.75 or later is needed.
- Deleting moves items to the trash. Where there is none, you are asked before anything is deleted
  permanently.
- Files are renamed through VS Code, so that open editors follow and extensions can update imports.
- Names with numbers are sorted in natural order.
- `Enter` opens the existing file whose name best matches. "Open as new file" is selected only when
  no name contains the text (adapted from bodil/vscode-file-browser#24).
- In an empty folder, `Ctrl + A` no longer offers to rename or delete the folder itself.
- Names that are too long for their line go on in a second one.
- The extension is activated on startup (from bodil/vscode-file-browser#24).

### FIXED

- The folder name was repeated when stepping into a folder with `Tab` (from
  bodil/vscode-file-browser#57).
- Images, notebooks and other files that are not text could not be opened.
- After an error, such as when deleting a file that is already gone, the list stayed hidden.
- Ignore rules for folders (`dir/` patterns) were applied to files too.
- A folder with the name of an ignore file was taken for one.

## [0.2.11]

### FIXED

- Fixed a VSCode regression bug where the file browser would lose focus when navigating up and
  down the directory tree. (#35, #37)

## ADDED

- You can now use `file-browser.rename` command to rename currently opened file directly. (#27)

### CHANGED

- While loading the file list, show a 'busy' animation untill the files are ready to be shown.
  (#23)

## [0.2.10]

### CHANGED

- The `file-browser.hideIgnoredFiles` setting is now off by default, as it can have a noticeable
  performance impact on certain filesystems. (#14)

## [0.2.9]

### ADDED

- You can now toggle the labelling of `.gitignore`d files on or off in the settings.

## [0.2.8]

### ADDED

- You now have the option to hide files matched by `.gitignore` and similar in addition to
  dotfiles when matching, or to remove these from the directory listing entirely.
- The extension can now run as a local extension when using a remote, so that it will still be
  available if you have it installed locally but not on the remote. It will prefer the remote
  installation if one is available, because the local version will render paths the way the local
  OS thinks they should look, rather than how the remote OS would render them.

### FIXED

- Paths are now stored as `vscode.Uri` internally, and using `Uri` for path manipulation as much
  as possible, which should lead to more robust cross platform path handling in general, and when
  dealing with local files open on a remote in particular.
- You can now use the left and right arrow keys normally in the input box when renaming a file,
  where it would previously lead to unexpectedly reopening the file browser.

## [0.2.7]

### ADDED

- You can now optionally open a folder in a new window instead of replacing the current project
  folder. (#11)

## [0.2.6]

### FIXED

- Some path parsing bugs fixed, most notably that Windows root paths will no longer confuse the
  extension. (#7, #8)

## [0.2.5]

### ADDED

- You can now start typing a file name and hit `Tab` to autocomplete it. If there are multiple
  matches, you can cycle through them with `Tab` and `Shift+Tab`. (#3)
- If you're in an empty folder, `Ctrl+A` now works to open the folder actions. (#3)

## [0.2.4]

### ADDED

- There is now an option to open the folder as a workspace if you hit `Ctrl+A` on a folder.

## [0.2.3]

### ADDED

- You can now type `../` to step up to the parent directory. (#1)

### FIXED

- Typing a single `/` will now be quietly ignored instead of causing unexpected behaviour.

## [0.2.1]

### ADDED

- You can now bring up rename/delete actions on a folder with the "Ctrl+A" key or by using the new
  action menu button.
- When you rename or delete a file or folder, the file browser now stays open.

### FIXED

- Stepping into a folder that doesn't currently exist now correctly displays the "Create folder"
  action.

## [0.2.0]

### ADDED

- You can now step into a file to access file operations such as rename and delete.

## [0.1.1] - 2020-06-22

### FIXED

- Removed the `isActive` setting in favour of `setContext`. Keybindings for the file browser
  should now use `"when": "inFileBrowser"`.
- Open at a sensible path (either the workspace root or the user's home directory, in order of
  preference) if launched from an untitled document.

## [0.1.0] - 2020-06-21

- Initial release
