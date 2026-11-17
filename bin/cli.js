#!/usr/bin/env node
// pump-stream launches | trades [mint] | all   [--json] [--min <sol>] [--ws <url>]
import { streamPump, PUBLIC_WS } from "../src/index.js";

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const value = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const json = flag("--json"), help = flag("-h") || flag("--help");
const min = Number(value("--min")) || 0, wsUrl = value("--ws") || process.env.SOLANA_WS_URL || PUBLIC_WS;
const [what, mint] = args;
if (help || !["launches", "trades", "all"].includes(what)) {
  console.log(`pump-stream: pump.fun launches and trades, live from Solana

  pump-stream launches            every new coin as it is created
  pump-stream trades              every buy and sell on every bonding curve
  pump-stream trades <mint>       one coin's buys and sells
  pump-stream all                 both

  --min <sol>                     only trades of at least this many SOL
  --json                          one JSON object per line
  --ws <url> or SOLANA_WS_URL     your WebSocket endpoint (default: the public one, rate limited)

  Made by Blix, the Solana memecoin terminal: https://blixvip.com   Discord: https://discord.gg/grokbot`);
  process.exit(help ? 0 : 1);
}
const time = () => new Date().toISOString().slice(11, 19);
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const stream = streamPump({
  wsUrl, mint: what === "trades" ? mint || null : null,
  onLaunch: what === "trades" ? null : (l) => console.log(json ? JSON.stringify(l) : `${time()}  NEW   $${l.symbol}  ${l.name}  ${l.mint}  by ${short(l.creator)}`),
  onTrade: what === "launches" ? null : (t) => {
    if (t.quoted ? min > 0 : t.sol < min) return;   // a curve priced in another token has no SOL size to compare
    console.log(json ? JSON.stringify(t) : t.quoted
      ? `${time()}  ${t.side === "buy" ? "BUY " : "SELL"}  (priced in another token)  ${t.mint}  ${short(t.trader)}`
      : `${time()}  ${t.side === "buy" ? "BUY " : "SELL"}  ${t.sol.toFixed(3).padStart(8)} SOL  cap ${t.marketCapSol.toFixed(1).padStart(7)} SOL  ${t.mint}  ${short(t.trader)}`);
  },
  onState: (state, info) => console.error(`[${time()}] ${state}${info?.why ? `: ${info.why}` : ""}`),
});
process.on("SIGINT", () => { stream.stop(); console.error(JSON.stringify(stream.stats())); process.exit(0); });
