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
  function open(url: string, delay = 1000) {
    const ws = new WebSocket(url);
    sockets.set(url, ws);
    const label = new URL(url).hostname;
    const sub = crypto.randomUUID();
    let rejected = false;
    ws.onopen = () => {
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
      online();
    };
    ws.onclose = () => {
      setTimeout(
        () => open(url, Math.min(delay * 2, 30000)),
        delay + Math.random() * 500,
      );
    };
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 100000) return;
      try {
        const [type, id, event] = JSON.parse(data);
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
          seen.has(event.id) ||
          !Number.isSafeInteger(event.created_at) ||
          Math.abs(now() - event.created_at) > 90 ||
          event.pubkey === me ||
          (me !== host && event.pubkey !== host) ||
          event.tags[0]?.[0] !== "p" ||
          event.tags[0]?.[1] !== me ||
          !verifyEvent(event)
        )
          return;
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
  return {
    sockets,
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
