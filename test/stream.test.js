import test from "node:test";
import assert from "node:assert/strict";
import { decodeEvent, decodeLogs, streamPump, b58encode, PUMP_PROGRAM } from "../src/index.js";

const key = (fill) => new Uint8Array(32).fill(fill);
// Bytes of a CreateEvent and a TradeEvent, as the program logs them.
function createEvent({ name = "Cat", symbol = "CAT", uri = "https://x.test/cat.json", mint = key(1), curve = key(2), creator = key(3) } = {}) {
  const enc = new TextEncoder(), parts = [Buffer.from("1b72a94ddeeb6376", "hex")];
  for (const s of [name, symbol, uri]) { const b = enc.encode(s), len = Buffer.alloc(4); len.writeUInt32LE(b.length); parts.push(len, Buffer.from(b)); }
  parts.push(Buffer.from(mint), Buffer.from(curve), Buffer.from(creator), Buffer.alloc(40));
  return Buffer.concat(parts);
}
function tradeEvent({ mint = key(1), sol = 0.5, tokens = 17_000_000, buy = true, trader = key(9), vSol = 30.5, vTok = 1_056_000_000, rTok = 776_100_000, ts = 1794950333 } = {}) {
  const b = Buffer.alloc(129);
  Buffer.from("bddb7fd34ee661ee", "hex").copy(b, 0); Buffer.from(mint).copy(b, 8);
  b.writeBigUInt64LE(BigInt(Math.round(sol * 1e9)), 40); b.writeBigUInt64LE(BigInt(Math.round(tokens * 1e6)), 48);
  b[56] = buy ? 1 : 0; Buffer.from(trader).copy(b, 57); b.writeBigInt64LE(BigInt(ts), 89);
  b.writeBigUInt64LE(BigInt(Math.round(vSol * 1e9)), 97); b.writeBigUInt64LE(BigInt(Math.round(vTok * 1e6)), 105);
  b.writeBigUInt64LE(BigInt(Math.round(rTok * 1e6)), 121);
  return b;
}
const line = (buf) => `Program data: ${buf.toString("base64")}`;

test("a launch is decoded: name, ticker, metadata link, mint, curve, creator", () => {
  const e = decodeEvent(createEvent({ name: "Grand Theft Inu", symbol: "GTI" }));
  assert.deepEqual([e.type, e.name, e.symbol, e.uri], ["launch", "Grand Theft Inu", "GTI", "https://x.test/cat.json"]);
  assert.deepEqual([e.mint, e.bondingCurve, e.creator], [b58encode(key(1)), b58encode(key(2)), b58encode(key(3))]);
  assert.equal(e.blix, `https://blixvip.com/#/coin/${b58encode(key(1))}`);
});

test("a trade is decoded: side, size, trader, market cap and progress after it", () => {
  const e = decodeEvent(tradeEvent({ sol: 0.5, buy: true }));
  assert.deepEqual([e.type, e.side, e.sol, e.tokens, e.trader, e.timestamp, e.quoted], ["trade", "buy", 0.5, 17_000_000, b58encode(key(9)), 1794950333, false]);
  assert.ok(Math.abs(e.marketCapSol - 28.88) < 0.01);
  assert.equal(e.progressPct, 2.14);
  assert.equal(decodeEvent(tradeEvent({ buy: false })).side, "sell");
});

test("a curve priced in another token has no SOL size or SOL cap", () => {
  const e = decodeEvent(tradeEvent({ vSol: 0 }));
  assert.deepEqual([e.quoted, e.sol, e.marketCapSol], [true, null, null]);
});

test("junk, other events and truncated bytes are not events", () => {
  assert.equal(decodeEvent(new Uint8Array(4)), null);
  assert.equal(decodeEvent(Buffer.alloc(200, 7)), null);
  assert.equal(decodeEvent(tradeEvent().subarray(0, 100)), null);
  assert.equal(decodeEvent(createEvent().subarray(0, 30)), null);
  const huge = createEvent(); huge.writeUInt32LE(0xffffff, 8);
  assert.equal(decodeEvent(huge), null, "an absurd string length is refused");
});

test("a transaction's logs give its events once each, in order", () => {
  const c = createEvent(), t = tradeEvent();
  const events = decodeLogs(["Program log: Instruction: Create", line(c), line(c), "Program log: Instruction: Buy", line(t), line(t), "Program data: !!!not base64!!!", null]);
  assert.deepEqual(events.map((e) => e.type), ["launch", "trade"]);
  assert.equal(decodeLogs(undefined).length, 0);
});

// A WebSocket the test drives by hand.
function fakeSockets() {
  const all = [];
  class Fake { constructor(url) { this.url = url; this.sent = []; this.closed = false; all.push(this); } send(t) { this.sent.push(JSON.parse(t)); } close() { this.closed = true; } }
  return { Fake, all };
}
const note = (logs, { err = null, signature = "sig", slot = 7 } = {}) => ({ data: JSON.stringify({ method: "logsNotification", params: { result: { context: { slot }, value: { signature, err, logs } } } }) });
const tick = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("streamPump subscribes to the program and hands out launches and trades with their signature", () => {
  const { Fake, all } = fakeSockets(), got = [];
  const s = streamPump({ WebSocket: Fake, onLaunch: (l) => got.push(["launch", l.symbol, l.signature, l.slot]), onTrade: (t) => got.push(["trade", t.side, t.signature]) });
  all[0].onopen();
  assert.deepEqual(all[0].sent[0].params[0], { mentions: [PUMP_PROGRAM] });
  all[0].onmessage(note([line(createEvent()), line(tradeEvent())], { signature: "abc" }));
  assert.deepEqual(got, [["launch", "CAT", "abc", 7], ["trade", "buy", "abc"]]);
  assert.deepEqual([s.stats().launches, s.stats().trades], [1, 1]);
  s.stop();
});

test("a failed transaction's events are ignored", () => {
  const { Fake, all } = fakeSockets(); let n = 0;
  const s = streamPump({ WebSocket: Fake, onTrade: () => n++ });
  all[0].onopen(); all[0].onmessage(note([line(tradeEvent())], { err: { InstructionError: [0, "Custom"] } }));
  assert.equal(n, 0); assert.equal(s.stats().failed, 1);
  s.stop();
});

test("with a mint, only that coin's trades arrive and the subscription mentions the mint", () => {
  const { Fake, all } = fakeSockets(), mine = b58encode(key(1)), got = [];
  const s = streamPump({ WebSocket: Fake, mint: mine, onTrade: (t) => got.push(t.mint) });
  all[0].onopen();
  assert.deepEqual(all[0].sent[0].params[0], { mentions: [mine] });
  all[0].onmessage(note([line(tradeEvent({ mint: key(1) })), line(tradeEvent({ mint: key(5) }))]));
  assert.deepEqual(got, [mine]);
  s.stop();
});

test("a dropped or silent socket is replaced; stop() ends it", async () => {
  const { Fake, all } = fakeSockets();
  const s = streamPump({ WebSocket: Fake, onTrade() {}, silentMs: 40 });
  all[0].onopen();
  await tick(900);
  assert.ok(all[0].closed, "the silent socket was closed");
  assert.ok(all.length >= 2, "a new one was opened");
  s.stop();
  const n = all.length; await tick(100);
  assert.equal(all.length, n);
  assert.throws(() => streamPump({ WebSocket: Fake }), /onLaunch, onTrade/);
});

test("random bytes and partially valid event frames decode safely (seed 7319)", () => {
  let seed = 7319;
  const byte = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
  const launch = createEvent(), trade = tradeEvent();
  const seen = new Set();
  for (let i = 0; i < 4000; i++) {
    const bytes = Buffer.from(Array.from({ length: byte() }, byte));
    // Retain enough of the header to exercise both decoders, including string lengths.
    if (i % 4 === 1) trade.copy(bytes, 0, 0, 8);
    if (i % 4 === 2) launch.copy(bytes, 0, 0, 8);
    if (i % 4 === 3) launch.copy(bytes, 0, 0, launch.length - 3 * 32 - 40);
    const event = decodeEvent(bytes);
    if (event === null) continue;
    seen.add(event.type);
    assert.match(event.mint, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    if (event.type === "launch") {
      assert.equal(typeof event.name, "string");
      assert.equal(typeof event.creator, "string");
    } else {
      assert.equal(event.type, "trade");
      assert.ok(["buy", "sell"].includes(event.side));
      assert.ok(Number.isFinite(event.tokens));
      assert.ok(event.progressPct === null || (event.progressPct >= 0 && event.progressPct <= 100));
    }
  }
  assert.deepEqual(seen, new Set(["trade", "launch"]));
});
