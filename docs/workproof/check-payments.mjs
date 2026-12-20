#!/usr/bin/env node
// Asks a public Zcash testnet lightwallet service whether each transaction in
// testnet-payments.json is in the block at its recorded height.
//
//   node docs/workproof/check-payments.mjs
//
// Needs Node 22 and nothing else. It speaks the two read-only calls it uses
// (GetLightdInfo and GetBlock) over Node's own HTTP/2. It asks for blocks by
// height, so the service is never sent a transaction ID. It opens no wallet,
// holds no key and sends nothing to the network.
import { connect } from "node:http2";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Tried in order. The second is asked only when the first does not answer. */
export const SERVICES = ["https://testnet.zec.rocks:443", "https://testnet.fastz.cash:443"];
export const EXIT = Object.freeze({ verified: 0, mismatch: 1, unavailable: 2, invalid: 3 });
const SERVICE_MS = 15_000;
const MAX_REPLY = 16 * 1024 * 1024;
const RPC = "/cash.z.wallet.sdk.rpc.CompactTxStreamer/";
const LIMITS =
  "This shows that the transactions were mined. It does not show an amount, a recipient or a memo: those are encrypted, and only the two wallets observed them.";

/** The records when the file is usable, or a sentence saying why it is not. */
export function readEvidence(value) {
  const rows = value?.payments;
  if (value?.network !== "Zcash public testnet")
    return { error: "The evidence file does not name the public testnet." };
  if (!Array.isArray(rows) || rows.length === 0) return { error: "The evidence file lists no payments." };
  for (const row of rows) {
    if (typeof row?.label !== "string" || !row.label.trim()) return { error: "A payment has no label." };
    if (typeof row.txid !== "string" || !/^[0-9a-f]{64}$/.test(row.txid)) {
      return { error: `"${row.label}" has no 64-character transaction ID.` };
    }
    if (!Number.isSafeInteger(row.height) || row.height <= 0) return { error: `"${row.label}" has no block height.` };
  }
  if (new Set(rows.map((row) => row.txid)).size !== rows.length) return { error: "A transaction ID is listed twice." };
  return { records: rows.map(({ label, txid, height }) => ({ label, txid, height })) };
}

// Protocol Buffers, only as much as these two replies need.

function varint(bytes, at) {
  let value = 0n;
  for (let shift = 0n; shift < 70n; shift += 7n) {
    if (at >= bytes.length) break;
    const byte = bytes[at++];
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [Number(value), at];
  }
  throw new Error("the service sent an unreadable reply");
}

/** Every field of one message, as [number, value]: a number, or the bytes of a nested field. */
function fields(bytes) {
  const found = [];
  for (let at = 0; at < bytes.length; ) {
    let key;
    let value;
    [key, at] = varint(bytes, at);
    const wire = key & 7;
    if (wire === 0) {
      [value, at] = varint(bytes, at);
    } else {
      let size = wire === 1 ? 8 : 4;
      if (wire === 2) [size, at] = varint(bytes, at);
      else if (wire !== 1 && wire !== 5) throw new Error("the service sent an unreadable reply");
      if (at + size > bytes.length) throw new Error("the service sent an incomplete reply");
      value = bytes.subarray(at, at + size);
      at += size;
    }
    found.push([key >>> 3, value]);
  }
  return found;
}

/** BlockID { height = 1 } */
function blockId(height) {
  const out = [0x08];
  for (let rest = BigInt(height); ; rest >>= 7n) {
    if (rest < 0x80n) return Buffer.from([...out, Number(rest)]);
    out.push(Number(rest & 0x7fn) | 0x80);
  }
}

/** One gRPC call with one reply. */
function call(session, method, message = Buffer.alloc(0)) {
  return new Promise((done, failed) => {
    const prefix = Buffer.alloc(5);
    prefix.writeUInt32BE(message.length, 1);
    const stream = session.request({
      ":method": "POST",
      ":path": RPC + method,
      "content-type": "application/grpc",
      te: "trailers",
    });
    const chunks = [];
    let size = 0;
    let status;
    let http;
    const note = (headers) => {
      if (headers["grpc-status"] !== undefined) status = String(headers["grpc-status"]);
    };
    stream.on("response", (headers) => {
      http = headers[":status"];
      note(headers);
    });
    stream.on("trailers", note);
    stream.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_REPLY) stream.destroy(new Error("the reply is too large"));
      else chunks.push(chunk);
    });
    stream.on("error", failed);
    stream.on("close", () => failed(new Error("the connection closed early")));
    stream.on("end", () => {
      const body = Buffer.concat(chunks);
      if (http !== 200 || (status !== undefined && status !== "0")) {
        return failed(new Error(`the service refused ${method} (${status ? `gRPC ${status}` : `HTTP ${http}`})`));
      }
      if (body.length < 5 || body[0] !== 0 || body.length !== 5 + body.readUInt32BE(1)) {
        return failed(new Error("the service sent an incomplete reply"));
      }
      return done(body.subarray(5));
    });
    stream.end(Buffer.concat([prefix, message]));
  });
}

/** What one service says about the records. Throws when it cannot be asked. */
async function ask(service, records, timeoutMs) {
  const session = connect(service);
  let timer;
  try {
    const stopped = new Promise((_, failed) => {
      session.on("error", failed);
      timer = setTimeout(() => failed(new Error(`no complete answer within ${timeoutMs / 1000} seconds`)), timeoutMs);
    });
    const work = async () => {
      const info = new Map(fields(await call(session, "GetLightdInfo")));
      const chain = Buffer.from(info.get(4) ?? []).toString();
      const tip = Number(info.get(7) ?? 0);
      if (chain !== "test") return { chain, tip, results: [] };
      const highest = Math.max(...records.map((row) => row.height));
      if (tip < highest) throw new Error(`it has only reached block ${tip}`);
      const results = [];
      for (const row of records) {
        const block = fields(await call(session, "GetBlock", blockId(row.height)));
        if (block.find(([id]) => id === 2)?.[1] !== row.height) throw new Error(`it returned no block ${row.height}`);
        // CompactTx.txid is in the protocol's byte order, the reverse of the
        // order in which wallets and explorers print an ID.
        const ids = block
          .filter(([id]) => id === 7)
          .map(([, tx]) => fields(tx).find(([id]) => id === 2)?.[1])
          .map((id) =>
            Buffer.from(id ?? [])
              .reverse()
              .toString("hex"),
          );
        const time = block.find(([id]) => id === 5)?.[1];
        results.push({ ...row, found: ids.includes(row.txid), time });
      }
      return { chain, tip, results };
    };
    return await Promise.race([work(), stopped]);
  } finally {
    clearTimeout(timer);
    session.destroy();
  }
}

/** The outcome and the lines to print. Anything short of every ID found is not a success. */
export async function check(evidence, { services = SERVICES, timeoutMs = SERVICE_MS } = {}) {
  const { records, error } = readEvidence(evidence);
  if (error) return { outcome: "invalid", lines: [`${error} Nothing was asked.`] };
  const lines = [];
  for (const service of services) {
    let answer;
    try {
      answer = await ask(service, records, timeoutMs);
    } catch (problem) {
      lines.push(`N/A   ${new URL(service).host}: ${problem.message || problem.code || "could not connect"}`);
      continue;
    }
    lines.push(`Asked ${new URL(service).host}, chain "${answer.chain}", tip ${answer.tip}`);
    if (answer.chain !== "test") {
      lines.push("FAIL  This service is not on the Zcash testnet.");
      return { outcome: "mismatch", lines };
    }
    for (const row of answer.results) {
      const when = row.time ? `, mined ${new Date(row.time * 1000).toISOString()}` : "";
      lines.push(
        row.found
          ? `PASS  ${row.label}: block ${row.height} contains ${row.txid}${when}`
          : `FAIL  ${row.label}: block ${row.height} does not contain ${row.txid}`,
      );
    }
    return { outcome: answer.results.every((row) => row.found) ? "verified" : "mismatch", lines };
  }
  return { outcome: "unavailable", lines };
}

const MEANING = {
  verified: "Every transaction is in the block at its recorded height, according to this one service.",
  mismatch: "At least one record disagrees with the testnet. See the FAIL lines.",
  unavailable: "No service answered, so the records are neither confirmed nor contradicted. Try again later.",
  invalid: "The check could not start.",
};

export async function main(argv = process.argv.slice(2), print = console.log, options = {}) {
  const file = argv[0] ?? fileURLToPath(new URL("./testnet-payments.json", import.meta.url));
  let evidence;
  try {
    evidence = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    evidence = undefined;
  }
  const { outcome, lines } = await check(evidence, options);
  const result = [...lines, "", `${outcome.toUpperCase()}. ${MEANING[outcome]}`];
  if (outcome === "verified") result.push(LIMITS);
  print(result.join("\n"));
  return EXIT[outcome];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
