// pump-stream: every pump.fun launch and trade, live, straight from Solana. It subscribes to the pump.fun program's
// logs over a WebSocket and decodes the events in them: new coins (name, ticker, mint, creator) and trades (who,
// which way, how much, the market cap after). No API key, no indexer, zero dependencies. Node 22+ or a browser.
//
// A small, open piece of what powers Blix (https://blixvip.com), the Solana memecoin terminal.

export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const PUBLIC_WS = "wss://api.mainnet-beta.solana.com";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = "1" + out; }
  return out;
}

// The first 8 bytes of an Anchor event name it.
const CREATE = "1b72a94ddeeb6376", TRADE = "bddb7fd34ee661ee";
const hex8 = (b) => { let s = ""; for (let i = 0; i < 8; i++) s += b[i].toString(16).padStart(2, "0"); return s; };
const u64 = (view, at) => Number(view.getBigUint64(at, true));
const text = new TextDecoder();

/** Bytes of one "Program data:" log line -> a launch, a trade, or null (some other event, or not enough bytes). */
export function decodeEvent(bytes) {
  if (!bytes || bytes.length < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), kind = hex8(bytes);
  try {
    if (kind === CREATE) {
      // name, symbol, uri: each a u32 length and that many UTF-8 bytes. Then mint, bonding curve, creator.
      let o = 8; const strings = [];
      for (let i = 0; i < 3; i++) { const len = view.getUint32(o, true); o += 4; if (len > 2000 || o + len > bytes.length) return null; strings.push(text.decode(bytes.subarray(o, o + len))); o += len; }
      if (o + 96 > bytes.length) return null;
      const mint = b58encode(bytes.subarray(o, o + 32));
      return { type: "launch", name: strings[0], symbol: strings[1], uri: strings[2], mint, bondingCurve: b58encode(bytes.subarray(o + 32, o + 64)), creator: b58encode(bytes.subarray(o + 64, o + 96)), blix: `https://blixvip.com/#/coin/${mint}` };
    }
    if (kind === TRADE) {
      if (bytes.length < 121) return null;
      const mint = b58encode(bytes.subarray(8, 40));
      const sol = u64(view, 40) / 1e9, tokens = u64(view, 48) / 1e6, virtualSol = u64(view, 97) / 1e9, virtualTokens = u64(view, 105) / 1e6;
      // A curve priced in a token other than SOL reports no virtual SOL: its amounts are in that token, so there is
      // no SOL size or SOL market cap to give.
      const quoted = !(virtualSol > 0);
      const realTokens = bytes.length >= 129 ? u64(view, 121) / 1e6 : null;
      return {
        type: "trade", mint, side: bytes[56] === 1 ? "buy" : "sell", sol: quoted ? null : sol, tokens,
        trader: b58encode(bytes.subarray(57, 89)), timestamp: Number(view.getBigInt64(89, true)),
        virtualSol: quoted ? null : virtualSol, virtualTokens, quoted,
        // The curve's price right after this trade, on a supply of one billion.
        marketCapSol: !quoted && virtualTokens > 0 ? (virtualSol / virtualTokens) * 1e9 : null,
        // Share of the curve's 793.1M tokens already bought (a standard curve), 0-100.
        progressPct: realTokens != null ? Math.max(0, Math.min(100, +((1 - realTokens / 793_100_000) * 100).toFixed(2))) : null,
        blix: `https://blixvip.com/#/coin/${mint}`,
      };
    }
  } catch { return null; }
  return null;
}

const fromBase64 = (s) => (typeof Buffer !== "undefined" ? new Uint8Array(Buffer.from(s, "base64")) : Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
/** A transaction's log lines -> the pump.fun launches and trades in it. */
export function decodeLogs(logs) {
  // The program logs some events twice in one transaction (once itself, once through a self-call): the same bytes
  // are one event.
  const out = [], seen = new Set();
  for (const line of logs || []) {
    if (typeof line !== "string" || !line.startsWith("Program data: ")) continue;
    const data = line.slice(14);
    let ev = null; try { ev = decodeEvent(fromBase64(data)); } catch {}
    if (!ev) continue;
    const key = ev.type === "launch" ? `launch:${ev.mint}` : data;
    if (seen.has(key)) continue;
    seen.add(key); out.push(ev);
  }
  return out;
}

/**
 * Follow pump.fun live.
 * @param {object} options
 * @param {(launch: object) => void} [options.onLaunch]  A new coin: { name, symbol, uri, mint, bondingCurve, creator, signature, slot }.
 * @param {(trade: object) => void} [options.onTrade]    A buy or sell: { mint, side, sol, tokens, trader, marketCapSol, signature, slot }.
 * @param {string} [options.mint]            Only this coin's trades (the subscription then mentions the mint, far less traffic).
 * @param {string} [options.wsUrl]           wss:// endpoint (default: the public one, which is rate limited).
 * @param {string} [options.commitment]      "processed" (fastest, default), "confirmed" or "finalized".
 * @param {number} [options.silentMs=20000]  No message for this long means the feed died: reconnect.
 * @param {(state: string, info?: object) => void} [options.onState]  "connecting", "open", "reconnecting", "closed".
 * @param {typeof WebSocket} [options.WebSocket]
 * @returns {{ stop: () => void, stats: () => object }}
 */
export function streamPump({ onLaunch = null, onTrade = null, mint = null, wsUrl = PUBLIC_WS, commitment = "processed", silentMs = 20_000, onState = null, WebSocket: WS = globalThis.WebSocket } = {}) {
  if (typeof WS !== "function") throw new Error("No WebSocket here: use Node 22+ or pass { WebSocket }.");
  if (!onLaunch && !onTrade) throw new TypeError("pass onLaunch, onTrade, or both");
  const stats = { state: "idle", connects: 0, transactions: 0, launches: 0, trades: 0, failed: 0, lastError: null };
  let ws = null, epoch = 0, stopped = false, backoff = 500, silence = null, retry = null;
  const say = (state, info) => { stats.state = state; try { onState?.(state, info); } catch {} };
  const arm = (mine) => { clearTimeout(silence); silence = setTimeout(() => { if (mine === epoch) drop("nothing received, feed presumed dead"); }, silentMs); };
  function drop(why) {
    stats.lastError = why; clearTimeout(silence);
    const old = ws; ws = null; epoch++;
    if (old) { try { old.onopen = old.onmessage = old.onclose = old.onerror = null; old.close(); } catch {} }
    if (stopped || retry) return;
    const wait = Math.round(backoff * (0.5 + Math.random())); backoff = Math.min(30_000, backoff * 2);
    say("reconnecting", { why, inMs: wait });
    retry = setTimeout(() => { retry = null; connect(); }, wait);
  }
  function connect() {
    if (stopped) return;
    const mine = ++epoch;
    say(stats.connects ? "reconnecting" : "connecting");
    let sock; try { sock = new WS(wsUrl); } catch (e) { return drop(String(e?.message || e)); }
    ws = sock; arm(mine);
    sock.onopen = () => {
      if (mine !== epoch) return;
      stats.connects++; backoff = 500; say("open");
      sock.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "logsSubscribe", params: [{ mentions: [mint || PUMP_PROGRAM] }, { commitment }] }));
      arm(mine);
    };
    sock.onmessage = (ev) => {
      if (mine !== epoch) return;
      arm(mine);
      let m; try { m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)); } catch { return; }
      if (m.error) { stats.lastError = m.error.message || "subscribe refused"; return; }
      const v = m.params?.result?.value;
      if (!v) return;
      stats.transactions++;
      if (v.err) { stats.failed++; return; }   // a failed transaction's events did not happen
      const slot = m.params.result.context?.slot ?? null;
      for (const e of decodeLogs(v.logs)) {
        const full = { ...e, signature: v.signature, slot };
        if (e.type === "launch") { stats.launches++; if (!mint || e.mint === mint) { try { onLaunch?.(full); } catch {} } }
        else if (!mint || e.mint === mint) { stats.trades++; try { onTrade?.(full); } catch {} }
      }
    };
    sock.onerror = () => { if (mine === epoch) stats.lastError = "socket error"; };
    sock.onclose = (ev) => { if (mine === epoch) drop(`closed${ev?.code ? ` (${ev.code})` : ""}`); };
  }
  connect();
  return {
    stop() { stopped = true; clearTimeout(silence); clearTimeout(retry); const old = ws; ws = null; epoch++; if (old) { try { old.onopen = old.onmessage = old.onclose = old.onerror = null; old.close(); } catch {} } say("closed"); },
    stats: () => ({ ...stats }),
  };
}
