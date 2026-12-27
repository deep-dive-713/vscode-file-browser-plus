// Asks Claude, once before it finishes, to review the wording of texts that changed while it worked.
// The first event of a session notes how the files are, and each Stop compares them with that.
// It only reads the files. If anything goes wrong it says nothing, so that it never gets in the way.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");

// Fixed commits, so that what Claude follows doesn't change without a change here.
const tools = [
  {
    name: "yomiyasu",
    language: "Japanese",
    url: "https://github.com/nanaism/yomiyasu",
    commit: "c39bffbcac7461f8d93c4f7c0c379d691ad947bc",
    files: ["README.ja.md", "package.nls.ja.json", "l10n/bundle.l10n.ja.json"],
  },
  {
    name: "humanizer",
    language: "English",
    url: "https://github.com/blader/humanizer",
    commit: "772ddef05eaca885ea74a24eb3ff56c96a200a3b",
    files: ["README.md"],
  },
];

function hashes() {
  const result = {};
  for (const file of tools.flatMap((tool) => tool.files)) {
    const full = path.join(root, file);
    if (fs.existsSync(full)) {
      // Git may change the line ends, which is no change of the wording.
      const text = fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n");
      result[file] = crypto.createHash("sha256").update(text).digest("hex");
    }
  }
  return result;
}

function request(changed) {
  const lines = [
    "The wording of these texts changed and may not have been reviewed yet:",
  ];
  for (const { name, language, url, commit, files } of tools) {
    const own = files.filter((file) => changed.includes(file));
    if (own.length) {
      lines.push(
        `- ${own.join(", ")}: review the changed ${language} with the skill ${name}. If it is not ` +
          `installed, fetch commit ${commit} of ${url} into a temporary folder outside this ` +
          `repository, and follow skills/${name}/SKILL.md there.`,
      );
    }
  }
  lines.push(
    "Review only what changed. Keep the meaning, names, keys and placeholders such as {0}. Then run " +
      "`npm run check`. If you reviewed it already, or the change came from someone else (a pull, " +
      "another branch), or the wording is not final yet, say so in a line and finish.",
  );
  return lines.join("\n");
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const session = String(input.session_id).replace(/[^\w-]/g, "");
  const project = crypto
    .createHash("sha256")
    .update(root)
    .digest("hex")
    .slice(0, 12);
  const notes = path.join(
    os.tmpdir(),
    `review-wording-${project}-${session}.json`,
  );
  const known = fs.existsSync(notes)
    ? JSON.parse(fs.readFileSync(notes, "utf8"))
    : undefined;

  // A session also "starts" when it is resumed or compacted: keep what was noted before.
  if (input.hook_event_name === "SessionStart" && known) {
    return;
  }
  const now = hashes();
  fs.writeFileSync(notes, JSON.stringify(now));

  // While Claude does what a Stop hook asked for, its corrections are no reason to ask again.
  if (input.hook_event_name !== "Stop" || input.stop_hook_active || !known) {
    return;
  }
  const changed = Object.keys(now).filter((file) => now[file] !== known[file]);
  if (changed.length) {
    process.stdout.write(
      JSON.stringify({ decision: "block", reason: request(changed) }),
    );
  }
}

try {
  main();
} catch {
  // See above.
}
