// The PreToolUse hook that blocks git commands an agent must not run here (.claude/settings.json):
// staging everything at once (the human may have work in progress, so stage files by path), and
// commands that throw work away. A force-push goes through `node scripts/push-branch.mjs`, which
// pushes only the checked-out issue branch, with a lease (docs/agents/workflow.md, step 5). Each
// block says what to do instead.
//
// It reads the command with a shell parser, so one that only names a blocked command, as a commit
// message may, passes. It follows a script given to a shell or eval, and a command run by another,
// such as xargs. Until `vp install` brings the parser, it blocks every command that mentions git. It
// stops mistakes, not a determined bypass: a variable (`git $CMD`) or a script file isn't followed.
import { text } from "node:stream/consumers";

const STAGE = "Stage files by path: git add <path>..., or git add -u <path>...";
const DISCARD =
  "Leave discarding work to the human: say what you'd discard, and ask them to do it.";
const PUSH =
  "Push the checked-out issue branch with node scripts/push-branch.mjs; a branch other than <issue>-<slug> is the human's to push.";
const BRANCH =
  "Remove a merged branch with node scripts/remove-merged-branch.mjs <branch>, from the main checkout; otherwise leave it to the human.";

/** Paths that name the whole tree. */
const WHOLE_TREE = new Set([".", "./", ":/", ":/.", "*", "./*"]);

/** Programs that run the script given to their -c option. */
const SHELLS = new Set(["bash", "dash", "fish", "ksh", "sh", "zsh"]);

/** Programs that run the command among their arguments. */
const WRAPPERS = new Set([
  "builtin",
  "caffeinate",
  "command",
  "env",
  "exec",
  "find",
  "nice",
  "nocorrect",
  "noglob",
  "nohup",
  "npx",
  "pnpm",
  "repeat",
  "sudo",
  "timeout",
  "vp",
  "xargs",
]);

/** git's own options, before the subcommand, that take the next word as their value. */
const GIT_VALUED = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--attr-source",
]);

/**
 * Each git subcommand with a blocked form: whether its arguments are one, what to do instead, and
 * its options that take the next word as their value, so a value isn't read as a flag or a path.
 * `attached` names the short options whose value, if any, is the rest of their word.
 */
const RULES = {
  add: { isBlocked: isStagingEverything, instead: STAGE, valued: ["pathspec-from-file"] },
  commit: {
    isBlocked: ({ flags }) => hasAny(flags, "a", "all"),
    instead: STAGE,
    valued: ["m", "F", "C", "c", "t", "message", "file", "author", "date", "template", "trailer"],
    attached: ["S", "u"],
  },
  reset: { isBlocked: ({ flags }) => flags.has("hard"), instead: DISCARD },
  clean: {
    isBlocked: ({ flags }) => hasAny(flags, "f", "force"),
    instead: DISCARD,
    valued: ["e", "exclude"],
  },
  checkout: {
    isBlocked: ({ flags, words }) => hasAny(flags, "f", "force") || hasWholeTree(words),
    instead: DISCARD,
    valued: ["b", "B", "orphan", "conflict"],
  },
  restore: {
    isBlocked: isRestoringEverything,
    instead: DISCARD,
    valued: ["s", "source"],
  },
  switch: {
    isBlocked: ({ flags }) => hasAny(flags, "f", "force", "discard-changes"),
    instead: DISCARD,
    valued: ["c", "C", "create", "force-create", "orphan", "conflict"],
  },
  // Every worktree shares one stash, so an entry may be another session's.
  stash: {
    isBlocked: ({ words }) => ["clear", "drop"].includes(words[0]),
    instead: DISCARD,
    valued: ["m", "message"],
  },
  worktree: {
    isBlocked: ({ flags, words }) => words[0] === "remove" && hasAny(flags, "f", "force"),
    instead: BRANCH,
  },
  "update-ref": { isBlocked: ({ flags }) => flags.has("d"), instead: BRANCH, valued: ["m"] },
  branch: {
    isBlocked: isForcedBranchDelete,
    instead: BRANCH,
    valued: ["u", "set-upstream-to", "sort"],
  },
  push: {
    isBlocked: isForcedPush,
    instead: PUSH,
    valued: ["o", "push-option", "repo", "receive-pack", "exec"],
  },
};

/** Whether flags holds any of names. */
function hasAny(flags, ...names) {
  return names.some((name) => flags.has(name));
}

/** Whether any of words names the whole tree. */
function hasWholeTree(words) {
  return words.some((word) => WHOLE_TREE.has(word));
}

/** Whether a git restore discards the whole tree's changes, and doesn't only unstage them. */
function isRestoringEverything({ flags, words }) {
  const isUnstaging = hasAny(flags, "S", "staged") && !hasAny(flags, "W", "worktree");
  return hasWholeTree(words) && !isUnstaging;
}

/** Whether a git add stages everything: all, the whole tree by path, or updates without a path. */
function isStagingEverything({ flags, words }) {
  if (hasAny(flags, "A", "all", "no-ignore-removal")) return true;
  if (hasWholeTree(words)) return true;
  const hasPaths = words.length > 0 || flags.has("pathspec-from-file");
  return hasAny(flags, "u", "update") && !hasPaths;
}

/** Whether a git branch deletes a branch that may hold unmerged commits. */
function isForcedBranchDelete({ flags }) {
  return flags.has("D") || (hasAny(flags, "d", "delete") && hasAny(flags, "f", "force"));
}

/** Whether a git push rewrites or deletes a remote branch, by a flag or by a refspec. */
function isForcedPush({ flags, words }) {
  if (hasAny(flags, "f", "d", "delete", "mirror")) return true;
  if ([...flags].some((flag) => flag.startsWith("force"))) return true;
  return words.some((word) => /^(?:\+|:.)/.test(word));
}

/** Reads a cluster of short options, such as `-fd`, into flags. Returns how many of the next words are its value. */
function readCluster(cluster, { valued = [], attached = [] }, flags) {
  for (const [index, letter] of [...cluster].entries()) {
    flags.add(letter);
    if (attached.includes(letter)) return 0;
    if (valued.includes(letter)) return index === cluster.length - 1 ? 1 : 0;
  }
  return 0;
}

/** A git subcommand's arguments as the flags it's given, without dashes, and its other words. */
function readArguments(args, rule) {
  const flags = new Set();
  const words = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") return { flags, words: [...words, ...args.slice(index + 1)] };
    if (arg.startsWith("--")) {
      const [name] = arg.slice(2).split("=");
      flags.add(name);
      if (rule.valued?.includes(name) && !arg.includes("=")) index++;
    } else if (/^-./.test(arg)) {
      index += readCluster(arg.slice(1), rule, flags);
    } else words.push(arg);
  }
  return { flags, words };
}

/** Where a git command's subcommand is, past git's own options. */
function subcommandIndex(words) {
  let index = 1;
  while (words[index]?.startsWith("-")) index += GIT_VALUED.has(words[index]) ? 2 : 1;
  return index;
}

/** The script a shell is given with -c, or undefined when it runs a file or its input. */
function shellScript(words) {
  for (let index = 1; words[index]?.startsWith("-"); index++) {
    if (/^-[a-zA-Z]*c/.test(words[index])) return words[index + 1];
    if (/^-[a-zA-Z]*[oO]$/.test(words[index])) index++;
  }
  return undefined;
}

/** What to do instead of a git command, or undefined when it may run. */
function insteadOfGit(words) {
  const at = subcommandIndex(words);
  const rule = Object.hasOwn(RULES, words[at] ?? "") ? RULES[words[at]] : undefined;
  return rule?.isBlocked(readArguments(words.slice(at + 1), rule)) ? rule.instead : undefined;
}

/** A command word's program, without its folder. */
function programOf(word) {
  return word.split("/").pop();
}

/** The blocked command that words run, themselves or through a wrapper, if any. */
function blockedBy(words) {
  if (!WRAPPERS.has(programOf(words[0]))) return blockedDirectly(words);
  // Which word starts the wrapped command depends on the wrapper's options, so try each one. A `;`
  // ends a command that find runs.
  for (const index of words.keys()) {
    const end = words.indexOf(";", index);
    const blocked = blockedDirectly(words.slice(index, end === -1 ? undefined : end));
    if (blocked) return blocked;
  }
  return undefined;
}

/** The blocked command that words run, their first word being git, a shell or eval, if any. */
function blockedDirectly(words) {
  const name = programOf(words[0] ?? "");
  if (SHELLS.has(name)) return findBlocked(shellScript(words) ?? "");
  if (name === "eval") return findBlocked(words.slice(1).join(" "));
  const instead = name === "git" ? insteadOfGit(words) : undefined;
  return instead && { command: words.join(" "), instead };
}

/** The first blocked command in a script, nested ones included, as `{ command, instead }`. */
function findBlocked(script) {
  let { found, errorAt } = search(script);
  let rest = script;
  // The parser reads bash, and drops part of a script in zsh's own syntax, such as
  // `for f (*.ts) git add -A`, so read on from its first error, past the character it stops at.
  while (!found && errorAt !== undefined) {
    rest = rest.slice(errorAt || 1);
    ({ found, errorAt } = search(rest));
  }
  return found;
}

/** The first blocked command the parser sees in a script, and where its first error is, if any. */
function search(script) {
  let found;
  let errorAt;
  const visit = (node) => {
    if (found) return;
    for (const { pos } of node.errors ?? []) errorAt = Math.min(errorAt ?? pos, pos);
    if (node.type === "Command") {
      found = blockedBy([node.name, ...node.args].map((word) => word?.value ?? word?.text ?? ""));
    }
    forEachChild(node, visit);
  };
  visit(parse(script));
  return { found, errorAt };
}

/** Blocks the command: Claude Code reads exit status 2 as a refusal, and shows the agent why. */
function block(command, instead) {
  process.stderr.write(`BLOCKED: '${command}'. ${instead}\n`);
  process.exit(2);
}

const input = JSON.parse(await text(process.stdin));
const source = input.tool_input?.command ?? "";
// Without its parser the guard can't tell a blocked command, and any other exit status would let
// each one run. The install itself has to pass.
const { forEachChild, parse } = await import("unbash").catch(() => {
  if (/\bgit\b/.test(source)) block(source, "The git guard's parser is missing: run vp install.");
  process.exit(0);
});
const blocked = findBlocked(source);
if (blocked) block(blocked.command, blocked.instead);
