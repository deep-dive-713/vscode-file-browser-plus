import * as vscode from "vscode";
import * as FS from "fs";
import * as OSPath from "path";
import { FileType, ThemeIcon, Uri } from "vscode";

/** What to add to an item of a list to give it an icon. */
export interface ItemIcon {
    /** Goes before the name in the label, in versions of VS Code without the other two. */
    prefix: string;
    iconPath?: ThemeIcon;
    /** Makes VS Code take the icon from the file icon theme, as in the Explorer. */
    resourceUri?: Uri;
}

const [major, minor] = vscode.version.split(".").map(Number);
/** Since 1.108, an item can have the icon that its file has in the Explorer. */
const canUseTheme = major > 1 || (major === 1 && minor >= 108);

let checkedTheme: { id: string; hasFolders: boolean } | undefined;

/**
 * Whether the file icon theme has an icon for folders. The default one (Seti) has none. False
 * also when that is unknown, as for a theme that is installed only on the other side of SSH.
 */
function themeHasFolders(id: string): boolean {
    if (checkedTheme?.id !== id) {
        let hasFolders = false;
        for (const extension of vscode.extensions.all) {
            const themes = extension.packageJSON.contributes?.iconThemes;
            const theme = Array.isArray(themes) && themes.find((theme) => theme.id === id);
            if (theme) {
                try {
                    const file = OSPath.join(extension.extensionPath, theme.path);
                    hasFolders = /"folder"\s*:\s*"/.test(FS.readFileSync(file, "utf8"));
                } catch {
                    // Keep the icon that is the same for all folders.
                }
            }
        }
        checkedTheme = { id, hasFolders };
    }
    return checkedTheme.hasFolders;
}

/** The icon of a file or folder. Links keep their own, to tell them apart. */
export function iconOf(uri: Uri, fileType: FileType): ItemIcon {
    const isFolder = (fileType & FileType.Directory) !== 0;
    const isLink = (fileType & FileType.SymbolicLink) !== 0;
    const kind = isFolder ? "directory" : "file";
    const id = isLink ? `file-symlink-${kind}` : isFolder ? "folder" : "file";
    if (!canUseTheme) {
        return { prefix: `$(${id}) ` };
    }
    const theme = vscode.workspace.getConfiguration("workbench").get<string | null>("iconTheme");
    const themed = !isLink && !!theme && (!isFolder || themeHasFolders(theme));
    return { prefix: "", iconPath: new ThemeIcon(id), resourceUri: themed ? uri : undefined };
}
