# Workproof development

A pseudonymous freelancer should be able to show a client two completed commissions without disclosing their wallet or their entire history.

This private development tree extends [Zingo PC](https://github.com/zingolabs/zingo-pc) at `c784cc43b8802e73ebe2c9649fcc1a2a379fc0f6`. The original history, license, wallet design system and build instructions remain in place. Changes under this directory belong to Workproof. Native changes are reviewed against the upstream revision.

## Boundaries

* A portfolio project is an editable exhibit. A client confirmation is a separate claim. An uploaded image or video cannot inherit a verified status.
* The marketplace handles discovery and private agreements. Wallet secrets never belong to the marketplace.
* Zingo keeps the payment proposal, confirmation and local receipt inside the wallet. A matching memo cannot establish who wrote it. Treat ZNS as a destination check and require independent authority for client claims.
* The reader must support selective, account-free verification. A copied file cannot prove fresh holder control. A confirmation made in the marketplace covers the work only. The file tools can add a statement about a testnet payment, which is still only the client’s word.
* No escrow or payment guarantee. Experimental settlement is restricted to testnet. No live funds are required to run the local work.

New work began on December 20, 2026 during Build Weekend. AI-assisted implementation, design and tests are being reviewed incrementally. This development preview is unaudited and has no endorsement from Zingo Labs.


## See it in a minute

```sh
node workproof/demo.mjs
```

This needs Node 22.13 or newer and no installation. It prepares six fictional people with jobs, rooms and real signed confirmations in a new temporary directory, then prints the address to open, normally `http://127.0.0.1:4280/`. Choose a demo account on the first page. Every form that asks for a passphrase shows the demo one. Ctrl+C stops the demo and removes its data. `--port` and `--data` choose another port or an empty directory of your own.

A few places to start

- **Juniper Row** has a job with three applicants. Open it under Post a job and compare their confirmed work. One has repeat work for one client, one has a confirmation that the client withdrew, and one has none yet. The same account also has a finished job with Mika Sol that is waiting to be confirmed.
- **Noa Kestrel** has a new confirmation to read and accept.
- **Mika Sol** can share three confirmations outside Workproof in one file.
- `/proof/check/` needs no account. It offers that file, a copy with one changed line, and a file saved before the client withdrew.

## Your own server

`node workproof/server/main.mjs` starts an empty marketplace on `http://127.0.0.1:4271/` and keeps its data in `workproof/.data`. Use `--port` or `WORKPROOF_PORT` for another port and `--data` or `WORKPROOF_DATA` for another directory. Two people on one computer need separate browser profiles or a private window.

1. **Profile.** The username is private. The public name is chosen in the profile and becomes fixed with the first job or application, because jobs and confirmations carry it. Use a separate account for a separate name.
2. **Job.** The client posts a job and compares applicants. A job can be closed and an application withdrawn while the job is open. Hiring opens a private room for the two of them.
3. **Room.** Either side proposes terms and the other agrees. The freelancer delivers, the client accepts or asks for changes, and either side can end the contract before that. The room updates by itself and keeps text you have not sent.
4. **Payment name.** The freelancer can add or change the name they are paid at. It is used only after the client agrees. Nobody checks who owns a name, and the pages say so.
5. **Confirmation.** After accepting, the client writes a short public description, reads the exact words and signs them in the browser. Nothing else from the room is included, and the page warns about words that mention money or repeat the private title. The freelancer accepts it and decides whether to show it.
6. **Showing it.** Shown confirmations appear on the profile and to clients the freelancer applies to, apart from the portfolio. Each viewer's browser checks the signatures. Two jobs from one client read as repeat work for one client.
7. **Outside Workproof.** The freelancer picks confirmations and saves one file. A reader can send a request first, and the file that answers it can only come from the person who holds the confirmations.
8. **Withdrawal.** The client can withdraw a confirmation, and sign a corrected one. Profiles and comparisons show it at once.

The accepted room also lets both sides save private files for Zingo. Payment and confirmation are separate, and neither proves the other.

## What a confirmation proves

The signature shows that the holder of a client key approved these words for this freelancer's key. It does not show who the client is, how good the work was, or that anyone paid. A client and a freelancer can be the same person with two accounts.

| Question | Who answers it |
|---|---|
| Were the words changed after signing? | The reader's browser |
| Is it really this client? | The reader, by asking the client for their client code and typing it in. Workproof can only say that an account signs with this key |
| Did the client take it back? | The newest signed list. A file on its own counts for at most 30 days after the client last signed, so a withdrawal can stay hidden from its reader for that long. Asking Workproof finds it at once. Inside the marketplace a confirmation keeps counting, with the date of the client's last word, and clients are reminded to renew |
| Is the freelancer the one sending the file? | A request that works once, for 15 minutes |

Signing keys are created in the browser. The server receives them only encrypted with the person's passphrase, which it never sees. That encrypted copy is what makes a second job or another device work, and it can be downloaded as a backup. **A forgotten passphrase cannot be reset.** The person can start a new key instead. What was signed before stays valid, but the client can no longer withdraw or renew it, and everyone sees the new key listed apart from the old one.

### Who has to be trusted

- **The marketplace, on a first visit.** It tells a browser which key belongs to which client, and it passes the freelancer's key to the client. A dishonest operator could invent a client for someone who has never seen the real one. After the first visit the browser remembers the key and warns when it changes. Comparing the client code with the client removes this dependence.
- **The page code.** It comes from the same server, so a dishonest operator could change it and capture a passphrase.
- **The client's word.** A signature shows who said it, not that it is true.

The [separate-file reader](proof/reader/README.md), the [file workspace](proof/studio/README.md) and the [command line tool](proof/records-guide.md) remain for people who want to keep keys away from any server. The [format and its rules](proof/README.md) are the same.

## Tests

```sh
node --test $(git ls-files 'workproof/*.test.mjs')
node workproof/test/journey.mjs
```

The second command walks the whole journey in a browser with several accounts and a visitor without one. It needs Playwright, installed with `npm install --global playwright`, and uses an installed Chrome or Edge if Playwright has no browser of its own. Both commands use temporary data only.

## Native contribution

The desktop source changes live in [History](../src/components/history/History.tsx), [TransferDrawer](../src/components/history/components/TransferDrawer.tsx), [Workproof review](../src/components/workproof/LocalReview.tsx), [matching rules](../src/components/workproof/reconcile.ts), [Electron IPC](../public/electron.js) and the [testnet observer](../public/workproof-zns.cjs). The upstream build instructions are in the root README.

- On testnet, open History and review a Workproof request. Check the first observed destination through a trusted channel. It cannot be trusted just because a website proposed it. Recheck before proceeding. The observer fetches a complete registry, checks synchronization, network configuration and expiry and compares the binding locally. A changed registration blocks the loaded request. Network observers still see the connection and timing.
- In the transfer drawer, compare an incoming payment against the accepted terms. The exact memo locator and amount are local correlation aids. A mismatch, pending or ambiguous transaction cannot establish a confirmed match. The client’s signature is a separate operation.
- This iteration does not automate sending, prove settlement to outsiders or connect wallet keys to professional signing. A successful lookup is an observation from the configured provider. The packaged Linux app has been exercised with disposable testnet data. See [what was observed](TESTNET.md).

## Current data boundaries

The local prototype uses Node's SQLite implementation and a filesystem directory under `workproof/.data`, ignored by Git. Signing keys are separate from wallet keys. The client workspace and CLI save encrypted local vaults. Passwords use salted scrypt and sessions use opaque cookies. There is no account recovery. The local server administrator can read project text, payment names, files and messages. They are access-controlled at the application layer, without end-to-end encryption or database encryption. An account can see its own uploads and the listed work of others. Unattached uploads are private and stale ones can be cleared on a later upload. Location, camera and author details are removed from uploaded images on the server. Videos keep theirs. Upload checks are not malware scanning.

This service assumes a trusted local machine, loopback-only access and disposable test data. Do not expose it to the public internet. A production release needs further infrastructure, security review, content moderation, backups, independently authenticated key enrollment, and further platform-specific wallet tests. No publishing or remote service is needed for this walkthrough.

## Attribution

The existing Zingo tree and licenses are retained. Workproof’s web profile, six illustrated avatar options, portfolio, marketplace, native review panels, local signature tools and tests were developed with substantial AI assistance. The local fonts are Commissioner and DM Sans, distributed with their [Commissioner license](web/fonts/Commissioner-OFL.txt) and [DM Sans license](web/fonts/dmsans-OFL.txt). Account data, demo uploads, generated keys and credentials are excluded from source history.
