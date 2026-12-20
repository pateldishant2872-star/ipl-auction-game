# IPL Auction Arena – 280 Player / 4 Round Build

Responsive IPL-style auction game with Single Device and Play vs AI modes.

## Player pool
The game embeds the exact 280 entries from the supplied player CSV: 70 each in Lists A, B, C and D.

## Round prices
- Round 1 / List A: ₹2 Cr
- Round 2 / List B: ₹1 Cr
- Round 3 / List C: ₹50 Lakh
- Round 4 / List D: ₹30 Lakh

The auction advances through all four lists in order and ends after Round 4. Unsold and skipped players are not moved to a fifth round.

## Run locally
Install Node.js 18+ and run `npm install`, then `npm start`; or double-click `START_GAME.bat` on Windows. Open `http://localhost:3000`.

Online multiplayer is not deployed yet. The next step is to deploy the Node/Socket.IO server to a hosting provider.
