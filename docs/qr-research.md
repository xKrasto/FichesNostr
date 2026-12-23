# Offline QR signaling for PeerFiches

Deferred experiment only. The [current plan](networking.md) uses a single invite and Nostr signaling. For offline setup, try two scans on a shared LAN. Device A displays its offer. B scans it and displays an answer for A to scan. Gather ICE candidates before rendering each code so neither device needs a separate signaling channel. Show “Connected” only when the data channel opens.

## What existing projects demonstrate

- [bit-r/libp2p-webrtc-qr-code](https://github.com/bit-r/libp2p-webrtc-qr-code) signs and compresses both descriptions with DEFLATE, then uses animated QR frames if a payload is too large. The authors measured 933 characters for one host-only offer and 1,057 with STUN. Treat these as examples, not capacity guarantees.
- [Qivex/webrtc-via-qr](https://github.com/Qivex/webrtc-via-qr) separates host and responder logic from QR rendering and scanning. This lets PeerFiches test the signaling exchange independently of camera hardware.
- [vbocan/webrtc-oob-pairing](https://github.com/vbocan/webrtc-oob-pairing) uses a workstation QR and a phone audio reply. The authors report five successful host-to-host pairings in five trials with external DNS denied. Audio offers an option for camera-less laptops but adds microphone access.

## First acceptance test

Preload both clients, disconnect the router's internet uplink, and use host candidates only. Exchange a fiche between two physical devices. Repeat with LAN client isolation enabled and verify that the UI reports a connection timeout separately from a failed scan. QR conveys connection details. The devices still need a working network path.

These findings come from project documentation. PeerFiches device tests remain pending.
