/**
 * Manual Zingo PC native smoke, run in a fresh process with the actual addon.
 * From the repository root, Linux Node matching addon architecture:
 *   node workproof/test/native-smoke.mjs --module src/native.node
 *   node workproof/test/native-smoke.mjs --module src/native.node --testnet-indexer
 *   node workproof/test/native-smoke.mjs --module src/native.node --create-disposable-testnet-wallet
 * First command only loads and checks public address fixtures. Indexer mode
 * reads public testnet chain metadata. Creation mode is an explicit operator
 * action: it creates one disposable, unfunded wallet in a newly allocated
 * private scratch folder, and never imports, funds, sends, or signs anything.
 * No existing wallet location is consulted. No key or address is printed.
 * The scratch directory is retained so the operator controls its disposal.
 */
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, mkdirSync, chmodSync, realpathSync, statSync } from "node:fs";
import { resolve, basename, join, relative, isAbsolute, sep } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";

const SERVER = "https://testnet.zec.rocks:443"; // existing serverUrisList.ts default
const CHAIN = "test";
// Public, repository test fixtures; no generated wallet addresses are printed.
const TESTNET_SAPLING = "ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez";
const MAINNET_UA = "u1al9gxy2marwsn6l33ml8gjgjdfj90lxa02eekw8cajnpjhgra5l08v739f9j9w0tfvzzw3tykq4patssk8apgyhply9n5zdu9ek9e7y8djl3gcaww2fvv96vrf3dq6kasxh00q8sgg0a8mw8zszsj3l5629y4h0nxu6vd5ls9ced0gux";

let stage = "arguments";
function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}
function pass(message) { console.log(`PASS: ${message}`); }
function inside(root, candidate) {
  const part = relative(root, candidate);
  return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

async function main() {
  const args = process.argv.slice(2);
  requireCondition(args[0] === "--module" && args[1] && args.length <= 3,
    "Usage: --module PATH [--testnet-indexer|--create-disposable-testnet-wallet]");
  const mode = args[2] ?? "offline";
  requireCondition(["offline", "--testnet-indexer", "--create-disposable-testnet-wallet"].includes(mode), "Unknown mode");
  const modulePath = realpathSync(resolve(args[1]));
  requireCondition(basename(modulePath) === "native.node" && statSync(modulePath).isFile(), "Expected compiled native.node");

  stage = "native module load and exports";
  const native = createRequire(import.meta.url)(modulePath);
  const expected = ["parse_address", "get_version", "network_status", "get_lightd_info_server", "set_wallet_base_dir",
    "set_nym_cache_dir", "init_new", "get_unified_addresses", "wallet_path", "wallet_exists", "get_balance",
    "get_value_transfers", "get_spendable_balance_total", "deinitialize", "set_mixnet", "send", "clear_proposal", "confirm"];
  for (const name of expected) requireCondition(typeof native[name] === "function", "Missing required native export");
  pass("Compiled addon loads and required native exports are present");

  stage = "offline address and network isolation";
  const invalid = JSON.parse(await native.parse_address(""));
  const testnet = JSON.parse(await native.parse_address(TESTNET_SAPLING));
  const mainnet = JSON.parse(await native.parse_address(MAINNET_UA));
  requireCondition(invalid.status === "Invalid address" && invalid.chain_name === null, "Invalid address accepted");
  requireCondition(testnet.status === "success" && testnet.chain_name === CHAIN, "Testnet parse failed");
  requireCondition(mainnet.status === "success" && mainnet.chain_name === "main", "Mainnet parse failed");
  requireCondition(JSON.parse(await native.network_status()) === null, "Expected a fresh process with no opened wallet");
  pass("Public testnet and mainnet fixtures classify correctly; invalid input rejected; no open wallet");
  if (mode === "offline") return;

  stage = "public testnet indexer check";
  const indexer = JSON.parse(await native.get_lightd_info_server(SERVER));
  requireCondition(indexer.chain_name === CHAIN && Number.isSafeInteger(indexer.block_height) && indexer.block_height > 0,
    "Expected a live testnet indexer");
  pass("Native indexer metadata confirms testnet and a positive chain height");
  if (mode === "--testnet-indexer") return;

  stage = "disposable scratch setup";
  // Names and paths are generated inside this process; neither arguments nor
  // environment supply a wallet file or chain. Pin both stores before using any
  // native wallet API, and abort if a previous owner set its paths already.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workproof-native-testnet-")));
  chmodSync(root, 0o700);
  const walletBase = join(root, "wallets");
  const nymCache = join(root, "nym");
  mkdirSync(join(walletBase, "testnet3"), { recursive: true, mode: 0o700 });
  mkdirSync(nymCache, { mode: 0o700 });
  requireCondition(native.set_wallet_base_dir(walletBase) === true, "Wallet paths already initialized");
  requireCondition(native.set_nym_cache_dir(nymCache) === true, "Nym paths already initialized");
  // Testnet-only unfunded smoke: avoid Nym setup and unrelated networking.
  requireCondition(JSON.parse(await native.set_mixnet(false)).status === "ok", "Could not set scratch network mode");
  const params = [SERVER, CHAIN, "Low", 3, "disposable-smoke.dat"];
  requireCondition(native.wallet_exists(...params) === false, "Scratch wallet already exists");
  console.log(`Disposable scratch folder (retained): ${root}`);

  stage = "disposable testnet wallet create";
  try {
    const opened = JSON.parse(native.init_new(...params));
    requireCondition(Number.isSafeInteger(opened.birthday) && opened.birthday > 0, "Expected new wallet birthday");
    // init_new starts the wallet's background save. The return value may
    // precede the creation of the file, even though the wallet is open.
    const expected = join(walletBase, "testnet3", params[4]);
    requireCondition(resolve(await native.wallet_path()) === expected, "Unexpected scratch path");
    for (let i = 0; i < 50 && !existsSync(expected); i++) await wait(100);
    const actualPath = realpathSync(expected);
    requireCondition(inside(realpathSync(join(walletBase, "testnet3")), actualPath), "Wallet escaped testnet scratch directory");
    requireCondition(native.wallet_exists(...params) === true, "New wallet file missing");
    pass("Disposable wallet created solely inside fresh testnet3 scratch storage");

    stage = "disposable testnet receive and empty balance";
    const addresses = JSON.parse(await native.get_unified_addresses());
    requireCondition(Array.isArray(addresses) && addresses.length > 0, "No unified receiver");
    for (const item of addresses) {
      const parsed = JSON.parse(await native.parse_address(item.encoded_address));
      requireCondition(parsed.status === "success" && parsed.chain_name === CHAIN, "Generated receiver on incorrect chain");
    }
    const funds = JSON.parse(await native.get_spendable_balance_total());
    requireCondition(funds.spendable_balance === 0, "Expected zero spendable balance");
    const balance = JSON.parse(await native.get_balance());
    for (const pool of ["orchard", "ironwood", "sapling", "transparent"]) {
      requireCondition(balance[`total_${pool}_balance`] === 0, "Expected zero pool balance");
    }
    const history = JSON.parse(await native.get_value_transfers()).value_transfers;
    requireCondition(Array.isArray(history) && history.length === 0, "Expected empty transfer history");
    pass("Generated receiver parses as testnet; all pools and spendable balance are zero; history is empty");
  } finally {
    const previousStage = stage;
    stage = "disposable wallet close";
    requireCondition(native.deinitialize() === "OK", "Could not close disposable wallet");
    pass("Closed disposable native wallet without creating any transaction");
    stage = previousStage;
  }
}

try {
  await main();
} catch {
  // Never echo module errors, native result objects, addresses, seed data or
  // any credentials. The stage identifies the failed boundary without them.
  console.error(`FAIL: ${stage}`);
  process.exitCode = 1;
}
