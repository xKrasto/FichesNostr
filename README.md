<img src="assets/icon.svg" width="64" height="64" alt="">

# PeerFiches

A shared tray of virtual chips for friends playing around a table or on a call. Open a link, pick a name and play from a phone or laptop. No accounts, payments or cash value.

[Open PeerFiches](https://xkrasto.github.io/FichesNostr/) · New tables default to encrypted Nostr messages. Choose WebRTC when creating a table to try direct connections instead. The invite selects the same mode for guests. Keep the host tab visible.

## GitHub Pages

The public source lives on `main`. Run `npm ci` and `npm run build:pages` to build for `/FichesNostr/`. Publish the contents of `dist-pages/` and an empty `.nojekyll` file at the root of `gh-pages`. Pushing source alone does not update the site.

The optional Windows LAN preview uses `node lan.mjs` after a local build. Set `LAN_HOST` to the LAN IP and supply a matching certificate and key in `%LOCALAPPDATA%\PeerFiches` as `lan.crt` and `lan.key`. Keep the private key outside this repository.

## Run locally

With Node 22.14 or newer, run `npm ci`, `npm run build` and `npm run preview`. Open http://localhost:4173/peerfiches/ in two separate browser profiles. Create a table, copy the link into the other profile and approve the guest. Keep the host tab visible. Reload the same tab to resume. Use one tab per player and table.

Run `npm test` for ledger tests. With preview running on port 4173 and Microsoft Edge installed, run `npm run smoke` for the two-browser test. See [local results and phone checklist](docs/checks.md).

## A first game

1. Alice creates a table with 100 chips per person. Bob scans her QR code or opens the invite. Alice approves him and starts the game, locking the roster.
2. Alice puts 10 into the pot and Bob adds 20. Both screens show Alice 90, Bob 80 and pot 30.
3. Alice awards the pot to Bob. Both screens show 90 and 110, with the award in the history. Friends decide the winner themselves.

Start with a single shared pot and a trusted host. Leave cards, betting rules, side pots, late joins and host migration for later.

- [Networking decision](docs/networking.md) explains what can run on a static site.
- [First prototype and test plan](docs/prototype.md) defines the smallest useful experiment and the rules for keeping balances consistent.
- [Existing projects](docs/existing-projects.md) compares chip apps and links to offline QR pairing research.
