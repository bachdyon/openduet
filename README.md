# openduet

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
- Running it: [`docs/openduet/DEV.md`](docs/openduet/DEV.md).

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
