# Independent review with separate files

Most people need only [the one-file check](../../README.md#see-it-in-a-minute) at `/proof/check/`. This reader takes the presentation, the client keys and the status list as separate files.

Use the local Workproof server and open `/proof/reader/` on localhost in a recent browser with Ed25519 Web Crypto, Web Locks and local storage enabled. The page loads its own scripts, styles and fonts from that origin. Once loaded, verification works offline. The reader has no login, API calls, resolver lookups or uploads. It does not install an offline cache. Trust the machine, browser, clock and local server before entering any data.

## Exercise the checks

Choose **Try an example** and **Sign and check selection**. The example generates separate issuer, status and holder keys in this tab. It signs fictional commissions and creates a response to this buyer’s request. Keep only the first and third records to see two milestones on one commission. Test missing trust, missing status, a changed title or a withdrawn approval. A known revocation survives a later check with no status file. A new example discards the ephemeral keys and begins a separate trust history.

## Try a separate file exchange

From **Review files**, enter your organization and create a request. Download it and keep the tab open. To generate **fictional** files for that challenge, use Node 22 or later in this directory with a new destination folder outside the project.

```sh
node sample.mjs /path/to/workproof-request.json /path/to/new-folder
```

Open the three outputs in the reader. Match the issuer and status keys in `pins.json` against the local terminal, confirm them, and check `packet.json` with `statuses.json`. A successful answer consumes the request. A second check can still establish issuer approvals but needs a fresh response for holder control. Each CLI invocation generates new keys. It cannot renew a prior issuer’s credentials.

For actual files, obtain the issuer keys through an independent trusted channel. Never rely on a key file supplied by the applicant. A status file can travel with the presentation because status signatures are checked against the trusted status keys. Import one v1 presentation, an array of issuer pins and an array of signed status snapshots. Single pin and single status objects also work. The import limits are 256 KiB each for presentations and keys, and 2 MiB for statuses. The reader shows the exact parsed fields.

## Boundaries

- File review persists issuer and status list identifiers, revision history, terminal slots and used challenges in browser storage on this origin. It does not save the presentation, issuer key files or private keys. Other code on the same origin can access that history. Use a dedicated local browser profile if the metadata is sensitive.
- The reader relies on the latest status it has seen. It cannot discover newer unseen revocations. Reloading, switching source, clearing files or replacing a request ends the outstanding challenge. Clearing browser storage also loses prior status and replay protection.
- A signed statement reports that the client accepted the work, and sometimes that they paid. Both are the client’s word. The reader cannot establish shielded settlement, work quality, legal identity, ownership of an uploaded file or current control of a historical name. It has no contact or payment action.

Run `node --test exchange.test.mjs` for the generated example checks.
