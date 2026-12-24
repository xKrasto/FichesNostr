import test from "node:test";
import assert from "node:assert/strict";
import { relayTable } from "./nostr.ts";

function network(t, urls, me = "me") {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"] });
  const listeners = {};
  const original = globalThis.WebSocket;
  globalThis.window = globalThis.document = {
    addEventListener(name, fn) { listeners[name] = fn; },
  };
  globalThis.WebSocket = class {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    open() { this.readyState = 1; this.onopen(); }
    send() {}
    close() { this.readyState = 3; this.onclose(); }
  };
  t.after(() => {
    globalThis.WebSocket = original;
    delete globalThis.window;
    delete globalThis.document;
  });
  const connected = t.mock.fn();
  const relay = relayTable(urls, new Uint8Array(32), me, "host", "room",
    () => {}, () => {}, connected);
  return { ...relay, listeners, connected, tick: ms => t.mock.timers.tick(ms) };
}

const a = "wss://a.test", b = "wss://b.test";

test("flapping secondary relay does not restart guest sync and move backoff", t => {
  const { sockets, tick, connected } = network(t, [a, b]);
  sockets.get(a).open();
  sockets.get(b).open();
  for (let i = 0; i < 3; i++) {
    sockets.get(b).close();
    tick(5000);
    sockets.get(b).open();
  }
  assert.equal(connected.mock.callCount(), 1);
  sockets.get(a).close();
  sockets.get(b).close();
  tick(5000);
  sockets.get(a).open();
  assert.equal(connected.mock.callCount(), 2);
});

test("host resyncs when a guest's only shared relay returns", t => {
  const { sockets, tick, connected } = network(t, [a, b], "host");
  sockets.get(a).open();
  sockets.get(b).open();
  connected.mock.resetCalls();
  sockets.get(b).close();
  tick(1000);
  sockets.get(b).open();
  assert.equal(connected.mock.callCount(), 1);
});

test("repeated manual and online retries cannot extend a silent probe", t => {
  const { sockets, tick, retry, listeners } = network(t, [a]);
  const first = sockets.get(a);
  first.open();
  retry();
  tick(10000);
  listeners.online();
  tick(5000);
  retry();
  tick(5000);
  assert.equal(first.readyState, 3);
  tick(1000);
  assert.ok(sockets.has(a));
  assert.notEqual(sockets.get(a), first);
});

test("only resuming from the background renews the probe deadline", t => {
  const { sockets, tick, retry, listeners } = network(t, [a]);
  const first = sockets.get(a);
  first.open();
  retry();
  document.hidden = true;
  tick(60000);
  document.hidden = false;
  listeners.visibilitychange();
  tick(15000);
  assert.equal(first.readyState, 1);
  tick(5000);
  assert.equal(first.readyState, 3);
});
