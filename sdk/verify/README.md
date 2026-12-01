# Credentials journey, stage 4 of 4: Verify

A verifier with its own `did:cheqd` asks the holder for one claim over OpenID4VP and checks the signature, the issuer and the status. It also shows the failing cases: a tampered credential is rejected, and once the issuer revokes the credential (a new version of the status list) the same presentation is rejected. It repeats the Set up, Issue and Hold stages so it runs on its own.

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
| `MIN_BALANCE_CHEQ`     | No                        | `7500`                                 | Balance the stage needs before it starts              |
| `ISSUER_PORT`          | No                        | `3101`                                 | Local port of the issuer's OpenID4VCI endpoints       |
| `VERIFIER_PORT`        | No                        | `3102`                                 | Local port of the verifier's OpenID4VP endpoints      |

Put them in a `.env` file (copy `.env.example`) or set them in the environment. Never commit `.env`.

## Commands

```sh
npm ci                     # installs the pinned versions from package-lock.json
cp .env.example .env       # then fill it in
npm run check              # syntax and type check (node --check and tsc --noEmit)
node verify.mjs --dry-run  # see below; no ledger writes
node verify.mjs            # the stage and its self-check
```

## Self-check

The script prints `PASS` or `FAIL` for each check and exits with code 1 if any failed (2 if it refused the
configuration):

1. Set up checks (testnet only, payer address, balance).
2. Issue and Hold: issuer DID, status list, and a credential in the holder's wallet.
3. The verifier `did:cheqd` is created.
4. A valid credential is accepted; the requested claim is disclosed and the other stays hidden.
5. The issuer is on the trusted list.
6. A tampered credential is rejected.
7. Revocation is published, and the same credential is then rejected.

## Dry run

Checks the configuration, imports, the three agents and the verifier configuration. Skips DIDs, the status list, issuance and presentation, so no ledger writes.
