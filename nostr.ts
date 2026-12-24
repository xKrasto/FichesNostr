import { finalizeEvent, verifyEvent } from "nostr-tools/pure";
import { v2 } from "nostr-tools/nip44";

// Ephemeral events. Only the recipient and sender can read the envelope.
const kind = 21111;
const now = () => Math.floor(Date.now() / 1000);
export function relayTable(
  urls: string[],
  key: Uint8Array,
  me: string,
  host: string,
  room: string,
  receive: (raw: string, id: string) => void,
  log: (message: string) => void,
  online: () => void,
) {
  const sockets = new Map<string, WebSocket>();
  const seen = new Set<string>();
  const conversation = (id: string) => v2.utils.getConversationKey(key, id);
  const reconnect = new Map<string, () => void>();
  type Check = "periodic" | "retry" | "resume";
  const probes = new Map<string, (reason: Check) => void>();
  function open(url: string, delay = 1000) {
    const ws = new WebSocket(url);
    sockets.set(url, ws);
    const label = new URL(url).hostname;
    const sub = crypto.randomUUID();
    let rejected = false;
    let evidence = Date.now();
    let opened = 0;
    let probe = "";
    let sent = 0;
    function replace() {
      if (sockets.get(url) !== ws) return;
      sockets.delete(url);
      probes.delete(url);
      ws.close();
      const timer = setTimeout(restart, delay * (0.75 + Math.random() * 0.25));
      function restart() {
        clearTimeout(timer);
        reconnect.delete(url);
        open(url, Math.min(delay * 2, 30000));
      }
      reconnect.set(url, restart);
    }
    function alive() {
      evidence = Date.now();
      if (evidence - opened >= 15000) delay = 1000;
      if (probe) ws.send(JSON.stringify(["CLOSE", probe]));
      probe = "";
    }
    probes.set(url, (reason) => {
      const time = Date.now();
      if (ws.readyState === WebSocket.CONNECTING) {
        if (reason === "resume") evidence = time;
        if (time - evidence >= 30000) replace();
        return;
      }
      if (ws.readyState !== WebSocket.OPEN) return replace();
      if (probe && reason !== "resume") {
        if (time - sent >= 20000) {
          log(label + " - probe timed out");
          replace();
        }
        return;
      }
      if (reason === "periodic" && time - evidence < 30000) return;
      if (probe) ws.send(JSON.stringify(["CLOSE", probe]));
      probe = crypto.randomUUID();
      sent = time;
      // A zero-history subscription asks for EOSE without publishing anything.
      ws.send(JSON.stringify(["REQ", probe, { kinds: [kind], "#p": [me], limit: 0 }]));
    });
    ws.onopen = () => {
      if (sockets.get(url) !== ws) return;
      opened = evidence = Date.now();
      ws.send(
        JSON.stringify([
          "REQ",
          sub,
          {
            kinds: [kind],
            "#p": [me],
            ...(me === host ? {} : { authors: [host] }),
            since: now() - 60,
          },
        ]),
      );
      // A returning relay may be the only route from the host to a guest.
      if (me === host || ![...sockets.values()].some(other =>
        other !== ws && other.readyState === WebSocket.OPEN))
        online();
    };
    ws.onclose = replace;
    ws.onmessage = ({ data }) => {
      if (sockets.get(url) !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (typeof data !== "string" || data.length > 100000) return;
      try {
        const [type, id, event] = JSON.parse(data);
        if ((type === "EOSE" && (id === sub || (probe && id === probe))) ||
            (type === "OK" && typeof event === "boolean") ||
            (type === "CLOSED" && probe && id === probe)) alive();
        if (type === "OK" && event === false && !rejected) {
          rejected = true;
          log(label + " · publish refused");
        }
        if (type === "CLOSED" && id === sub) {
          log(label + " · subscription closed");
          ws.close();
          return;
        }
        if (
          type !== "EVENT" ||
          id !== sub ||
          event.kind !== kind ||
          !Number.isSafeInteger(event.created_at) ||
          Math.abs(now() - event.created_at) > 90 ||
          event.pubkey === me ||
          (me !== host && event.pubkey !== host) ||
          event.tags[0]?.[0] !== "p" ||
          event.tags[0]?.[1] !== me ||
          !verifyEvent(event)
        )
          return;
        alive();
        if (seen.has(event.id)) return;
        if (seen.size >= 2048) seen.delete(seen.values().next().value!);
        seen.add(event.id);
        const envelope = JSON.parse(
          v2.decrypt(event.content, conversation(event.pubkey)),
        );
        if (envelope.room === room && typeof envelope.raw === "string")
          receive(envelope.raw, event.pubkey);
      } catch {
        /* Ignore malformed or unauthenticated relay traffic. */
      }
    };
  }
  urls.forEach((url) => open(url));
  function check(reason: Check = "periodic") {
    if (!document.hidden)
      for (const probe of probes.values()) probe(reason);
  }
  function retry() {
    for (const restart of [...reconnect.values()]) restart();
    check("retry");
  }
  setInterval(check, 5000);
  document.addEventListener("visibilitychange", () => check("resume"));
  window.addEventListener("online", retry);
  return {
    sockets,
    retry,
    send(id: string, raw: string) {
      const content = v2.encrypt(
        JSON.stringify({ room, raw }),
        conversation(id),
      );
      const event = finalizeEvent(
        { kind, created_at: now(), tags: [["p", id]], content },
        key,
      );
      const frame = JSON.stringify(["EVENT", event]);
      for (const ws of sockets.values())
        if (ws.readyState === WebSocket.OPEN) ws.send(frame);
    },
  };
}
