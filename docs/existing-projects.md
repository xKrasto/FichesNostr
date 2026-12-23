# Existing projects and what to test

The closest match is [PocketPoker](https://github.com/k1bot2026/PocketPoker). Its Assistant mode keeps cards physical and lets the dealer choose the winner. Its README describes a browser PWA with QR or room-code entry, WebRTC and host migration. The [room code](https://github.com/k1bot2026/PocketPoker/blob/main/src/net/room.ts) imports Trystero's MQTT adapter and passes [runtime TURN configuration](https://github.com/k1bot2026/PocketPoker/blob/main/src/net/turn.ts). A room invite still depends on signaling infrastructure. Support for TURN says nothing about whether a particular session uses a relay.

Two product references worth trying with a deck:

- [Chipless](https://playchipless.com/digital-poker-chips) describes QR or room-code entry and betting on phones. Compare how quickly a new player can place a first bet.
- [Chips of Fury](https://chipsoffury.com/virtual-poker-chips/) automates betting rounds and pot calculations in Chips Only mode. Compare that with a free-form shared pot for games other than Hold'em.

Neither product page establishes offline or relay-free operation. These findings come from documentation and source inspection. No live multiplayer session was tested.

## Build independently

Start PeerFiches from scratch using [Trystero with Nostr](networking.md). PocketPoker implements Hold'em betting rounds, hand evaluation and side pots. PeerFiches needs a shared pot and a manual award for any card game. A fork would also require replacing its MQTT configuration and checking what state survives reconnects.

No explicit reuse license was apparent in the [repository root](https://github.com/k1bot2026/PocketPoker) or [package manifest](https://github.com/k1bot2026/PocketPoker/blob/main/package.json) at review time. [GitHub explains the difference between forking and reuse rights](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository). Use the project as a product reference and write original code and assets.
