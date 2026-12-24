# Room Check

<p align="center">
  <strong>Created by <a href="https://github.com/mrashieee">Muhammad Rashid K</a></strong>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-d8ff57?style=for-the-badge&amp;labelColor=101210" /></a>
  <img alt="Version 3.3.0" src="https://img.shields.io/badge/version-3.3.0-d8ff57?style=for-the-badge&amp;labelColor=101210" />
  <img alt="Node.js 22.9 or newer" src="https://img.shields.io/badge/node-%E2%89%A522.9-d8ff57?style=for-the-badge&amp;labelColor=101210" />
  <img alt="Realtime WebSocket updates" src="https://img.shields.io/badge/realtime-WebSocket-ff6e4a?style=for-the-badge&amp;labelColor=101210" />
  <img alt="Tunnel ready" src="https://img.shields.io/badge/audience-tunnel--ready-72dff2?style=for-the-badge&amp;labelColor=101210" />
</p>

<p align="center">
  <img src="./docs/room-check-promo.png" alt="Room Check promotional image: projector slides, live audience polls and phone voting, offline-first and tunnel-ready" width="100%" />
</p>

Room Check is a self-hosted presenter assistant for the room in front of you and the audience joining from somewhere else. Build a slide deck, show it on the projector, control it from your phone, and let the audience join by QR for silent prompts, polls, hands and surveys. Use it for classes, workshops, team meetings and events where you want a quick pulse without passing a microphone.

It is **offline-first**: the presenter laptop owns the slides and the presentation state. Audience screens do not display the deck or a live video stream. When people are not on the same network, it can use a named Cloudflare Tunnel (or a temporary fallback tunnel) for the web page, API and WebSocket updates — not for video.

<p align="center"><sub>Real screens from a local session.</sub></p>

<table align="center">
  <tr>
    <td width="73%" valign="middle">
      <img src="./docs/host-stage.png" alt="Room Check interactions screen with a QR code and live vote counter" width="100%" />
    </td>
    <td width="27%" valign="middle">
      <img src="./docs/player-mobile.png" alt="Room Check voting page on a phone" width="100%" />
    </td>
  </tr>
</table>

## What it does

- **Guided onboarding:** `/how-to` explains the presenter, projector, audience phone and results flow with real screenshots, and is linked from every page.
- **Local profiles:** audience members can pick a name and avatar on their own device or stay anonymous; the presenter can edit their profile. No accounts, emails or cloud identity.
- **Projector slides:** upload images, PDF, or PowerPoint/ODP files, and show the deck full-screen at `/present`. `.pptx` files use a sandboxed PowerPoint player with animations, slide transitions, embedded video/audio and clickable links; `.ppt`, `.odp` and unsupported files fall back to static LibreOffice slides.
- **No-slide sessions:** start a controller session without a deck for polls, hands and surveys. The controller QR appears before the session starts.
- **Phone controller:** pair a phone by QR or host password, then change slides, fit the projector, scroll tall slides, run quick polls and raise Live Hands. On PowerPoint decks it also lists the current slide's links, media controls (play/pause, timeline seek, mute and volume), animation triggers and an optional **Show notes** toggle for the current slide's speaker notes. It also works without slides.
- **Silent audience screen:** `/join` shows a calm attention screen, then switches to voting, hand raising or survey questions when the host starts them.
- **Interactions page:** create polls and multi-question surveys, reveal results, run the wheel, customise the theme and manage backups. **End session** becomes **End interaction** while a poll, hands round or survey is open on a live deck.
- **Works without a controller:** a live presentation can be ended from the host header or from **End presentation** in `/present` setup. `/present` also links to host controls for polls, surveys and hands.
- **Tunnel-ready audience link:** run `npm run share` for a public HTTPS address; use a named Cloudflare Tunnel and `PUBLIC_URL` for one stable link.
- **Share card:** `/share` shows the audience QR and link, with a downloadable 1920×1080 PNG for a slide.
- **Thanks pages:** `/thanks` is the audience version with no host links; `/thanks-host` adds **Start another session** for host-side screens and returns to `/`. Both carry the support message, accented GitHub icon and GitHub QR.
- **Audience standby:** when the host starts another session, the audience `/thanks` page returns automatically to `/join` standby.
- **Protected home:** `/` requires the host password and opens the presenter dashboard after login.
- **Desktop shell:** on desktop, the header and footer stay visible while only the middle content scrolls. Phones keep normal page scrolling.
- **Presenter preflight:** the projector setup shows the audience link, whether it is LAN or tunnel, a copy button and the share card.
- **Home controls:** fullscreen, in-place theme customisation and End session are available from the home header. The Room Check brand returns home.
- **Connection feedback:** the projector shows a reconnecting state if the server blips, and warns before closing or reloading a live presentation.
- **No media server:** no WebRTC, TURN, SFU, camera or screen sharing to audience phones. That is deliberate.

## What it does not do

- It does not stream your screen or camera to audience phones.
- It does not create permanent meeting rooms or video calls.
- It does not carry video through the tunnel.
- It does not need TURN, an SFU, or a paid media service.

For a remote event, present on your laptop/projector and let the audience watch through your normal meeting tool if they need live video. Use Room Check for the interactive layer: polls, hands, surveys and prompts.

## Contents

- [Quick start](#quick-start)
- [How to use the app](#how-to-use-the-app)
- [Which setup should I use?](#which-setup-should-i-use)
- [Requirements](#requirements)
- [1. Install](#1-install)
- [2. Start and secure the host console](#2-start-and-secure-the-host-console)
- [3. Connect the audience](#3-connect-the-audience)
- [4. Build and run a presentation](#4-build-and-run-a-presentation)
- [5. Run a poll, survey or Live Hands](#5-run-a-poll-survey-or-live-hands)
- [6. Share the audience link](#6-share-the-audience-link)
- [Customise the room](#customise-the-room)
- [Configuration](#configuration)
- [Data, backups and password resets](#data-backups-and-password-resets)
- [Permanent hosting and HTTPS](#permanent-hosting-and-https)
- [Troubleshooting](#troubleshooting)
- [Updating](#updating)
- [Presentation-day checklist](#presentation-day-checklist)
- [Security and privacy](#security-and-privacy)
- [Development](#development)
- [Project layout](#project-layout)
- [Roadmap](#roadmap)
- [License](#license)

## Quick start

Requirements: **Node.js 22.9 or newer** and npm.

```bash
npm install
npm start
```

Open interactions at [http://localhost:3000/interactions](http://localhost:3000/interactions). The terminal prints a one-time setup code. Enter it, create a password, and the page unlocks.

Then open [http://localhost:3000/present](http://localhost:3000/present) to build a deck, or [http://localhost:3000/interactions](http://localhost:3000/interactions) for a quick poll or survey.

For an audience outside your Wi-Fi, stop `npm start` and run:

```bash
npm run share
```

Wait for the **Room Check is ready** summary, then share the printed public HTTPS link or the QR from `/share`. For a stable link, use a named Cloudflare Tunnel.

## How to use the app

Once Room Check is running, open [http://localhost:3000/how-to](http://localhost:3000/how-to) for the in-app guide. It walks through choosing Presentation or Poll, survey or hands, showing the join QR, answering on a phone, and revealing results. The same guide is linked from every page, so first-time hosts and audience members can find it without this README.

## Which setup should I use?

| Goal | Recommended setup |
| --- | --- |
| Try it on one computer | `npm start` |
| Audience on the same Wi-Fi | `npm start`, use the LAN audience link |
| Audience on cellular or another network | Named Cloudflare Tunnel; `npm run share` temporary fallback for tests |
| Projector slides + phone controller | Open `/present`, then scan the controller QR |
| Quick poll, survey or wheel | Open `/interactions` |
| Permanent domain and HTTPS | Run behind a reverse proxy with `PUBLIC_URL` set |

`npm start` and `npm run share` both serve the app on port 3000. Run only one of them at a time.

## Requirements

- **Node.js 22.9+** — check with `node --version`
- **npm** — included with Node.js
- A modern browser for the host and projector
- Optional: **LibreOffice** for static fallback imports of PowerPoint/ODP decks (`.ppt`, `.ppsx`, `.odp` and unsupported `.pptx` files). `.pptx` playback uses the bundled `pptx2html` package (MIT).
- Internet access for the initial install and for public tunnels
- A laptop that can stay awake and connected for the whole event

If Node.js is not installed, download the current LTS release from [nodejs.org](https://nodejs.org/). On Linux or macOS, a version manager such as `nvm` also works.

## 1. Install

```bash
git clone https://github.com/mrashieee/room-check.git
cd room-check
npm install
```

`npm install` also installs the Cloudflare tunnel helper package. The helper binary may download the first time you run `npm run share`; that is expected.

## 2. Start and secure the host console

Start Room Check:

```bash
npm start
```

The terminal prints something like:

```text
ROOM CHECK
──────────────────────────────────────────────────────────
Audience     http://192.168.1.42:3000/join
Interactions http://localhost:3000/interactions
Projector    http://localhost:3000/present
Share card   http://localhost:3000/share
Host auth    First-run setup needed
Mode         Same Wi-Fi / LAN
──────────────────────────────────────────────────────────
FIRST-RUN SETUP CODE: ABCD-EFGH
Open the host console and create your password.
```

Open the host console:

```text
http://localhost:3000/interactions
```

On first launch:

1. Enter the one-time setup code from the terminal.
2. Create a host password. It must be at least 8 characters.
3. Confirm the password.

The password is stored as an `scrypt` hash in `.data/auth.json`. The setup code is only required once. After that, the same password unlocks the host console and the phone controller.

Important:

- **Keep the terminal open.** It is the app log and can show errors or the setup code.
- The setup code is only printed while no password is configured. If you miss it, restart the process to generate a new one.
- Host sessions last 12 hours.
- The controller can pair by QR token without asking for the password again. The token is tied to the presentation and stays valid while the deck is ready or live. Closing the deck makes it invalid, reopening restores it, and rotating the controller link replaces it permanently.

### Stop and restart

Press `Ctrl+C` in the terminal to stop the server.

To start it again later:

```bash
npm start
```

The host password, theme, presentation state and current poll are kept in `.data/`. The setup code will not be shown again.

## 3. Connect the audience

### Same Wi-Fi

With `npm start` running, use the **Audience** URL printed in the terminal, for example `http://192.168.1.42:3000/join`. Phones must be on the same Wi-Fi network.

If phones cannot connect:

- Make sure the phone is not on a guest or isolated network.
- Allow inbound TCP port 3000 through the host firewall.
- Use `npm run share` if the venue isolates devices from each other.

### Public tunnel

For phones on cellular or another network, stop `npm start` and run:

```bash
npm run share
```

This creates a temporary public tunnel and starts Room Check with `PUBLIC_URL` set to the public HTTPS address. The QR codes, audience link and `/share` card use that address automatically. It tries a Cloudflare quick tunnel first; if the quick-tunnel hostname does not resolve, it automatically falls back to a temporary Serveo SSH tunnel (requires the `ssh` command). Cloudflare quick tunnels are currently unreliable; for an event or reusable link, use a named Cloudflare Tunnel below.

The first run may download a small tunnel helper. Wait for the short **Room Check is ready** summary in the terminal; it shows the local URL, public URL, port and tunnel provider before sharing the QR.

Keep the process running for the whole event. A temporary tunnel URL generally changes every time you restart `npm run share`; see **Stable public link** below for a named tunnel.

The tunnel carries the website, API, WebSocket updates and—when a phone controller is paired—the slide preview images that controller requests. It does **not** send slides or video to audience phones. Audience phones receive the silent audience screen, not the projector.

### Stable public link

A quick tunnel gets a new `trycloudflare.com` address each time it starts. For a link you can reuse for every event, use a **named Cloudflare Tunnel** on a domain you control:

1. Add your domain to Cloudflare and create a named tunnel in the Cloudflare dashboard.
2. Route a hostname such as `room.example.com` to the tunnel and point it at `http://localhost:3000`.
3. Create a tunnel token (or use a local `cloudflared` config) and add both values to `.env`:

```dotenv
PUBLIC_URL=https://room.example.com
CLOUDFLARE_TUNNEL_TOKEN=your-tunnel-token
```

4. Run `npm run share`. When `CLOUDFLARE_TUNNEL_TOKEN` is set, Room Check starts the named tunnel instead of a quick tunnel and keeps using `PUBLIC_URL`.

The same link, QR code, bookmarks and browser profile storage survive restarts while the tunnel process is running. Keep `CLOUDFLARE_TUNNEL_TOKEN` out of git and terminal screenshots. If `PUBLIC_URL` is set without a token, `npm run share` starts the app without opening a new tunnel, assuming an existing reverse proxy or tunnel already points to this port.

For a stable URL without Cloudflare, run Room Check behind a reverse proxy with HTTPS and set `PUBLIC_URL`. See [Permanent hosting and HTTPS](#permanent-hosting-and-https).

## 4. Build and run a presentation

1. Open `/present` and sign in with the host password if asked.
2. Enter a presentation title.
3. Add images (PNG, JPG, WebP), a PDF, or a PowerPoint/ODP file. PDF pages are converted to slides in the browser with the bundled PDF.js. `.pptx` files (and `.pptm`, `.ppsx`, `.potx`) are converted to a self-contained PowerPoint player, so animations, transitions, embedded video/audio and slide links play on the projector. PowerPoint decks replace the current deck and show numeric slide placeholders on the controller. If PowerPoint conversion fails, Room Check falls back to static LibreOffice pages (which do not preserve animations or video); `.ppt` and `.odp` always use the static path.
4. Use the slide list to check the order and rotate slides if needed.
5. Press **Start presentation**.
6. Scan the controller QR with your phone, or open `/controller` and sign in with the host password.
7. Use the controller to move between slides, change **Fit width / Fit page**, scroll tall slides, run quick polls and raise Live Hands. On PowerPoint decks, the **On this slide** panel lets the presenter open links from the phone, control embedded audio/video (play/pause, timeline seek, mute and volume) on the projector, and fire interactive animation triggers. **Show notes** reveals the current slide's speaker notes on the controller only.
8. Put the projector in full-screen mode. The presentation display hides its controls and shows the deck; move the pointer near the bottom edge to reveal the projector controls.
9. The audience scans the audience QR from `/share` or opens `/join`. Their phone stays silent and shows the current prompt.

The controller and projector read the same server state; the controller polls once a second and the projector polls several times a second, while audience screens use WebSocket updates. Scrolling the controller preview scrolls the projector to the matching position when the projector is in **Fit width** mode.

### End the session

The header exposes two live actions:

- **End interaction** appears while a poll, Live Hands round or survey is open. Polls and hands clear and the audience returns to the silent presentation screen; a survey closes and leaves its results on `/join`.
- **End presentation** closes the deck and sends host screens to `/thanks-host` and the audience to `/thanks`.

**End session** always ends the audience room, even if a survey is already closed. With a live deck the deck stays ready on the projector; **Show presentation** reopens the room. The controller’s **End session** closes the deck as well. **Finish survey** keeps results on `/join`; **End session** clears the room.

### Slide files

- Up to 80 slides by default; change `PRESENTATION_MAX_SLIDES` in `.env` (1–1000).
- Up to 25 MB per slide.
- PNG, JPG and WebP images.
- PDF pages are rendered at high resolution and stored as slide images.
- HEIC photos may need exporting as JPG first.
- Presentation data is stored under `.data/presentation/`.

## 5. Run a poll, survey or Live Hands

### Quick poll from the controller

1. Open the **Poll** tab on `/controller`.
2. Enter a question and 2–10 answers.
3. Add or remove answers as needed.
4. Choose a voting window or **Manual**.
5. Optionally enable the tie-breaker wheel.
6. Press **Open poll**.
7. The projector switches to the poll stage and the audience phones switch to voting.
8. Press **Reveal** when you are ready, or let the timer do it.
9. Press **Done** to return to the slides.

The controller and projector both show the timer. On a tie, the tie-breaker can spin and highlight the winner. Custom write-in answers are private to their creator and the host while voting; merged custom options appear in the final results. Use **Allow audience write-ins** in the host console or controller to disable them for a poll or survey.

### Full host console

Open `/interactions` for:

- Single-question polls with 30/60/90/120-second or manual timers.
- Multi-question surveys with audience-driven **Next question**, **Back** and review screens.
- JSON question import and export.
- Survey QR joining and live respondent counts.
- Post-survey answer graphs.
- The tie-breaker wheel.
- Theme customisation and backups.

### Live Hands

1. Open the **Hands** tab on the controller or use the host console.
2. Start a Live Hands round.
3. Audience phones show a raise/lower-hand control.
4. The projector shows the live raised-hand count.
5. Close the round to return to the slides.

## 6. Share the audience link

Open `/share` on the host laptop.

It shows:

- The audience QR code.
- The audience link.
- A **Download PNG for slides** button.
- A link to open the audience view.

The downloaded card is 1920×1080 and includes the QR, the link and the current presentation title. Drop it into a slide before the talk or display it on the projector while people join.

If the page says **Local network link**, run `npm run share` to get a public tunnel address. The share card automatically uses the public URL when one is configured.

## Customise the room

Open `/interactions` and choose **Customise**, or open `/interactions?customize=1`.

- Six built-in palettes, with Shore as the default.
- Custom colours, gradient, corner radius and button style.
- Answer palettes for polls and surveys.
- A custom logo for host-facing pages.
- Named custom palettes saved in `.data/palettes.json`.
- Reset to the default theme.

Host-facing Room Check brands return to `/`. Audience logos on `/join` and `/controller` are not links.

## Configuration

Configuration is optional and read from `.env` when using `npm start` or `npm run share`.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `BIND_ADDRESS` | `0.0.0.0` | Network address the server binds to |
| `PUBLIC_URL` | automatic | Public base URL used by the audience QR code |
| `CLOUDFLARE_TUNNEL_TOKEN` | unset | Named Cloudflare Tunnel token for a stable `npm run share` link; requires `PUBLIC_URL` |
| `DATA_DIR` | `./.data` | Directory for the password, session secret, presentation and poll state |
| `SESSION_SECRET` | generated | Optional signing secret for host sessions (min 32 chars if set) |
| `TRUST_PROXY` | `loopback` | Comma-separated trusted proxies for forwarding headers |
| `UPDATE_CHECK` | `on` | Set to `off` to disable GitHub release checks |
| `UPDATE_REPO` | `mrashieee/room-check` | GitHub repository used by the update checker |
| `UPDATE_API_URL` | GitHub latest-release API | Optional override for a mirror or local test |
| `PRESENTATION_MAX_SLIDES` | `80` | Maximum slides per deck (whole number 1–1000) |
| `PRESENTATION_RETENTION_DAYS` | `7` | Delete inactive presentation folders older than this many days |
| `BACKUP_KEEP` | `10` | Keep only the newest N backups created by `npm run backup-data` |

Example `.env`:

```dotenv
PORT=3000
PUBLIC_URL=https://poll.example.com
# BIND_ADDRESS=0.0.0.0
# SESSION_SECRET=replace-with-a-long-random-string
# DATA_DIR=./.data
# UPDATE_CHECK=on
# PRESENTATION_MAX_SLIDES=80
# PRESENTATION_RETENTION_DAYS=7
# BACKUP_KEEP=10
```

### `PUBLIC_URL`

This is the address phones will use. It affects the QR code, the audience link and the share card, not the port the server listens on.

- Same Wi-Fi: usually left unset; it falls back to the machine's LAN address.
- Quick tunnel: `npm run share` sets it automatically to a temporary Cloudflare quick-tunnel or Serveo fallback address.
- Named tunnel: set it to your fixed tunnel hostname and set `CLOUDFLARE_TUNNEL_TOKEN`.
- Reverse proxy or custom domain: set it to the full HTTPS origin, such as `https://poll.example.com`.

Do not include a path after the origin.

### Data retention

On startup, Room Check removes inactive presentation folders older than `PRESENTATION_RETENTION_DAYS` (default 7). The active presentation is always kept.

`npm run backup-data` keeps the newest `BACKUP_KEEP` backups (default 10) and removes older `.data-backup-*` folders.

### Data directory

The default data directory is:

```text
.data/
├── auth.json          # password hash and session identifier
├── session-secret     # generated session signing secret
├── state.json         # current round, votes, results, presentation and theme
├── palettes.json      # named custom palettes, when saved
├── presentation/      # uploaded slide images and PDF page renders
└── theme-logo.<ext>   # uploaded logo, when set
```

The server restricts these files to the owner where the filesystem supports permissions. Do not serve `.data/` from a web server.

## Data, backups and password resets

### Back up

Stop the app first for a consistent snapshot, then copy the whole `.data` directory:

```bash
npm run backup-data
```

The command copies `.data` to a timestamped backup and works on Windows, macOS and Linux. No `tar` command is required.

### Restore

Stop the app, replace `.data` with the backup contents, and restart.

### Reset the host password

Stop the server and run:

```bash
npm run reset-password
npm start
```

Restarting prints a new first-run setup code. Presentation and poll data are preserved. Old host sessions are invalidated once the new password is set.

### Delete all data

```bash
rm -rf .data
```

This removes the password, session secret, presentation files and current poll. It cannot be undone.

## Permanent hosting and HTTPS

For a permanent public deployment, use HTTPS. The host password is sent to the server during login and must not travel over plain HTTP.

### Run with systemd

Create a service user and install the app in `/opt/room-check`:

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin roomcheck
sudo mkdir -p /opt/room-check
sudo chown roomcheck:roomcheck /opt/room-check

sudo -u roomcheck git clone https://github.com/mrashieee/room-check.git /opt/room-check
cd /opt/room-check
sudo -u roomcheck npm install
sudo -u roomcheck cp .env.example .env
```

Edit `/opt/room-check/.env`:

```dotenv
PORT=3000
PUBLIC_URL=https://poll.example.com
```

Create `/etc/systemd/system/room-check.service`:

```ini
[Unit]
Description=Room Check
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=roomcheck
Group=roomcheck
WorkingDirectory=/opt/room-check
Environment=NODE_ENV=production
ExecStart=/usr/bin/env npm start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now room-check
sudo journalctl -u room-check -f
```

The setup code appears in the journal. If `node` or `npm` is installed outside systemd’s default PATH, use the absolute path in `ExecStart`.

### Caddy + HTTPS

Install Caddy and use `/etc/caddy/Caddyfile`:

```caddyfile
poll.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

Caddy handles HTTPS and WebSockets automatically.

### Nginx

If you use Nginx, enable WebSocket upgrades and forwarded headers:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

### Deployment requirements

- Node.js 22.9+
- A persistent disk or volume for `.data`
- WebSocket support
- HTTPS in front of the app
- **One instance only** — live state is held in memory and mirrored to disk, so do not scale to multiple replicas
- `PUBLIC_URL` set if the public URL differs from the address used to open the host console

Render, Railway, Fly.io, and VPS providers can all run the app. On free tiers, check whether the service sleeps or uses an ephemeral filesystem; either can interrupt a live session or lose the host password. For a stable public URL, use a named Cloudflare Tunnel or a reverse proxy with HTTPS; quick tunnels are temporary and currently unreliable.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `EADDRINUSE` or “port already in use” | Another server is using port 3000. Stop it or set a different `PORT`. |
| Setup code is missing | Restart the app. If no password has been set, a new code appears in the terminal. |
| Forgot the host password | Stop the app, run `npm run reset-password`, start it again, and use the new setup code. |
| “That setup code is not right” | Copy the current code exactly. If the server restarted, the code changed. Use the one from the latest startup. |
| Host page does not load | Make sure the terminal process is still running. Check `http://localhost:3000/healthz`. |
| Phones on the same Wi-Fi cannot connect | Confirm both devices are on the same non-guest network, allow port 3000 through the firewall, or use `npm run share`. |
| QR code points to `localhost` or the wrong address | Set `PUBLIC_URL`, or run `npm run share` and open `/share` again. |
| Public link does not resolve or shows a Cloudflare 530 error | Wait for **Room Check is ready** in the terminal. `npm run share` automatically falls back to Serveo when a Cloudflare quick-tunnel hostname does not resolve; for a stable link use a named tunnel. |
| Public link stopped working | The `npm run share` process was stopped or lost connectivity. Run it again; a temporary tunnel URL changes, while a named tunnel keeps the same `PUBLIC_URL`. |
| Audience cannot see the slides | That is by design. Slides stay on the projector. Audience phones show the silent prompt, poll, hands or survey screen. |
| Controller QR does not pair | Make sure the presentation is ready or live, the phone and host are on the same app URL, and the controller link has not been rotated or closed. Use the host password fallback. |
| PDF pages look blurry | Re-upload the PDF; pages are rendered in the browser at 1.5× scale and stored as images. Large decks take longer to process. |
| Votes or results do not update | A proxy may be blocking WebSockets. The app falls back to polling every 3 seconds; check the reverse proxy’s WebSocket support. |
| Host login expired | Host sessions last 12 hours. Log in again. |
| `npm run share` cannot download the tunnel helper | The network blocks GitHub or Cloudflare. Use the LAN mode or deploy behind a domain. |
| The tunnel helper install warning appears during `npm install` | It is safe to ignore; the helper downloads automatically when needed. |

## Updating

Open `/updates` on your Room Check server, or click the update notice on the host setup screen. The page shows the current version, the latest GitHub Release, release notes and the correct update commands for the detected install method.

<p align="center">
  <img src="./docs/update-page.png" alt="Room Check updates page with current version, latest release and update instructions" width="88%" />
</p>

The check uses GitHub Releases and is cached for six hours. It does not install anything automatically. The update is always a host action.

Before updating:

1. Back up `.data`.
2. Do not update during a live poll, survey or presentation.
3. Keep one Room Check instance running.

For a git checkout, the page shows:

```bash
npm run backup-data
git fetch --tags
git checkout <latest-release-tag>
npm ci
# restart Room Check
```

For an archive install, download the release ZIP, replace the app files, keep `.data/` and `.env`, run `npm ci`, then restart.

Check the [CHANGELOG](./CHANGELOG.md) for release notes.

## Presentation-day checklist

1. Start Room Check before the audience arrives.
2. If using a public link, wait for the **Room Check is ready** summary and test it on a phone using cellular data.
3. Log in to `/interactions`, then open `/present` and load the deck.
4. Start the presentation and pair the phone controller.
5. Open `/share` and add the audience QR to a slide, or show it before the talk.
6. Keep the laptop awake, connected, and plugged in.
7. Increase screen brightness so the QR code scans easily.
8. Keep the terminal window open.
9. Test the audience link on a phone that is not on your Wi-Fi.
10. Keep a fallback: a normal slide export and a printed/static QR if the tunnel fails.

## Security and privacy

- The host password is hashed with `scrypt`; plaintext passwords are never stored.
- The first-run setup code prevents someone from claiming a freshly exposed instance.
- Login and setup attempts are rate-limited.
- Host sessions are signed HttpOnly, SameSite cookies and expire after 12 hours.
- The landing page and host/presenter APIs require the host session; audience pages and the informational updates page remain public.
- Results are not included in the audience state until the host or timer reveals them.
- Write-in answers are private to their creator and the host while voting.
- Use HTTPS for any deployment reachable over the internet.
- Keep `.env`, `.data/`, and backups private. They contain the host auth material, presentation files and poll data.
- Run a single app instance. Do not put the local data directory on a shared network filesystem.
- No names, emails, camera, microphone, GPS, analytics or payment data are collected.
- Audience screens do not display the slide deck or live video. The deck stays on the projector.
- Slide images require the host cookie or a valid controller token. Public state omits slide URLs.
- The controller token is valid while the presentation is ready or live, and is invalid after the deck is closed.
- A new controller link can be generated from the presenter QR panel, invalidating older controller links.
- WebSocket upgrades reject cross-origin browser connections.
- QR generation is rate-limited per client.

## Development

```bash
npm run dev:isolated   # throwaway DATA_DIR on port 3100; real .data untouched
npm run check          # syntax-check every server/script/test/browser file
npm run test:unit      # fast HTTP tests, no browser
npm run test:smoke     # 15-workflow Chromium suite
npm run preflight      # event-day machine readiness
npm run version:check  # package.json vs README badge vs CHANGELOG
```

A GitHub Actions workflow runs syntax checks, the version check, the unit tests and the Chromium smoke test on pushes and pull requests.

### Accessibility

- Skip links and visible focus outlines are built in.
- Question and answer fields select existing text on focus, Tab between answer boxes, and expose Previous/Add/Remove question controls at the bottom with arrow-key navigation in multi-question mode.
- The theme customiser traps focus, restores focus on close and makes the background inert.
- Reduced-motion preferences disable non-essential animation and transitions.

`npm run dev` restarts the server when server-side files change. Browser assets are served directly, so no build step is required.

Useful commands:

```bash
npm start             # run the server with .env
npm run share         # run with a temporary public tunnel (Cloudflare quick or Serveo fallback)
npm run reset-password
npm run backup-data   # copy .data to a timestamped backup
npm run check         # syntax checks (covers every public/*.js, scripts, tests)
npm run test:unit     # fast HTTP-level tests: backup rotation, tie-break secrecy, rate limits, token invalidation
npm run test:smoke    # automated Chromium smoke test
npm run preflight     # event-day readiness: Node, port, disk, QR, backup
npm run version:check # version consistency across package.json, README, CHANGELOG
npm run release:check # pre-tag gate: clean tree, no private files, checks pass
```

`npm run test:smoke` starts a temporary server on a free port with a throwaway data directory, then exercises the protected landing, customiser save, fullscreen, image/PDF slides, presenter controls, controller token/password pairing, polls, write-ins, hands, surveys, share copy/PNG, slide access, all end-session paths and the `/thanks` pages. It uses `playwright-core` and a Chromium executable. Set `CHROME_PATH` if Chromium is not in a standard location. `npm run test:unit` covers the same server without a browser: backup rotation, session auth, strict input validation, tie-break secrecy, vote rate limiting, logo caching and controller-token invalidation.

Manual QA flow:

1. Start with a fresh `.data` directory and complete first-run setup.
2. Open `/` and confirm it redirects to host login, then the **Presentation** and **Poll, survey or hands** links work after login.
3. Upload images and a PDF; start the presentation; pair the controller.
4. Test slide navigation, fit width/page, tall-slide scrolling and remote scroll sync.
5. Run a quick poll with 2–10 answers, a timer, a tie-breaker and a write-in.
6. Start a no-slide session, pair the controller and run a poll.
7. Run Live Hands and close it.
8. Run a multi-question survey from `/interactions` and confirm the audience flow.
9. Open `/share`; confirm the QR, link and PNG download.
10. Run `npm run share`, reload `/share`, and confirm the public URL is used.
11. End the session and confirm the `/thanks` pages.
12. Restart the server and confirm the presentation, theme and poll state persist.

## Project layout

```text
server.mjs                 composition root: live state, transitions, auth, persistence, WebSockets
server/
├── config.mjs             env, paths, limits and public URL parsing
├── domain.mjs             validation, results, projections and stored-state normalizers
├── routes.mjs             public, presentation and interaction HTTP routes
├── update.mjs             GitHub release check
├── errors.mjs             HttpError
├── runtime.mjs            live state and saved palettes
├── events.mjs             revision counter and broadcast scheduler
├── view.mjs               public state projections
├── persistence.mjs        atomic state/palette writes and restore
├── presentation.mjs       deck lifecycle, PowerPoint conversion, slide storage and rich bridge
└── interactions.mjs       poll, hands, survey and tie-break transitions
state-machines.mjs         pure room/interaction phase contract
public/
├── player.html             audience join page
├── player.js               audience behavior: silent, poll, hands, survey
├── interactions.html       polls, surveys, hands and theme setup
├── interactions.js         interaction setup, live stages and results
├── common.js               shared client helpers
├── join-url.js             pure LAN/custom-domain audience link chooser
├── host-lib/
│   ├── auth-view.js        login/setup surface
│   ├── connection.js       host WebSocket and polling
│   ├── draft.js            draft and JSON import helpers
│   ├── survey.js           survey stage/results view
│   ├── update-notice.js    update banner
│   └── wheel.js            tie-breaker wheel
├── theme-config.js         palettes, validation, theme variables
├── theme.js                applies theme, logo and favicon
├── customizer.js           host-only theme customiser
├── landing.html            presentation / interaction landing page
├── landing.js              landing theme, customiser, fullscreen and session controls
├── present.html            projector setup and full-screen display
├── present.js              slide upload, PDF/PowerPoint conversion, display and controls
├── controller.html         phone controller
├── controller.js           controller pairing, slides, PowerPoint actions, polls and hands
├── profile-config.js       local profile avatar/color definitions
├── profile-ui.js           guest and presenter profile dialogs
├── presentation.css        landing/present/controller/silent styles
├── share.html              audience QR/link card
├── share.js                share card QR and PNG export
├── share.css               share card styles
├── thanks.html             audience thank-you page
├── thanks-host.html        host thank-you page with Start another session
├── thanks.js               thanks page theme and host action
├── thanks.css              thanks page styles
├── updates.html            update page
├── updates.js              update page behavior
├── styles.css              original base layer
├── carnival.css            active design and customiser styles
└── fonts/                  local fonts
scripts/
├── share.mjs               quick/named Cloudflare tunnel with Serveo fallback
├── reset-password.mjs      password reset helper
├── backup-data.mjs         cross-platform .data backup
├── preflight.mjs           event-day readiness check
├── check.mjs               cross-platform syntax check
├── dev-isolated.mjs        cross-platform isolated dev server
├── version-check.mjs       package.json vs README vs CHANGELOG
└── release-check.mjs       pre-tag gate
tests/
├── smoke.mjs              automated Chromium smoke test
├── unit.mjs               fast HTTP tests, no browser
├── fixtures/              smoke-test slide and PDF fixtures
└── README.md              what each suite covers
examples/
├── questions.json          minimal import example
└── questions-advanced.json timers, aliases, write-in flags
.github/workflows/check.yml check, version, unit and smoke CI (Node 22/24)
docs/                       README screenshots, event checklist and state-machine reference
CHANGELOG.md                release history
.env.example
LICENSE
```

Stack: Node.js, Express, `ws`, `qrcode`, `pdfjs-dist`, `pptx2html` (MIT, pinned) and vanilla browser JavaScript.

## Limits

| Item | Limit |
| --- | --- |
| Slides per deck | 80 by default (`PRESENTATION_MAX_SLIDES`, 1–1000) |
| Slide file size | 25 MB each (PNG, JPG, WebP); PDFs over 100 MB are rejected client-side |
| Poll answers | 2–10 |
| Poll timer | 10–600 seconds, or manual (UI offers 30/60/90/120/manual; import allows 0/30/60/90/120) |
| Survey questions | 1–20, 2–10 answers each |
| Survey timer | 60–3600 seconds, or manual |
| Write-in options | 100 per poll/question, merged by spelling |
| Voters per round/survey | 5,000 respondents, 60 requests/min per IP + player |
| QR generation | 60 requests/min per client |
| Host session | 12 hours, HttpOnly + SameSite cookie |
| Presentation retention | inactive decks pruned after 7 days (`PRESENTATION_RETENTION_DAYS`) |
| Backups | newest 10 kept (`BACKUP_KEEP`) |

## State lifecycle

| State | Meaning |
| --- | --- |
| `ready` | Deck built, controller QR valid, nothing live |
| `live` | Projector showing deck or interaction; controller token valid |
| `closed` | Ended; controller token invalid until reopened |

The state API also exposes a room `phase` (`idle`, `poll_open`, `poll_revealed`, `hands_open`, `hands_closed`, `survey_open`, `survey_closed`, `ended`), an `interaction` object and `presentation.phase/view`.

- **Reopen** returns a closed presentation to `ready`; slides and token are kept.
- **Discard deck** deletes slide files and interactions but keeps the presentation record, title and controller pairing; status returns to `ready`.
- **End interaction** clears a poll or hands round and returns the audience to the silent presentation; a survey closes and keeps its results on `/join`.
- **End presentation** closes the deck and sends host screens to `/thanks-host` and the audience to `/thanks`.
- **End session** always ends the audience room, including a closed survey. A live deck stays ready on the projector; **Show presentation** reopens the room.
- **Start another session** clears the closed state; the audience returns to `/join` standby automatically.
- A finished survey keeps its results on `/join`; ending the session clears the room and returns the audience to `/thanks`.

## API reference

Public (no auth): `GET /api/config`, `GET /api/state`, `GET /api/theme`, `/api/theme/logo`, `/api/qr`, `/api/update`, `POST /api/vote`, `/api/hands`, `/api/survey/answer`.

State responses include the derived `phase` and `interaction` fields, plus `presentation.phase/view`; the older `closed` field remains for compatibility. Interaction and room derivation live in `state-machines.mjs` (see [`docs/state-machines.md`](./docs/state-machines.md)).

Host cookie required: everything under `/api/host/*` — setup, login, state, presentation CRUD/start/close/token, static and PowerPoint imports (`/api/host/presentation/import-office`, `/api/host/presentation/import-rich`), polls, surveys, sessions, hands, reveal, tie-break, reset, end, end-room, survey close, palettes, theme, logo and host profile (`/api/host/profile`).

Public profile endpoint: `POST /api/profile` and `DELETE /api/profile` save or clear a local guest name/avatar.

Controller (host cookie or `X-Controller-Token` header / `?token=`): `GET /api/controller/state`, `GET /api/presentation/slide/:id`, `GET /api/presentation/rich/:id`, `POST /api/presentation/rich/sync`, and everything under `/api/presentation/*`.

Errors are JSON `{ error, code? }`; auth failures are `401`, bad input `400`, conflicts such as voting on a closed round `409`, rate limits `429`.

## Browser and projector support

Target setup: Chromium desktop for the projector and host console (covered by the smoke suite), iPhone Safari and Android Chrome for the audience and controller, 1920×1080 projector with a 1366×768 fallback, and 390px phones. Real-device and physical-projector rehearsal is still pending; the checklist lives in `.github/ISSUE_TEMPLATE/event-rehearsal.md`.

## Roadmap

### Shipped in 3.3.0

- Local guest and presenter profiles with names, avatars and colors (no accounts).
- Stable public links via named Cloudflare Tunnels and `PUBLIC_URL`, with automatic quick-tunnel / Serveo SSH fallback.
- Static PowerPoint/ODP slide import and a sandboxed PowerPoint player for `.pptx` decks with animations, transitions, embedded video/audio, links, speaker notes and GIFs.
- Controller **On this slide** panel for links, media play/pause, timeline seek, mute, volume and animation triggers.
- Controller **Show notes** toggle for the current slide; speaker notes stay controller-only.
- Configurable deck limit via `PRESENTATION_MAX_SLIDES` (default 80).
- Presentation title auto-save/sync, mobile label wrapping and pointer-aware projector controls.

### Shipped in 3.2.0

- In-app `/how-to` guide with real screenshots, linked from every page.
- Landing-page introduction for first-time hosts and audiences.
- Contrast-aware button colours and consistent how-to hover/focus states.

### Shipped in 3.1.1

- Write-in fixes, interaction lifecycle and resume corrections, polling/timer reliability, and documentation accuracy.

### Shipped in 3.1.0

- `/interactions` console, JSON question export/import, shared live headers, ended-session restart, and the server hardening described in the CHANGELOG.

### Shipped in 3.0.0

- 15-workflow Chromium smoke test plus CI, one-click audience-link copy, and the full offline presenter assistant: projector deck, controller QR, no-slide sessions, write-ins, split thanks flows and tunnel-aware share card.

### Next

- Real-device and projector validation (see the rehearsal issue template).
- Slide transition controls between images/PDF pages: fade, push, wipe and duration, applied by the projector and controller without breaking fit/scroll.
- Per-slide transition metadata saved with the deck, with safe defaults for older decks.
- Offline audience share card that can be generated without a running tunnel.

### Later

- Multi-room hosting with room identifiers and per-room state, files and auth.
- Persistent session history and exports.
- Audience Q&A queue and moderation.
- More presenter views and a run sheet.
- PWA and connection resilience.

## AI disclosure

Parts of Room Check (code, docs, and tests) were drafted with AI coding assistance and reviewed, tested, and approved by the maintainer. The app itself sends no user data to AI services at runtime; it runs locally, offline-first.

## License

<p align="center">
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-d8ff57?style=for-the-badge&amp;labelColor=101210" /></a>
</p>

<p align="center">
  <strong>MIT License</strong><br />
  Copyright © 2026 Muhammad Rashid K
</p>

Room Check is free to use, modify, distribute, and self-host. The full license text is in [LICENSE](./LICENSE).

---

<p align="center">
  <strong>Room Check</strong><br />
  Built by <a href="https://github.com/mrashieee">Muhammad Rashid K</a><br />
  <sub>MIT licensed · © 2026</sub>
</p>
