# Checking the testnet payments

Four shielded payments were made between two disposable wallets while Workproof was tested. The last one went through the packaged app with the name check that runs right before a payment is sent. Their transaction IDs and block heights are in [testnet-payments.json](testnet-payments.json). One command asks a public testnet service about them:

```sh
node docs/workproof/check-payments.mjs
```

It needs Node 22 and no install, and it normally answers in a few seconds. The script downloads the four blocks by height and looks for each ID inside its block. It asks `testnet.zec.rocks` first, and `testnet.fastz.cash` only if the first does not answer.

| Exit code | Result | Meaning |
|---|---|---|
| 0 | `VERIFIED` | Each transaction is in the block at its recorded height. |
| 1 | `MISMATCH` | A block does not contain its transaction, or the service is on another network. |
| 2 | `UNAVAILABLE` | No service answered in time. The records are neither confirmed nor contradicted. |
| 3 | `INVALID` | The evidence file is missing or unreadable. Nothing was asked. |

## What it shows

The transactions were mined in those blocks. You are trusting the service that answers for that, because the script does not check proof of work.

It does not show the amount, the recipient or the memo of any payment. Those are encrypted. The amounts listed under `walletObservations` are what the two wallets displayed, and no viewing key is published that would open them.

Offline tests are in `test/workproof-payments.test.mjs`:

```sh
node --test test/workproof-payments.test.mjs
```

## Repeat the private part yourself

You can see the amount, recipient and memo check with a testnet payment of your own. Use disposable testnet wallets only, never one that holds real funds.

1. Build this wallet and open two new testnet wallets in it, one for the client and one for the freelancer. Fund the client's wallet from a testnet faucet and wait until the balance is spendable.
2. Register a ZNS testnet name to a unified address of the freelancer's wallet, and wait until the registry lists it. In that wallet, open **History**, then **Workproof · Save my payment name for a client**, look the name up and save the file.
3. In the Workproof marketplace, agree a small job between two accounts with that name as the payment name, and accept the work. Export the payment request and the acceptance file.
4. In the client's wallet, open **History**, then **Workproof · Review a testnet request**, and load the request, then the freelancer's name file. Recheck the destination, continue to Send, check the fee and confirm. A new block may make the wallet wait for the name registry for a few seconds, and the screen says so.
5. In the freelancer's wallet, wait for three confirmations. Open the incoming transfer in **History**, then **Workproof · Compare accepted work**, and load the acceptance file. The wallet reports whether the amount, memo and shielded pool match.
6. Change the amount in a copy of the acceptance file and load that. The wallet should refuse to match it.
7. To check the mined transaction in public, copy `testnet-payments.json`, put your own transaction ID and height in it, and pass the file to the script: `node docs/workproof/check-payments.mjs my-payment.json`.
