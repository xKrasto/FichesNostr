<img src="assets/icon.svg" width="64" height="64" alt="">

# FichesNostr

A shared tray of virtual chips for friends playing around a table or on a call. Open a link, pick a name and play from a phone or laptop. No accounts, payments or cash value.

[Open FichesNostr](https://xkrasto.github.io/FichesNostr/) · New tables default to encrypted Nostr messages. Choose WebRTC when creating a table to try direct connections instead. The invite selects the same mode for guests. Keep the host tab visible.

## GitHub Pages

The public source lives on `main`. Run `npm ci` and `npm run build:pages` to build for `/FichesNostr/`. Publish the contents of `dist-pages/` and an empty `.nojekyll` file at the root of `gh-pages`. Pushing source alone does not update the site.

The optional Windows LAN preview uses `node lan.mjs` after a local build. Set `LAN_HOST` to the LAN IP and supply a matching certificate and key in `%LOCALAPPDATA%\PeerFiches` as `lan.crt` and `lan.key`. Keep the private key outside this repository.

## Run locally

With Node 22.14 or newer, run `npm ci`, `npm run build` and `npm run preview`. Open http://localhost:4173/peerfiches/ in two separate browser profiles. Create a table, copy the link into the other profile and approve the guest. Keep the host tab visible. Reload the same tab to resume. Use one tab per player and table.

Run `npm test` for ledger tests. With preview running on port 4173 and Microsoft Edge installed, run `npm run smoke` for the two-browser test. See [local results and phone checklist](docs/checks.md).

## Recover a session

Reopen the original invite in the same browser profile and enter your name. The browser allows one active tab per table in that profile. Close the other tab and retry if the table is already open. Use HTTPS or localhost with Web Locks support.

After the production app has loaded online and cached its files, a guest can reopen the link offline. Choose **Last known standings** to inspect saved balances. Play stays disabled until the host answers. An unconfirmed move is saved before sending and retried with its original ID and table revision. Choosing **Leave table** stops future retries. A move already sent may still count. Leave the browser's site data intact for recovery. Private browsing, storage eviction or switching devices can lose saved data.

Choose **Table settings ? Session summary ? Export summary (JSON)** to save player names, funding, stacks, net changes, the unassigned pot and recent moves. Hosts also get a transaction log of moves and late buy-ins recorded from this version onward. Guest exports flag unconfirmed moves and offline results. Files contain player names, so share them carefully.

## Poker

Start a table with at least two funded seats and an empty pot. Select **Poker**, enter both blinds (or leave both at zero), then choose **Start hand**. The dealer (D) rotates between funded seats. Heads up, the dealer posts the small blind. Without blinds, action starts left of the dealer.

Deal cards yourself. The app advances through preflop, flop, turn and river as bets are matched. **Raise to** is the total for this betting round, including chips already committed. A short stack can call all-in or post a partial blind. Players with chips can continue betting.

At showdown, uncalled chips go back to the bettor. Award the main pot first, then each side pot in order. Each pot lists its eligible players and can be split independently. Folded chips stay in the pots. For example, contributions of 20, 50 and 50 create a 60-chip main pot for all three players and a 60-chip side pot for the two who contributed 50.

At showdown the host selects the winner or winners. If everyone else folds, the remaining player is preselected. A hand with an empty pot ends automatically when betting finishes. Adjust balances and rebuy between hands. Switching out of poker ends the hand and keeps the pot for manual distribution.

## Ordered turns

After starting, the host can switch **Play mode** between free play and ordered turns without changing balances or the pot. Ordered turns begin at seat 1 and wrap around in seat order. The host can change seat order before starting or during a game from **Reorder players**; table positions, turns, dealer and blinds follow the same players. Adding chips to the pot, sending chips or passing advances one seat. A player with an empty stack can pass. Awards and balance changes leave the turn in place.

In solo mode the active player changes automatically. In multiplayer, **Take over turn** lets the host make one move for the current player using that player's stack. History identifies moves made by the host. The first valid move received for that turn counts.

## AFK

Each player can tap **🚽 AFK** to mark themselves away and show a toilet marker on their seat. Tap **🚽 Back** to clear it. In solo mode the current **Playing as** player is toggled. AFK does not change chips, turns or betting automatically; the host can still take over a turn.

## Seat actions and payouts

On the table, each seat's main number is that player's contribution to the current pot and the smaller number below is their total stack. Poker contributions cover the current hand; free-play contributions accumulate until the pot is awarded. Tap a seat to see its contribution, stack and available actions. In solo free play, choose **Play as this player** to switch stacks. Hosts can adjust a stack, record a rebuy or take over the current turn when allowed.

Choose **Award** and tap the eligible seats on the table. Tap again to deselect. Winners get equal whole-chip shares. Odd chips stay in the pot. In poker, remainders from the main and side pots carry into the next hand’s main pot. **Confirm payout** distributes only the displayed pot. Repeat for each side pot.

## Direct transfers

Open **Send chips**, choose another seat and tap fiches to build the amount. Review both stacks before sending. In solo mode, **Playing as** selects the sender. Transfers appear in recent moves and leave the pot unchanged.

## A first game

1. Alice creates a table with 100 chips per person. Bob scans her QR code or opens the invite. Alice approves him and starts the game.
2. Alice puts 10 into the pot and Bob adds 20. Both screens show Alice 90, Bob 80 and pot 30.
3. Alice awards the pot to Bob. Both screens show 90 and 110, with the award in the history. Friends decide the winner themselves.

After play starts, the host can open **Adjust balance or rebuy** to add or remove chips from a stack. Rebuys default to the starting stack and can be customized. Each change updates the table total and recent moves while leaving the pot intact. Solo mode has the same controls.

The host manages the table. Cards and host migration are outside the app.

- [Networking decision](docs/networking.md) explains what can run on a static site.
- [First prototype and test plan](docs/prototype.md) defines the smallest useful experiment and the rules for keeping balances consistent.
- [Existing projects](docs/existing-projects.md) compares chip apps and links to offline QR pairing research.

## Joining after play starts

The host can set **Late joining** in the lobby or table settings. **Allowed** is the default and requires host approval. Share the existing link or use **Invite players** in settings. Review the requested name and identity suffix, choose a starting stack and approve or decline. The stack defaults to the original buy-in and counts as new funding. The pot, existing balances and current turn stay unchanged. New players join at the end of the order. Poker requests wait for approval until the hand is settled. Adding a player clears undo for the preceding move.

**Locked** stops new requests while existing players can reconnect. Anyone who saw the locked message can reopen the invite after the host enables approval.

To kick a player during play, select their seat and choose **Kick player**. The host can take over their turn or select **Allow rejoin** so they can tap **Rejoin table** in their existing tab or reopen the original invite. Their chips and bets remain at the table. They sit out future poker hands until restored. The block applies to their saved browser identity. Review new requests even if the name looks familiar.
