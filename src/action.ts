export enum Action {
    NewFile,
    NewFolder,
    OpenFile,
    OpenFileBeside,
    RenameFile,
    DeleteFile,
    OpenFolder,
    OpenFolderInNewWindow,
    NewFolderHere,
    ChangePermissions,
    FolderSize,
    AddToWorkspace,
    CopyPath,
    OpenTerminal,
    CopyTo,
    MoveTo,
    Duplicate,
    RevealInOS,
    SaveHere,
    CompareWith,
    CopyRelativePath,
    OpenWith,
    GoToLine,
    TransferHere,
    CancelTransfer,
    AddPlace,
    GoToPlace,
}

export function action(label: string, action: Action, name: string = "") {
    return {
        label,
        name,
        action,
        alwaysShow: true,
    };
}
