import { execFile } from "child_process";

/** User and group names by id. An id without a name is stored as its number. */
const names = { passwd: new Map<number, string>(), group: new Map<number, string>() };
type Database = keyof typeof names;

const pending: { [db in Database]?: { ids: Set<number>; done: Promise<void> } } = {};

/** The name of a user or group id, or the number itself while the name is not known. */
export function ownerName(db: Database, id: number): string {
    return names[db].get(id) ?? String(id);
}

/**
 * Look up the names of a user and a group id. Uses `getent`, as it also knows the users of
 * network directories such as LDAP. Returns undefined when both names are known already.
 */
export function lookUpOwner(uid: number, gid: number): Promise<unknown> | undefined {
    const lookups = [lookUp("passwd", uid), lookUp("group", gid)].filter((p) => p !== undefined);
    return lookups.length > 0 ? Promise.all(lookups) : undefined;
}

function lookUp(db: Database, id: number): Promise<void> | undefined {
    if (names[db].has(id)) {
        return undefined;
    }
    let batch = pending[db];
    if (!batch) {
        // Collect the ids of a whole folder, to run `getent` once for all of them.
        const ids = new Set<number>();
        const done = new Promise<void>((resolve) =>
            setTimeout(() => {
                pending[db] = undefined;
                execFile("getent", [db, ...[...ids].map(String)], { timeout: 5000 }, (_, out) => {
                    // `getent` fails when one id is unknown, but still prints the others.
                    for (const line of String(out ?? "").split("\n")) {
                        const [name, , idText] = line.split(":");
                        if (name && ids.has(Number(idText))) {
                            names[db].set(Number(idText), name);
                        }
                    }
                    ids.forEach((i) => names[db].set(i, ownerName(db, i)));
                    resolve();
                });
            }, 10),
        );
        batch = pending[db] = { ids, done };
    }
    batch.ids.add(id);
    return batch.done;
}
