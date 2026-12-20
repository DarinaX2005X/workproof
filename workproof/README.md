# Workproof development

A pseudonymous freelancer should be able to show a client two completed commissions without disclosing their wallet or their entire history.

This private development tree extends [Zingo PC](https://github.com/zingolabs/zingo-pc) at `c784cc43b8802e73ebe2c9649fcc1a2a379fc0f6`. The original history, license, wallet design system and build instructions remain in place. Changes under this directory belong to Workproof. Native changes are reviewed against the upstream revision.

## Boundaries

* A portfolio project is an editable exhibit. A client confirmation is a separate claim. An uploaded image or video cannot inherit a verified status.
* The marketplace handles discovery and private agreements. Wallet secrets never belong to the marketplace.
* Zingo keeps the payment proposal, confirmation and local receipt inside the wallet. A matching memo cannot establish who wrote it. Treat ZNS as a destination check and require independent authority for client claims.
* The reader must support selective, account-free verification. A copied file cannot prove fresh holder control. A client can attest to payment, but the reader cannot establish shielded settlement from the claim.
* No escrow or payment guarantee. Experimental settlement is restricted to testnet. No live funds are required to run the local work.

New work began on December 20, 2026 during Build Weekend. AI-assisted implementation, design and tests are being reviewed incrementally. This checkpoint is not a release or an endorsement by Zingo Labs.
