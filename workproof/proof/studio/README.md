# Local work records

The marketplace does all of this inside the room and the profile. These tools are for people who prefer to exchange the files themselves.

Workproof separates the client’s statement from the payment, the portfolio exhibit and the proof that someone controls a key today. The record tools operate on local files, without a marketplace account.

Open **History → Workproof records** in the testnet desktop app, or open the [local workspace](http://127.0.0.1:4271/proof/studio/) with the marketplace server running. The account-free [reader](../reader/README.md) checks the same signed files. Use a current browser with Web Crypto and Web Locks. The desktop workspace uses a separate sandboxed renderer with no wallet preload. Neither the reader nor record workspace needs a remote key lookup.

## Exchange one real confirmation

1. **The client chooses an identity.** In **Confirm work**, create a vault with a stable issuer ID and label. Save the encrypted file. Export the pair of public keys through **Download issuer pins**. Make both keys available to buyers through a channel they recognize independently of the freelancer.
2. **The freelancer sets up a relationship.** In **My records**, create a vault for that exact issuer ID. Keep the encrypted file private. Send only the public contact file to this client. Use a different vault for another issuer. Confirm the full public key through the existing job channel.
3. **The client checks the actual job and payment.** A workroom acceptance allows either party to download private terms. That file contains a title, amount and locator. By default the client signs “Work accepted”. To also state a payment, they must first check the actual testnet transfer in Zingo. A transaction ID, an unsigned input file and a memo cannot establish approval.
4. **The client signs.** In **New confirmation**, select the accepted terms and contact file. Check the holder key independently. Type the public title, work description and period. Reuse an existing engagement for another milestone under that commission. Inspect the public text before signing. Save the new encrypted vault revision, then give the freelancer the signed acceptance and latest signed status. Never send a vault, recovery phrase or passphrase.
5. **The freelancer collects.** Open the latest holder vault and choose **Add confirmation**. Compare the independent issuer pins, inspect the signed fields and collect the record. Save an updated encrypted copy. Updating the public portfolio does not change a signed confirmation.
6. **A prospective client requests evidence.** In **Check work**, create a request using the intended audience, download it and keep that reader tab open. Share the request with the freelancer. An audience label alone does not authenticate the buyer.
7. **The freelancer decides.** Open the necessary vaults in one tab and choose **Share selected work**. Import the buyer request, verify the destination independently, select complete active records and review the exact contents. Sign the selection. Share the presentation and independently signed status files. The buyer supplies their own trusted pins.
8. **The buyer verifies.** In the original tab, check the presentation, issuer pins and status files. A new control check needs a new request. Two current approvals from one issuer only establish repeat work when they concern distinct commissions bound to the same holder. A change of key version requires independent authorization. No automatic transfer of reputation follows a change of name.

## Revocation and recovery

The client can withdraw an issued record, save a new vault and distribute an updated status file. The freelancer can refresh its status locally. A cached snapshot establishes a result as of its date. A disconnected first-time reviewer can miss a newer withdrawal until they receive it. The local reader remembers previously verified withdrawals and used requests within its own storage boundary.

Vault files are encrypted snapshots. Use a unique strong passphrase and keep only the latest revision active. Simultaneously editing multiple copies can fork the local history. An old backup cannot know about newer events. Passphrase recovery and automatic synchronization are unavailable. A copied presentation can reveal the selected projects, periods and relationship keys.

The browser workspace and [CLI](../records-guide.md) use different private vault formats. Their public contacts, pins, signed confirmations, status files, requests and presentations share the verification core. The CLI cannot unlock a browser vault. Neither format contains a wallet seed.

## Run the checks

From the repository root, use `node --test workproof/proof/studio/vault.test.mjs workproof/proof/core.test.mjs workproof/test/record-window.test.mjs`. The Electron unit tests exercise routing and isolation with mocked window events. They do not start a wallet or send funds.
