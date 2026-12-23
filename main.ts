import { relayTable } from "./nostr";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import {
  joinRoom,
  getRelaySockets,
  createUserIdentity,
  exportUserIdentity,
  importUserIdentity,
} from "trystero";
import { get, set, update } from "idb-keyval";
import QRCode from "qrcode";
import {
  create,
  approve,
  start,
  move,
  type Ledger,
  type Table,
  type Move,
} from "./ledger";

const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const say = (message: string) => (el("status").textContent = message);
const uuid = () => crypto.randomUUID();
const parse = (hash: string) => {
  if (
    !/^#[a-f0-9-]{36}\.[a-f0-9-]{36}\.(?:[A-Za-z0-9]{22}|[a-f0-9]{64})$/.test(
      hash,
    )
  )
    throw Error("Invalid invitation.");
  return hash.slice(1).split(".");
};
el("open").onclick = () => {
  try {
    const url = new URL(input("link").value);
    parse(url.hash);
    history.replaceState(null, "", url.hash);
    showJoin();
  } catch {
    say("Paste a complete PeerFiches invite.");
  }
};
window.onhashchange = () => location.reload();
el("retry").onclick = () => location.reload();
if (location.hash) showJoin();
function showJoin() {
  say("");
  el("modeLabel").hidden = el("stackLabel").hidden = el("paste").hidden = true;
  el("intro").textContent = "Your friend will approve your seat.";
  el("enter").textContent = "Join table";
}
el("enter").onclick = () =>
  connect().catch((e) => {
    say(e.message);
    input("enter").disabled = false;
  });
if (location.hash && sessionStorage.getItem("table") === location.hash) {
  input("name").value = sessionStorage.getItem("name") || "";
  el("enter").click();
}

type Packet =
  | { type: "hello"; secret: string; name: string; revision?: number }
  | { type: "current"; revision: number }
  | { type: "state"; table: Table; ack?: string; error?: string }
  | { type: "move"; move: Move }
  | { type: "waiting" | "locked" }
  | { type: "ping" | "pong"; run: string; n: number };

async function connect() {
  const name = input("name").value.trim();
  if (!name) throw Error("Enter your name.");
  input("enter").disabled = true;
  const fresh = !location.hash;
  const [room, secret, invited] = fresh
    ? [uuid(), uuid(), ""]
    : parse(location.hash);
  const nostr = fresh ? input("mode").value === "nostr" : invited.length === 64;
  const key = (nostr ? "nostr:" : "key:") + room;
  const saved = await get<string>(key);
  if (!saved && localStorage.getItem("host:" + room) === invited)
    throw Error("Host identity lost. This table has ended.");
  const signingKey = nostr
    ? saved
      ? Uint8Array.from(JSON.parse(saved))
      : generateSecretKey()
    : undefined;
  const identity = nostr
    ? undefined
    : saved
      ? await importUserIdentity(saved)
      : await createUserIdentity();
  const me = signingKey ? getPublicKey(signingKey) : identity!.userId;
  const host = invited || me;
  const hosting = host === me;
  const db = "ledger:" + room;
  let table: Table | undefined;
  if (fresh) {
    const ledger = create(room, host, name, input("stack").valueAsNumber);
    await set(db, ledger);
    localStorage.setItem("host:" + room, host);
    history.replaceState(null, "", "#" + [room, secret, host].join("."));
  }
  if (!saved)
    await set(
      key,
      signingKey
        ? JSON.stringify([...signingKey])
        : exportUserIdentity(identity!),
    );
  if (hosting) {
    table = (await get<Ledger>(db))?.table;
    if (!table || table.host !== host)
      throw Error("Host data lost. This table has ended.");
    await QRCode.toCanvas(document.querySelector("canvas"), location.href, {
      width: 250,
    });
    el("copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        el("copy").textContent = "Link copied";
      } catch {
        input("fallback").value = location.href;
        el("fallback").hidden = false;
        input("fallback").select();
      }
    };
  }
  sessionStorage.setItem("table", location.hash);
  sessionStorage.setItem("name", name);
  const lines: string[] = [];
  log(hosting ? "Host started" : "Guest looking for host");
  let attempt = 0;
  let remoteSeen = false;
  function rtcPeer() {
    return class DiagnosticPeer extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        const tag = "RTC " + ++attempt + " · ";
        const types = new Set<string>();
        let remote = false;
        this.addEventListener("signalingstatechange", () => {
          if (!remote && this.remoteDescription) {
            remote = true;
            remoteSeen = true;
            log(tag + "Received remote " + this.remoteDescription.type);
            const candidates = Array.from(
              this.remoteDescription.sdp.matchAll(
                /^a=candidate:.*? typ (host|srflx|prflx|relay)\b/gm,
              ),
              (match) => match[1],
            );
            log(
              tag +
                "Bundled remote candidates · " +
                (candidates.join(", ") || "none"),
            );
          }
        });
        this.addEventListener("icecandidate", ({ candidate }) => {
          const type = candidate?.type;
          if (type && !types.has(type)) {
            types.add(type);
            log(tag + "Local candidate " + type);
          }
        });
        this.addEventListener("icecandidateerror", (e) =>
          log(tag + "STUN error " + e.errorCode),
        );
        this.addEventListener("iceconnectionstatechange", () =>
          log(tag + "ICE " + this.iceConnectionState),
        );
        this.addEventListener("connectionstatechange", () =>
          log(tag + "Transport " + this.connectionState),
        );
      }
    };
  }
  const urls = [
    "wss://relay.damus.io",
    "wss://nos.lol",
    "wss://relay.primal.net",
  ];
  const net = nostr
    ? undefined
    : joinRoom(
        {
          appId: "peerfiches-v1",
          identity,
          rtcPolyfill: rtcPeer(),
          // Include candidates in SDP so separate relay events cannot be lost.
          trickleIce: false,
          password: secret,
          relayConfig: {
            urls,
            redundancy: 3,
          },
          rtcConfig: {
            iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
          },
          turnConfig: [],
        },
        room,
      );
  const wire = net?.makeAction<string>("table");
  log(nostr ? "Nostr · encrypted messages" : "WebRTC · direct channel");
  const relay = signingKey
    ? relayTable(urls, signingKey, me, host, room, receive, log, () => {
        checkRelays();
        if (
          !hosting &&
          !document.hidden &&
          (!ready || !peers.has(host)) &&
          Date.now() - lastHello > 1000
        )
          hello();
      })
    : undefined;
  function log(message: string) {
    lines.push(new Date().toISOString().slice(11, 19) + " UTC · " + message);
    if (lines.length > 60) lines.shift();
    const box = el("events");
    box.textContent = lines.join("\n");
    box.scrollTop = box.scrollHeight;
  }
  el("copyLog").onclick = async () => {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      el("copyLog").textContent = "Copied";
      setTimeout(() => (el("copyLog").textContent = "Copy log"), 2000);
    } catch {
      el("copyLog").textContent = "Select the log to copy manually";
    }
  };
  let relayCount = 0,
    previous = "",
    timedOut = false;
  const observed = new WeakSet<WebSocket>();
  function checkRelays() {
    const sockets = relay
      ? [...relay.sockets.values()]
      : Object.values(getRelaySockets());
    if (!relay)
      for (const socket of sockets) {
        if (observed.has(socket)) continue;
        observed.add(socket);
        const seen = new Set<string>();
        socket.addEventListener("message", ({ data }) => {
          try {
            const [kind, , accepted] = JSON.parse(data);
            const label =
              kind === "OK"
                ? accepted === true
                  ? "publish accepted"
                  : "publish refused"
                : kind === "EVENT"
                  ? "event received"
                  : kind === "EOSE"
                    ? "subscription ready"
                    : kind === "CLOSED"
                      ? "subscription closed"
                      : kind === "AUTH"
                        ? "authentication requested"
                        : "";
            if (label && !seen.has(label)) {
              seen.add(label);
              log(new URL(socket.url).hostname + " · " + label);
            }
          } catch {
            /* Ignore unrecognized relay frames. */
          }
        });
      }
    relayCount = sockets.filter((s) => s.readyState === WebSocket.OPEN).length;
    const summary =
      sockets
        .map(
          (s) =>
            new URL(s.url).hostname +
            " " +
            ["connecting", "open", "closing", "closed"][s.readyState],
        )
        .sort()
        .join(", ") || "No relay sockets";
    if (previous !== summary) log(summary);
    previous = summary;
    el("health").textContent =
      relayCount +
      " relays open · " +
      (nostr ? "Nostr" : peers.size + " direct");
    if (nostr && !hosting && !relayCount && ready) {
      ready = false;
      say("Relays disconnected. Reconnecting?");
      render();
    }
  }
  net?.onError(({ code }) => {
    log("Trystero · " + code);
    if (code === "peer-connect-failed" || code === "handshake-failed") {
      say("Direct connection failed. Check both networks and retry.");
      el("retry").hidden = false;
    }
  });
  const peers = new Map<string, string>();

  const requests = new Map<string, string>();
  const admitted = new Set<string>();
  // Persisted seats are bound to verified room keys, even after a host reload.
  if (nostr && hosting && table)
    for (const seat of table.seats) if (seat.id !== me) admitted.add(seat.id);
  const send = (user: string, msg: Packet) => {
    if (relay) {
      try {
        relay.send(user, JSON.stringify(msg));
      } catch {
        say("Message failed. Retry connection.");
      }
      return;
    }
    const target = peers.get(user);
    if (target)
      void wire!
        .send(JSON.stringify(msg), { target })
        .catch(() => say("Delivery failed. Retry connection."));
  };
  let lastHello = 0,
    locked = false,
    awaitingApproval = false;
  const hello = () => {
    if (locked) return;
    lastHello = Date.now();
    // Older hosts ignore revision and return a full snapshot.
    send(host, {
      type: "hello",
      name,
      secret,
      revision: nostr && ready ? table?.revision : undefined,
    });
  };
  let last = Date.now(),
    ready = hosting;
  checkRelays();
  setInterval(checkRelays, 1500);
  const pendingKey = "move:" + room;
  let pending: Move | undefined = JSON.parse(
    sessionStorage.getItem(pendingKey) || "null",
  );
  el("setup").hidden = true;
  el("session").hidden = false;
  el("context").textContent =
    (hosting ? "Host" : "Guest") + " · " + (nostr ? "Nostr" : "WebRTC");
  const amount = input("amount");
  const chips = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-chip]"),
  );
  const balance = () => table?.seats.find((s) => s.id === me)?.balance ?? 0;
  function updateSelection() {
    const n = amount.valueAsNumber;
    const valid = Number.isSafeInteger(n) && n > 0 && n <= balance();
    input("put").disabled = !valid;
    input("all").disabled = !balance();
    input("clear").disabled = !amount.value;
    amount.max = String(balance());
    amount.setAttribute("aria-invalid", String(!!amount.value && !valid));
    for (const chip of chips)
      chip.disabled = (n || 0) + Number(chip.dataset.chip) > balance();
  }
  function selectAmount(n: number) {
    amount.value = n ? String(n) : "";
    updateSelection();
  }
  amount.oninput = updateSelection;
  el("clear").onclick = () => selectAmount(0);
  el("all").onclick = () => selectAmount(balance());
  for (const chip of chips)
    chip.onclick = () =>
      selectAmount((amount.valueAsNumber || 0) + Number(chip.dataset.chip));
  say(hosting ? "Waiting for a friend" : "Finding host via Nostr…");
  function render() {
    el("requests").replaceChildren();
    const t = table;
    if (!t) return;
    el("board").hidden = false;
    el("invite").hidden = !hosting || t.started;
    if (hosting && !t.started)
      for (const [id, n] of requests) {
        const button = document.createElement("button");
        button.textContent = "Approve " + n + " · " + id.slice(-5);
        button.onclick = () => commit((l) => approve(l.table, id, n), id);
        el("requests").append(button);
      }
    el("heading").textContent = t.started
      ? "Players · " + t.seats.length
      : "Lobby · " + t.stack + " each";
    el("pot").textContent = String(t.pot);
    el("balance").textContent = String(balance());
    updateSelection();
    el("potBox").hidden = !t.started;
    const winner = el("winner") as HTMLSelectElement;
    const selected = winner.value;
    winner.replaceChildren();
    el("seats").replaceChildren();
    t.seats.forEach((s, i) => {
      const row = document.createElement("div");
      row.className = "row";
      const label = s.name + " #" + (i + 1);
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = String(i + 1).padStart(2, "0");
      const player = document.createElement("span");
      player.textContent = s.name;
      row.append(avatar, player);
      if (s.id === me || s.id === host) {
        const role = document.createElement("small");
        role.textContent = [
          s.id === me ? "You" : "",
          s.id === host ? "Host" : "",
        ]
          .filter(Boolean)
          .join(" · ");
        row.append(role);
      }
      const b = document.createElement("b");
      b.textContent = String(s.balance);
      row.append(b);
      el("seats").append(row);
      winner.add(new Option(label, s.id));
    });
    if (selected) winner.value = selected;
    el("start").hidden = !hosting || t.started;
    input("start").disabled = t.seats.length < 2;
    el("play").hidden = !t.started;
    (el("play") as HTMLFieldSetElement).disabled = !ready || !!pending;
    el("resend").hidden = !ready || !pending;
    el("awardBox").hidden = !hosting;
    input("award").disabled = !t.pot;
    el("logTitle").hidden = !t.history.length;
    el("history").replaceChildren(
      ...t.history.map((entry) => {
        const line = document.createElement("div");
        line.textContent = entry;
        return line;
      }),
    );
  }
  // IndexedDB serializes read-modify-write transactions, including across tabs.
  async function commit(
    change: (l: Ledger) => unknown,
    actor = me,
    ack?: string,
  ) {
    let next: Table | undefined,
      error = "";
    try {
      await update<Ledger>(db, (l) => {
        if (!l) throw Error("Missing ledger");
        try {
          change(l);
        } catch (e) {
          error = (e as Error).message;
        }
        next = l.table;
        return l;
      });
    } catch {
      say("Cannot save table. Check browser storage.");
      return;
    }
    if (!next) return;
    const changed = table?.revision !== next.revision;
    table = next;
    if (!error && requests.has(actor)) {
      requests.delete(actor);
      admitted.add(actor);
    }
    if (next.started) {
      for (const id of requests.keys()) send(id, { type: "locked" });
      requests.clear();
    }
    // Duplicate and rejected moves only need a response to the sender.
    for (const id of admitted) {
      if (!changed && id !== actor) continue;
      send(id, {
        type: "state",
        table,
        ...(id === actor ? { ack, error } : {}),
      });
    }
    say(
      error ||
        table.history[0] ||
        (table.started ? "Table started" : "Seat approved"),
    );
    render();
  }
  el("start").onclick = () => commit((l) => start(l.table));
  function submit(fields: Pick<Move, "kind" | "amount" | "recipient">) {
    if (!ready || !table || pending) return;
    const m = { room, id: uuid(), revision: table.revision, ...fields };
    if (hosting) {
      if (m.kind === "put") selectAmount(0);
      return commit((l) => move(l, me, m));
    }
    retries = 0;
    lastMoveSent = Date.now();
    pending = m;
    sessionStorage.setItem(pendingKey, JSON.stringify(m));
    send(host, { type: "move", move: m });
    say("Waiting for confirmation…");
    render();
  }
  el("put").onclick = () =>
    submit({ kind: "put", amount: input("amount").valueAsNumber });
  el("award").onclick = () =>
    submit({ kind: "award", recipient: input("winner").value });
  el("resend").onclick = () => {
    if (pending) send(host, { type: "move", move: pending });
  };

  let run = "",
    began = 0,
    duplicates = 0,
    first = 0,
    partner = "";
  const replies = new Set<number>();
  el("ping").onclick = () => {
    partner = hosting ? [...peers.keys()][0] : host;
    if (!peers.has(partner)) {
      el("results").textContent = "Connect a friend first.";
      return;
    }
    run = uuid();
    replies.clear();
    duplicates = 0;
    began = performance.now();
    el("results").textContent = "Waiting for replies…";
    const current = run;
    for (let n = 1; n <= 20; n++)
      setTimeout(
        () => {
          if (run === current) send(partner, { type: "ping", run, n });
        },
        nostr ? (n - 1) * 300 : 0,
      );
    setTimeout(
      () => {
        if (run === current && replies.size < 20)
          el("results").textContent += " Timed out.";
      },
      nostr ? 16000 : 10000,
    );
  };
  net?.onPeerJoin(({ userId: id, peerId }) => {
    if (!hosting && id !== host) return;
    peers.set(id, peerId);
    log("WebRTC channel open");
    checkRelays();
    timedOut = false;
    last = Date.now();
    el("retry").hidden = true;
    say("Direct channel open");
    if (!hosting) hello();
  });
  net?.onPeerLeave(({ userId: id, peerId }) => {
    if (peers.get(id) !== peerId) return;
    peers.delete(id);
    if (!peers.size) remoteSeen = false;
    log("WebRTC channel closed");
    checkRelays();
    requests.delete(id);
    admitted.delete(id);
    if (!hosting) ready = false;
    say("Disconnected · reconnecting…");
    el("retry").hidden = false;
    render();
  });
  wire?.onMessage((raw, { userId: id, peerId }) => {
    if (peers.get(id) === peerId) receive(raw, id);
  });
  function receive(raw: string, id: string) {
    let p: Packet;
    try {
      p = JSON.parse(raw);
    } catch {
      return;
    }
    if (!p) return;
    if (nostr) {
      if (
        hosting &&
        !peers.has(id) &&
        !admitted.has(id) &&
        (p.type !== "hello" || p.secret !== secret)
      )
        return;
      if (!hosting && id !== host) return;
      if (!peers.has(id)) log("Encrypted peer message received");
      peers.set(id, id);
    }
    if (p.type === "ping")
      return send(id, { type: "pong", run: p.run, n: p.n });
    if (p.type === "pong" && p.run === run && partner === id) {
      if (!replies.size) first = Math.round(performance.now() - began);
      if (replies.has(p.n)) duplicates++;
      replies.add(p.n);
      el("results").textContent =
        replies.size +
        "/20 · " +
        duplicates +
        " duplicates · first " +
        first +
        " ms";
      return;
    }
    if (hosting) {
      if (document.hidden) return;
      if (
        p.type === "hello" &&
        p.secret === secret &&
        typeof p.name === "string" &&
        p.name.trim()
      ) {
        if (table!.seats.some((s) => s.id === id)) {
          admitted.add(id);
          if (nostr && p.revision === table!.revision)
            send(id, { type: "current", revision: table!.revision });
          else send(id, { type: "state", table: table! });
        } else if (table!.started) send(id, { type: "locked" });
        else {
          if (!requests.has(id)) log("Join request received");
          requests.set(id, p.name.trim().slice(0, 24));
          send(id, { type: "waiting" });
          render();
        }
      } else if (
        p.type === "move" &&
        admitted.has(id) &&
        p.move &&
        typeof p.move.id === "string"
      ) {
        const m = p.move;
        void commit((l) => move(l, id, m), id, m.id);
      }
    } else if (id === host) {
      if (p.type === "current" && (!ready || table?.revision !== p.revision))
        return;
      if (timedOut) log("Host responding again");
      timedOut = false;
      last = Date.now();
      el("retry").hidden = true;
      if (!table && (p.type === "waiting" || p.type === "locked")) {
        locked = p.type === "locked";
        awaitingApproval = !locked;
        if (
          !el("status").textContent?.startsWith("Waiting for host approval") &&
          p.type === "waiting"
        )
          log("Host received request · awaiting approval");
        say(
          p.type === "waiting"
            ? "Waiting for host approval"
            : "Seats locked. No late joins.",
        );
      }
      if (
        !document.hidden &&
        p.type === "state" &&
        p.table.room === room &&
        p.table.host === host &&
        p.table.revision >= (table?.revision ?? 0)
      ) {
        const changed = !ready || table?.revision !== p.table.revision;
        if (!ready) log("Host snapshot received");
        table = p.table;
        awaitingApproval = false;
        ready = true;
        if (p.ack && p.ack === pending?.id) {
          if (!p.error) selectAmount(0);
          pending = undefined;
          sessionStorage.removeItem(pendingKey);
        }
        if (changed || p.ack)
          say(
            p.error ||
              table.history[0] ||
              (table.started
                ? "Table started"
                : "Connected · Waiting for the host to start"),
          );
        if (changed || p.ack) render();
      }
    }
  }
  let retries = 0,
    lastMoveSent = 0;
  const idleMs = 20000;
  setInterval(() => {
    if (locked) return;
    if (!hosting && !document.hidden) {
      const interval = ready ? idleMs : awaitingApproval ? 12000 : 4000;
      if (
        !nostr ||
        (Date.now() - lastHello >= 4000 &&
          ((!ready && !awaitingApproval) || Date.now() - last >= interval))
      )
        hello();
      if (
        nostr &&
        ready &&
        pending &&
        retries < 3 &&
        Date.now() - lastMoveSent >= 4000
      ) {
        retries++;
        lastMoveSent = Date.now();
        send(host, { type: "move", move: pending });
      }
    }
    if (hosting && relayCount && timedOut) {
      timedOut = false;
      say("Waiting for a friend");
      el("retry").hidden = true;
    }
    if (
      !timedOut &&
      Date.now() - last >
        (!hosting && !peers.size && relayCount
          ? 40000
          : nostr && ready
            ? idleMs + 12000
            : 20000) &&
      (!hosting || ((nostr || !peers.size) && !relayCount))
    ) {
      timedOut = true;
      ready = hosting;
      const reason =
        nostr && !relayCount
          ? "No Nostr relay connected. Check internet access."
          : peers.size
            ? "Host stopped responding. Keep the host tab visible."
            : !relayCount
              ? "No Nostr relay connected. Check internet access."
              : nostr
                ? "No host reply via Nostr. Keep both tabs visible."
                : remoteSeen
                  ? "WebRTC negotiation started but the channel is not open yet."
                  : "No WebRTC offer or answer received yet. Keep both tabs visible.";
      say(reason);
      log("Timeout · " + reason);
      (el("diagnostics") as HTMLDetailsElement).open = true;
      el("retry").hidden = false;
      render();
    }
  }, 4000);
  document.addEventListener("visibilitychange", () => {
    log(document.hidden ? "Tab hidden" : "Tab visible");
    if (!hosting && !locked) {
      ready = false;
      render();
      if (!document.hidden) {
        say("Refreshing table…");
        hello();
      }
    }
  });
  render();
}
