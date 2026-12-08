# Runnable SDK examples: issue, hold and verify credentials

One small, tested project for each stage of the portal's credentials journey (Set up, Issue, Hold and Verify). Each
project runs on its own: it defines every name it uses and repeats the earlier stages it needs, so you can copy one
folder and run it. Each ends with a self-check and exits non-zero if anything failed.

| Stage  | Folder                | What it shows                                                                                    |
| ------ | --------------------- | ------------------------------------------------------------------------------------------------ |
| Set up | [`setup`](./setup/)   | Install, Askar storage, holder and issuer agents, payer address and testnet funding              |
| Issue  | [`issue`](./issue/)   | Issuer `did:cheqd` (Ed25519), credential configuration, status list, OpenID4VCI credential offer |
| Hold   | [`hold`](./hold/)     | Holder `did:key`, accepting the offer, storing the credential                                    |
| Verify | [`verify`](./verify/) | Verifier `did:cheqd`, OpenID4VP request for one claim, trusted issuer, tampering and revocation  |

New to Credo? Start with the [`quickstart`](./quickstart/): the same journey in a few short files, without the
self-checks, status list or faucet request.

## Testnet only

The examples use cheqd testnet and the staging Studio API, `https://studio-api-staging.cheqd.net`. They refuse to run
if `STUDIO_API_URL` points anywhere else (except `localhost`) or if `CHEQD_NETWORK` is set to anything but `testnet`,
and the balance check refuses an RPC endpoint that is not on a testnet chain.

## Versions

Pinned to the versions the end-to-end runs proved on testnet:

- `@credo-ts/core`, `node`, `askar`, `cheqd` and `openid4vc` 0.7.4
- `@openwallet-foundation/askar-nodejs` and `askar-shared` 0.6.1 (0.7.0 fails with "Native askar has not been
  registered yet")
- `@cosmjs/proto-signing` and `@cosmjs/stargate` 0.36.2 (the version `@credo-ts/cheqd` uses), `express` 5.3.0
- Node.js 20.19 or later (Credo 0.7.4 requires it); the packages are ESM only, so the scripts are `.mjs`

Each `package.json` allows the install scripts of `@openwallet-foundation/askar-nodejs` (it downloads the native Askar
library) and `koffi` (its foreign function interface) for npm 11 and later, which block install scripts by default.

## Quick start

```sh
cd sdk/setup
npm ci
cp .env.example .env
node setup.mjs --new-mnemonic   # or put your own testnet mnemonic in .env
node setup.mjs --dry-run        # configuration, imports and agents; no API calls, no ledger writes
node setup.mjs                  # checks the balance, and tops it up from the faucet if STUDIO_API_KEY is set
```

Then run the next stage the same way (`npm ci`, copy your `.env`, `node issue.mjs`).

## Costs

Ledger writes spend testnet CHEQ from the payer account: a `did:cheqd` costs about 2,500 CHEQ. Issue writes one DID and
one status list, Hold one DID, and Verify two DIDs and two status list versions. Resources cannot be deleted. With
`STUDIO_API_KEY` set, a stage asks the Studio testnet faucet for `FAUCET_AMOUNT_CHEQ` (default 10,000 CHEQ; the amount
is in CHEQ) when the balance is below what it needs.
