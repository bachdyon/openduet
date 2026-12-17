<p align="center">
  <img src="docs/openduet/logo.svg" width="96" height="96" alt="openduet logo" />
</p>

<h1 align="center">openduet</h1>

<p align="center">An open-source secretary for your coding agents. Chat from your phone; it runs on your computer.</p>

> **Unofficial project.** openduet is an independent fork of the open-source
> [T3 Code](https://github.com/pingdotgg/t3code) source code (MIT). It is **not** T3 Code, and it is
> **not affiliated with, endorsed by, or maintained by T3 Tools, Inc.** "T3 Code", "T3 Connect" and the
> T3 logos are trademarks of T3 Tools, Inc. (see [TRADEMARK.md](TRADEMARK.md)). Parts of this repository
> that come from upstream still carry that branding; it is not openduet's.
>
> openduet is also **not an Anthropic product** and is not affiliated with Anthropic. Its chat-only,
> agent-messages-you-first style is inspired by Claude Duet, but it shares no code with it.

**Dự án không chính thức.** openduet là bản fork độc lập từ mã nguồn mở T3 Code (giấy phép MIT). Đây
**không phải** T3 Code, **không liên quan, không được bảo trợ hay duy trì** bởi T3 Tools, Inc. hay
Anthropic. Tên và logo T3 là thương hiệu của T3 Tools, Inc.; phần mã lấy từ bản gốc vẫn còn mang các
thương hiệu đó và chúng không thuộc về openduet.

## What it is

A secretary for coding agents that runs on your own computer. You only chat with it, from a phone app
(a PWA). It hands work to Claude Code, Codex, OpenCode and other agent CLIs, using the subscriptions you
already pay for, follows them, asks you when they get stuck, asks for approvals, and reports back.

- Chat app: [`apps/duet`](apps/duet). Server side: [`apps/server/src/duet`](apps/server/src/duet).
- Design (Vietnamese): [`docs/openduet/SPEC.md`](docs/openduet/SPEC.md) and the decisions in
  [`.dev/adr`](.dev/adr).
- Developing it (Vietnamese): [`docs/openduet/DEV.md`](docs/openduet/DEV.md).

## Why

Coding agents got good enough to work for an hour on their own. The way we use them did not keep up:

- **You are the babysitter.** You sit at the computer, open a terminal per task, and keep checking
  whether one of them is stuck on a question or waiting for an approval. Five agents running means five
  windows to watch.
- **Only at your desk.** Agents keep working when you walk away, but you cannot. A question they ask at
  lunch waits until you are back, and the hour is lost.
- **One vendor at a time.** Claude Code, Codex and the others each have their own app. You switch
  between them, and none of them remembers what you decided in the other.
- **What exists does not fit.** Claude Duet has the right idea (an agent that messages you first, in a
  single chat), but it is closed and Claude-only. Desktop GUIs such as T3 Code are made for the desk.
  Chat bots on Telegram send your code and conversations through someone else's servers. Hosted relays
  cost their makers money for every user, so sooner or later someone has to pay.

We wanted something that is open, works with any agent and the subscriptions you already have, lets you
manage it all from a phone in a few taps, keeps everything on your own computer, and costs nobody
anything to keep running. That is openduet.

## The idea

openduet turns the babysitting around. You talk to **one secretary**, from your phone, the way you would brief a
person. The secretary breaks the request into jobs, picks an agent for each, writes the brief, starts
it, keeps an eye on it, and **messages you first**: when a job is done, when it broke, when it needs a
decision. You answer in a line or tap a button, and go back to your day.

### Principles

- **Only a chat.** One conversation per channel, messages with buttons (Approve / Reject / View), push
  notifications. No IDE, no diff viewer, no terminal on the phone. The secretary shows results in
  words, pictures and links; the detail is there when you open the computer.
- **Your machine, your subscriptions.** Everything runs on your own computer and drives the agent CLIs
  you already pay for and are signed in to. Your code and chats never leave it, except to the agents
  themselves.
- **Costs the maintainer nothing to run.** No accounts, no cloud, no relay. Tailscale connects the
  phone to the computer, and the computer sends Web Push itself. So it can be free for everyone, for
  as long as anyone uses it.
- **Little to install.** One command on the computer, Tailscale on both sides, then "Add to Home
  screen". No app store.
- **Memory is the product.** A secretary that forgets what you decided last week is useless. Memory is
  measured with evals before it changes, not tuned by feel.

### How it works

- **Secretary and sub-sessions.** The secretary never edits code itself. Each job runs in its own
  sub-session (a Claude Code, Codex, … session in the right project), and its result comes back to the
  secretary, which reports to you. Small follow-ups go back to the session that already has the
  context instead of starting over.
- **Channels.** You group work into channels (a project, a topic), each with its own secretary.
  Reports climb in layers: a sub-session reports to its channel, and the channel's secretary only
  raises what really matters to the main "Everything" channel. Your attention goes where it is needed.
- **One list of what needs you.** Each secretary keeps the full list of open suggestions and
  questions at the end of its message, so a side question never wipes out what is waiting for you.
- **Memory.** Each channel keeps a short notebook the secretary writes after real work (goals,
  decisions, open items). A new session can start from that notebook or start clean. Longer-term
  memory is a small local search over past chats plus dated facts, in SQLite, picked by benchmark
  ([ADR-0004](.dev/adr/0004-tri-nho-lean2.md)).
- **Built on T3 Code.** T3 Code already solved the hard part: wrapping many agent CLIs, long runs,
  worktrees, saved state. openduet keeps its server almost untouched and adds `duet/` on top, so
  upstream fixes keep flowing in.

The reasoning behind each choice is in the decision records in [`.dev/adr`](.dev/adr) (Vietnamese).

### What's next

- A way in without Tailscale (peer-to-peer WebRTC, with public Nostr relays to find each other), still
  with no server to run.
- Windows and Linux.
- Clean up the leftover T3 branding in the upstream apps this repo does not use.

## Install

openduet runs on the computer that does the work (macOS is the only platform tested) and you use it
from a browser there or from your phone.

**You need**

- [Tailscale](https://tailscale.com/download) on the computer and the phone, **signed in to the same
  account**, with MagicDNS and HTTPS certificates turned on in the
  [admin console](https://login.tailscale.com/admin/dns).
- At least one coding agent CLI installed and signed in on the computer, such as
  [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (`claude`) or
  [Codex](https://github.com/openai/codex) (`codex`). openduet uses them as they are.
- `git`.

**1. Get the code**

```bash
curl -fsSL https://vite.plus | bash
```

This installs `vp` ([Vite+](https://vite.plus)), which also brings the Node version the repo needs.
Open a new terminal, then:

```bash
git clone https://github.com/bachdyon/openduet.git
```

```bash
cd openduet && vp i && vp -C apps/duet build
```

The first install takes a few minutes.

**2. Run it in the background**

```bash
scripts/openduet/service.sh install
```

This adds a macOS login service that starts openduet now and at every login, restarts it if it stops,
and publishes it on your tailnet with `tailscale serve`. Its data stays in `.t3/dev` inside the repo.
`service.sh status`, `log`, `restart` and `uninstall` do what they say.

To try it without a service, run `vp run dev --share --home-dir "$PWD/.t3/dev"` in the repo instead
and keep that terminal open.

**3. Open the app**

- On the computer: <http://localhost:5733/duet/>
- On the phone: `https://<computer-name>.<tailnet>.ts.net:5733/duet/`. The host is in the
  `pairingUrl:` line of `service.sh log`; keep the host and open `/duet/` on it. In the browser menu choose **Add to Home screen**, then tap **Bật thông báo** (turn on
  notifications) in the app.

No pairing code is needed: the app lets in a browser on the computer itself and any device on the same
Tailscale account, and nobody else.

**Update**

```bash
git pull && vp i && vp -C apps/duet build && scripts/openduet/service.sh restart
```

**Remove**

```bash
scripts/openduet/service.sh uninstall
```

Then delete the folder. That also deletes openduet's data (`.t3/dev`).

## Status

Personal, early, and moving fast. Expect breaking changes. macOS is the only platform tested.

## Before you use it

- **Your machine, your accounts.** openduet drives agent CLIs signed in with your own accounts. Check
  each provider's current terms (Anthropic, OpenAI, …) before using a personal subscription this way.
- **Access.** The phone reaches the computer over [Tailscale](https://tailscale.com). Only a browser on
  the computer itself, or a device signed in to the same Tailscale account, can open the app. The agents
  it starts can run commands on your computer.

## License

MIT, as the upstream code: see [LICENSE](LICENSE). The license covers source code only and grants no
rights to T3 Tools, Inc.'s trademarks.
