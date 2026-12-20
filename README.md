<p align="center"><a href="https://www.youtube.com/watch?v=Qnvlc938yyo"><strong>Watch the full demo on YouTube · 1080p</strong></a></p>

<p align="center">
  <a href="https://workproof-zec.vercel.app/"><img src="docs/workproof/screens/hero.png" width="100%" alt="Workproof, a freelance marketplace for people who work under a pseudonym"></a>
</p>

<h1 align="center">Freelance under any name and keep the work history you earn</h1>

<p align="center">
  Clients choose people by work that earlier clients confirmed.<br>
  Freelancers get paid in shielded Zcash and can show their confirmed work anywhere, without showing an invoice.
</p>

<p align="center">
  <a href="https://workproof-zec.vercel.app/"><strong>Open the live demo</strong></a> ·
  <a href="#8-demo">Embedded video</a> ·
  <a href="https://workproof-zec.vercel.app/proof/check/">Check a work history</a> ·
  <a href="docs/workproof/check-payments.md">Check the testnet payments</a> ·
  <a href="#4-installation">Run locally</a>
</p>

[![Three applicants side by side with the work their clients confirmed](docs/workproof/screens/applicants.png)](https://workproof-zec.vercel.app/)

**Try it in two minutes.** Open the [live demo](https://workproof-zec.vercel.app/?login) and choose **Juniper Row**. Under **Post a job**, open the job with three applicants and compare what their clients confirmed. Then follow [two jobs for one client](#two-jobs-one-client-no-invoice) and check them as the next client would, with no account.

The people in the demo are fictional. The signatures are real and are checked in your browser. The demo runs the project's own server code inside the page, so nothing you type leaves your browser. For separate accounts on a real server, [run it locally](#4-installation) with one command.

## 1. Team

[Darina](https://github.com/DarinaX2005X) led product strategy, design, integration and testing. **Records & Verification** · **Zingo × Zcash Name Service Challenge**.

<details>
<summary>What was built during Build Weekend, reused work and credits</summary>

**During the event.** All Workproof code was written on December 20, 2026: the marketplace, confirmations and their checker, and the wallet changes. [See every change on top of Zingo PC](https://github.com/DarinaX2005X/workproof/compare/c784cc43...main).

**Reused.** The wallet is a fork of [Zingo PC](https://github.com/zingolabs/zingo-pc) at `c784cc43` with its full history and [MIT license](LICENSE). Everything outside `workproof/`, `docs/workproof/`, `src/components/workproof/` and the files listed in [Native contribution](workproof/README.md#native-contribution) is upstream work. The name registry belongs to [Zcash Names](https://www.zcashnames.com/). Fonts are Commissioner and DM Sans under the Open Font License.

**AI assistance.** Claude and Codex assisted substantially with research, design, code, tests, illustrations and documentation. This project is not endorsed by Zingo Labs or Zcash Names.

</details>

## 2. Project description

Someone who works under a pseudonym finishes a job, gets paid privately, and has nothing to show the next client. An invoice reveals the fee and the payer. A screenshot can be edited. Reviews stay on the platform where they were written.

Workproof is a freelance marketplace where that history belongs to the freelancer.

| As a client | As a freelancer |
|---|---|
| Post a job with a budget and a date | Find work under one public name, with no legal name asked |
| Compare applicants by jobs their earlier clients confirmed | Agree on terms and deliver versions in a private room |
| Review each version, ask for changes or accept | Get paid in shielded ZEC, wallet to wallet |
| Pay from your own Zingo wallet, then confirm the work in your own words | Choose which confirmed jobs to show, on the profile or in one file |

**The confirmation is the new part.** After accepting a job, the client reads a short public description and signs it in the browser. The fee, the messages and the private job title stay out. Two jobs from one client read as repeat work for one client, so nobody can pass them off as two clients. The client can take a confirmation back.

**It works outside the marketplace.** The freelancer saves one file. The next client opens it without an account and gets an answer in plain words: who signed what, whether the file was changed, whether it was taken back, and what is still unchecked. A one-time request shows whether the sender is the person who holds the confirmations.

### Two jobs, one client, no invoice

Mika Sol drew a poster and a seed catalogue for Fennel Press, as two separate jobs. Mika was paid in Zcash and now wants to show both jobs to someone new, without showing what they cost or what was said. Three people check three different things, and none of them stands in for another.

| Question | Who answers it | What they see | Where to try it |
|---|---|---|---|
| Did the client accept the work? | The job room | “Client accepted the work” | Live demo, as **Mika Sol** → **Open the job** |
| Did the right amount arrive for this job? | The freelancer's own Zingo wallet | “Amount and payment label match the terms”, or what was expected and what arrived | Needs Zingo. The room leads there with **Check the payment in Zingo** |
| Can I rely on this history? | The next client's browser | “Signature valid, confirmation current” | Live demo, [without an account](https://workproof-zec.vercel.app/proof/check/) |

On the check page, open the four examples in order. **Two jobs for one client** counts two jobs. **Two stages of one job** counts one, although it also holds two signatures. **Two jobs, one line changed** is refused. **A confirmation withdrawn later** looks intact until you press **Ask Workproof**, which finds the withdrawal.

**Why believe two confirmations without seeing an invoice?** The client signed both with the same key, and any change breaks the signature. You can confirm that the key belongs to that client by asking them for their client code, or let Workproof tell you which account uses it. You still do not learn the fee, the payment or the client's legal identity, and the page says so. There is no “payment proven” mark anywhere, because a client's signature cannot prove a payment.

## 3. Zcash integration

**Payment happens in the wallet, not on the website.** Workproof writes a payment request. The client opens it in this build of Zingo PC, which finds the freelancer's Zcash name, shows the address and the amount, and asks for approval. The freelancer's wallet then compares the incoming shielded payment with the accepted terms.

One zatoshi is enough to fail the comparison. This is a real 0.01 TAZ payment in the packaged wallet. On the left the terms were raised to 0.01000001 TAZ, and on the right they are the original ones.

| Terms changed by one zatoshi | Original terms |
|---|---|
| ![Zingo PC says that the amount differs from the accepted terms](docs/workproof/screens/receipt-wrong.png) | ![Zingo PC says that the amount and memo match](docs/workproof/screens/receipt.png) |

If the freelancer's name changes hands after the client chose them, the wallet stops before anything is sent.

![Zingo PC says that the name now leads to a different address than the one reviewed](docs/workproof/screens/name-changed.png)

| Step | Where it runs |
|---|---|
| Hiring, acceptance, confirmation, sharing, checking, withdrawal | [Live demo](https://workproof-zec.vercel.app/) and the local server |
| Finding your Zcash name in the public testnet list | Live demo and the local server |
| Payment request, name check, sending, comparing the receipt | Zingo PC built from this repository |
| Four payments, the one-zatoshi refusal and the match | Done on testnet in the wallet, [with public transaction IDs](docs/workproof/check-payments.md) |
| A name that changed hands | Rehearsed in the packaged wallet with a simulated registry |

The screenshots come from the tested build. The wallet's messages have since been reworded to show the expected and received values.

**A contribution for every Zingo user.** Zcash names can change hands while a payment is being prepared. This fork checks the name again at the last moment before sending:

- It works in ordinary Send and Quick Send as well, on mainnet and testnet, with no Workproof account involved.
- If the name moved, was released or expired, the payment stops and the wallet says why. If the registry is a few blocks late, the wallet waits and tries again.
- The wallet downloads the whole list of names and searches it locally, so the registry never learns which name you are paying.
- A freelancer can save their name, address and registration from their own wallet, so a client does not have to rely on a name typed on a website.

| Who | Can see | Cannot see |
|---|---|---|
| The public chain | That a shielded transaction was mined | Amount, sender, recipient, memo |
| The marketplace server | Profiles, jobs, agreed fees and messages | Wallet keys, whether a payment was made |
| The other person in the job | The room, the agreed fee, the payment name | Your other clients and contracts, unless you show them |
| A future client with your file | The confirmations you selected | Fees, messages, payment details, jobs you left out |

**Tested with real testnet payments.** Four shielded payments were sent between two disposable wallets. The last one went through the packaged app and its final name check. One command, with no installation, asks a public service whether all four were mined:

```sh
node docs/workproof/check-payments.mjs
```

This shows that the transactions exist. Amounts and recipients are encrypted, and only the two wallets saw them. [What was tested and how](workproof/TESTNET.md).

Built with Zingo PC, [zingolib](https://github.com/zingolabs/zingolib), the Zcash Names registry, unified addresses and encrypted memos.

## 4. Installation

**The marketplace** needs [Node.js](https://nodejs.org/) 22.13 or newer. There is nothing to install.

```sh
git clone https://github.com/DarinaX2005X/workproof.git
cd workproof
```

**The wallet** is optional for a review. An [unsigned Linux build with its checksum](https://github.com/DarinaX2005X/workproof/releases/tag/v0.1.0-testnet) is ready to unpack. Use it only with disposable testnet wallets. A build from source also needs Yarn, Rust, CMake and Protobuf. The complete Linux steps are in [TESTNET.md](workproof/TESTNET.md#build-identity). The packaged build was tested on Linux x86-64 only.

## 5. Running the project

```sh
node workproof/demo.mjs
```

This prepares six fictional people with jobs and signed confirmations in a temporary folder and prints the address, normally `http://127.0.0.1:4280/`. Choose an account with one click. Stopping it removes the data.

```sh
node workproof/server/main.mjs
```

This starts an empty marketplace at `http://127.0.0.1:4271/`. Use `--port` and `--data` to change the port and the data folder. No keys or environment variables are needed.

## 6. Testing

| What | Command | Expected result |
|---|---|---|
| Marketplace, confirmations, name checks | `node --test $(git ls-files 'workproof/*.test.mjs' 'test/workproof-*' 'src/components/workproof/*.test.mjs')` | All pass in about 15 seconds |
| The whole journey in a browser | `node workproof/test/journey.mjs` | Ends with “The whole journey works.” Needs Playwright |
| Testnet payments | `node docs/workproof/check-payments.mjs` | `VERIFIED` |
| Wallet screens, after building the wallet | `yarn test:run` | All upstream and Workproof suites pass |

The first command uses Bash syntax. The browser journey signs up, hires, delivers, confirms, shares a file, changes it, withdraws a confirmation and checks each answer. The tests also cover forged and replayed files, calls from the wrong account, names that change owner, late or unreachable registries, and wrong amounts.

## 7. Project limitations

- **Testnet only.** Workproof payment requests refuse mainnet. There is no escrow, no payment guarantee and no dispute process. Nothing here has had an independent security audit.
- **A confirmation is the client's word.** It proves who signed and that nothing was changed. It does not prove payment, quality or a real identity. One person can run two accounts, and letters from another alphabet can imitate a name.
- **You sign in with a username, not with a Zcash name.** Zcash wallets have no common way to sign in to a website yet. The profile finds your name in the public Zcash Names list, or reads it from a file your wallet saves, and says whether it is registered. It cannot tell whether the name is yours. A later version could send a one-time code to the name in a shielded memo.
- **The first visit trusts the marketplace** to say which key belongs to which client. Comparing a short client code directly with the client removes that trust.
- **A withdrawal can stay hidden for up to 30 days** from someone who only has an old file. Asking the marketplace shows it at once.
- **The server operator can read** jobs and messages. Signing keys reach the server only in encrypted form. A forgotten signing passphrase cannot be reset.
- **Name checks trust the registry operator** and connect directly, even when the payment itself uses the mixnet.
- **The local server is for one computer.** A public service would need hosting, moderation, backups and account recovery.

[Full trust and data notes](workproof/README.md#what-a-confirmation-proves) · [File format and verification rules](workproof/proof/README.md)

## 8. Demo

[Watch the full demo on YouTube in 1080p](https://www.youtube.com/watch?v=Qnvlc938yyo)

**Application:** [workproof-zec.vercel.app](https://workproof-zec.vercel.app/)

https://github.com/user-attachments/assets/477415fb-5c8f-43ea-b894-cea4d64deade

The payment in the film is a real one on Zcash testnet. The people are fictional, and the changed name was rehearsed with a simulated registry.

[License](LICENSE) · [Zingo PC documentation](docs/ZINGO-PC.md) · [Workproof developer notes](workproof/README.md)
