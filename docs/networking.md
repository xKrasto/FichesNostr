# Networking decision

## Nostr gameplay experiment

New tables default to signed ephemeral Nostr events (kind 21111) via nostr-tools 2.26.1. Each room uses fresh per-browser keys stored in IndexedDB. Invitations carry the 64-character host public key. Older 22-character host IDs still select Trystero. No WebRTC connection is created in Nostr mode.

Guests send requests to the host. The host sends each approved guest a separate NIP-44 v2 encrypted snapshot. Relays see public keys, timing and ciphertext sizes and could retain events. Keep invitation links private. Relay availability and delivery are best effort. Both transports retry a pending move with its original ID and revision using jittered backoff capped at 30 seconds. A guest restores the pending move from local storage after reopening the same invite in the same profile and retries after syncing with the host. A secondary relay reconnecting while another stays open leaves the retry schedule intact. The host ledger handles duplicate actions. Device clocks should be within 90 seconds.

### Traffic and recovery

State changes are pushed immediately. After 20 seconds without updates, the next four-second timer tick sends a revision check. If revisions match, only a short confirmation returns. A missed update can therefore take about 20?24 seconds to repair when the table is otherwise idle. Without a reply the guest retries and pauses moves after about 32?36 seconds of silence. Returning to a visible tab requests a full snapshot immediately.

Guests waiting for approval check back after 12 seconds. Locked guests stop polling. Duplicate and rejected moves return a snapshot only to the sender. WebRTC keeps its existing direct-channel refresh interval.

## Presence and seat access

The host tracks guest check-ins and moves in memory. Active Nostr guests check in at least every 24 seconds while visible, even during continuous play. After 60 seconds of silence the host sees **No signal**. A direct channel closing can show this sooner. The next check-in clears the indicator. Voluntary AFK is independent. A missing signal never folds a hand or advances the turn.

Guests can leave from the lobby, table settings or the disconnected view. A connected guest waits up to 1.5 seconds for the host to acknowledge departure. Leaving offline only exits locally. The host keeps the seat and chips, and the same identity can return through the invite. A pending action can still have counted.

Before play, **Remove** deletes the lobby seat and blocks that identity for this table. During play, the host can select a seat and **Kick player**. The host keeps the seat, turn, stack, committed bets and payout eligibility, and can take over the turn or use **Allow rejoin**. The player can then tap **Rejoin table** or reopen the original invite. Play stays disabled until the host confirms the restored seat. Access changes persist across host reloads and gameplay undo.

Disconnected guests can inspect the last standings in their open tab. After 90 seconds without a host reply, the reconnecting view says **Host unreachable**. It keeps checking for the host. The last snapshot may be stale and cannot settle the table. The guest stores its latest accepted snapshot locally, keyed by invite fingerprint and player identity. A built service worker caches only the application shell for offline reopening. Saved results are read-only until a fresh host snapshot arrives.

Web Locks serialize table ownership within one browser profile and origin. They do not coordinate devices or transfer host authority. The host writes transaction history alongside the ledger in IndexedDB. Only the recent history window travels in snapshots. Exported JSON omits room credentials, player keys and pending move contents.

## Original WebRTC mode

Use [Trystero](https://github.com/dmotz/trystero) with its Nostr signaling adapter and direct WebRTC data channels for the first browser prototype. Choose Nostr explicitly. Pin the tested versions and record the effective relay and ICE configuration. No dedicated backend or TURN service is planned.

## Joining a table

1. Serve a static TypeScript app built with Vite from [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages). Set the build base to the repository path.
2. The host generates a fresh, unguessable room invitation. Put the room details and host identity in the `uuid` query parameter (`?uuid=...`). Encode that same link in a QR code. Treat it as private and keep it out of logs. Older `#...` invite links are still accepted and rewritten to `?uuid=...`.
3. Guests scan once or open the link. Trystero exchanges connection details through public Nostr relays. Friends need internet access to join and may need it to reconnect. No personal Nostr account is planned.
4. Once a direct channel opens, the host approves the guest. The host accepts moves and publishes the authoritative table snapshot over WebRTC. Keep balances and moves out of Nostr events.

Trystero may connect peers in a mesh. The host's role is to order moves, independent of which peers have transport connections. Guests must accept snapshots only from the invited host. See the [ledger and reconnect rules](prototype.md).

## Failure modes to test

- Public Nostr relays can be unavailable or rate-limit requests. Show a timeout and retry option. Distinguish discovery, connecting and waiting for host approval where observable.
- [STUN and TURN](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols) serve different purposes. STUN helps discover addresses. TURN forwards traffic. Without TURN, some networks will fail even after successful signaling. Same Wi-Fi is optional and client isolation can block local connections.
- Losing internet may leave an established local channel usable. Check actual channel health before freezing controls. Never assume a disconnected guest can rejoin offline.
- Screen lock or browser suspension can interrupt the host. Pause moves until the host returns and sends a fresh snapshot.

## Deferred alternatives

[Manual QR signaling](qr-research.md) could support offline setup with preloaded clients. Revisit only if friends need to start games without internet. The [Pear mobile approach](https://github.com/holepunchto/pear-docs/blob/main/guide/making-a-bare-mobile-app.md) remains an option for native distribution. Its [DHT WebSocket bridge](https://github.com/holepunchto/hyperswarm-dht-relay) adds a separate service for browsers. Neither approach is part of the first prototype.
