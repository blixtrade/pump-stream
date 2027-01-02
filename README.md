# pump-stream

**Every pump.fun launch and trade, live, straight from Solana.** A new token listener and a trade stream over one WebSocket: new coins with name, ticker, mint and creator; buys and sells with size, trader and the market cap after. No API key, no indexer, zero dependencies.

[![Tests](https://github.com/blixtrade/pump-stream/actions/workflows/test.yml/badge.svg)](https://github.com/blixtrade/pump-stream/actions/workflows/test.yml)
![dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)
![node: 22+](https://img.shields.io/badge/node-22%2B-blue)
[![license: MIT](https://img.shields.io/badge/license-MIT-black)](LICENSE)
[![Discord](https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/grokbot)

<a href="https://blixvip.com"><img src="assets/blix-hero.jpg" width="100%" alt="BLIX: AI-powered Solana memecoin terminal. Trade memes first."></a>

**[Start trading at blixvip.com →](https://blixvip.com)** &nbsp;·&nbsp; [Public API](https://blixvip.com/api) &nbsp;·&nbsp; [MCP server](https://blixvip.com/mcp) &nbsp;·&nbsp; [Discord](https://discord.gg/grokbot)

Built by the team behind **[Blix](https://blixvip.com)**, the 0% fee Solana memecoin terminal. Blix shows every pump.fun launch the moment it lands; this is a small, open version of the listener underneath.

## Try it

```bash
npx github:blixvip/pump-stream launches
```

```
21:18:53  NEW   $0x  0xUNKNOWN  CHmHMxeGeeh5Zd4pPDKKA335dyfr9dajYbViC2mUpump  by 3kZh…vkGF
```

```bash
npx github:blixvip/pump-stream trades --min 1        # every buy and sell of 1 SOL or more
npx github:blixvip/pump-stream trades <mint>         # one coin
npx github:blixvip/pump-stream all --json            # everything, one JSON object per line
```

It works on the free public endpoint. In a 14-second test it decoded 1,205 trades and 9 launches. For anything serious, set `SOLANA_WS_URL` to your own.

## Install

```bash
npm install github:blixvip/pump-stream
```

Node 22 or newer (it uses the built-in `WebSocket`), or any browser. No dependencies.

## Use it

```js
import { streamPump } from "pump-stream";

const stream = streamPump({
  wsUrl: process.env.SOLANA_WS_URL,           // optional
  onLaunch: (coin) => {
    console.log("new coin", coin.symbol, coin.name, coin.mint, "by", coin.creator);
  },
  onTrade: (t) => {
    if (t.side === "buy" && t.sol >= 2) console.log(t.trader, "bought", t.sol, "SOL of", t.mint, "cap now", t.marketCapSol);
  },
});

// later
stream.stop();
```

A launch:

```js
{ type: "launch", name, symbol, uri,          // uri is the metadata JSON (image, description, socials)
  mint, bondingCurve, creator,
  signature, slot,
  blix: "https://blixvip.com/#/coin/<mint>" }
```

A trade:

```js
{ type: "trade", mint, side: "buy" | "sell",
  sol, tokens, trader, timestamp,
  marketCapSol,                               // the curve's cap right after this trade
  progressPct,                                // share of the curve already bought, 0-100
  virtualSol, virtualTokens,
  quoted,                                     // true for a curve priced in another token: no SOL figures then
  signature, slot, blix }
```

Follow one coin only (the subscription then mentions the mint, a fraction of the traffic):

```js
streamPump({ mint: "<mint>", onTrade: (t) => console.log(t.side, t.sol) });
```

Already have logs from your own subscription, Geyser or a transaction? Decode them without the socket:

```js
import { decodeLogs } from "pump-stream";
const events = decodeLogs(transaction.meta.logMessages);   // launches and trades in that transaction
```

## How it works

pump.fun is a Solana program. Every transaction that touches it carries log lines, and the program writes its events into them as `Program data: <base64>`. The first eight bytes say which event it is:

| Event | First 8 bytes (hex) | Carries |
|---|---|---|
| Create | `1b72a94ddeeb6376` | name, symbol, uri, mint, bonding curve, creator |
| Trade | `bddb7fd34ee661ee` | mint, SOL amount, token amount, buy or sell, trader, timestamp, reserves after |

`pump-stream` opens one `logsSubscribe` that mentions the program (or one mint), decodes those two events, drops transactions that failed, and removes the duplicate copy the program logs of the same event. If the socket closes or goes silent it reconnects with backoff.

## What this is not

This is the simple version. It hears coins while they are on the bonding curve. It does not follow a coin onto PumpSwap after migration, fetch the picture and socials behind `uri`, keep history, backfill what a dropped connection missed, or tell you whether a creator has rugged before. [Blix](https://blixvip.com) does all of that on one screen, with AI ratings and known wallets. Every event here carries a `blix` link to the coin's page.

## FAQ

**How do I detect new pump.fun tokens in real time?** Subscribe to the pump.fun program's logs with `logsSubscribe` and decode the Create event. `streamPump({ onLaunch })` does exactly that.

**How do I get live pump.fun trades without an API key?** The same subscription carries a Trade event for every buy and sell. `onTrade` receives them decoded.

**Is this a sniper bot?** No. It is the listening half: it tells you what launched and what traded. It never signs or sends a transaction and never asks for a key.

**Does it work on the public Solana RPC?** Yes for a look. The public WebSocket is rate limited and can drop you under load; a keyed endpoint is steadier.

**How fast is it?** It defaults to the `processed` commitment, the earliest a node reports. Pass `commitment: "confirmed"` if you would rather wait for confirmation.

**Can I get the market cap from a trade?** Yes: `marketCapSol` is the curve's price after the trade times one billion tokens. For the current reading of any coin without waiting for a trade, use [pump-curve](https://github.com/blixvip/pump-curve).

## Contributing

Pull requests are welcome, and this is a good first open source project: the whole library is a few hundred lines, there is nothing to install, and `npm test` runs in a second.

[![good first issues](https://img.shields.io/github/issues/blixvip/pump-stream/good%20first%20issue?label=good%20first%20issues&color=7057ff)](https://github.com/blixvip/pump-stream/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)
[![help wanted](https://img.shields.io/github/issues/blixvip/pump-stream/help%20wanted?label=help%20wanted&color=008672)](https://github.com/blixvip/pump-stream/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22)
[![Discord](https://img.shields.io/badge/Discord-ask%20before%20you%20build-5865F2?logo=discord&logoColor=white)](https://discord.gg/grokbot)

1. Pick a [good first issue](https://github.com/blixvip/pump-stream/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) and comment that you are taking it.
2. `git clone`, change the code, add a test, `npm test`.
3. Open a pull request. Contributors are credited in the release notes.

See [CONTRIBUTING.md](CONTRIBUTING.md). Questions go in the [Discord](https://discord.gg/grokbot).

Prefer GitLab? The same code is mirrored at [gitlab.com/blix_vip/pump-stream](https://gitlab.com/blix_vip/pump-stream), and merge requests there are welcome too. Issues are tracked on GitHub.

<a href="https://github.com/blixvip/pump-stream/graphs/contributors"><img src="https://contrib.rocks/image?repo=blixvip/pump-stream" alt="Contributors to pump-stream"></a>

## More from Blix

| | |
|---|---|
| [pump-curve](https://github.com/blixvip/pump-curve) | Read a pump.fun bonding curve: price, market cap, progress, migration |
| [sol-holders](https://github.com/blixvip/sol-holders) | Top holders of any Solana token, with pools and curves left out |
| [solana-swap-parser](https://github.com/blixvip/solana-swap-parser) | What a Solana transaction traded: wallet, sold, bought, price, DEX |
| [solana-rpc-pool](https://github.com/blixvip/solana-rpc-pool) | A Solana RPC load balancer: several endpoints, rate limits, failover |
| [solana-ws-keepalive](https://github.com/blixvip/solana-ws-keepalive) | Solana WebSocket subscriptions that reconnect on their own |

**[Blix](https://blixvip.com)** is a Solana memecoin terminal with 0% fees on every trade: every pump.fun launch live, AI coin ratings, narratives, wallet and X tracking, and one-click trading.

- Website: **https://blixvip.com**
- This project's page: https://blixvip.github.io/pump-stream/
- Guide: [How to detect new pump.fun tokens in real time (and stream every trade)](https://blixvip.github.io/pump-stream/detect-new-pump-fun-tokens-in-real-time.html)
- Public API: https://blixvip.com/api &nbsp;·&nbsp; MCP server for AI agents: https://blixvip.com/mcp
- More open source from the same team: https://github.com/blixvip
- Questions, ideas, or help with this library: **[discord.gg/grokbot](https://discord.gg/grokbot)**

pump-stream is not affiliated with pump.fun.


## 🔌 Hosted API & Data Feeds

Building a trading bot, dashboard, or AI agent? **[memecoinapi.com](https://memecoinapi.com/?utm_source=github&utm_medium=readme&utm_campaign=pump-stream)** provides 88+ hosted endpoints for Solana, pump.fun, and multi-chain token data (metadata, rug checks, holders, bundles, wallet PnL, trending, live WebSocket & MCP). **[Get an API key →](https://memecoinapi.com/keys?utm_source=github&utm_medium=readme&utm_campaign=pump-stream)**

## License

MIT
