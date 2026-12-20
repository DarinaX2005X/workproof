# Issue and share a testnet work record

This offline command line tool lets a client sign a work confirmation and a freelancer present selected confirmations to a new buyer. A separate local reader checks the files. The CLI never opens a wallet, sends funds or contacts a service.

**Payment is a statement by the client.** The accepted project file is an unsigned input. It does not establish settlement or identify the parties. Only issue a real record after independently confirming work acceptance, holder key and payment. Use disposable application keys for this testnet build.

## Run a complete local example

From the checkout root, with Node 22.13 or newer, run

```sh
node --test workproof/proof/records.test.mjs
```

[The script](records.test.mjs) runs the CLI in separate processes with fresh temporary vaults and synthetic accepted projects. It imports the resulting files into the reader’s [verification core](core.mjs), checks two separate jobs, retries a duplicate, verifies another client and a shared milestone, withdraws a record, rejects the old reply and removes the test directory. It needs no account, network, wallet or external package.

## Exchange files manually

These PowerShell commands use one private local folder for a rehearsal. With separate participants, run each step on the corresponding person’s own device. Transfer only the designated files through an agreed private channel.

```powershell
$tool = (Resolve-Path workproof/proof/records.mjs).Path
$room = Join-Path $HOME ("Workproof-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $room | Out-Null
Set-Location $room
node $tool --help
```

Choose a unique, password-manager-generated passphrase for each vault. Use at least 20 random characters and keep it separately. The terminal hides input. For automated runs, one passphrase per vault may be supplied over a private stdin pipe in vault order. The tool accepts no passphrase flag. Avoid shell history, argument lists, environment variables and plaintext files for secrets.

### Client and freelancer exchange public keys

The client runs

```powershell
node $tool issuer --vault press-private --issuer alpine --label "Alpine Press" --out pins.json
```

The freelancer creates a separate relationship key for this issuer

```powershell
node $tool holder --vault worker-private --issuer alpine --out contact.json
```

- Give the client **contact.json**. Confirm the full holder public key through the original job channel. Check control independently before signing. A contact file alone cannot identify a person.
- The client supplies **pins.json** directly to the buyer and freelancer through an independently known channel. Compare both full keys and the issuer ID and label. A source label or a trust file supplied by an applicant establishes no authority.
- Never share either private directory. Keep the same pairwise holder key for subsequent work with this client. Generate a new one for a different client.

### Client reviews the job and signs a public statement

Use the testnet acceptance JSON exported after the client accepts a delivery. For a rehearsal, this synthetic file illustrates the exact six-field shape. Do not use it as evidence of a transfer.

```json
{"kind":"workproof.acceptance.v1","chain":"test","memo":"WP1:00112233445566778899aabbccddeeff","title":"Private draft","amountZat":"18000000","accepted":true}
```

Place the file at **accepted.json**. Review the private file and check the matching transfer in Zingo independently. The issuer explicitly chooses the public title, work and period. `--confirm-work` signs “Work accepted”. To also state the testnet payment, use `--confirm-paid` instead. It signs “Work accepted and paid in TAZ on the Zcash testnet”.

```powershell
node $tool issue --vault press-private --accepted accepted.json --holder contact.json --title "Reading progress" --work "Web development" --period "December 2026" --confirm-work --out reading.json
node $tool status --vault press-private --out status-1.json
```

The issuer gives the freelancer **reading.json** and makes **status-1.json** available separately. The private amount, memo and original title never populate the public fields automatically. Inspect the chosen words for identifying details. Public arguments can remain in shell history.

For another independently accepted order use its own acceptance file and unique payment locator. For another milestone on the **same** commission include `--same-as reading.json` with the original signed file. Use the existing holder contact. Publish a fresh status file after issuing. An identical issuance retry with a new output path returns the original signed record. Changing a prior locator’s terms or retrying after withdrawal is refused.

### Buyer requests a presentation

Open the trusted [local reader](reader/index.html) through its local server. In **Review files** enter `Buyer Desk` under **Who is asking?**. Choose **Create request** and **Download request**. Keep the tab open. Give the freelancer **workproof-request.json** over the existing conversation. The request expires in 15 minutes. A name typed into a request cannot authenticate a buyer.

### Freelancer chooses the exact selection

Inspect the complete signed records, verify the intended recipient independently, and select only the files that may be disclosed. The order of the `--record` arguments is preserved. Each selected relationship key signs the same request and selection.

```powershell
node $tool present --vault worker-private --record reading.json --request workproof-request.json --audience "Buyer Desk" --pins pins.json --status status-1.json --confirm-share --out presentation.json
```

For two jobs pass `--record reading.json --record second.json` and the latest complete issuer status list. For multiple issuers repeat `--vault`, `--pins` and `--status` for their distinct files. Each selected issuer must match its own holder vault. The buyer’s reader accepts a single array of independently checked pins and a separate array of signed snapshots. Concatenate the corresponding arrays without editing an individual object.

Give the buyer **presentation.json**. It includes the signed records, audience, challenge and holder responses. Status snapshots travel separately. The buyer uses the previously confirmed pins. Other jobs, wallet records, keys used for signing and internal files stay local. Disclosed records and repeated identifiers can be copied and correlated.

### Buyer checks the result and the issuer can withdraw it

In the original tab, load **presentation.json**, the independent **pins.json** and **status-1.json**. Confirm the keys and select **Check presentation**. One record cannot establish repeat work. Two separate engagements from the same recognized issuer for the same holder key can. A new check of holder control needs a fresh request and response.

For an ordinary status refresh, the issuer runs the status command again with a new output name. For a permanent withdrawal the issuer runs

```powershell
node $tool status --vault press-private --revoke reading.json --confirm-withdraw --out status-2.json
```

The buyer loads **status-2.json** and checks again. The withdrawn record remains excluded even if another status list omits its slot. Existing recipients may retain copies. There is no network push. Until the buyer learns of withdrawal, an older still-current snapshot may be all the buyer knows.

## Storage and failure boundaries

- [Node’s standard encrypted PKCS#8 export](https://nodejs.org/api/crypto.html#cryptogeneratekeypairsynctype-options) stores Ed25519 keys in encrypted PEM files using AES-256-CBC. Client approval and status signing use distinct keys in the same client vault. Only a nonextractable Web Crypto key is passed to the signing core. This tool offers no passphrase recovery, hardware protection or wallet-seed restoration.
- Keep vaults and outputs outside this repository in a private, access-controlled location. New files use exclusive creation and owner-only POSIX permissions where supported. On Windows check the folder ACL. Only the keys are encrypted. The private registry contains signed public claims, hashed locator and intent references, withdrawal flags and revision history. Protect its confidentiality and integrity. Back it up with the vault. Restoring an outdated copy can lose prior decisions.
- One client vault supports one issuer ID and key version. The registry is capped at 2 MiB. Concurrent updates use an exclusive lock and replace the registry before writing the export. If an interrupted update leaves a lock, first verify the other process stopped and inspect the registry before removing only the stale lock. Retry an identical issuance or create a new status snapshot. Output files are never overwritten.
- The CLI checks supplied status lists at disclosure time. It has no persistent buyer history. The reader separately tracks rollback, spent requests and withdrawals in its local storage. A signed status list counts for at most 30 days. See [verification rules and limits](README.md).
