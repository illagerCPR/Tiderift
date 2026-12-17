<div align="center">
  <img src="res/logo-tiderift-js-edition.png" alt="Tiderift — JavaScript Edition" width="600">
</div>

<div align="center">

[![CI](https://github.com/illagerCPR/Tiderift/actions/workflows/ci.yml/badge.svg)](https://github.com/illagerCPR/Tiderift/actions/workflows/ci.yml)
[![Docker Image](https://github.com/illagerCPR/Tiderift/actions/workflows/docker.yml/badge.svg)](https://github.com/illagerCPR/Tiderift/actions/workflows/docker.yml)
[![Deploy Pages](https://github.com/illagerCPR/Tiderift/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/illagerCPR/Tiderift/actions/workflows/deploy-pages.yml)

[![Release](https://img.shields.io/github/v/release/illagerCPR/Tiderift?include_prereleases&label=Release)](https://github.com/illagerCPR/Tiderift/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%E2%89%A518-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Three.js](https://img.shields.io/badge/Three.js-r160-black?logo=three.js&logoColor=white)](https://threejs.org/)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)

</div>

<div align="center">

[简体中文](README.md) · **English**

</div>

A web-based 3D sandbox game: a pure front-end voxel world built on **Vite + Three.js**, with **local saves** and **LAN multiplayer**. The worldbuilding notes live in [`docs/worldview.md`](docs/worldview.md) (Chinese).

- Three game modes: **Creative / Survival / Spectator**, with multiple local save slots
- **Endless world**: plains, mountains, deserts, snowy tundra and more, caves and lava lakes; the same seed always produces the same world
- **Generated structures**: villages and villagers (with trading), strongholds, loot chests — identical on every client in multiplayer
- **Multiple dimensions**: Overworld / Nether / End / Aether, connected by portals you build yourself
- **Building and survival**: 240 block states, 150 items, crafting, inventory and hotbar, food and hunger, tools and armour, redstone circuits, command panel
- **Combat**: hostile mobs and a boss (the Wither), bows, iron golems, beacons, shulker boxes
- **Audio and visuals**: voxel lighting with a day/night cycle, particles, procedural sound effects and music, a panorama main menu, water and weather presentation
- **Interface**: 11 languages (Arabic included, with RTL layout), settings panel, block and item icons, 3D models for held items and remote players
- **LAN multiplayer**: a room server plus same-seed worlds, syncing blocks, players, chat and combat in real time (see below)
- **Extra content (optional modules)**: pick the **Industry** and/or **Magic** storyline before creating a world — both off by default and fixed once the world exists (see below)

---

## Quick start

### Requirements

- Node.js 18 or newer (development and CI are verified on Node 26)
- npm

### Install dependencies

```bash
npm install                    # front-end dependencies (three / vite)
npm install --prefix server ws # LAN server dependency
```

### Start the dev server

```bash
# Windows (PowerShell)
.\start.cmd start      # starts → http://127.0.0.1:5173
.\start.cmd stop
.\start.cmd restart
.\start.cmd status

# Linux / macOS
./start.sh start       # default action, the argument can be omitted
./start.sh stop
./start.sh restart
./start.sh status
```

Open `http://127.0.0.1:5173` in a browser to start playing single-player.

### Production build

```bash
npm run build          # output goes to dist/
npm run preview        # preview the build output
```

---

## Extra content: Magic Realism (optional modules)

The extra-content chapter is called **Magic Realism**: after the tide receded, people pressed the tide into pipes and drive shafts while letting it replay itself inside echoes — each storyline stands on its own, and a small amount of crossover appears only when both are enabled.

Before creating a new world you can enable the **Industry** and **Magic** modules in the "Extra Content" screen: all off by default (the original experience), one of them, or both. **This cannot be changed after the world is created** — it is not a toggle, it is a rule of that world.

- Save slots, import summaries and multiplayer room info all show the "Industry / Magic" badges; the pause menu only displays them, it cannot change them.
- In multiplayer the room's module list is decided by **whoever creates the room**; joiners follow automatically. Re-creating a room with the same name or joining an existing room never overwrites it.
- In a world where a module is off, that module's blocks and items never appear, cannot be crafted or placed, and the server rejects writes for them.
- Old saves and old rooms always keep the original experience (a missing field is read as "everything off").

### Industry: Tideworks

Use fuel, heat, water and mechanical transmission to turn scattered camps into workshops that keep producing.

| Block | Purpose |
|---|---|
| **Tide-pressure boiler** | Insert fuel (coal, charcoal, planks…) and a **bucket of water** to light it; produces tide pressure. The empty bucket is returned — take it out and add water again to keep burning |
| **Drive shaft** | Automatically links into a mechanical network across adjacent faces; the network's supply and demand set the speed of every machine in it |
| **Crusher** | Crushes cobblestone into gravel and gravel into sand; every 8 outputs additionally drop 1 flint or clay ball |
| **Cutter** | Turns one log into 6 planks (hand-crafting gives 4), bone into bone meal and stone into stone bricks; costs more tide pressure than the crusher |
| **Clutch gate** | Sits in the middle of a shaft as a switch: **redstone wins** (power always disconnects it); with no signal it follows the manual lever. Disconnecting it is the same as cutting the shaft |
| **Pressure gauge** | A read-only meter: right-click to read the network's pressure, demand, efficiency, node count, boilers burning and machines running, plus the **cut location** (which gate is open) |
| **Filter hopper** | A hopper plus one filter slot: **whatever sits in the last slot is the only thing it moves** (both in and out); leave it empty for a normal hopper |
| **Harvester** | Blade faces the field, output faces the chest: harvests only the single ripe crop in front of it and writes the produce directly into the chest / hopper / shulker box **behind** it |

How to play: build a boiler → connect machines with drive shafts → **right-click a machine to open its screen**: click items in your inventory to insert, click machine slots to take out. The screen shows inputs / main output / by-product, the recipe list, pressure supply and demand with efficiency, crafting progress, and the reason it stopped (no input, no pressure, output full…). Sneak (Shift) + right-click is a quick insert/take without opening the screen. Right-click a clutch to toggle it directly; hook up a lever to control a whole line with redstone.

When pressure is short the whole shaft slows down together; remove the boiler and the network stops; cut one shaft section and only that branch is affected. By-products go into their own slot (they never stack with the main output); when the by-product slot is full only that one craft is dropped — the main output is never swallowed.

**Logistics and automation**: put a filter hopper in a hopper chain to split flows (for example, let only gravel through and keep bread upstream). It moves on the existing hopper beat, at most one stack per beat, and leaves goods in its own buffer when the chest is full — nothing is lost or duplicated. The harvester is made for unmanned farms: face one ripe wheat block, attach a chest behind it, and it harvests and stores by itself. Both machines **do not consume tide pressure** (they are passive automation, like hoppers), so a small farm does not need a boiler first.

Two limits **refuse placement** instead of silently truncating: at most 512 tidework blocks per room (per dimension in single-player), and at most 128 nodes per mechanical network — if the section you are attaching would push the shaft past 128, placing it is rejected with a hint.

While exploring you may find a **Tideworks ruin**: a half-collapsed brick workshop with a broken shaft, two torches, a chest (iron / copper / coal / redstone, with a bucket guaranteed) and a ruin stele describing tidework dimensions. The ruin only gives provenance, materials and a form reference — **the machines themselves can be crafted from recipes**, so you can play the whole production line without ever visiting it.

### Magic: Echoes of the Four Tides

The "echoes" left in starmarrow, tidefire, rainwater and the tideless boundary after the tide split can be briefly replayed through a focus. The four realms each hold one focus, and **all four can be crafted from basic materials without any Industry**.

| Item | Purpose (right-click to cast, hold to charge) |
|---|---|
| **Echo table** | Right-click and spend **1 level of experience** to tune out 25 echo points (echo is the casting cost, capped at 100, and regenerates very slowly out of combat) |
| **Echo dust** | Ground from starmarrow (1 starmarrow → 2); the shared material of the echo table and all four focuses |
| **Wind-tide focus** | 4 feathers + echo dust · **Windstep**: a short dash along your line of sight (blocked by walls, never through them), followed by a brief slow fall |
| **Fall-tide focus** | 4 blaze powder + echo dust · **Ember arrow**: a scorching bolt in a straight line that only harms creatures — it never ignites terrain and never explodes blocks |
| **Rain-tide focus** | 4 bank mud + echo dust · **Return tide**: restores your health and briefly grants a layer of protection (never above the health cap, never healing into overflow) |
| **Tideless focus** | 4 ender pearls + echo dust · **Fold step**: a short blink to a visible landing spot (never across dimensions, never through walls, never into unloaded or solid space) |

**Charging**: holding right-click builds force (full in about 1 second) and only releasing casts — the fuller the charge, the stronger the effect (longer dash and blink, higher ember damage, more healing, longer protection), while **the echo cost and cooldown stay the same**; a single click is the basic effect. While charging, a progress bar appears above the echo bar.

The echo bar sits to the left of the hotbar; insufficient echo (red), cooldown (white) and invalid target (amber) each pulse and show a hint, and both casting and failure have sound effects. **All four lines can be played on their own**: even with Industry off you can craft every focus and finish this path.

**Echo ruins and advanced focuses**: each realm keeps a site that is still replaying — the **Rain Scar shrine** in the Overworld, the **Ember Scar shrine** in the Nether, the **Wind Sigil platform** in the Aether and the **Tideless Stillness** in the End. Each has an echo stele (explaining what that tide is replaying) and a chest that always contains an **echo shard**. Shards have no recipe and can only be found in ruins; combine a shard with a basic focus to inscribe that tide's **advanced focus** — **one shard is enough for exactly one focus, so which tide you inscribe first is your call**.

| Advanced focus | Difference from the basic version |
|---|---|
| **Wind-ferry focus** | Shard + wind-tide focus · **Windferry**: 10-block dash with a longer, slower fall (drift long enough to look down) |
| **Ember ring focus** | Shard + fall-tide focus · **Ember ring**: 12 direct damage, and on hit a ring of embers splashes out (up to 2 more mobs take 5; mobs only — no block damage, no player damage) |
| **Tide ward focus** | Shard + rain-tide focus · **Tide ward**: heals 10, grants Resistance II and clears Wither |
| **Long fold focus** | Shard + tideless focus · **Longfold**: a 14-block blink (18 at full charge) with a longer landing cushion |

Advanced focuses **do not replace the basic ones**: all four cost more echo and have longer cooldowns, so the basic versions are still the everyday choice. Reading an echo stele also records that site's **form as a blueprint** (B key screen), so you can rebuild it elsewhere; the journal records "echo ruin" discovery progress as well.

### Both enabled: where Tideworks and Echoes meet

Industry and Magic are each playable on their own; **only in a world with both modules enabled** do they connect. That crossover is about efficiency and automation and unlocks no exclusive content — with either module off, none of the following appears, can be placed, or will run.

| Crossover | How to use it |
|---|---|
| **Rune press** | An iron shell under pressure, a drive shaft to run it, echo dust for the die face. Insert **one basic focus + one echo shard**, apply tide pressure, and 5 seconds later an advanced focus comes out (1:1, no duplication, no by-product). Inscribing by hand at a crafting table is still instant — the machine buys you "nobody has to stand here" |
| **Wind-pressure overload** | Hold a **wind-ferry focus**, aim at a **tidework machine** (a drive shaft does not count), right-click: spend 18 echo to make that shaft work at **1.5× speed for 20 seconds** (tide pressure cost unchanged). Aiming at empty space or a shaft still casts Windferry |

Wind-pressure overload is a **bounded buff**: the same shaft only accepts it once (no stacking, no timer refresh), at most 8 shafts can be active per dimension, it expires on its own, and switching dimension or loading a save clears it; removing a machine also voids the overload attached to it. The pressure gauge gains one extra line "Wind overload: N s left (×1.5)" — that is the only readout for this crossover; there is no third HUD.

---

## LAN multiplayer

> The server only manages rooms, arbitrates the block ledger, relays messages and owns the clock; each client simulates the world locally from the same seed and only syncs the changes. Already supported: shared building, player movement and PvP, death and respawn, day/night, chat, dropped items, mob and redstone sync, multiple rooms and automatic reconnection, spectating, switching rooms in-world, an admin panel, whitelist and op permissions, automatic backups and rate limiting.
>
> Multiplayer **never writes local saves**: the world is persisted by the server, and player profiles are stored by the server too.

### 1. Build and start the room server

The room server also hosts the built client on the same origin (port 3001), so other computers on the LAN do not need Node and do not need to reach the Vite dev server (which only listens on localhost 127.0.0.1):

```bash
npm run build            # writes dist/, hosted by the room server

# Windows (PowerShell)
.\start.cmd server       # → client http://<host-ip>:3001/ , WebSocket ws://0.0.0.0:3001/ws
.\start.cmd server-stop

# Linux / macOS
./start.sh server        # automatically runs npm install under server/ when dependencies are missing
./start.sh server-stop
```

> On Windows the first listen may raise a firewall prompt; allow TCP 3001.

### 2. Create / join a room

1. The host opens `http://<host-ip>:3001/` (or `http://127.0.0.1:3001/` locally), goes to **LAN Game**, fills in a **nickname** and **room name**, then clicks **Create Room** (this decides the room's world seed).
2. Other players on the LAN open the same address `http://<host-ip>:3001/`, fill in a nickname and the **same room name**, then click **Join Room** (the server address is filled in automatically from the page host).
3. Once in the same world you can build together and see each other; press **T** to chat.

> For local development you can still run `start.* start` and open `http://127.0.0.1:5173` (local machine only) for single-player or local testing; for LAN play with other computers use the port-3001 same-origin URL above or Docker.

> The same room name means the same world; different rooms are fully isolated. The server saves every room under `server/world/` and restores it automatically when you join a room with that name after a restart; to play a different world, use a different room name.
>
> In-game commands: `/rooms` lists rooms, `/seed` shows the seed, `/room <name>` switches rooms (keeping the connection), `/rebuild` (host) rebuilds the world, `/msg` sends a private message, `/team` manages teams, `/help` lists everything.
>
> In survival mode mining drops physical item entities (they vanish after 5 minutes); when a player dies their inventory scatters on the spot (for 3 seconds only that player can pick it up); after death you can click "Spectate" to watch others (F5 cycles targets, R respawns).

### 3. Server admin panel

Open `http://127.0.0.1:3001/` in the host's browser (other computers use `http://<server-ip>:3001/`):

- **Status overview**: uptime, room list, online players, block changes, dropped items and rate-limit drops.
- **Configuration**: drop expiry, heartbeat interval, per-room player cap, rate limits, automatic backup interval and retention, admin token and its expiry; changes take effect immediately and are written to `server/config.json`.
- **World management**: clear dropped items, delete a room (reset its world), download a room backup.
- **Room settings**: toggle PvP and mob spawning per room, hot-applied.
- **Permissions**: room whitelists and op lists, multiple admin tokens (rotate / revoke).
- **Operation log**: the last 200 admin operations.

---

## Docker deployment (recommended for long-running servers)

One container serves both the **game client** and the **LAN server**: players just open one address, no Node installation needed.

```bash
docker run -d --name tiderift \
  -p 3001:3001 \
  -v tiderift-data:/data \
  --restart unless-stopped \
  ghcr.io/illagercpr/tiderift-server:latest
```

Once it is up:

| Address | Purpose |
|---|---|
| `http://<host-ip>:3001/` | The game client (open and play) |
| `http://<host-ip>:3001/admin` | The server admin panel |

Players open the main menu → **LAN Game** → fill in a nickname and room name → create or join a room. **The server address is filled in automatically from the page host**, so no IP has to be typed.

### Data persistence

World saves and server configuration live in the `/data` volume:

```
/data/world/<room-name>.json   Room world (block ledger, dropped items, seed, time)
/data/world/players/           Player profiles
/data/config.json              Server configuration (written by the admin panel)
```

Removing the container does not lose data; only `docker rm -v` or deleting the volume does.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3001` | Listen port |
| `HOST` | `0.0.0.0` | Listen address |
| `TIDERIFT_DATA_DIR` | `/data` | Data root (worlds and configuration) |
| `TIDERIFT_STATIC_DIR` | `/app/dist` | Client static files directory |

### docker compose

The repository ships a `docker-compose.yml`:

```bash
docker compose up -d      # start
docker compose logs -f    # follow the logs
docker compose down       # stop (the data volume is kept)
```

### Building it yourself

```bash
docker build -t tiderift .
docker run -d -p 3001:3001 -v tiderift-data:/data tiderift
```

> The image is built by GitHub Actions automatically whenever a release tag is pushed, and supports both `linux/amd64` and `linux/arm64`.

---

## Controls

| Key | Action |
|---|---|
| WASD | Move |
| Space | Jump (double-tap to toggle flight in Creative) |
| Shift | Sneak / crouch |
| Left / right mouse | Break / place blocks (food = eat; bow = hold to charge, release to shoot; focus = hold to charge, release to cast; machine = insert / take) |
| Scroll wheel / 1-9 | Switch hotbar slot |
| E | Open inventory (crafting); ESC also closes it while a container screen is open |
| Q / Ctrl+Q | Drop 1 / the whole stack |
| J | Toggle the recipe panel (opens the inventory when no container is open) |
| R / U | Show recipe / usages for the hovered item; **R respawns while spectating** |
| C | Command panel (only in saves with commands enabled) |
| T | Multiplayer chat |
| O | Emote window (pick an emote; other players see it too) |
| N | Journal (exploration map, markers, steles) |
| B | Blueprints (capture, preview, material list) |
| G | Wind-race tracks (build, start, edit, delete, records) |
| H | Manual (tutorial chapters + achievements) |
| F3 | Debug readout (technical panel) |
| F5 | Cycle first / third-person view; **cycles spectate targets while spectating** |
| F6 | Manual save (not in multiplayer) |
| ESC | Pause menu (closes the open screen first) |

---

## Tutorials and achievements

Press **H** in game (or "Manual" in the pause menu) to open the manual, which has two pages:

- **Tutorial**: chapters **unlock progressively** as you play — from basic controls, wood and the crafting table, all the way to stone, furnaces, night, villages, the Nether, the End and the Aether. Unlocked chapters can be re-read at any time; locked chapters show an unlock hint telling you what to do next. **The tutorial only explains how to play and never interprets the worldbuilding** — the story is left to steles, ruins and the journal.
- **Achievements**: 19 one-off achievements (14 base + 5 extra content). A banner appears in the top-right corner with a sound when one is earned, and progress is visible in the manual (unearned ones show "???").

Worlds with **Industry** or **Magic** enabled gain matching tutorial chapters and achievements (both enabled adds one crossover achievement); in worlds where they are off they neither show nor trigger. Tutorial and achievement progress is stored **in that save** and travels with save export/import.

---

## Known limitations (extra content)

- **Industry**: tide pressure only comes from boilers (water wheels, windmills and fluid pipes are not implemented); redstone only opens and closes clutch gates, it cannot change the speed. Placement is capped at 512 tidework blocks per room and 128 nodes per network, and anything over the limit is rejected and returned; however, **opening a clutch gate to merge two networks** can still create an oversized network, in which case the whole network stalls (the pressure gauge will point at the cut). Machine screens are click-per-slot (no drag) and cannot distribute a whole stack across several slots at once.
- **Industry · automation**: the harvester shares the "host authoritative" gate with crop growth — in multiplayer only the host runs it, and it does not work while the host is outside the crop's dimension (the same thing as crops not growing there). Filter hoppers have their buffer managed by the server in multiplayer: players can only set the **filter slot** and cannot push items into the buffer by hand. Ruins contain no machine blocks (exploration gives materials and provenance; you build the machines).
- **Magic**: all four lines (Windstep / Ember arrow / Return tide / Fold step) are in, and the four advanced focuses (Windferry / Ember ring / Tide ward / Longfold) are inscribed from echo shards; charging only raises the effect, it never changes cost or cooldown. Advanced focuses keep the same boundaries: no terrain / water level / time changes, no cross-dimension travel; Ember ring splash resolves mobs only (player damage is still the single direct hit, and PvP still caps at a full-charge Ember arrow). Echo caps at 100 and regenerates 1 point every 6 seconds out of combat (an anti-stuck floor; the active source is tuning at the echo table); echo survives death and dimension changes, cooldowns survive them too (you cannot reset a cooldown by jumping off a cliff or switching dimension), while charging state and in-flight projectiles are cleared on death or dimension change. Fold step never crosses dimensions, never passes through walls and never lands in unloaded chunks; Return tide only affects yourself, never creates water and never exceeds the health cap. In multiplayer Ember arrows can hit players, but damage always goes through the room's PvP switch (fully disabled when off) and the server caps it at a full-charge Ember arrow; magic self-healing and movement only affect the caster.
- **Crossover (Industry + Magic)**: the rune press simply moves the "focus + shard" handcraft onto a production line, consumes 1:1 and unlocks no new spell; its output, recipe and the crafting table share one and the same rune table, so the machine can never become a second acquisition path. Wind-pressure overload only raises work speed (no tide pressure, no items, no terrain change), does not stack on one shaft, allows 8 per dimension, is never saved and is cleared by a dimension change. Crossover content exists only in worlds with both modules enabled; **in a world with only one enabled it does not appear in the creative inventory, cannot be crafted or placed and will not run**.
- In worlds with a module disabled, importing an old save that contains that module's blocks **keeps the blocks but stops them from running** (they are not replaced with air and stop producing).
- In multiplayer the server's authority covers **enabled state, shape and frequency**; echo and inventory follow the project's existing player-profile model (trust-based, with no anti-cheat claim).

## Known limitations (multiplayer)

- Mobs use event sync (the host spawns them and broadcasts hits and deaths): each client runs its own AI, so positions may drift slightly; deaths that are not caused by attacks (daylight burning, falling into the void) may produce drops on several clients.
- Redstone converges independently on each client; fast clocks may drift by a tick or two, and conflicting block writes resolve last-write-wins.
- Inventories are not fully synced: only the held slot plus health and hunger are synced, pickups are added locally by the picking client, and death drops are reported by the dying client (only that player can pick them up during the 3-second ownership window).
- The world save only holds blocks, dropped items and time; terrain is rebuilt from the seed, and player inventories and positions live in server-side player profiles.
- Automatic reconnection requires the server to still be running; after a server restart, join the same room name again.
- Spectating is death spectating with a first-person follow (F5 cycles targets, R respawns); while spectating, other players cannot see the spectator.
- Held items are rendered as 3D models and may clip through walls (the same simplification as vanilla).
- Tutorial and achievement progress is local: in multiplayer it only accumulates for the current session and restarts from zero when you switch rooms or re-join (it is not saved with the room, the server or an account).
- Arabic uses a full RTL layout, but a handful of canvas-rendered texts (item icons, hotbar sprite names) keep their original orientation.

---

## Play online

GitHub Pages hosts a single-player build of the client: <https://www.illageraris.dpdns.org/Tiderift/>. Multiplayer still needs a LAN server as described above.

---

## License

Copyright (C) 2026 illagerCPR and Tiderift contributors

This project is released under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version of this project over a network, you must offer the corresponding source to its users under section 13 of the AGPL-3.0.

The default skin, the logo and the main-menu panorama are original to this project and contain no Mojang assets. Third-party components (three.js / Vite / ws) are licensed as described in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

---

Developer reference: [`docs/development.md`](docs/development.md) (environment, commands, directory layout, architecture, regression tests and CI). Contribution rules, commit conventions and the release process: [`CONTRIBUTING.md`](CONTRIBUTING.md).
