# Portable client confirmations

A prospective client can check whether a recognized issuer accepted two separate commissions for the same holder. The verifier needs a trusted local reader, independently obtained issuer keys, recent signed status data and a response to its own request. No Workproof account, RPC call or wallet secret is involved.

The issuer says **“Work accepted”**. An issuer can instead sign “Work accepted and paid in TAZ on the Zcash testnet”. The first records say “Work accepted and paid in ZEC”. They still verify, and that sentence is no longer signed. This verifies who signed that statement under the buyer’s trust policy. It cannot establish settlement on chain, an amount, ownership of a Zcash name, authorship of a file, quality, legal identity or a complete work history.

## Reproduce the exchange

From the repository root with Node 22.23.5 or another compatible Node 22 release, run

```sh
node --test workproof/proof/core.test.mjs workproof/proof/reader/exchange.test.mjs
```

[The reader](reader/index.html) uses [the same module](core.mjs) as these tests. [Its example](reader/exchange.mjs) generates three ephemeral keys locally, so the demonstration has real signatures over fictional data. Its bundled example trust source has **no authority outside the example**. [The core tests](core.test.mjs) round-trip each file independently and verify an acceptance with Node’s separate signature API.

### Who supplies each file

1. The **buyer** obtains a JSON array of issuer pins from a known organizational channel, checks the complete public keys with that contact and records the source. Fetching a trust file from the applicant or a link embedded in their submission defeats this boundary. The module checks the pin schema. The buyer determines whether a source is trustworthy.
2. The **issuer** confirms the freelancer’s relationship key through their existing job channel, reviews exactly the public wording and signs one acceptance per milestone. Private payment checks and the user’s decision to issue must precede signing in the host application. The core has no wallet or payment lookup. The issuer publishes signed bulk status lists separately.
3. The **buyer** keeps the request locally and sends a copy to the freelancer over an agreed private channel. The **holder** checks the recipient there, previews the full selected records and signs a single ordered selection with every represented relationship key. Each new request requires fresh consent.
4. The **buyer** opens the returned presentation, loads independently held pins and imports the status array. An authenticated status snapshot may be carried by an untrusted intermediary. Its age, list and signature are checked. A third party cannot supply the buyer’s outstanding request or local verification history.

The following in-memory exercise runs as an ES module beside `core.mjs`. A deployed buyer must acquire the pins independently. Generating all parties together here makes the example reproducible.

```js
import {
  generateKey, id, issueAcceptance, signStatus, createRequest, present, verifyPresentation
} from './core.mjs';

const [issuerKey, statusKey, holder] = await Promise.all([
  generateKey(), generateKey(), generateKey()
]);
const issuer = 'sample-press', label = 'Sample Press', keyVersion = 1;
const pins = [{issuer, label, keyVersion, publicKey: issuerKey.publicKey,
  statusKey: statusKey.publicKey, source: 'Local example only'}];
const list = id();
const records = await Promise.all(['Reading progress', 'Playback controls'].map(title =>
  issueAcceptance({
    issuer, label, keyVersion, holder: holder.publicKey, list,
    engagement: id(), milestone: id(), title, work: 'Web development', period: 'December 2026'
  }, issuerKey)
));
const statuses = [await signStatus({
  issuer, keyVersion, list, revision: 1,
  entries: records.map(({payload}) => ({slot: payload.slot, status: 'active'}))
}, statusKey)];

const request = createRequest('Buyer Desk');
const packet = await present(records, request, [holder]);
const review = await verifyPresentation(packet, {pins, statuses, request, state: {}});
console.log(review.repeats); // One issuer, two engagements
const again = await verifyPresentation(packet, {pins, statuses, request, state: review.state});
console.log(again.reason); // replay
```

## Integration rules

- Use built-in [Web Crypto key generation](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/generateKey) and [signature verification](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/verify) in a secure browser context or Node. All signing keys are separate nonextractable Ed25519 application keys. Use a different holder key for each issuer relationship. Keep them in the authorized application. Never provide a wallet seed, viewing key or spending key. This library does not persist keys or enroll identities.
- `parseJSON(bytes, limit)` accepts UTF-8 Uint8Array data or text. Enforce the byte cap before reading a file, then pass the raw data through this parser. It rejects duplicate JSON members, excessive nesting and ambiguous numeric forms. Use `validatePins`, `validateStatuses`, `validatePacket` and `validateRequest` for structural checks. They return their input or throw. A successful parse establishes no authenticity. Use text-only rendering for all file contents.
- A presentation has at most 32 complete records and occupies at most 256 KiB. Pins and requests share the default byte cap. For the separate bulk status array pass `2 * 1024 * 1024` to the parser. Each snapshot contains up to 16,384 random slots. No implicit downloads, directory requests or network side effects occur.
- File data uses version 1, testnet, unsigned integer UTC milliseconds, canonical unpadded base64url and closed schemas. `id()` returns a random 128-bit identifier. Each acceptance and status envelope has `payload` and `signature`. The signed bytes are compact UTF-8 JSON of the validated payload with all object keys sorted lexicographically, preserving array order. Record field names are ASCII. The implementation uses direct Ed25519 signatures, without JOSE headers, remote key references or selectable algorithms.
- The acceptance also carries the fixed statement, a random issuance ID and slot, an issue time, a default 365-day validity period and optionally the historical issuer name in `name`. The client approves every public field. Do not put private material in free text. Changing a claim requires reissue, a new random slot and retirement of the prior issuance. Reuse the engagement ID for multiple milestones of one job.
- `present(records)` creates a readable copy without fresh control. With a request, every participating key signs the same versioned testnet response manifest containing the request and ordered SHA-256 digests of the canonical signed envelopes. A request expires after 15 minutes. Validate the intended audience through the known conversation. A display name alone cannot authenticate a recipient.
- `verifyPresentation` returns per-record findings, the count of eligible records in `valid`, holder `control` and its `reason`, qualifying `repeats` and new reader `state`. Treat authority, claim status and control independently. For example, the presenter can control a key while the issuer remains unknown. A positive repeat result requires distinct engagements under both the same recognized issuer and the same holder key. Duplicates add nothing and conflicting active versions are excluded.
- Use a lock or transaction around reading buyer state, verification and committing the returned state. Commit before showing a fresh result. Never use `packet.request` as the expected request. Generate it locally and remove it after successful consumption. Parallel callers using stale state can otherwise accept the same response twice. An absent outstanding request keeps control unresolved. Local history stores issuer/list high-water marks, withdrawn slots and unexpired consumed challenges. Protect it from tampering and cross-user access. Clearing it loses locally learned withdrawals and replay protection.
- Independently authorize each issuer key version. Optional `validFrom` and `validUntil` bound signing time, including the lower bound and excluding the upper. Signing time is an issuer assertion. A compromise requires independent review or reissue. A name change cannot authorize a different key. ZNS reachability belongs to the wallet, outside these checks.
- The status signer uses a separate key. Keep a stable list ID and increment its revision on every publication, including across key rotation. Cover every slot explicitly as `active`, `revoked` or `superseded`. An active entry counts until the list's signed `nextUpdate`, at most 30 days after it was issued. Lists that allow more are rejected. Missing coverage, stale data, signature failures and revision rollback cannot establish current status. Conflicting copies at one revision require a newer publication. Known withdrawals survive subsequent omissions and offline checks. A first-time reader may miss newer evidence or a recent withdrawal.

## How long a confirmation counts without news

The client signs a date into every status list. Until then a record is `active`, and the result carries `asOf`, the date of the client's last word. After it the record is `stale` and does not count as a confirmed job or as repeat work, although the signature is still genuine.

The window is exactly how long a withdrawal can stay hidden from someone who has nothing but an old file. A short window exposes withdrawals sooner, but a client who hired once would have to come back every day. The default and the maximum are 30 days. A client can sign a shorter one, and can renew without confirming the work again. Anyone who can reach the marketplace should ask it for the newest list. A newer list always wins over the one in the file, a withdrawal is final whatever its age, and a list older than one already seen on that device is reported as `rollback`. Clocks may differ by two minutes.

The marketplace pages apply the same check and then treat `stale` differently. They have just asked for the newest list, so the record keeps counting and the page shows the date of the client's last word. A file opened outside never gets this treatment.

## Remaining limits

The signed format is application-specific and has no independent security audit. It assumes a trustworthy clock, trusted application code and a reliable local state store. The host must retain authorized public key versions and arrange protected key storage, replacement and recovery. A lost relationship key prevents a fresh response until reissue. A dishonest issuer can lie and holders can cooperate. A reader may retain or redistribute files, compare repeated identifiers or infer sensitive facts from project descriptions. Choose a private delivery channel and keep rates, addresses, memos, transaction IDs, unselected work and original artifacts out of the signed material.
