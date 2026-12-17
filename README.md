<p align="center">
  <img src="docs/openduet/logo.svg" width="96" height="96" alt="openduet logo" />
</p>

<h1 align="center">openduet</h1>

<p align="center">Talk to one secretary instead of ten coding agents.<br />Open source, runs on your computer, uses the subscriptions you already have.</p>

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

**It works with** Claude Code, Codex, OpenCode, Cursor, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx,
and any [ACP](https://agentclientprotocol.com) agent: every agent the T3 Code server it is built on can
drive. If an agent is installed and signed in on your computer, the secretary can hand it work.

- **The secretary** runs on Claude Code (Sonnet) when it is available, otherwise on your default agent.
- **Each job** goes to the agent that fits it, chosen per job: Claude by default, Codex for small,
  clear tasks, or whichever agent you ask for.
- Tested mostly with Claude Code and Codex so far. The other agents come from the upstream server and
  should work, but have not been tried with openduet.

- Chat app: [`apps/duet`](apps/duet). Server side: [`apps/server/src/duet`](apps/server/src/duet).
- Design (Vietnamese): [`docs/openduet/SPEC.md`](docs/openduet/SPEC.md) and the decisions in
  [`.dev/adr`](.dev/adr).
- Developing it (Vietnamese): [`docs/openduet/DEV.md`](docs/openduet/DEV.md).

## Why

**One person cannot hold too many conversations at once.** It has always been true of people: a
manager with thirty direct reports spends the day answering messages and decides nothing well. Every
open conversation costs attention, whether it needs you right now or not. That is why organizations
have layers, and why busy people have a secretary or a chief of staff: one person who talks to
everyone else, handles what they can, and brings you only what needs you, already summarized.

Coding agents put every developer in that manager's chair. Each agent is another conversation: it needs
a brief, asks questions, waits for approvals, reports back. One agent is fine. Five running at once is
five conversations, and the limit is no longer the agents. It is you:

- **You become the babysitter.** You open a terminal per task and keep checking which one is stuck on a
  question or waiting for an approval. Most of the checking finds nothing, but you cannot stop checking.
- **Only at your desk.** Agents keep working when you walk away, but you cannot. A question they ask at
  lunch waits until you are back, and the hour is lost.
- **Scattered context.** Claude Code, Codex and the others each have their own app and their own
  history. You switch between them, and none of them remembers what you decided in another.

Adding more agents, or making each one smarter, does not fix this, because the bottleneck is how many
conversations one person can follow. What fixes it is the old answer: **a single point of contact**.
You talk to one secretary. The secretary talks to all the agents, keeps track of them, and comes to you
only when you are actually needed.

### What exists, and why it is not enough

The big labs saw the same problem and built the same kind of secretary. As of December 2026:

**Claude Duet (Anthropic).** The closest thing to the idea: one chat, an agent that messages you
first, a morning brief and check-ins. But:

- **It spends the same quota as your coding.** Duet has no allowance of its own. It draws on the same
  usage limits as the rest of Claude and Claude Code, and its proactive background work (brief,
  check-ins) counts toward your weekly limit. The secretary and the agents doing the real work compete
  for one budget.
- **Past the limit, you pay per use.** When the limit is reached, the brief and check-ins stop, and
  other work keeps going only if you have turned on paid usage credits. The launch offer of $500 of Duet
  usage a week is temporary (until January 8, 2027) and does not cover the Claude Code sessions Duet
  starts. Pricing after that has not been announced. In practice, heavy use means Max ($100–$200 a month)
  plus credits.
- **Claude only.** It starts Claude projects, Cowork tasks and Claude Code sessions. It cannot hand work
  to Codex or any other agent, and it cannot use a subscription you already pay for elsewhere.
- **Runs in Anthropic's cloud.** Duet works on its own virtual machine in the cloud. Your code and
  conversations go there, and reaching your own computer is a separate opt-in.
- **Not everywhere, not open.** Not available in the EU, the UK or Switzerland at launch, and closed
  source.

**ChatGPT dots (OpenAI).** The same model from the other side: each "dot" is an agent with its own
cloud computer and browser.

- **A paid ChatGPT plan is required** (Plus, rolling out gradually, or Pro, Business, Enterprise), and
  usage terms per plan are still being set after the launch period.
- **Work it delegates spends your normal allowance.** Tasks a dot hands to ChatGPT Work or Codex use
  those tools' usual limits, so again the secretary and the coding share one budget.
- **OpenAI only, in OpenAI's cloud, closed source.** It cannot drive Claude Code or other agents.

**Everything else.** Desktop GUIs such as T3 Code or Conductor manage many agents well, but they are
made for the desk, and they do not message you first. Chat bots on Telegram or Slack send your code and
conversations through someone else's servers. Self-hosted relays and tunnels cost their makers money
for every user, so sooner or later someone has to pay.

So the pattern is the same everywhere: the secretary is tied to one vendor, runs in that vendor's cloud,
and is billed on top of (or out of) the subscription you bought for coding.

openduet is that secretary, built the other way around:

- **No new bill.** It runs the agent CLIs you are already signed in to (Claude Code, Codex, OpenCode,
  …) on the subscriptions you already pay for. There is no openduet plan and no credits to buy. The
  secretary itself is an agent session too, so it does use some of your quota, but you choose which
  agent and model it runs on, and a small model is enough for a secretary.
- **Any agent, mixed.** One job can go to Claude Code and the next to Codex, chosen per job. When one
  vendor's limit runs out, you can send the work to another.
- **On your computer.** The secretary, the agents, the code and the memory stay on your machine. The
  phone talks to it directly over your own Tailscale network.
- **Open and free to run.** MIT-licensed, and there is no server of ours in the middle, so it costs
  nobody anything to keep it running.

Prices and terms above come from public reports at the time of writing and change often; check
Anthropic's and OpenAI's own pages for the current ones.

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
- **Work you do elsewhere.** openduet reads the sessions you run yourself in Claude Code, Codex,
  Cursor and Grok on the same computer (read only, kept on your computer) and keeps a short index.
  The secretary reads it only when you mention that work, and can pick a session up in a new
  sub-session. The Sessions tab lists them too, and a new channel can start from a folder you
  already work in ([ADR-0013](.dev/adr/0013-viec-o-agent-khac.md)).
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
