import assert from "node:assert/strict";
import { test } from "node:test";
import { holdSettleForSubagents } from "../execution/settle_hold.ts";
import { createSubagentExecution } from "../execution/execution.ts";

function setup(nextBatchResult, mode = "tui") {
  const handlers = {};
  let terminalInput;
  let unsubscribed = false;
  holdSettleForSubagents({ on: (event, handler) => (handlers[event] = handler) }, nextBatchResult);
  const ctx = {
    mode,
    ui: {
      onTerminalInput(handler) {
        terminalInput = handler;
        return () => (unsubscribed = true);
      },
    },
  };
  return {
    settle: () => handlers.agent_before_settle({}, ctx),
    key: (data) => terminalInput(data),
    unsubscribed: () => unsubscribed,
  };
}

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

const isPending = async (promise) =>
  await Promise.race([
    promise.then(() => false),
    new Promise((r) => setTimeout(() => r(true), 20)),
  ]);

test("settles immediately when no subagent batch runs", async () => {
  const hold = setup(() => undefined);
  assert.equal(await isPending(hold.settle()), false);
});

test("holds settle until the next batch result arrives", async () => {
  const result = deferred();
  const hold = setup(() => result.promise);
  const settling = hold.settle();
  assert.equal(await isPending(settling), true);
  result.resolve();
  await settling;
  assert.equal(hold.unsubscribed(), true);
});

test("a key press releases the hold, a key release does not", async () => {
  const hold = setup(() => new Promise(() => {}));
  const settling = hold.settle();
  hold.key("\x1b[27;1:3u");
  assert.equal(await isPending(settling), true);
  hold.key("\x1b[27u");
  await settling;
  assert.equal(hold.unsubscribed(), true);
});

test("SIGTERM releases the hold and its listener is removed", async () => {
  const before = process.listenerCount("SIGTERM");
  const hold = setup(() => new Promise(() => {}));
  const settling = hold.settle();
  assert.equal(process.listenerCount("SIGTERM"), before + 1);
  process.emit("SIGTERM");
  await settling;
  assert.equal(process.listenerCount("SIGTERM"), before);
});

test("does not hold outside the TUI", async () => {
  const hold = setup(() => new Promise(() => {}), "rpc");
  assert.equal(await isPending(hold.settle()), false);
});

test("nextBatchResult is undefined while no batch runs", () => {
  assert.equal(createSubagentExecution({}).nextBatchResult(), undefined);
});
