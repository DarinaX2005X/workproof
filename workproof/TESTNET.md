# Testnet exercise · December 20, 2026

**What was tested.** The Workproof marketplace exported accepted terms for two separate fictional commissions. A Linux build of the actual Zingo PC native module sent shielded testnet payments between disposable client and freelancer wallets. The packaged wallet matched the receipts. A separate pair of application keys demonstrated the client statements in the record workspace and reader. A third test exercised a named recipient through the packaged Send interface.

**Scope.** The operators, work and assignments were fictional. The network, shielded transfers, local receipt checks and application signatures were real. No mainnet funds, personal wallet, third-party endorsement or independent audit were involved. A buyer can verify what a recognized issuer signed. The buyer cannot infer the payment or work quality from the confirmation alone.

## Build identity

Source [bd8e64a4](https://github.com/DarinaX2005X/workproof/commit/bd8e64a4cc8f75f83f2fa9621888b5b5103f4318) preserves the full upstream Zingo PC tree at [c784cc43](https://github.com/zingolabs/zingo-pc/tree/c784cc43b8802e73ebe2c9649fcc1a2a379fc0f6). ZingoLib is pinned to a71bd053. Ubuntu x86-64 under WSL2 ran Node 22.23.5, Rust 1.100.1, CMake 4.2.3 and Electron 45.6.1. The test used an isolated environment, disposable home directories, a virtual display and a separate working tree without marketplace data. No prior wallet directory was loaded.

The production renderer and unpacked Linux application were built with the locked dependencies. For the constrained local build we lowered the Rust release optimization level, omitted debug symbols, turned off LTO and used 64 codegen units. The binary is a development artifact. It is unsigned and has no Windows or macOS compatibility claim.

The equivalent source build steps on Linux with the upstream system prerequisites, libsecret and Protobuf installed are below. The clean environment also ran the Electron package's installer to populate its distribution directory. The app uses a placeholder SwapKit key and does not require that service.

```sh
yarn install --frozen-lockfile --ignore-scripts
yarn allow-scripts
node node_modules/electron/install.js
export CARGO_BUILD_JOBS=5 CARGO_INCREMENTAL=0 CARGO_PROFILE_RELEASE_DEBUG=0
export CARGO_PROFILE_RELEASE_OPT_LEVEL=1 CARGO_PROFILE_RELEASE_LTO=false
export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=64 CMAKE_POLICY_VERSION_MINIMUM=3.5
cargo build --locked --release --manifest-path native/Cargo.toml
cp native/target/release/libzingolib_native.so src/native.node
node scripts/generate-swapkit-secrets.js
yarn exec tsc --noEmit
GENERATE_SOURCEMAP=false yarn script:build
CSC_IDENTITY_AUTO_DISCOVERY=false node_modules/.bin/electron-builder --linux --dir --x64 -c.electronDist="$PWD/node_modules/electron/dist" -c.npmRebuild=false -c.extraMetadata.main=build/electron.js --publish never
node workproof/test/native-smoke.mjs --module src/native.node --testnet-indexer
```

The final command checks module loading, public network fixtures and the configured public testnet indexer. It does not open a wallet. Never use publisher binaries to stand in for a local build with a different native interface.

## Payment and acceptance

| Check | Observation |
|---|---|
| Funding | A public testnet faucet supplied 2 TAZ to the disposable sender. A different service reported an earlier, inconsistent confirmation before the wallet birthday. It was excluded from evidence. The native wallet's spendable balance was the decision point. |
| Winter campaign | 0.20 TAZ plus 0.00002 TAZ fee. The receiver matched the unique locator, exact amount, shielded pool and locally returned transaction ID with three confirmations at wallet height 4,764,439. |
| Night route map | 0.12 TAZ plus 0.00002 TAZ fee. A separate order and locator matched the second receipt with six confirmations at height 4,764,455. |
| Altered import | In the packaged transfer drawer, raising each expected amount by one zatoshi failed. Loading the original private acceptance matched. A stale wallet first showed a sync requirement. |
| Proof outside the exchange | Two independently generated roles used the graphical client and holder tools. The holder saved and reopened an encrypted file and answered a fresh request in a separate reader tab. The reader recognized two engagements. Rechecking the consumed response did not restore fresh control. The updated signed withdrawal was visible. |
| Privacy | The public packet excluded both private amounts and memo locators. The local test used independently supplied issuer pins. The exported fields and relationship key may link repeated presentations. |

The first two transfers used the compiled native binding directly with a fixed receiver in the second wallet. No unverified alias was treated as payment authority. A third, separate exercise tested the desktop name path.

## Name-aware payment

An initially unrecognized name produced no path to Send. The desktop also rejected a mainnet request. A live complete registry snapshot matched an existing record, then rejected a changed expected registration identifier. The latter is a controlled prior-state test, not an actual transfer of that registration.

One random disposable name was registered on ZNS testnet to a fresh shielded address of the second wallet. The fee and registration together consumed 0.02802 TAZ. An independent full snapshot showed the new binding at block 4,764,467. The public mapping persists outside this project. No participant names or project identifiers were used to form the alias.

The named exercise used a separate accepted test job and a new locator. A private application omitted the name before hire. The test loaded the request into the packaged History screen, compared the full address and registration with the disposable holder, and checked the fresh binding. A sync transition stopped one review before authorization. Reopening it after syncing reached a locked Send draft for 0.01 TAZ plus a 0.00002 TAZ fee. The application required the normal review and a separate desktop confirmation. Only the disposable testnet receiver was authorized.

The receiver reported four confirmations at height 4,764,489. The shielded output matched the exact amount and locator. In packaged History the modified amount failed and the original terms matched. No payment was retried.

## Final check before sending

A fourth payment of 0.01 TAZ plus a 0.00002 TAZ fee went through the packaged app at [4ec8fe2c](https://github.com/DarinaX2005X/workproof/commit/4ec8fe2c). The wallet checked the name again between preparing and sending. The transaction was mined in block 4,765,697. The freelancer's History matched it with the accepted terms and refused the same terms raised by one zatoshi. A test script wrote the payment request, answered the system authorization prompt and chose where files were saved. Registry delays, changed names and released names were rehearsed in the app with a simulated registry and were not sent.

The wallet's comparison messages were reworded after this build, in [361120ee](https://github.com/DarinaX2005X/workproof/commit/361120ee). The rules they report did not change. The reworded screen has not been packaged or run through the component tests.

## Repeat independently

Use the [marketplace walkthrough](README.md), then the [graphical record tools](proof/studio/README.md). For a fresh network run use two new controlled testnet profiles. Wait for a synchronized wallet and enough spendable TAZ. Only proceed when the full current ZNS destination is independently known to the two parties. Check the amount and fee in the native Send confirmation. Never resend on an ambiguous result. In the recipient's History, inspect the incoming transfer and import its exact accepted terms. The file remains unverified outside that local comparison.

Private terms and wallet material stay out of the repository. The registered name and its address are in a public registry, where the block height above leads to them. What anyone can check about the mined payments is described in [check-payments.md](../docs/workproof/check-payments.md). Others can reproduce the flow with their own disposable test data. Automated tests exercise controlled inputs and make no network payment.
