# Credentials journey, stage 3 of 4: Hold

A holder agent accepts an OpenID4VCI credential offer, binds the credential to its own `did:key` and stores it in its own wallet. It repeats the Set up and Issue stages (without the status list) so there is an offer to accept.

Testnet only: the script refuses the production Studio API and any network other than testnet.

## Prerequisites

- Node.js 20.19 or later (Credo 0.7.4 requires it) and npm.
- A cheqd testnet account to pay ledger fees: its 24-word mnemonic in `CHEQD_PAYER_MNEMONIC`. `node setup.mjs
--new-mnemonic` in the [setup](../setup/) example creates one.
- Optional: a Studio staging API key with the `request:faucet:testnet` scope in `STUDIO_API_KEY`, so the example can top
  the payer up from the testnet faucet.

## Environment variables

| Variable               | Required                  | Default                                | Purpose                                               |
| ---------------------- | ------------------------- | -------------------------------------- | ----------------------------------------------------- |
| `CHEQD_PAYER_MNEMONIC` | Yes (not for `--dry-run`) | none                                   | Mnemonic of the testnet account that pays ledger fees |
| `STUDIO_API_URL`       | No                        | `https://studio-api-staging.cheqd.net` | Studio API for the faucet; staging or localhost only  |
| `STUDIO_API_KEY`       | No                        | none                                   | Staging API key, used only for the faucet             |
| `FAUCET_AMOUNT_CHEQ`   | No                        | `10000`                                | Faucet request, in CHEQ                               |
| `MIN_BALANCE_CHEQ`     | No                        | `5000`                                 | Balance the stage needs before it starts              |
| `ISSUER_PORT`          | No                        | `3101`                                 | Local port of the issuer's OpenID4VCI endpoints       |

Put them in a `.env` file (copy `.env.example`) or set them in the environment. Never commit `.env`.

## Commands

```sh
npm ci                   # installs the pinned versions from package-lock.json
cp .env.example .env     # then fill it in
npm run check            # syntax and type check (node --check and tsc --noEmit)
node hold.mjs --dry-run  # see below; no ledger writes
node hold.mjs            # the stage and its self-check
```

## Self-check

The script prints `PASS` or `FAIL` for each check and exits with code 1 if any failed (2 if it refused the
configuration):

1. Set up checks (testnet only, payer address, balance).
2. The issuer `did:cheqd` and the offer are created.
3. The holder `did:key` is created.
4. The holder receives the credential; Credo checks the issuer's signature on receipt.
5. The credential is stored, with the expected type, issuer DID and claims.

## Dry run

Checks the configuration, imports, agents, the local offer and the holder key. Skips the issuer DID, so no credential is signed and nothing is written to the ledger.
