# First prototype

## 1. Prove the connection before building the table

Build a static page with Create, Join and Ping. Use the [Trystero and Nostr configuration](networking.md). Generate a one-scan invitation and a copyable link. Run the production build under a repository subpath. Check that the selected signaling adapter is Nostr and that no TURN servers are configured.

Test Safari on an iPhone and Chrome on a second device. Swap host roles. Try shared Wi-Fi, separate networks and Wi-Fi versus cellular. Record browser and dependency versions, time to first reply, failures and the selected ICE candidate types. Never log invite secrets.

Require 20 numbered round trips with no missing or duplicate replies on a reachable network. Verify reconnection after screen lock. Disconnect the internet uplink while preserving Wi-Fi and disabling cellular data. Record whether existing peers can still ping and whether a new guest can join. Test unreachable relays and isolated clients for clear timeout and retry behavior. Document failed network combinations before deciding whether TURN is worth adding.

## 2. Add a small, transport-independent ledger

Route game actions through the host even if Trystero opens other peer connections. Every guest talks to the host. A trusted host orders actions and broadcasts a complete snapshot after each accepted change. For a small table this makes reconnects simple. A malicious host can cheat.

- Generate a fresh invitation secret for each room. Check it before admission, require host approval and bind each seat to its returning peer identity. A display name is cosmetic. Anyone who receives the link can request admission.
- Store room ID, revision, roster, integer balances, pot and recent actions. At start, total chips equal starting stack times player count.
- A move includes room ID, unique action ID, expected revision, kind and amount or recipient. Derive the actor from the connection. Only the actor may contribute their own chips. Only the host may award the entire pot to a seated player.
- Check duplicate action IDs before revision checks. A retry returns the prior result without another debit. Reject stale moves with a fresh snapshot and ask the player to retry deliberately. Reject invalid recipients, empty awards, non-positive or fractional contributions, unsafe integers and overdrafts.
- After every move require nonnegative balances and an unchanged sum of stacks plus pot. Increment revision once and ignore older snapshots on clients.
- Save the host state and processed IDs together in IndexedDB before acknowledging. On disconnect freeze controls. Reconnect with the same identity and fetch the latest snapshot. If host storage is lost the session ends.

## 3. Verify with friends

Replay the README game on two phones. Resend Bob's contribution after dropping its acknowledgement and confirm the pot remains 30. Race two contributions at the same revision and verify one is rejected as stale. Try awarding from a guest. Reload the host, reconnect and check that all screens agree. Test with a third player who shares a display name.

Only after these tests consider home-screen installation, nicer chip denominations or an APK.
