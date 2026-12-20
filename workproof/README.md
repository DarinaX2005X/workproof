# Workproof development

A pseudonymous freelancer should be able to show a client two completed commissions without disclosing their wallet or their entire history.

This private development tree extends [Zingo PC](https://github.com/zingolabs/zingo-pc) at `c784cc43b8802e73ebe2c9649fcc1a2a379fc0f6`. The original history, license, wallet design system and build instructions remain in place. Changes under this directory belong to Workproof. Native changes are reviewed against the upstream revision.

## Boundaries

* A portfolio project is an editable exhibit. A client confirmation is a separate claim. An uploaded image or video cannot inherit a verified status.
* The marketplace handles discovery and private agreements. Wallet secrets never belong to the marketplace.
* Zingo keeps the payment proposal, confirmation and local receipt inside the wallet. A matching memo cannot establish who wrote it. Treat ZNS as a destination check and require independent authority for client claims.
* The reader must support selective, account-free verification. A copied file cannot prove fresh holder control. A client can attest to payment, but the reader cannot establish shielded settlement from the claim.
* No escrow or payment guarantee. Experimental settlement is restricted to testnet. No live funds are required to run the local work.

New work began on December 20, 2026 during Build Weekend. AI-assisted implementation, design and tests are being reviewed incrementally. This development preview is unaudited and has no endorsement from Zingo Labs.


## Two-person walkthrough

1. Start the server from the repository root with `node workproof/server/main.mjs`. The default is `http://127.0.0.1:4271/`. Use separate browser profiles or a private window for independent cookies. Sign in with two disposable accounts. Usernames are private login identifiers. Public names are chosen in the profile editor.
2. As a freelancer, create a professional profile, set listing visibility and add a project. An image, description or video can stand alone under a title. A cover is optional. Uploaded project images are capped at 10 MiB and video at 50 MiB. The client can only open a listed project on a listed profile. Try toggling visibility. A portfolio item is an editable exhibit and carries no automatic endorsement.
3. As the client, post a job with a skill, scope, positive budget in ZEC and due date. View the listing from the other session and search by words in the brief. Save it locally, filter and submit an offer. An application freezes a copy of the professional profile for that client. If hired, the freelancer’s current payment name enters the private room even if hidden in search.
4. Review offers as the client. Hiring closes the listing and creates one room for the two participants. Edit the proposed fee and milestones. The new proposer assents to that version and the other participant must agree. Submit a text delivery, request a change, submit again and accept the correct version. Milestones share a single review decision. Refresh rechecks the server and preserves unfinished inputs. A visible room checks for updates while open.
5. The accepted room exposes two **private unsigned files**. The client can save a payment request for a supported testnet name. Either party can save the accepted terms. Protect both files since they contain the amount, title and private locator. A Zingo payment remains a separate operation. The freelancer’s private contract history distinguishes a delivered job from evidence of payment.
6. To create independently checkable client statements use the [file workspace](proof/studio/README.md) or [offline CLI](proof/records-guide.md). A buyer obtains a trust pin independently of the applicant and issues a fresh request. The holder signs a selection. The [local reader](proof/reader/README.md) checks claims, current status and the response. A client can lie about a real-world action. A valid signature establishes the source of a statement and its integrity.

## Native contribution

The desktop source changes live in [History](../src/components/history/History.tsx), [TransferDrawer](../src/components/history/components/TransferDrawer.tsx), [Workproof review](../src/components/workproof/LocalReview.tsx), [matching rules](../src/components/workproof/reconcile.ts), [Electron IPC](../public/electron.js) and the [testnet observer](../public/workproof-zns.cjs). The upstream build instructions are in the root README.

- On testnet, open History and review a Workproof request. Check the first observed destination through a trusted channel. It cannot be trusted just because a website proposed it. Recheck before proceeding. The observer fetches a complete registry, checks synchronization, network configuration and expiry and compares the binding locally. A changed registration blocks the loaded request. Network observers still see the connection and timing.
- In the transfer drawer, compare an incoming payment against the accepted terms. The exact memo locator and amount are local correlation aids. A mismatch, pending or ambiguous transaction cannot establish a confirmed match. The client’s signature is a separate operation.
- This iteration does not automate sending, prove settlement to outsiders or connect wallet keys to professional signing. A successful lookup is an observation from the configured provider. The packaged Linux app has been exercised with disposable testnet data. See [what was observed](TESTNET.md).

## Current data boundaries

The local prototype uses Node's SQLite implementation and a filesystem directory under `workproof/.data`, ignored by Git. Signing keys are separate from wallet keys. The client workspace and CLI save encrypted local vaults. Use the appropriate tool for each private format. Passwords use salted scrypt and sessions use opaque cookies. There is no account recovery. The local server administrator can read project text, payment names, files and messages. They are access-controlled at the application layer, without end-to-end encryption or database encryption. An account can see its own uploads and the listed work of others. Unattached uploads are private and stale ones can be cleared on a later upload. Upload type and size checks are not malware scanning or comprehensive media sanitization. Original files can contain metadata.

This service assumes a trusted local machine, loopback-only access and disposable test data. Do not expose it to the public internet. A production release needs further infrastructure, security review, content moderation, backups, independently authenticated key enrollment, and further platform-specific wallet tests. No publishing or remote service is needed for this walkthrough.

## Attribution

The existing Zingo tree and licenses are retained. Workproof’s web profile, six illustrated avatar options, portfolio, marketplace, native review panels, local signature tools and tests were developed with substantial AI assistance. The local fonts are DM Sans and Newsreader, distributed with their [DM Sans license](web/fonts/dmsans-OFL.txt) and [Newsreader license](web/fonts/newsreader-OFL.txt). Account data, demo uploads, generated keys and credentials are excluded from source history.
