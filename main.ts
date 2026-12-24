import { tr, bindText, localizePage, historyText, potName } from "./i18n";
import { limit } from "./poker";
import { animateTable, setupWakeLock, updateSummary } from "./session";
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
  admitLate,
  refundableAmount,
  setSeatAccess,
  start,
  move,
  type Ledger,
  payout,
  reorderSeats,
  type Table,
  type Move,
} from "./ledger";


const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => el(id) as HTMLInputElement;
const say = (message: string) => bindText(el("status"), message, historyText);
const uuid = () => crypto.randomUUID();
const picker = el("modePicker") as HTMLDialogElement;
const modes = [...picker.querySelectorAll<HTMLButtonElement>("button[value]")];
function setMode(button: HTMLButtonElement, value: string) {
  button.value = value;
  button.textContent = modes.find(option => option.value === value)!.querySelector("strong")!.textContent;
}
for (const id of ["initialMode", "rules"]) {
  const button = el(id) as HTMLButtonElement;
  button.onclick = () => {
    for (const option of modes) {
      option.setAttribute("aria-pressed", String(option.value === button.value));
      option.onclick = () => {
        picker.close();
        if (option.value === button.value) return;
        setMode(button, option.value);
        button.dispatchEvent(new Event("change"));
      };
    }
    picker.showModal();
    modes.find(option => option.value === button.value)?.focus();
  };
}
el("cancelMode").onclick = () => picker.close();
picker.onclick = e => { if (e.target === picker && !picker.matches(":hover")) picker.close(); };
const theme = el("theme") as HTMLSelectElement;
theme.value = localStorage.getItem("tableTheme") === "playful" ? "playful" : "modern";
document.documentElement.dataset.theme = theme.value;
theme.onchange = () => {
  document.documentElement.dataset.theme = theme.value;
  localStorage.setItem("tableTheme", theme.value);
};
const parse = (token: string) => {
  if (
    !/^[a-f0-9-]{36}\.[a-f0-9-]{36}\.(?:[A-Za-z0-9]{22}|[a-f0-9]{64})$/.test(
      token,
    )
  )
    throw Error("Invalid invitation.");
  return token.split(".");
};
const tokenFrom = (url: URL) => url.searchParams.get("uuid") || url.hash.slice(1);
const inviteToken = () => tokenFrom(new URL(location.href));
const setInvite = (token: string) => {
  const url = new URL(location.href);
  url.search = "?uuid=" + encodeURIComponent(token);
  url.hash = "";
  history.replaceState(null, "", url);
};
if ("serviceWorker" in navigator && new URL(import.meta.url).pathname.includes("/assets/")) {
  navigator.serviceWorker.register("./offline.js").catch(() => {
    console.warn("Offline app cache unavailable");
  });
}
const initialToken = inviteToken();
if (initialToken && location.hash) setInvite(initialToken);
el("open").onclick = () => {
  try {
    const token = tokenFrom(new URL(input("link").value));
    parse(token);
    setInvite(token);
    showJoin();
  } catch {
    say("Paste a complete FichesNostr invite.");
  }
};
window.onhashchange = () => location.reload();
const localRoom = /^solo-([a-f0-9-]{36})$/.exec(inviteToken())?.[1];
let refreshSession: (() => void) | undefined;
localizePage(() => {
  const mode = el("initialMode") as HTMLButtonElement;
  setMode(mode, mode.value);
  refreshSession?.();
});

let localSetup = false;
function setup(path: "create" | "local" | "paste" | "join") {
  localSetup = path === "local";
  say("");
  el("home").hidden = true;
  el("back").hidden = el("configure").hidden = false;
  el("extraLabel").hidden = el("gameSetup").hidden = !localSetup;
  el("advanced").hidden = path !== "create";
  el("paste").hidden = path !== "paste";
  el("nameLabel").hidden = el("enter").hidden = path === "paste";
  bindText(el("title"), localSetup ? "Play locally" : path === "create" ? "Create table" : "Join table");
  bindText(el("intro"), {
    create: "Choose your name. Set up the game in the lobby.",
    local: "Separate player names with commas. No connection needed.",
    paste: "Paste the host’s link or scan their QR with your camera.",
    join: "Enter your name to request a seat.",
  }[path]);
  bindText(el("enter"), localSetup ? "Start game" : path === "create" ? "Open lobby" : "Request seat");
}
el("createTable").onclick = () => setup("create");
el("localTable").onclick = () => setup("local");
el("joinTable").onclick = () => setup("paste");
el("back").onclick = () => location.assign(location.pathname);
if (inviteToken() && !localRoom) showJoin();
function showJoin() {
  setup("join");
}
el("enter").onclick = () =>
  connect().catch((e) => {
    releaseSession?.();
    releaseSession = undefined;
    say(e.message);
    input("enter").disabled = false;
  });
let releaseSession: (() => void) | undefined;
async function claimSession(room: string) {
  if (!navigator.locks) throw Error("Use a browser with Web Locks on HTTPS or localhost.");
  await new Promise<void>((resolve, reject) => {
    navigator.locks.request("fiches:" + room, { ifAvailable: true }, lock => {
      if (!lock) throw Error("This table is already open in another tab. Close it and retry here.");
      return new Promise<void>(release => {
        releaseSession = release;
        resolve();
      });
    }).catch(reject);
  });
}
window.addEventListener("pagehide", () => releaseSession?.());
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
const savedTable = (sessionStorage.getItem("table") || "").replace(/^#/, "");
if (localRoom || (inviteToken() && savedTable === inviteToken())) {
  input("name").value = localRoom ? tr("Player 1") : sessionStorage.getItem("name") || "";
  el("enter").click();
}

type Packet =
  | { type: "leave"; token: string }
  | { type: "left"; token: string }
  | { type: "removed" | "restored"; revision: number }
  | { type: "hello"; secret: string; name: string; revision?: number }
  | { type: "current"; revision: number }
  | { type: "state"; table: Table; ack?: string; error?: string }
  | { type: "move"; move: Move }
  | { type: "waiting"; hand?: boolean }
  | { type: "locked" | "declined" }
  | { type: "ping" | "pong"; run: string; n: number };

async function connect() {
  const token = inviteToken();
  const fresh = !token;
  const solo = !!localRoom || (fresh && localSetup);
  const name = input("name").value.trim() || (solo ? tr("Player 1") : "");
  if (!name) throw Error("Enter your name.");
  input("enter").disabled = true;
  const [room, secret, invited] = solo ? [localRoom || uuid(), "", ""] : fresh
    ? [uuid(), uuid(), ""]
    : parse(token);
  await claimSession(room);
  const nostr = !solo && (fresh ? input("mode").value === "nostr" : invited.length === 64);
  const key = (nostr ? "nostr:" : "key:") + room;
  const saved = solo ? undefined : await get<string>(key);
  if (!saved && localStorage.getItem("host:" + room) === invited)
    throw Error("Host identity lost. This table has ended.");
  const signingKey = nostr
    ? saved
      ? Uint8Array.from(JSON.parse(saved))
      : generateSecretKey()
    : undefined;
  const identity = nostr || solo
    ? undefined
    : saved
      ? await importUserIdentity(saved)
      : await createUserIdentity();
  const me = solo ? "local" : signingKey ? getPublicKey(signingKey) : identity!.userId;
  const host = invited || me;
  const hosting = host === me;
  const db = (solo ? "solo:" : "ledger:") + room;
  let table: Table | undefined;
  // Bind saved guest data to this exact invite without storing the invite secret.
  const inviteId = hosting ? "" : Array.from(new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
  ), byte => byte.toString(16).padStart(2, "0")).join("");
  const guestKey = "guest:" + inviteId + ":" + me;
  const pendingKey = "pending:" + guestKey;
  let pending: Move | undefined;
  let snapshotTime = 0;
  let cached = false;
  if (!hosting) {
    let snapshot: { table: Table; at: number } | null = null;
    try {
      snapshot = JSON.parse(localStorage.getItem(guestKey) || "null");
    } catch {
      el("storageWarning").hidden = false;
    }
    if (snapshot?.table?.room === room && snapshot.table.host === host &&
        Number.isSafeInteger(snapshot.at) && Number.isSafeInteger(snapshot.table.revision) &&
        Array.isArray(snapshot.table.history) && Array.isArray(snapshot.table.seats) &&
        snapshot.table.seats.some(s => s?.id === me)) {
      table = snapshot.table;
      snapshotTime = snapshot.at;
      cached = true;
    }
    const legacy = "move:" + room;
    const raw = localStorage.getItem(pendingKey) ?? (saved && token === savedTable && sessionStorage.getItem(legacy));
    if (raw) {
      try {
        const move = JSON.parse(raw);
        if (move?.room !== room || typeof move.id !== "string" ||
            !move.id.trim() || move.id.length > 64 || !Number.isSafeInteger(move.revision) ||
            move.revision < 0 || !["put", "transfer", "pass", "afk", "check", "call",
              "raise", "fold", "award", "reset"].includes(move.kind))
          throw Error("Invalid pending move");
        pending = move;
      } catch {
        localStorage.removeItem(pendingKey);
        const warning = el("storageWarning");
        bindText(warning, "Could not recover your last move. Check the history with the host before playing again.");
        warning.hidden = false;
      }
      if (pending && !localStorage.getItem(pendingKey)) localStorage.setItem(pendingKey, raw);
      sessionStorage.removeItem(legacy);
    }
  }
  if (fresh) {
    const ledger = create(room, host, name, input("stack").valueAsNumber);
    if (solo) {
      for (const extra of input("extras").value.split(",")) {
        if (extra.trim()) approve(ledger.table, uuid(), extra.trim().slice(0, 24));
      }
      start(ledger.table, true, input("initialMode").value);
    }
    await set(db, ledger);
    if (!solo) localStorage.setItem("host:" + room, host);
  }
  const tableToken = solo ? "solo-" + room : [room, secret, host].join(".");
  if (fresh) setInvite(tableToken);
  if (!solo && !saved)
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
  }
  if (hosting && !solo) {
    if (table && !table.started) {
      input("stack").value = String(table.stack);
      el("lobbySettings").append(el("gameSetup"));
      el("gameSetup").hidden = false;
    }
    if (typeof navigator.share === "function") {
      el("share").hidden = false;
      el("share").onclick = async () => {
        try {
          await navigator.share({ title: tr("Join my FichesNostr table"), url: location.href });
        } catch (e) {
          if ((e as Error).name !== "AbortError") say("Use Copy link to share this table.");
        }
      };
    }
    await QRCode.toCanvas(document.querySelector("canvas"), location.href, {
      width: 250,
    });
    el("copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        bindText(el("copy"), "Link copied");
      } catch {
        input("fallback").value = location.href;
        el("fallback").hidden = false;
        input("fallback").select();
      }
    };
  }
  sessionStorage.setItem("table", tableToken);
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
  const net = nostr || solo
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
        scheduleSync();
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
      bindText(el("copyLog"), "Copied");
      setTimeout(() => bindText(el("copyLog"), "Copy log"), 2000);
    } catch {
      bindText(el("copyLog"), "Select the log to copy manually");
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
      (nostr ? "Nostr" : peers.size + tr(" direct"));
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
  const requestTimes = new Map<string, number>();
  const buyIns = new Map<string, string>();
  const declined = new Set<string>();
  const admitted = new Set<string>();
  const seenAt = new Map<string, number>();
  const absent = new Map<string, string>();
  const joinedAt = Date.now();
  function presence(id: string) {
    if (table?.blocked?.includes(id)) return "Revoked";
    return absent.get(id) ?? "";
  }
  function heard(id: string) {
    seenAt.set(id, Date.now());
    if (absent.delete(id)) render();
  }
  // Persisted seats are bound to verified room keys, even after a host reload.
  if (nostr && hosting && table)
    for (const seat of table.seats) if (seat.id !== me && !table.blocked?.includes(seat.id)) admitted.add(seat.id);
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
  let leaving = "", removedAt = -1, restoredAt = -1;
  const hello = () => {
    if (locked || leaving) return;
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
  if (!solo) {
    checkRelays();
    setInterval(checkRelays, 1500);
  }
  if (cached) say("Showing saved standings while reconnecting.");
  el("setup").hidden = true;
  el("session").hidden = false;
  function renderContext() {
    el("context").textContent = solo ? tr("Solo · This device") :
      (hosting ? tr("Host") : tr("Guest")) + " · " + (nostr ? "Nostr" : "WebRTC");
  }
  renderContext();
  const amount = input("amount");
  const chips = Array.from(
    el("chips").querySelectorAll<HTMLButtonElement>("[data-chip]"),
  );
  const actor = el("actor") as HTMLSelectElement;
  let takeover: string | undefined;
  const active = () => solo ? actor.value : takeover ?? me;
  const rules = el("rules") as HTMLButtonElement;
  const sheet = el("sheet") as HTMLDialogElement;
  const range = input("betRange");
  const wager = input("raiseTo");
  function previewBet() {
    const h = table?.poker?.hand;
    if (!h || table?.turn == null) return;
    const n = wager.valueAsNumber;
    const valid = Number.isSafeInteger(n) && n >= +wager.min && n <= +wager.max;
    input("raise").disabled = !valid;
    if (valid) range.value = wager.value;
    const cost = n - h.paid[table.turn];
    el("betPreview").textContent = valid
      ? tr("Add ") + cost + tr(" chips · ") + (balance() - cost) + tr(" left")
      : tr("Enter a whole number between ") + wager.min + tr(" and ") + wager.max;
  }
  wager.oninput = previewBet;
  range.oninput = () => { wager.value = range.value; previewBet(); };
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-size]")) {
    button.onclick = () => {
      const h = table!.poker!.hand!;
      const due = h.high - h.paid[table!.turn!];
      const size = button.dataset.size!;
      const target = size === "all" ? +wager.max :
        h.high + Math.round((table!.pot + due) * Number(size));
      wager.value = String(Math.max(+wager.min, Math.min(+wager.max, target)));
      previewBet();
    };
  }
  const panes = { Settings: "Table settings", Order: "Reorder players", History: "Recent moves", Summary: "Session summary",
    Deal: "Start hand", Raise: "Size your bet" };
  function showPane(key: string, title: string) {
    for (const pane of sheet.querySelectorAll<HTMLElement>(":scope > [id$=Pane]"))
      pane.hidden = pane.id !== key.toLowerCase() + "Pane";
    bindText(el("sheetTitle"), title, key === "Player" ? value => value : tr);
    if (key === "Order" && table) renderOrder(table);
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
  }
  el("exportSummary").onclick = async () => {
    if (!table) return;
    const t = table;
    const offline = !ready;
    const unconfirmed = !!pending;
    const at = hosting ? Date.now() : snapshotTime;
    try {
      const ledger = hosting ? await get<Ledger>(db) : undefined;
      const report = {
        revision: t.revision,
        snapshotAt: new Date(at).toISOString(),
        source: hosting ? "Host" : offline ? "Last known standings (may be stale)" : "Guest",
        unconfirmedMove: unconfirmed,
        unassignedPot: t.pot,
        totalChips: t.total ?? t.stack * t.seats.length,
        players: t.seats.map((s, i) => ({
          seat: i + 1, name: s.name, funded: t.funding?.[i] ?? null, stack: s.balance,
          net: t.funding?.[i] == null ? null : s.balance - t.funding[i],
          inPot: t.contributed?.[i] ?? null,
        })),
        recentMoves: t.history,
        transactions: ledger?.journal?.filter(entry => entry.revision <= t.revision),
      };
      const link = document.createElement("a");
      link.download = "fiches-" + new Date().toISOString().slice(0, 10) + "-r" + t.revision + ".json";
      link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      say("Could not export standings. Check browser storage.");
    }
  };
  el("lastSummary").onclick = () => showPane("Summary", "Last known standings");
  function finishLeave() {
    sessionStorage.removeItem("table");
    location.assign(location.pathname);
  }
  el("leaveTable").onclick = () => {
    if (leaving || !confirm(pending
      ? tr("Leave and stop retrying your move? It may already have counted. Check with the host before repeating it.")
      : tr("Leave this table? Your chips stay at the table."))) return;
    // Only an explicit departure abandons retries. A closed tab keeps its outbox.
    if (pending) {
      localStorage.removeItem(pendingKey);
      clearTimeout(retryTimer);
      pending = undefined;
    }
    if (!ready || locked) return finishLeave();
    sheet.close();
    leaving = uuid();
    ready = false;
    render();
    send(host, { type: "leave", token: leaving });
    setTimeout(finishLeave, 1500);
  };
  const lateJoin = el("lateJoin");
  const policies = [...lateJoin.querySelectorAll("input")];
  const syncPolicy = () => {
    for (const radio of policies) radio.checked = (radio.value === "locked") === !!table?.lateLocked;
  };
  const hint = el("lateHint"), info = el("lateInfo");
  function toggleHint(open: boolean) {
    hint.hidden = !open;
    info.setAttribute("aria-expanded", String(open));
  }
  info.onclick = () => toggleHint(!!hint.hidden);
  document.addEventListener("click", e => {
    if (!hint.hidden && e.target !== info && e.target !== hint) toggleHint(false);
  });
  info.onkeydown = e => {
    if (e.key === "Escape" && !hint.hidden) {
      e.preventDefault();
      toggleHint(false);
    }
  };
  lateJoin.onchange = async () => {
    if (!hosting || solo) return;
    const locked = lateJoin.querySelector("input:checked")?.getAttribute("value") === "locked";
    for (const radio of policies) radio.disabled = true;
    await commit(l => {
      l.table.lateLocked = locked;
      l.table.revision++;
    });
    for (const radio of policies) radio.disabled = false;
    syncPolicy();
  };
  function changeAccess(t: Table, id: string, name: string) {
    const allow = !!t.blocked?.includes(id);
    const question = allow ? tr("Allow ") + name + tr(" to rejoin?") : t.started
      ? tr("Kick ") + name + tr(" from this table? Their seat, bets and stack stay in play.")
      : tr("Remove ") + name + tr(" from this lobby and block this identity?");
    if (!confirm(question)) return;
    sheet.close();
    void commit(l => setSeatAccess(l.table, id, allow, t.revision)).then(saved => {
      if (!saved) return;
      if (allow) {
        absent.set(id, tr("Awaiting rejoin"));
        send(id, { type: "restored", revision: t.revision + 1 });
      }
      say(allow ? "Access restored. The player can tap Rejoin table." :
        t.started ? "Access revoked. Seat and chips retained." : "Player removed.");
      render();
    });
  }
  function renderRecovery() {
    if (hosting || (!table && removedAt < 0)) return;
    const age = Math.max(0, Math.floor((Date.now() - last) / 1000));
    const note = leaving ? tr("Leaving table...") :
      removedAt >= 0 ? (!locked ? tr("Checking seat access...") :
        restoredAt > removedAt ? tr("Access restored. Your seat is ready.") :
        tr("Access revoked by host. Rejoin once the host restores access.")) :
      ready ? "" : cached ? (age >= 90 ? tr("Host unreachable. ") : "") +
        tr("Saved ") + new Date(snapshotTime).toLocaleString() + tr(" - reconnecting...") :
      (age >= 90 ? tr("Host unreachable") : tr("Waiting for host")) +
        tr(" - last reply ") + age + tr("s ago. Reconnecting...");
    el("recovery").hidden = !note;
    el("connectionNote").textContent = note;
    el("rejoin").hidden = !!leaving || ready || (removedAt < 0 && !cached);
    el("lastSummary").hidden = !table?.started;
    el("staleNote").hidden = !note;
    el("staleNote").textContent = note ? tr("Last known balances may be stale. This is not a final settlement.") +
      (pending ? tr(" Your last move is unconfirmed.") : "") : "";
    el("leaveTable").hidden = false;
    const parent = note ? el("recovery") : table?.started ? el("settingsPane") : el("board");
    if (el("leaveTable").parentElement !== parent) parent.append(el("leaveTable"));
  }
  el("lobbyOrder").onclick = () => showPane("Order", "Reorder players");
  el("orderDone").onclick = () => sheet.close();
  for (const [key, title] of Object.entries(panes)) {
    el("open" + key).onclick = () => {
      if (key === "Raise") {
        range.min = wager.min;
        range.max = wager.max;
        wager.value = wager.min;
        previewBet();
      }
      showPane(key, title);
    };
  }
  el("menu").onclick = () => showPane("Settings", panes.Settings);
  el("undo").onclick = el("historyUndo").onclick = () => {
    if (hosting && table?.canUndo && confirm(tr("Undo this move?\n") + historyText(table.history[0] ?? "")))
      submit({ kind: "undo" });
  };
  el("closeSheet").onclick = () => sheet.close();
  sheet.onclick = e => {
    if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) sheet.close();
  };
  let sheetRevision = -1;
  function renderBar(t: Table) {
    if (!t.started) return;
    if (!document.body.classList.contains("playing")) {
      document.body.classList.add("playing");
      setupWakeLock();
      el("menu").hidden = false;
      el("themeSlot").append(el("language"), theme);
    }
    if (sheetRevision !== t.revision && sheet.open && el("settingsPane").hidden && el("orderPane").hidden &&
        el("historyPane").hidden && el("summaryPane").hidden)
      sheet.close();
    el("undo").hidden = el("historyUndo").hidden = !hosting || !t.canUndo;
    updateSummary(t);
    sheetRevision = t.revision;
    const self = t.seats.find(s => s.id === (solo ? actor.value : me));
    const away = !!self?.afk;
    el("afk").setAttribute("aria-pressed", String(away));
    el("afk").textContent = away ? tr("🚽 Back") : "🚽 AFK";
    el("afk").title = away ? tr("Tap when you are back") : tr("Mark yourself as away");
    el("openDeal").hidden = el("dealBox").hidden;
    const pot = t.poker?.hand?.pots?.[0];
    el("openAward").hidden = !hosting || !t.pot || (!!t.poker && (!t.poker.hand || t.turn != null));
    el("openAward").textContent = pot ? tr("Award ") + potName(pot.name) + " · " + pot.amount : tr("Award ") + t.pot;
    el("openRaise").textContent = el("raise").textContent;
    input("openRaise").disabled = input("raiseTo").disabled;
    if (el("turn").hidden) {
      el("turn").hidden = false;
      el("turn").textContent = t.poker ? "Poker" : solo ? actor.selectedOptions[0]?.text || tr("Free play") : tr("Free play");
    }
  }
  rules.onchange = () => {
    const kind = rules.value === "poker" ? "poker" : rules.value === "ordered" ? "ordered" : "free";
    setMode(rules, table?.poker ? "poker" : table?.turn == null ? "free" : "ordered");
    if (table?.poker?.hand && !confirm(tr("End this hand and keep the chips in the shared pot?"))) return;
    submit({ kind });
  };
  el("pass").onclick = () => submit({ kind: "pass" });
  el("afk").onclick = () => {
    const self = table?.seats.find(s => s.id === (solo ? actor.value : me));
    if (self) submit({ kind: "afk", afk: !self.afk });
  };
  el("takeover").onclick = () => {
    if (!hosting || table?.turn == null) return;
    takeover = takeover ? undefined : table.seats[table.turn].id;
    sheet.close();
    render();
  };
  el("deal").onclick = () => submit({kind: "deal", small: input("sb").valueAsNumber, big: input("bb").valueAsNumber});
  el("fold").onclick = () => submit({kind: "fold"});
  el("match").onclick = () => submit({kind: el("match").dataset.call ? "call" : "check"});
  el("raise").onclick = () => submit({kind: "raise", amount: input("raiseTo").valueAsNumber});
  function renderPoker(t: Table) {
    const p = t.poker;
    const h = p?.hand;
    el("turnActions").hidden = !!p;
    el("handInfo").hidden = !p;
    el("dealBox").hidden = !p || !!h || !hosting;
    el("betBox").hidden = !h || t.turn == null;
    if (!p) return;
    if (!h) {
      el("handInfo").textContent = hosting ? tr("Poker · Ready for a hand") : tr("Waiting for the host to start a hand");
      return;
    }
    if (t.turn == null) {
      el("handInfo").textContent = h.pots?.length ? h.pots.map(pot =>
        potName(pot.name) + " · " + pot.amount + tr(" chips · ") +
        pot.eligible.map(i => t.seats[i].name + " #" + (i + 1)).join(", ")
      ).join("\n") : tr("Showdown · Host awards the pot");
      return;
    }
    const stack = t.seats[t.turn].balance;
    const due = Math.min(stack, h.high - h.paid[t.turn]);
    const max = limit(t, h);
    const min = Math.min(max, h.high + h.minimum);
    el("handInfo").textContent = ["Preflop","Flop","Turn","River"][h.street] +
      tr(" · Current bet ") + h.high + tr(" · To call ") + due;
    (el("betBox") as HTMLFieldSetElement).disabled = active() !== t.seats[t.turn].id;
    el("match").dataset.call = due ? "yes" : "";
    el("match").textContent = due ? tr("Call ") + due + (due === stack ? " · All-in" : "") : "Check";
    const raise = input("raiseTo");
    raise.value = max > h.high ? String(min) : "";
    raise.min = String(min);
    raise.max = String(max);
    raise.placeholder = String(min);
    el("raiseLabel").textContent = max <= h.high ? tr("No further raise") :
      (h.high ? tr("Raise to ") : tr("Bet ")) + min + "–" + max + tr(" total");
    el("raise").textContent = h.high ? tr("Raise") : tr("Bet");
    input("raise").disabled = raise.disabled = max <= h.high;
  }
  let previousPlayer = "";
  let takeoverRevision: number | undefined;
  function renderTurn(t: Table) {
    const current = t.turn == null ? undefined : t.seats[t.turn];
    if (takeover !== current?.id || (takeoverRevision != null && takeoverRevision !== t.revision))
      takeover = undefined;
    takeoverRevision = takeover ? t.revision : undefined;
    if (solo && current) actor.value = current.id;
    if (previousPlayer !== active()) amount.value = "";
    previousPlayer = active();
    el("rulesLabel").hidden = !hosting;
    setMode(rules, t.poker ? "poker" : current ? "ordered" : "free");
    renderPoker(t);
    el("actorLabel").hidden = !solo || !!current || !!t.poker || t.seats.length < 2;
    el("takeover").hidden = !hosting || solo || !current || current.id === me;
    el("takeover").textContent = takeover ? tr("Cancel takeover") : tr("Take over turn");
    el("balance").previousElementSibling!.textContent = solo || takeover ? tr("Active stack") : tr("Your stack");
    el("turn").hidden = el("pass").hidden = !current;
    if (current) {
      const who = current.name + " #" + (t.turn! + 1) + (current.afk ? " · 🚽 AFK" : "");
      el("turn").textContent = takeover ? tr("Acting for ") + who :
        !solo && current.id === me ? tr("Your turn") + (current.afk ? " · 🚽 AFK" : "") : tr("Turn · ") + who;
    }
    (el("turnActions") as HTMLFieldSetElement).disabled = !!current && current.id !== active();
  }
  const balance = () => table?.seats.find((s) => s.id === active())?.balance ?? 0;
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
  const transfer = el("transfer") as HTMLDetailsElement;
  const recipient = el("recipient") as HTMLSelectElement;
  let sendAmount = 0;
  const sendFiches = chips.map(chip => {
    const button = chip.cloneNode(true) as HTMLButtonElement;
    button.onclick = () => selectTransfer(sendAmount + Number(button.dataset.chip));
    return button;
  });
  el("sendFiches").replaceChildren(...sendFiches);
  function selectTransfer(n: number) {
    sendAmount = n;
    previewTransfer();
  }
  el("sendClear").onclick = () => selectTransfer(0);
  el("sendAll").onclick = () => selectTransfer(balance());
  function previewTransfer() {
    const n = sendAmount;
    const available = balance();
    const to = table?.seats.find(s => s.id === recipient.value);
    el("sendAmount").textContent = String(n);
    input("sendClear").disabled = !n;
    input("sendAll").disabled = !available;
    for (const chip of sendFiches)
      chip.disabled = n + Number(chip.dataset.chip) > available;
    const valid = Number.isSafeInteger(n) && n > 0 && n <= available;
    input("sendChips").disabled = !valid || !to || to.id === active();
    el("sendPreview").textContent = !available ? tr("No chips available to send.") : valid && to
      ? tr("Sender ") + available + " → " + (available - n) +
        " · " + to.name + " " + to.balance + " → " + (to.balance + n)
      : n ? tr("Clear the selection to stay within your stack.") : tr("Tap chips to choose an amount.");
  }
  function resetTransfer() {
    transfer.open = false;
    selectTransfer(0);
  }
  function renderTransfer(t: Table) {
    transfer.hidden = !t.started || t.seats.length < 2;
    if (transfer.hidden) return;
    const signature = t.seats.map((s) => s.id + ":" + s.name).join("|");
    if (recipient.dataset.sender !== active() || recipient.dataset.seats !== signature) {
      recipient.dataset.sender = active();
      recipient.dataset.seats = signature;
      const selected = recipient.value;
      recipient.replaceChildren();
      t.seats.forEach((s, i) => {
        if (s.id !== active()) recipient.add(new Option(s.name + " #" + (i + 1), s.id));
      });
      if ([...recipient.options].some((o) => o.value === selected)) recipient.value = selected;
      resetTransfer();
    }
    previewTransfer();
  }
  recipient.onchange = previewTransfer;
  el("sendChips").onclick = () => submit({
    kind: "transfer", target: recipient.value, amount: sendAmount,
  });
  const manage = el("manage") as HTMLDetailsElement;
  const target = el("target") as HTMLSelectElement;
  const operation = el("operation") as HTMLSelectElement;
  const changeAmount = input("changeAmount");
  function previewChange() {
    const seat = table?.seats.find(s => s.id === target.value);
    if (!seat || !table) return;
    const n = changeAmount.valueAsNumber;
    const delta = operation.value === "remove" ? -n : n;
    const total = table.total ?? table.stack * table.seats.length;
    const error = !Number.isSafeInteger(n) || n < 1
      ? tr("Enter a positive whole number.")
      : seat.balance + delta < 0
        ? tr("Amount exceeds this stack.")
        : !Number.isSafeInteger(total + delta) ? tr("Total too large.") : "";
    el("changePreview").textContent = error ||
      tr("Stack ") + seat.balance + " → " + (seat.balance + delta) +
      tr(" · Table total ") + (total + delta);
    input("applyChange").disabled = !!error;
    el("applyChange").textContent = operation.value === "rebuy"
      ? tr("Record rebuy") : tr("Apply adjustment");
  }
  function resetChange() {
    changeAmount.value = operation.value === "rebuy" ? String(table!.stack) : "";
    previewChange();
  }
  operation.onchange = resetChange;
  target.onchange = previewChange;
  changeAmount.oninput = previewChange;
  el("applyChange").onclick = () => {
    const n = changeAmount.valueAsNumber;
    submit({
      kind: operation.value === "rebuy" ? "rebuy" : "adjust",
      target: target.value,
      amount: operation.value === "remove" ? -n : n,
    });
  };
  function openSeat(t: Table, i: number) {
    const s = t.seats[i];
    const label = s.name + " #" + (i + 1);
    const hand = t.poker?.hand;
    el("seatAccess").hidden = !hosting || solo || s.id === me;
    el("seatAccess").textContent = t.blocked?.includes(s.id) ? tr("Allow rejoin") : tr("Kick player");
    el("seatAccess").onclick = () => changeAccess(t, s.id, label);
    el("seatInfo").textContent = [
      presence(s.id),
      (t.contributed?.[i] ?? 0) + tr(" in pot"),
      s.balance + tr(" stack"),
      s.afk ? "🚽 AFK" : "",
      t.turn === i ? tr("Current turn") : "",
      hand && !hand.live.includes(i) ? tr("Out") : "",
    ].filter(Boolean).join(" · ");
    el("seatPlay").hidden = el("actorLabel").hidden || s.id === active();
    el("seatPlay").onclick = () => {
      actor.value = s.id;
      actor.dispatchEvent(new Event("change"));
    };
    el("seatSend").hidden = !!t.poker || s.id === active() || !balance() ||
      (el("turnActions") as HTMLFieldSetElement).disabled;
    el("seatSend").onclick = () => {
      recipient.value = s.id;
      resetTransfer();
      transfer.open = true;
      showPane("Send", "Send chips");
    };
    el("seatTakeover").hidden = el("takeover").hidden || i !== t.turn;
    el("seatTakeover").textContent = el("takeover").textContent;
    el("seatTakeover").onclick = () => el("takeover").click();
    el("seatAdjust").hidden = el("seatRebuy").hidden = manage.hidden;
    function edit(kind: string) {
      target.value = s.id;
      operation.value = kind;
      resetChange();
      manage.open = true;
      showPane("Settings", "Table settings");
      target.focus();
    }
    el("seatAdjust").onclick = () => edit("add");
    el("seatRebuy").onclick = () => edit("rebuy");
    showPane("Player", label);
  }
  let reordering = false;
  function renderOrder(t: Table) {
    el("orderList").replaceChildren(
      ...t.seats.map((s, i) => {
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = s.name;
        const meta = document.createElement("small");
        meta.textContent = "#" + (i + 1) + (t.started ? " · " + s.balance + tr(" chips") : "");
        const up = document.createElement("button");
        up.type = "button";
        up.textContent = "↑";
        up.setAttribute("aria-label", tr("Move ") + s.name + tr(" up"));
        up.disabled = !hosting || reordering || i === 0;
        up.onclick = () => moveSeat(i, -1);
        const down = document.createElement("button");
        down.type = "button";
        down.textContent = "↓";
        down.setAttribute("aria-label", tr("Move ") + s.name + tr(" down"));
        down.disabled = !hosting || reordering || i === t.seats.length - 1;
        down.onclick = () => moveSeat(i, 1);
        row.append(name, meta, up, down);
        return row;
      }),
    );
  }
  async function moveSeat(i: number, step: -1 | 1) {
    if (!hosting || !table || reordering) return;
    const j = i + step;
    if (j < 0 || j >= table.seats.length) return;
    const order = table.seats.map((s) => s.id);
    [order[i], order[j]] = [order[j], order[i]];
    reordering = true;
    try {
      if (table.started) {
        const m: Move = { room, id: uuid(), revision: table.revision, kind: "reorder", order };
        await commit((l) => move(l, me, m));
      } else {
        await commit((l) => reorderSeats(l.table, order));
      }
    } finally {
      reordering = false;
      if (table) renderOrder(table);
    }
  }
  let picking = false;
  const winners = new Set<number>();
  function eligibleSeats(t: Table) {
    const hand = t.poker?.hand;
    return hand?.pots?.[0]?.eligible ?? hand?.live ?? t.seats.map((_, i) => i);
  }
  function paintAward(t: Table) {
    el("play").classList.toggle("picking", picking);
    el("awardBox").hidden = !picking;
    el("menu").hidden = picking;
    const eligible = eligibleSeats(t);
    el("seats").querySelectorAll<HTMLButtonElement>("button").forEach((row, i) => {
      row.disabled = !ready || !!pending || (picking && !eligible.includes(i));
      if (picking) row.setAttribute("aria-pressed", String(winners.has(i)));
      else row.removeAttribute("aria-pressed");
    });
    if (!picking) return;
    const pot = t.poker?.hand?.pots?.[0];
    const amount = pot?.amount ?? t.pot;
    const { share, remainder } = payout(amount, winners.size || 1);
    const lines = [...winners].map(i =>
      t.seats[i].name + " #" + (i + 1) + " +" + share);
    if (remainder) lines.push(remainder + (t.poker ? tr(" carried to next hand") : tr(" left in pot")));
    el("payout").textContent = (pot ? potName(pot.name) : tr("Pot")) + " · " + amount + tr(" chips\n") +
      (lines.join(" · ") || tr("Tap one or more winners on the table"));
    input("award").disabled = !winners.size;
    const refund = refundableAmount(t);
    el("resetPot").hidden = !refund;
    el("resetPot").textContent = tr("Reset · Return ") + refund + tr(" to contributors");
  }
  el("openAward").onclick = () => {
    picking = true;
    winners.clear();
    const eligible = eligibleSeats(table!);
    if (eligible.length === 1) winners.add(eligible[0]);
    paintAward(table!);
  };
  el("cancelAward").onclick = () => {
    picking = false;
    paintAward(table!);
  };
  let displayed: Table | undefined;
  function render() {
    const editing = document.activeElement instanceof HTMLInputElement
      ? document.activeElement.dataset.request : undefined;
    el("requests").replaceChildren();
    const lobbyRequests = document.createDocumentFragment();
    const t = table;
    if (!t) return;
    el("board").hidden = false;
    renderRecovery();
    el("latePolicy").hidden = !hosting || solo;
    syncPolicy();
    if (hosting && !solo && t.started) {
      const invites = el("inviteDuringPlay");
      if (el("invite").parentElement !== invites) {
        invites.append(el("invite"));
        invites.before(el("latePolicy"));
      }
      invites.hidden = !!t.lateLocked;
    }
    el("invite").hidden = !hosting || solo || (t.started && !!t.lateLocked);
    el("lobbySettings").hidden = !hosting || t.started;
    if (hosting && (!t.started || !t.lateLocked))
      for (const [id, n] of requests) {
        const button = document.createElement("button");
        button.textContent = tr("Approve ") + n + " · " + id.slice(-5);
        const request = document.createElement("div");
        if (t.started) {
          const chips = document.createElement("input");
          chips.dataset.request = id;
          chips.type = "number";
          chips.min = "1";
          chips.inputMode = "numeric";
          chips.setAttribute("aria-label", tr("Starting chips for ") + n);
          chips.value = buyIns.get(id) ?? String(t.stack);
          chips.oninput = () => buyIns.set(id, chips.value);
          button.disabled = !!t.poker?.hand;
          if (button.disabled) button.textContent = n + tr(" - after hand");
          button.onclick = () => commit(l => admitLate(l, id, n, chips.valueAsNumber), id);
          request.append(chips);
        } else button.onclick = () => commit(l => approve(l.table, id, n), id);
        const decline = document.createElement("button");
        decline.textContent = tr("Decline");
        decline.onclick = () => {
          buyIns.delete(id);
          requestTimes.delete(id);
          declined.add(id);
          requests.delete(id);
          send(id, { type: "declined" });
          render();
        };
        if (!t.started) {
          request.className = "row joinRequest";
          const avatar = document.createElement("span");
          avatar.className = "avatar";
          avatar.textContent = "?";
          const player = document.createElement("span");
          player.textContent = n;
          const detail = document.createElement("small");
          detail.textContent = tr("Wants to join · ") + id.slice(-5);
          player.append(detail);
          button.setAttribute("aria-label", button.textContent);
          button.textContent = "✓";
          decline.setAttribute("aria-label", tr("Decline ") + n + " · " + id.slice(-5));
          decline.textContent = "✕";
          request.append(avatar, player, button, decline);
          lobbyRequests.append(request);
        } else {
          request.append(button, decline);
          el("requests").append(request);
        }
        if (editing === id) request.querySelector("input")?.focus({ preventScroll: true });
      }
    el("heading").textContent = t.started
      ? tr("Players · ") + t.seats.length
      : tr("Players · ") + t.seats.length;
    el("pot").textContent = String(t.pot);
    if (solo) {
      const signature = t.seats.map((s) => s.id + ":" + s.name).join("|");
      if (actor.dataset.seats !== signature) {
        const selected = actor.value;
        actor.dataset.seats = signature;
        actor.replaceChildren(
          ...t.seats.map((s, i) => new Option(s.name + " #" + (i + 1), s.id)),
        );
        if (t.seats.some((s) => s.id === selected)) actor.value = selected;
      }
    }
    renderTurn(t);
    el("balance").textContent = String(balance());
    updateSelection();
    el("potBox").hidden = !t.started;
    if (sheetRevision !== t.revision) picking = false;
    el("seats").replaceChildren();
    const arena = el("arena");
    const count = t.seats.length;
    const anchor = solo ? 0 : t.seats.findIndex(s => s.id === me);
    const sideCount = Math.floor((count - 1) / 2);
    arena.classList.toggle("live", t.started);
    arena.style.setProperty("--rows", String(sideCount));
    t.seats.forEach((s, i) => {
      const row = document.createElement(t.started ? "button" : "div");
      row.className = "row";
      if (i === t.turn) row.classList.add("current");
      if (s.afk) row.classList.add("afk");
      const label = s.name + " #" + (i + 1);
      const contributed = t.contributed?.[i] ?? 0;
      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.textContent = String(i + 1).padStart(2, "0");
      const player = document.createElement("span");
      const hand = t.poker?.hand;
      const tags = hand ? [
        hand.small === i ? "SB" : "", hand.big === i ? "BB" : "",
        !hand.live.includes(i) ? tr("Out") :
          t.turn != null && !s.balance ? "All-in" : "",
      ].filter(Boolean) : [];
      if (s.afk) tags.unshift("AFK");
      if (presence(s.id)) tags.unshift(presence(s.id));
      player.textContent = [s.name, ...tags].join(" · ");
      if (t.started) {
        row.setAttribute("aria-label", label + ", " + contributed + tr(" in pot, ") +
          s.balance + tr(" stack") + (s.afk ? ", AFK" : ""));
        row.onclick = () => {
          if (!picking) return openSeat(t, i);
          if (!winners.delete(i)) winners.add(i);
          paintAward(t);
        };
        const pos = (i - anchor + count) % count;
        const top = count % 2 === 0 && pos === count / 2;
        const side = pos <= sideCount;
        const slot = side ? pos : count - pos;
        row.style.left = !pos || top ? "50%" : side ? "15%" : "85%";
        row.style.top = !pos ? "calc(100% - 35px)" : top ? "35px" :
          (100 * (1 - slot / (sideCount + 1))) + "%";
        row.classList.toggle("folded", !!hand && !hand.live.includes(i));
        row.classList.toggle("mine", t.turn == null && s.id === active());
        player.textContent = !solo && s.id === me ? tr("You") : s.name;
        player.title = label;
        if (tags.length) {
          const detail = document.createElement("small");
          detail.className = "detail";
          detail.textContent = tags.join(" · ");
          row.append(detail);
        }
        if (t.poker?.dealer === i) {
          const marker = document.createElement("span");
          marker.className = "dealer";
          marker.textContent = "D";
          marker.title = "Dealer";
          row.append(marker);
        }
      }
      row.append(avatar, player);
      if (!t.started && !solo && (s.id === me || s.id === host)) {
        const role = document.createElement("small");
        role.textContent = [
          s.id === me ? tr("You") : "",
          s.id === host ? tr("Host") : "",
        ]
          .filter(Boolean)
          .join(" · ");
        row.append(role);
      }
      const b = document.createElement("b");
      b.textContent = t.started ? String(contributed) : tr("Seated");
      if (t.started) b.title = tr("In pot");
      row.append(b);
      if (t.started) {
        const stack = document.createElement("small");
        stack.className = "stack";
        stack.textContent = tr("Stack ") + s.balance;
        stack.title = tr("Total stack");
        row.append(stack);
      }
      if (s.afk) {
        const mark = document.createElement("span");
        mark.className = "afkMark";
        mark.textContent = "🚽";
        mark.title = "AFK";
        mark.setAttribute("aria-label", "AFK");
        row.append(mark);
      }
      if (!t.started && hosting && !solo && s.id !== me) {
        const remove = document.createElement("button");
        remove.textContent = tr("Remove");
        remove.onclick = () => changeAccess(t, s.id, label);
        row.append(remove);
      }
      el("seats").append(row);
    });
    el("seats").append(lobbyRequests);
    el("start").hidden = !hosting || t.started;
    el("lobbyOrder").hidden = !hosting || t.started || t.seats.length < 2;
    input("start").disabled = t.seats.length < 2;
    el("start").textContent = t.seats.length < 2 ? tr("Waiting for players") : tr("Start game · ") + t.seats.length + tr(" players");
    el("play").hidden = !t.started;
    renderTransfer(t);
    (el("play") as HTMLFieldSetElement).disabled = !ready || !!pending;
    el("resend").hidden = !ready || !pending;
    manage.hidden = !hosting || !!t.poker?.hand;
    el("openOrder").hidden = !hosting || t.seats.length < 2;
    if (hosting && t.started) {
      const signature = t.seats.map((s) => s.id + ":" + s.name).join("|");
      if (target.dataset.seats !== signature) {
        const selected = target.value;
        target.dataset.seats = signature;
        target.replaceChildren(
          ...t.seats.map((s, i) => new Option(s.name + " #" + (i + 1), s.id)),
        );
        if (t.seats.some((s) => s.id === selected)) target.value = selected;
        resetChange();
      }
      previewChange();
    }
    if (!el("orderPane").hidden) renderOrder(t);
    renderBar(t);
    if (t.started) paintAward(t);
    if (t.started && displayed && displayed.revision !== t.revision)
      animateTable(displayed, t);
    if (t.started) displayed = t;
    el("logTitle").hidden = !t.history.length;
    el("history").replaceChildren(
      ...t.history.map((entry) => {
        const line = document.createElement("div");
        line.textContent = historyText(entry);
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
          const revision = l.table.revision;
          const history = l.table.history;
          change(l);
          if (l.table.revision !== revision && history !== l.table.history) {
            (l.journal ??= []).push({
              revision: l.table.revision, at: new Date().toISOString(), action: l.table.history[0],
            });
          }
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
    if (!error && !ack && actor !== me && next.seats.some(s => s.id === actor) && !next.blocked?.includes(actor)) {
      seenAt.set(actor, Date.now());
      requestTimes.delete(actor);
      buyIns.delete(actor);
      requests.delete(actor);
      admitted.add(actor);
    }
    if (next.started && next.lateLocked) {
      requestTimes.clear();
      buyIns.clear();
      for (const id of requests.keys()) send(id, { type: "locked" });
      requests.clear();
    }
    for (const id of next.blocked ?? []) {
      if (admitted.delete(id)) send(id, { type: "removed", revision: next.revision });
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
    return !error;
  }
  el("start").onclick = () => {
    const stack = input("stack").valueAsNumber;
    const mode = input("initialMode").value;
    return commit((l) => start(l.table, false, mode, stack));
  };
  function submit(fields: Omit<Move, "room" | "id" | "revision">) {
    if (!ready || !table || pending) return;
    sheet.close();
    const m = { room, id: uuid(), revision: table.revision, ...fields };
    if (hosting) {
      if (m.kind === "put") selectAmount(0);
      const plays = ["put", "transfer", "pass", "raise", "check", "call", "fold"].includes(m.kind);
      const player = solo && (plays || m.kind === "afk") ? active() : me;
      if (plays && takeover) m.onBehalf = takeover;
      return commit((l) => move(l, player, m)).then((saved) => {
        if (saved && m.kind === "transfer") resetTransfer();
        if (saved && (m.kind === "adjust" || m.kind === "rebuy")) {
          manage.open = false;
          resetChange();
        }
      });
    }
    retryDelay = 3000;
    pending = m;
    try {
      localStorage.setItem(pendingKey, JSON.stringify(m));
    } catch {
      pending = undefined;
      say("Move not sent. Free up browser storage first.");
      return;
    }
    retryPending();
    say("Waiting for confirmation…");
    render();
  }
  el("put").onclick = () =>
    submit({ kind: "put", amount: input("amount").valueAsNumber });
  el("resetPot").onclick = () => submit({ kind: "reset" });
  el("award").onclick = () =>
    submit({
      kind: "award",
      recipients: [...winners].map(i => table!.seats[i].id),
    });
  let retryDelay = 3000;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  function retryPending() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (!pending || !ready || hosting || document.hidden || locked) return;
    send(host, { type: "move", move: pending });
    retryTimer = setTimeout(retryPending, retryDelay * (0.8 + Math.random() * 0.2));
    retryDelay = Math.min(30000, retryDelay * 2);
  }
  el("resend").onclick = retryPending;

  refreshSession = () => {
    renderContext();
    render();
    if (!table) renderRecovery();
  };

  if (solo && table) {
    el("newTable").hidden = false;
    el("newTable").onclick = () => location.assign(location.pathname);
    el("actorLabel").hidden = table.seats.length === 1;
    el("balance").previousElementSibling!.textContent = tr("Active stack");
    actor.onchange = () => {
      sheet.close();
      previousPlayer = actor.value;
      selectAmount(0);
      render();
    };
    say(table.history[0] || "Solo game started");
    render();
    return;
  }

  let run = "",
    began = 0,
    duplicates = 0,
    first = 0,
    partner = "";
  const replies = new Set<number>();
  el("ping").onclick = () => {
    partner = hosting ? [...peers.keys()][0] : host;
    if (!peers.has(partner)) {
      bindText(el("results"), "Connect a friend first.");
      return;
    }
    run = uuid();
    replies.clear();
    duplicates = 0;
    began = performance.now();
    bindText(el("results"), "Waiting for replies…");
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
          bindText(el("results"), el("results").textContent ?? "", text =>
            (replies.size ? text + " " : "") + tr("Timed out."));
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
    if (!hosting) scheduleSync();
  });
  net?.onPeerLeave(({ userId: id, peerId }) => {
    if (peers.get(id) !== peerId) return;
    peers.delete(id);
    if (!peers.size) remoteSeen = false;
    log("WebRTC channel closed");
    checkRelays();
    requests.delete(id);
    requestTimes.delete(id);
    buyIns.delete(id);
    admitted.delete(id);
    if (!hosting) ready = false;
    else if (!absent.has(id) && table?.seats.some(s => s.id === id)) absent.set(id, "No signal");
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
    if (!hosting && leaving) {
      if (p.type === "left" && p.token === leaving) finishLeave();
      return;
    }
    if (hosting && table?.blocked?.includes(id)) {
      if (p.type === "hello" || p.type === "move")
        send(id, { type: "removed", revision: table.revision });
      return;
    }
    if (p.type === "ping")
      return send(id, { type: "pong", run: p.run, n: p.n });
    if (p.type === "pong" && p.run === run && partner === id) {
      if (!replies.size) first = Math.round(performance.now() - began);
      if (replies.has(p.n)) duplicates++;
      replies.add(p.n);
      bindText(el("results"),
        replies.size +
        "/20 · " +
        duplicates +
        " duplicates · first " +
        first +
        " ms");
      return;
    }
    if (hosting) {
      if (document.hidden) return;
      if (p.type === "leave" && admitted.has(id)) {
        absent.set(id, "Left");
        admitted.delete(id);
        send(id, { type: "left", token: p.token });
        render();
        return;
      }
      if (
        p.type === "hello" &&
        p.secret === secret &&
        typeof p.name === "string" &&
        p.name.trim()
      ) {
        if (table!.seats.some((s) => s.id === id)) {
          heard(id);
          admitted.add(id);
          if (nostr && p.revision === table!.revision)
            send(id, { type: "current", revision: table!.revision });
          else send(id, { type: "state", table: table! });
        } else if (table!.started && table!.lateLocked) send(id, { type: "locked" });
        else if (declined.has(id)) send(id, { type: "declined" });
        else {
          requestTimes.set(id, Date.now());
          send(id, { type: "waiting", hand: !!table!.poker?.hand });
          if (!requests.has(id)) {
            log("Join request received");
            requests.set(id, p.name.trim().slice(0, 24));
            render();
          }
        }
      } else if (
        p.type === "move" &&
        admitted.has(id) &&
        p.move &&
        typeof p.move.id === "string"
      ) {
        heard(id);
        const m = p.move;
        void commit((l) => move(l, id, m), id, m.id);
      }
    } else if (id === host) {
      if (p.type === "removed" && Number.isSafeInteger(p.revision) &&
          p.revision >= (table?.revision ?? 0)) {
        if (p.revision < restoredAt || p.revision < removedAt) return;
        removedAt = p.revision;
        ready = false;
        locked = true;
        sheet.close();
        say("Access revoked by host.");
        el("returnHome").hidden = !!table;
        renderRecovery();
        el("retry").hidden = true;
        render();
        return;
      }
      if (p.type === "restored" && removedAt >= 0 &&
          Number.isSafeInteger(p.revision) && p.revision > removedAt) {
        // This notice only updates the UI. A fresh host snapshot grants access.
        restoredAt = p.revision;
        say("Access restored.");
        renderRecovery();
        return;
      }
      if (removedAt >= 0 && p.type !== "state") return;
      if (p.type === "current" && (!ready || table?.revision !== p.revision))
        return;
      if (p.type === "current" && retryTimer === undefined) retryPending();
      if (timedOut) log("Host responding again");
      timedOut = false;
      last = Date.now();
      el("retry").hidden = true;
      if (!table && (p.type === "waiting" || p.type === "locked" || p.type === "declined")) {
        locked = p.type !== "waiting";
        el("returnHome").hidden = !locked;
        awaitingApproval = !locked;
        if (
          !el("status").textContent?.startsWith(tr("Waiting for host approval")) &&
          p.type === "waiting"
        )
          log("Host received request · awaiting approval");
        say(
          p.type === "waiting"
            ? (p.hand ? "Waiting for the hand to finish and host approval" : "Waiting for host approval")
            : p.type === "declined" ? "The host declined your seat request." : "Seats locked. No late joins.",
        );
      }
      if (
        !document.hidden &&
        p.type === "state" &&
        p.table?.room === room &&
        p.table.host === host &&
        Number.isSafeInteger(p.table.revision) &&
        p.table.revision >= 0
      ) {
        if (removedAt >= 0) {
          if (p.table.revision <= removedAt || p.table.blocked?.includes(me) ||
              !p.table.seats.some(s => s.id === me)) return;
          removedAt = -1;
        }
        // A newer broadcast can overtake the receipt for our own move.
        const stale = p.table.revision < (table?.revision ?? 0);
        const confirmed = !!pending && p.ack === pending.id;
        if (stale && !confirmed) return;
        const changed = !stale && (!ready || table?.revision !== p.table.revision);
        if (!stale) {
          if (!ready) log("Host snapshot received");
          table = p.table;
          cached = false;
          snapshotTime = Date.now();
          if (changed) {
            try {
              localStorage.setItem(guestKey, JSON.stringify({ table, at: snapshotTime }));
            } catch {
              el("storageWarning").hidden = false;
            }
          }
          locked = false;
          el("returnHome").hidden = true;
          awaitingApproval = false;
          ready = true;
        }
        if (confirmed && pending) {
          clearTimeout(retryTimer);
          retryTimer = undefined;
          if (!p.error) {
            if (pending.kind === "transfer") resetTransfer();
            else selectAmount(0);
          }
          pending = undefined;
          localStorage.removeItem(pendingKey);
        }
        if (changed || confirmed)
          say(
            p.error ||
              table!.history[0] ||
              (table!.started
                ? "Table started"
                : "Connected · Waiting for the host to start"),
          );
        if (changed || confirmed) render();
        if (!stale && retryTimer === undefined) retryPending();
      }
    }
  }
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleSync() {
    if (document.hidden || syncTimer !== undefined) return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      if (document.hidden) return;
      if (hosting && table) {
        for (const id of admitted) send(id, { type: "state", table });
      } else if (!hosting) {
        // A lost hello must not interrupt a ready guest's existing retry.
        if (!ready) {
          clearTimeout(retryTimer);
          retryTimer = undefined;
          retryDelay = 3000;
        }
        hello();
      }
    }, 150);
  }
  window.addEventListener("online", scheduleSync);
  el("rejoin").onclick = () => {
    if (hosting || ready || leaving) return;
    locked = false;
    timedOut = false;
    say("Rejoining table...");
    renderRecovery();
    if (!relay && !peers.has(host)) return location.reload();
    relay?.retry();
    hello();
  };
  el("retry").onclick = () => {
    // A disconnected WebRTC room has no channel for an application handshake.
    if (!relay && !peers.size) return location.reload();
    relay?.retry();
    scheduleSync();
  };
  const idleMs = 20000;
  setInterval(() => {
    if (locked || leaving) return;
    if (hosting && table && !document.hidden) {
      let changed = false;
      for (const [id, at] of requestTimes) {
        if (Date.now() - at < 60000) continue;
        requestTimes.delete(id);
        requests.delete(id);
        buyIns.delete(id);
        changed = true;
      }
      for (const s of table.seats) {
        if (s.id !== me && !absent.has(s.id) && Date.now() - (seenAt.get(s.id) ?? joinedAt) >= 60000) {
          absent.set(s.id, "No signal");
          changed = true;
        }
      }
      if (changed) render();
    }
    if (!hosting && !document.hidden) {
      if (!ready) renderRecovery();
      const interval = ready ? idleMs : awaitingApproval ? 12000 : 4000;
      if (
        !nostr ||
        (Date.now() - lastHello >= 4000 &&
          ((!ready && !awaitingApproval) || Date.now() - last >= interval || Date.now() - lastHello >= 24000))
      )
        hello();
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
      el("retry").hidden = false;
      render();
    }
  }, 4000);
  document.addEventListener("visibilitychange", () => {
    log(document.hidden ? "Tab hidden" : "Tab visible");
    if (!document.hidden) scheduleSync();
    if (!hosting && !locked) {
      ready = false;
      render();
      if (!document.hidden) {
        say("Refreshing table…");
      }
    }
  });
  render();
}
