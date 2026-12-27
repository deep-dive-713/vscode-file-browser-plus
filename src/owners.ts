import { execFile } from "child_process";

/** User and group names by id. An id without a name is stored as its number. */
const names = {
  passwd: new Map<number, string>(),
  group: new Map<number, string>(),
};
type Database = keyof typeof names;

const pending: {
  [db in Database]?: { ids: Set<number>; done: Promise<void> };
} = {};

/** The name of a user or group id, or the number itself while the name is not known. */
export function ownerName(db: Database, id: number): string {
  return names[db].get(id) ?? String(id);
}

/**
 * Look up the names of a user and a group id, also of network directories such as LDAP. Returns undefined when both names are known already.
 */
export function lookUpOwner(
  uid: number,
  gid: number,
): Promise<unknown> | undefined {
  const lookups = [lookUp("passwd", uid), lookUp("group", gid)].filter(
    (p) => p !== undefined,
  );
  return lookups.length > 0 ? Promise.all(lookups) : undefined;
}

function lookUp(db: Database, id: number): Promise<void> | undefined {
  if (names[db].has(id)) {
    return undefined;
  }
  let batch = pending[db];
  if (!batch) {
    // Collect the ids of a whole folder, to look them up at once.
    const ids = new Set<number>();
    const done = new Promise<void>((resolve) =>
      setTimeout(() => {
        pending[db] = undefined;
        readNames(db, [...ids]).then((found) => {
          found.forEach((name, id) => names[db].set(id, name));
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

async function readNames(
  db: Database,
  ids: number[],
): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  if (process.platform === "darwin") {
    // macOS has no `getent`.
    const [category, key] =
      db === "passwd" ? ["user", "uid"] : ["group", "gid"];
    await Promise.all(
      ids.map(async (id) => {
        const args = ["-q", category, "-a", key, String(id)];
        const name = /^name: (.+)$/m.exec(await run("dscacheutil", args))?.[1];
        if (name) {
          found.set(id, name);
        }
      }),
    );
    return found;
  }
  // `getent` fails when one id is unknown, but still prints the others.
  for (const line of (await run("getent", [db, ...ids.map(String)])).split(
    "\n",
  )) {
    const [name, , idText] = line.split(":");
    if (name && ids.includes(Number(idText))) {
      found.set(Number(idText), name);
    }
  }
  return found;
}

/** What the program prints, also when it fails. */
function run(program: string, args: string[]): Promise<string> {
  return new Promise((resolve) =>
    execFile(program, args, { timeout: 5000 }, (_, out) =>
      resolve(String(out ?? "")),
    ),
  );
}
