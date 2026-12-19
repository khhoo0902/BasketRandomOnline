# Basket Random Online

Real-time online multiplayer lobby for Basket Random. The only one online server is located in Hong Kong. To get a low-latency experience, you can set up and deploy it to your own local host or online servers.

**Play online:** [https://khhoo0902.github.io/BasketRandomOnline/](https://khhoo0902.github.io/BasketRandomOnline/)

## Disclaimer

This is an unofficial, non-commercial fan project created for educational and personal use only. *Basket Random* and all original game assets, graphics, audio, and trademarks belong to their respective owners (**RHM Interactive / TwoPlayerGames**). This project is not affiliated with, endorsed by, or sponsored by the original creators. If you are a rights holder and would like any content removed, please open an issue or contact the repository owner.

## Features

- **Multiplayer Modes**: Play **1v1**, **1v2**, or **2v2** in public/private rooms, or join as a **Spectator**.
- **Ranked 1v1 & Elo Tiers**: Competitive First-to-10 matches with 10 rank tiers (*Rookie* → *Master*), global leaderboard, and full match history.
- **Custom Rooms**: Configure target score, halftime side switching, characters, arm lengths, courts, balls, and hoops.
- **Live Match Stats & Performance Score (PS)**: Tracks Long Goals (`LG`), Short Goals (`SG`), Assists (`AST`), Steals (`STL`), Blocks (`BLK`), Rebounds (`REB`), Turnovers (`TO`), and Own Goals (`OG`).
- **Social & PWA**: Accounts & guest play, friends list with online status & match invites, light/dark themes, and mobile/desktop support.

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Jump / Shoot | `W`, `Up Arrow`, or `Space` | Tap screen |
| Emotes / Reactions | `1` – `6` | On-screen emote bar |

## Project Structure

```text
├── index.html          # App shell, lobby, room, and HUD UI
├── style.css           # Light/dark themes and responsive layout
├── sw.js               # Service worker for PWA caching
├── scripts/
│   ├── online/         # Client networking, state interpolation, and lobby UI
│   └── ...             # Construct 3 runtime & game assets
└── server/
    ├── index.js        # HTTP + WebSocket server
    ├── room.js         # Room lifecycle, seating, matchmaking, and game loop
    ├── c3-headless.js  # Headless 60 Hz physics & match stats tracker
    ├── db.js           # Accounts, friends, Elo, tiers, and match history
    └── protocol.js     # Binary snapshot & input encoding
```

## Running Locally

### 1. Start the Game Server
```bash
cd server
npm install
npm start
```
The server runs on port `8080` by default (`PORT` env var supported).

### 2. Serve the Frontend
From the repository root, serve the static files with any local HTTP server, for example:
```bash
npx serve .
```
Then open the local URL in your browser.
