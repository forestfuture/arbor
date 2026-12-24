// Runs commands one after another for a script that must clean up after them, even when it's stopped.
import { spawn } from "node:child_process";

interface StepOptions {
  /** Whether a signal stops it. One that cleans up isn't stoppable, so it finishes. */
  stoppable: boolean;
  /** Gives back what it prints to stdout, and shows only its errors. */
  capture?: boolean;
  /** Kills it after this long, for one that isn't stoppable but could wait forever. */
  timeLimitMs?: number;
  env?: NodeJS.ProcessEnv;
}

interface StepResult {
  succeeded: boolean;
  /** What it printed, when captured. */
  output: string;
}

export interface Steps {
  /** Runs a command to its end. A stoppable one doesn't start once the script has been stopped. */
  run: (command: string, args: string[], options: StepOptions) => Promise<StepResult>;
  /** Stops the command that's running, as a signal does. */
  stop: (signal: NodeJS.Signals) => void;
  isStopped: () => boolean;
}

/**
 * Takes over the script's signals: it outlives the command they stop. Call once. `onStop` runs when
 * it's first stopped.
 */
export function steps({ onStop }: { onStop?: () => void } = {}): Steps {
  let stopped = false;
  let stopCommand: ((signal: NodeJS.Signals) => void) | undefined;
  const stop = (signal: NodeJS.Signals) => {
    if (!stopped) onStop?.();
    stopped = true;
    stopCommand?.(signal);
  };
  for (const signal of ["SIGINT", "SIGHUP", "SIGQUIT", "SIGTERM"] as const) {
    process.on(signal, stop);
  }
  // Once its terminal has closed, printing fails, which would end the script before it cleans up.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});

  return {
    stop,
    isStopped: () => stopped,
    run(command, args, { stoppable, capture = false, timeLimitMs, env }) {
      if (stoppable && stopped) return Promise.resolve({ succeeded: false, output: "" });
      // In a process group of its own, so a signal is passed on to all of it: `vp run` doesn't pass
      // one to the script it runs. Without the terminal's input, which a process outside the
      // terminal's own group can't read.
      const child = spawn(command, args, {
        stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
        detached: true,
        env: env ?? process.env,
      });
      let output = "";
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
      const kill = (signal: NodeJS.Signals) => {
        try {
          process.kill(-child.pid!, signal);
        } catch {
          // It has just ended.
        }
      };
      if (stoppable) stopCommand = kill;
      const limit =
        timeLimitMs === undefined ? undefined : setTimeout(kill, timeLimitMs, "SIGKILL");
      return new Promise((resolve) => {
        const end = (succeeded: boolean) => {
          stopCommand = undefined;
          clearTimeout(limit);
          resolve({ succeeded, output });
        };
        child.once("error", (error) => {
          console.error(`Couldn't run ${command}: ${error.message}`);
          end(false);
        });
        child.once("close", (code) => end(code === 0));
      });
    },
  };
}
