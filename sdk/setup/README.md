# Credentials journey, stage 1 of 4: Set up

Configures the two agents the journey uses, a holder and an issuer, each with Askar storage, and makes sure the payer account holds enough testnet CHEQ before the first step that spends. It writes nothing to the ledger.

Testnet only: the script refuses the production Studio API and any network other than testnet.

## Prerequisites

- Node.js 20.19 or later (Credo 0.7.4 requires it) and npm.
- A cheqd testnet account to pay ledger fees: its 24-word mnemonic in `CHEQD_PAYER_MNEMONIC`. `node setup.mjs
--new-mnemonic` creates one.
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

Put them in a `.env` file (copy `.env.example`) or set them in the environment. Never commit `.env`.

## Commands

```sh
npm ci                         # installs the pinned versions from package-lock.json
cp .env.example .env           # then fill it in
node setup.mjs --new-mnemonic  # create a payer mnemonic and save it to .env; prints only the address
npm run check                  # syntax and type check (node --check and tsc --noEmit)
node setup.mjs --dry-run       # see below; no ledger writes
node setup.mjs                 # the stage and its self-check
```

## Self-check

The script prints `PASS` or `FAIL` for each check and exits with code 1 if any failed (2 if it refused the
configuration):

1. The configuration is testnet only.
2. The payer address derives from the mnemonic.
3. The holder agent starts (with `CheqdModule`, so it can resolve `did:cheqd` issuers).
4. The issuer agent starts with the payer mnemonic, and the cheqd and Token Status List APIs are available.
5. The payer holds at least `MIN_BALANCE_CHEQ` (after a faucet request when the balance is low and `STUDIO_API_KEY` is set). Skipped in a dry run.

## Dry run

Checks the configuration, imports and that both agents start, with a throwaway mnemonic if none is set. No Studio API calls and no ledger writes (the cheqd module opens a read-only connection to the testnet RPC when it starts).
