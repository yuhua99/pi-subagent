/**
 * Holds the parent's run open while subagents work, so pi settles (and herdr or rex report it
 * done) only once their results are in.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isKeyRelease } from "@earendil-works/pi-tui";

const RELEASE_SIGNALS = ["SIGTERM", "SIGHUP"] as const;

export function holdSettleForSubagents(
  pi: Pick<ExtensionAPI, "on">,
  nextBatchResult: () => Promise<void> | undefined,
): void {
  pi.on("agent_before_settle", async (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    const result = nextBatchResult();
    if (!result) return;
    let stopWatchingKeys: (() => void) | undefined;
    let release = () => {};
    await new Promise<void>((resolve) => {
      release = resolve;
      // pi's abort and quit wait for this run to settle and give no signal here, so any key
      // (Escape, Ctrl+D, typing) or a terminating signal must let it settle.
      stopWatchingKeys = ctx.ui.onTerminalInput((data) => {
        if (!isKeyRelease(data)) resolve();
        return undefined;
      });
      for (const signal of RELEASE_SIGNALS) process.once(signal, release);
      void result.then(resolve, resolve);
    });
    stopWatchingKeys?.();
    for (const signal of RELEASE_SIGNALS) process.off(signal, release);
  });
}
