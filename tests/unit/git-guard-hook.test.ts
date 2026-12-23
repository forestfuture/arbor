import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { scratchDirs } from "../support/scratch.ts";

// The PreToolUse hook that stops an agent staging everything or throwing work away (#302 retro), and says what to do instead (#620).
const hook = new URL("../../scripts/git-guard.mjs", import.meta.url).pathname;

const scratch = scratchDirs();

/** The hook's answer to a Bash command: status 2 blocks it, 0 lets it run; stderr says why. */
function run(command: string, script = hook) {
  const input = JSON.stringify({ tool_input: { command } });
  return spawnSync(process.execPath, [script], { input, encoding: "utf8" });
}

/** The hook's exit status for a Bash command. */
function statusFor(command: string): number | null {
  return run(command).status;
}

describe("the git guard hook", () => {
  test.each([
    "git add -A",
    "git add .",
    "git add -- .",
    "git add -u",
    "git add -u -- .",
    "git add -u :/",
    "git add --update 2>&1 | tail -1",
    "git add -u > /dev/null",
    "git add -u 2> /dev/null",
    "git add -u </dev/null",
    "git add -uv",
    "git add -vu",
    "git add -u ./",
    "git add -u '.'",
    'git add -u "."',
    "git add -v --all",
    "git add -u -- :/",
    "git push --force-with-lease origin 24-joins:24-joins",
    "git push --force-with-lease=24-joins:origin/24-joins origin 24-joins:24-joins 2>&1 | tail -1",
    "git -C .claude/worktrees/24-joins push --force-with-lease origin 24-joins:24-joins",
    "cd x && git add --all",
    "echo $(git add -A)",
    "git commit -am x",
    "git commit -q -a -m x",
    "git reset --hard HEAD",
    "git clean -fd",
    "git branch -D old",
    "git checkout .",
    "git restore .",
    "git push --force-with-lease",
    "git push -f origin 24-joins:24-joins",
    "git push --force origin 24-joins:24-joins",
    "git push --force-with-lease origin main:main",
    "git push --force-with-lease origin 24-joins:main",
    "git push --force-with-lease origin 24-joins:25-other",
    "git push --force-with-lease origin 24-joins:24-joins && git push -f origin main",
    "git -C ../other push --force origin main:main",
    "git  push -f origin main",
    "git push '-f' origin main",
    "git push -fu origin main",
    "git -c x=y push -f origin main",
    "git push origin +HEAD:main",
    "git push origin :main",
    "git push --mirror origin",
    "git push --delete origin main",
    "git branch --delete --force x",
    "git branch -fD x",
    "git branch -df x",
    "git reset  --hard",
    "git reset\t--hard",
    "git push --force-with-lease origin 24-joins:24-joins 2>x&git\treset\t--hard",
    "git -C `x` push --force-with-lease origin 24-joins:24-joins",
    "git push --force-with-lease origin 24-joins:24-joins >x\\\n main",
    "git commit -q -F - <<'EOF'\nx\nEOF\ngit add -A",
    "git --no-pager push -f origin main",
    "git -P push -f",
    "git --work-tree=. clean -fd",
    "git --git-dir .git reset --hard",
    'git -c "a.b=c d" push -f',
    "git clean --force -d",
    "git branch -d x -f",
    "git branch --delete x --force",
    "git push origin \\+main",
    "git push \\-f",
    'git push -""f',
    "cat <<-EOF\n\tx\n\tEOF\ngit reset --hard",
    'echo "<<EOF"\ngit reset --hard',
    "cat <<<EOF\ngit reset --hard",
    "cat <<EOF1\nx\nEOF1\ngit reset --hard",
    "cat <<EOF\n$(git reset --hard)\nEOF",
    "bash -c 'git reset --hard'",
    "bash -lc 'cd x && git add -A'",
    "sh -e -c 'git clean -fd'",
    "eval 'git reset --hard'",
    "eval git reset --hard",
    "echo x | xargs git reset --hard",
    "echo x | xargs -n 1 git branch -D",
    "env GIT_PAGER=cat git push -f",
    "command git reset --hard",
    "time git reset --hard",
    "timeout 5 bash -c 'git reset --hard'",
    "find . -name x -exec git add -A ';'",
    "GIT_PAGER=cat git push -f",
    "if true; then git reset --hard; fi",
    "(cd x; git reset --hard)",
    "git checkout -f",
    "git checkout --force main",
    "git checkout HEAD -- .",
    "git checkout HEAD .",
    "git checkout -- '*'",
    "git restore -SW .",
    "git restore --source HEAD~1 .",
    "git restore --staged --worktree .",
    "git restore src/a.ts .",
    "git switch -f main",
    "git switch --force main",
    "git switch --discard-changes main",
    "git stash clear",
    "git stash drop",
    "git stash drop stash@{1}",
    "git worktree remove --force x",
    "git worktree remove x -f",
    "git update-ref -d refs/heads/x",
    "git add *",
    "git add ./*",
    "for f (*.ts) git add -A",
    "ls *.(ts|js)\ngit add -A",
    "ls (a|b).ts; git reset --hard",
    "diff =(ls) =(ls -a); git add .",
    'echo "$(ls (a|b).ts; git add -A)"',
    "noglob git add -A",
    "repeat 3 git add -A",
    "env -C /x/git git push -f",
    "env GIT_EDITOR=/bin/sh git push -f",
    "find /x/git -exec git add -A ';'",
    "find . -exec git status ';' -exec git add -A ';'",
    "vp exec git reset --hard",
    "pnpm exec git reset --hard",
    "npx git reset --hard",
    "caffeinate -i git reset --hard",
    "builtin command git reset --hard",
    "fish -c 'git reset --hard'",
    "ksh -c 'git reset --hard'",
    "() { git add -A }",
    "echo x &| git add -A",
    "foreach f (a b)\ngit add -A\nend",
  ])("blocks %j", (command) => {
    expect(statusFor(command)).toBe(2);
  });

  test.each([
    "git add scripts/a.mjs .claude/hooks/x.sh",
    "git commit -q -F -",
    "git commit --amend",
    "git commit -m 'add -a flag'",
    "git add -u packages/arbor/src tests/unit/x.test.ts",
    "git add -u -- src/a.ts 2>&1 | tail -1",
    "git add -v src/a.ts",
    "git add -- -odd-name.ts",
    "grep -n 'git add' docs/x.md",
    'git commit -m "Block git add -A"',
    'gh pr comment 1 --body "never run git add -u"',
    "grep 'git add -A' x",
    "git push -u origin 302-retro:302-retro",
    "node scripts/push-branch.mjs",
    "git checkout -b 302-retro",
    "git branch -d old",
    "git restore --staged f.ts",
    'gh pr create --body "never git push -f origin main"',
    'git commit -m "ban git add . here"',
    'git commit -m "say why\ngit reset --hard\nis blocked"',
    "git log --grep='git clean -f'",
    "rg 'git push --force' docs",
    "echo git add -A",
    "git commit -m -a",
    "bash -c 'git status'",
    "bash scripts/x.sh -c 'git add -A'",
    "command -v git",
    "ls | xargs git add",
    "git restore src/a.ts",
    "git checkout HEAD -- src/a.ts",
    "git restore --staged .",
    "git restore -S .",
    "git switch main",
    "git switch -c 24-joins",
    "git stash push -m drop",
    "git stash list",
    "git worktree remove x",
    "git worktree add -f x",
    "git update-ref refs/heads/x HEAD",
    "git add src/*.ts",
    "ls *.(ts|js) && git status",
    "for f (*.ts) git add $f",
    "find . -exec git add {} ';' -exec echo -A ';'",
    "vp run build",
    "git stash -m drop",
    "git stash --message clear",
    "git add -u --pathspec-from-file list.txt",
    "git add -u --pathspec-from-file=list.txt",
    "git branch --sort -refname -d x",
    'ls *.(ts|js); git commit -m "ban git add . here"',
    'rg "git push -f" **/*.(md|ts)',
    "git commit -F - <<'EOF'\ngit push -f is refused\nEOF\nls *.(ts|js)",
  ])("lets %j run", (command) => {
    expect(statusFor(command)).toBe(0);
  });

  test("reads past a heredoc's body, which may name a blocked command", () => {
    const commit =
      "git add a.ts && git commit -q -F - <<'EOF'\nmentions git add -A\nEOF\ngit log -1";

    expect(statusFor(commit)).toBe(0);
    expect(statusFor("cat <<EOF > notes\ngit reset --hard\nEOF")).toBe(0);
  });

  test("answers a long command in zsh's syntax in seconds", () => {
    const long = `ls *.(ts|js)\n${"git status\n".repeat(9000)}`;

    expect(statusFor(long)).toBe(0);
  }, 5000);

  test.each([
    ["git add -A", "Stage files by path"],
    ["git reset --hard", "Leave discarding work to the human"],
    ["git push --force-with-lease origin 24-joins:24-joins", "node scripts/push-branch.mjs"],
    ["git branch -D 24-joins", "node scripts/remove-merged-branch.mjs"],
  ])("answers %j with what to do instead", (command, instead) => {
    expect(run(command).stderr).toContain(instead);
  });
});

describe("the git guard hook before vp install", () => {
  /** The hook's answer where its parser isn't installed. */
  function runUninstalled(command: string) {
    const copy = join(scratch("git-guard-", true), "git-guard.mjs");
    copyFileSync(hook, copy);
    return run(command, copy);
  }

  test("blocks a command that mentions git, and says to install", () => {
    const { status, stderr } = runUninstalled("cd x && git status");

    expect(status).toBe(2);
    expect(stderr).toContain("vp install");
  });

  test("lets the install run", () => {
    expect(runUninstalled("vp install").status).toBe(0);
  });
});
