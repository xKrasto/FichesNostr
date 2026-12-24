# Prototype checks

## Local results

Node 22.14.0, Vite 8.4.5, Trystero 0.27.0, Edge 159.0.4402.78 and Playwright Core 1.66.1. The production build passed under /peerfiches/. Two isolated 375 × 740 browser contexts used an in-memory Nostr subscription and event fixture with real WebRTC. The fixture intercepts relay WebSockets only. It does not test public relay availability, filtering or rate limits.

The guest opened the fragment link, received approval and got 20/20 numbered replies with zero duplicates and a 15 ms first reply. Alice and Bob contributed 10 and 20. Both saw 90 and 110 after Bob won. The host reloaded and accepted another 20 from Bob. Ledger tests also passed for duplicate delivery, stale revisions, same-name seats, invalid amounts, locked seats and unauthorized or invalid awards.

## Runtime settings

The pinned trystero package re-exports @trystero-p2p/nostr 0.27.0. The relay list is wss://relay.damus.io, wss://nos.lol and wss://relay.primal.net with redundancy 3. ICE uses only stun:stun.cloudflare.com:3478. No TURN or application server. Signaling requires internet. Keep links private and omit fragments from logs and screenshots.

Each room uses a fresh identity per browser profile, stored in IndexedDB. The host saves balances and action receipts together. Losing host storage ends play. Guests cannot distinguish a permanently lost host from an unreachable one. Guests refresh every four seconds and pause on channel loss or after 20 seconds without a response. Hidden hosts pause game requests. Return to the host tab and use Retry pending move if needed.

## Pending physical checks

The current build bundles ICE candidates with the offer and answer. Allow 40 seconds for initial guest discovery with open relays. The host response timeout remains 20 seconds. A live test with two local Edge contexts and public relays confirmed bundled candidates and open channels on both sides. Phone connectivity remains unverified.

Use a private HTTPS origin trusted and reachable by both phones serving the build under /peerfiches/. A localhost QR points back to the scanning phone. Plain HTTP on a LAN address lacks the required secure browser context.

- Swap iPhone Safari and Android Chrome host roles. Try camera QR and copied link. Record OS, browser, network, time to connect, first reply, missing or duplicate replies and selected ICE candidate types from WebRTC diagnostics. Require 20/20 with no duplicates.
- Repeat on shared Wi-Fi, separate networks and Wi-Fi versus cellular. Try isolated clients and blocked relays. Check timeout and retry. Record failures before reconsidering TURN.
- Disable cellular and remove the uplink while preserving Wi-Fi. Test an established channel and a new join separately. Lock each screen, resume and confirm a fresh table before moving.
- Replay the README game. Interrupt Bob’s acknowledgement and retry the pending move. Verify pot 30. Race contributions and expect one stale rejection. Check guest award refusal, duplicate display names, a third seat before start, locked rejection, approved late joining, kicking a player and host reload. Confirm totals on every device.
