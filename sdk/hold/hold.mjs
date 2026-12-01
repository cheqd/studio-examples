// cheqd Studio credentials journey, stage 3 of 4: Hold.
//
// A holder agent accepts an OpenID4VCI credential offer, binds the credential to its own did:key and stores it in its
// own wallet. Self-contained: it repeats the Set up and Issue stages (without the optional status list) so that there is
// an offer to accept and every name is defined in this file.
// Testnet only: it refuses the production Studio API and any network other than testnet.
//
//   node hold.mjs            run the stage and its self-check (writes one issuer DID to testnet)
//   node hold.mjs --dry-run  check configuration, imports, agents, the local offer and the holder key; no ledger writes
import { randomUUID } from 'node:crypto';
import express from 'express';
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';
import { StargateClient } from '@cosmjs/stargate';
import { Agent, DidsModule, KeyDidRegistrar, KeyDidResolver } from '@credo-ts/core';
import { agentDependencies } from '@credo-ts/node';
import { AskarModule } from '@credo-ts/askar';
import { NativeAskar } from '@openwallet-foundation/askar-nodejs';
import { CheqdDidRegistrar, CheqdDidResolver, CheqdModule, CheqdModuleConfig } from '@credo-ts/cheqd';
import { OpenId4VcModule } from '@credo-ts/openid4vc';

// ---------------------------------------------------------------------------------------------------------------------
// Configuration: environment variables, or a local .env file (see .env.example).
// ---------------------------------------------------------------------------------------------------------------------
try {
	process.loadEnvFile(); // Node 20.12 or later; reads ./.env when it exists
} catch {
	// No .env file: use the environment as it is.
}

const DRY_RUN = process.argv.includes('--dry-run') || process.env.DRY_RUN === '1';
const NETWORK = 'testnet';
const STAGING_API = 'https://studio-api-staging.cheqd.net';
const STUDIO_API_URL = (process.env.STUDIO_API_URL || STAGING_API).replace(/\/+$/, '');
const STUDIO_API_KEY = process.env.STUDIO_API_KEY || '';
const PAYER_MNEMONIC = (process.env.CHEQD_PAYER_MNEMONIC || '').trim();
// The cheqd testnet RPC endpoint, which is also Credo's default for network 'testnet'.
const TESTNET_RPC_URL = 'https://rpc.cheqd.network';
// One did:cheqd for the issuer (about 2,500 testnet CHEQ).
const MIN_BALANCE_CHEQ = Number(process.env.MIN_BALANCE_CHEQ || 5000);
// The faucet amount is in CHEQ (not ncheq).
const FAUCET_AMOUNT_CHEQ = Number(process.env.FAUCET_AMOUNT_CHEQ || 10000);
const ALLOWED_API_HOSTS = ['studio-api-staging.cheqd.net', 'localhost', '127.0.0.1'];

/** Stops before anything else happens if the configuration points at mainnet or the production API. */
function refuseAnythingButTestnet() {
	const problems = [];
	if (process.env.CHEQD_NETWORK && process.env.CHEQD_NETWORK !== NETWORK) {
		problems.push(`CHEQD_NETWORK is "${process.env.CHEQD_NETWORK}"; these examples run on testnet only.`);
	}
	let host = '';
	try {
		host = new URL(STUDIO_API_URL).hostname;
	} catch {
		problems.push(`STUDIO_API_URL is not a URL: ${STUDIO_API_URL}`);
	}
	if (host && !ALLOWED_API_HOSTS.includes(host)) {
		problems.push(
			`STUDIO_API_URL points at ${host}. These examples use the staging (testnet) API, ${STAGING_API}, only.`
		);
	}
	for (const problem of problems) console.error(`Refusing to run: ${problem}`);
	if (problems.length) process.exit(2);
}

// ---------------------------------------------------------------------------------------------------------------------
// Self-check: every stage ends with a list of checks and exits non-zero if any failed.
// ---------------------------------------------------------------------------------------------------------------------
const checks = [];
function check(name, ok, detail = '') {
	checks.push({ name, ok: Boolean(ok) });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
	return Boolean(ok);
}
function selfCheckPassed() {
	const failed = checks.filter((c) => !c.ok).length;
	const note = DRY_RUN ? ' (dry run: no Studio API calls and no ledger writes)' : '';
	console.log(`\nSelf-check: ${checks.length - failed} of ${checks.length} passed${note}`);
	return failed === 0;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------------------------------
// Payer account: the cheqd address that pays ledger fees, derived from a BIP39 mnemonic.
// ---------------------------------------------------------------------------------------------------------------------
async function payerAccount() {
	let mnemonic = PAYER_MNEMONIC;
	if (!mnemonic && DRY_RUN) {
		// A throwaway mnemonic lets a dry run check everything else without your real one.
		mnemonic = (await DirectSecp256k1HdWallet.generate(24, { prefix: 'cheqd' })).mnemonic;
	}
	if (!mnemonic) {
		console.error('CHEQD_PAYER_MNEMONIC is not set. Copy .env.example to .env (the Set up stage can create one).');
		process.exit(1);
	}
	const wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, { prefix: 'cheqd' });
	const [{ address }] = await wallet.getAccounts();
	return { mnemonic, address };
}

/** Testnet balance in CHEQ (1 CHEQ = 10^9 ncheq). Refuses to read from anything but a testnet chain. */
async function balanceCheq(address) {
	const client = await StargateClient.connect(TESTNET_RPC_URL);
	try {
		const chainId = await client.getChainId();
		if (!chainId.startsWith('cheqd-testnet')) throw new Error(`RPC answered for chain ${chainId}, not testnet`);
		const coin = await client.getBalance(address, 'ncheq');
		return Number(BigInt(coin.amount) / 1_000_000n) / 1000;
	} finally {
		client.disconnect();
	}
}

/** Tops the payer up from the Studio testnet faucet when it holds less than `minimum` CHEQ and an API key is set. */
async function ensureFunds(address, minimum) {
	let balance = await balanceCheq(address);
	if (balance >= minimum) return balance;
	if (!STUDIO_API_KEY) {
		console.log(
			`Balance ${balance} CHEQ is below ${minimum} CHEQ and STUDIO_API_KEY is not set, so no faucet request.`
		);
		return balance;
	}
	const response = await fetch(`${STUDIO_API_URL}/account/faucet`, {
		method: 'POST',
		headers: { 'x-api-key': STUDIO_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
		body: JSON.stringify({ address, amount: FAUCET_AMOUNT_CHEQ })
	});
	if (!response.ok) {
		console.log(`Faucet answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
		return balance;
	}
	for (let i = 0; i < 30 && balance < minimum; i++) {
		await sleep(2000);
		balance = await balanceCheq(address);
	}
	return balance;
}

// ---------------------------------------------------------------------------------------------------------------------
// Agents (as in the Set up stage). Each uses Askar for storage and keys (an in-memory SQLite store here; use a file or
// Postgres and a secret store key in a real deployment).
// ---------------------------------------------------------------------------------------------------------------------
const askarModule = (name) =>
	new AskarModule({
		askar: NativeAskar,
		store: {
			id: `${name}-${randomUUID()}`,
			key: randomUUID(),
			database: { type: 'sqlite', config: { inMemory: true } }
		}
	});

// allowInsecureHttpUrls lets the agents talk to each other over http://localhost. Never set it in production.
const agentConfig = { allowInsecureHttpUrls: true };

/** The holder: no payer seed, but it needs CheqdModule to resolve the issuer's did:cheqd when it checks a credential. */
function createHolderAgent() {
	return new Agent({
		config: agentConfig,
		dependencies: agentDependencies,
		modules: {
			askar: askarModule('holder'),
			dids: new DidsModule({
				registrars: [new KeyDidRegistrar()],
				resolvers: [new CheqdDidResolver(), new KeyDidResolver()]
			}),
			cheqd: new CheqdModule(new CheqdModuleConfig({ networks: [{ network: NETWORK }] })),
			openid4vc: new OpenId4VcModule()
		}
	});
}

const ISSUER_PORT = Number(process.env.ISSUER_PORT || 3101);
const ISSUER_BASE_URL = `http://localhost:${ISSUER_PORT}/oid4vci`;
const CREDENTIAL_TYPE = 'UniversityDegreeCredential';

/** Set once the issuer's did:cheqd exists; the mapper below reads it when a credential is requested. */
let issuerDid = '';

/**
 * Turns a credential request into the credential to sign: the claims, the holder's key, the issuer's signing key and
 * which claims the holder may disclose selectively.
 * @type {import('@credo-ts/openid4vc').OpenId4VciCredentialRequestToCredentialMapper}
 */
const credentialRequestToCredentialMapper = async ({ credentialConfiguration, holderBinding }) => {
	if (!issuerDid) throw new Error('Create the issuer DID before issuing');
	return {
		type: 'credentials',
		format: 'dc+sd-jwt',
		credentials: holderBinding.keys.map(
			/** @returns {import('@credo-ts/core').SdJwtVcSignOptions} */ (holder) => ({
				payload: {
					vct: credentialConfiguration.vct,
					university: 'Example University',
					degree: 'bachelor'
				},
				holder,
				issuer: { method: 'did', didUrl: `${issuerDid}#key-1` },
				disclosureFrame: { _sd: ['university', 'degree'] }
			})
		)
	};
};

/** The issuer: pays ledger fees with the payer mnemonic and serves OpenID4VCI from the Express app. */
function createIssuerAgent(app, payerMnemonic) {
	return new Agent({
		config: agentConfig,
		dependencies: agentDependencies,
		modules: {
			askar: askarModule('issuer'),
			dids: new DidsModule({ registrars: [new CheqdDidRegistrar()], resolvers: [new CheqdDidResolver()] }),
			cheqd: new CheqdModule(
				new CheqdModuleConfig({ networks: [{ network: NETWORK, cosmosPayerSeed: payerMnemonic }] })
			),
			openid4vc: new OpenId4VcModule({
				app,
				issuer: { baseUrl: ISSUER_BASE_URL, credentialRequestToCredentialMapper }
			})
		}
	});
}

// ---------------------------------------------------------------------------------------------------------------------
// Issue steps (as in the Issue stage).
// ---------------------------------------------------------------------------------------------------------------------

/** Step 1. Create the issuer's did:cheqd. Use Ed25519: a P-256 key fails to sign with this Credo version. */
async function createIssuerDid(issuer) {
	const result = await issuer.dids.create({
		method: 'cheqd',
		options: { network: NETWORK, methodSpecificIdAlgo: 'uuid', createKey: { type: { kty: 'OKP', crv: 'Ed25519' } } }
	});
	if (result.didState.state !== 'finished') throw new Error(`DID not created: ${JSON.stringify(result.didState)}`);
	return result.didState.did;
}

/** Step 2. Say what you issue: one SD-JWT VC configuration. */
async function createCredentialIssuer(issuer) {
	const { issuerId } = await issuer.openid4vc.issuer.createIssuer({
		credentialConfigurationsSupported: {
			UniversityDegree: {
				format: 'dc+sd-jwt',
				scope: CREDENTIAL_TYPE,
				vct: CREDENTIAL_TYPE,
				proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['EdDSA', 'ES256'] } },
				cryptographic_binding_methods_supported: ['did:key', 'jwk']
			}
		}
	});
	return issuerId;
}

/** Step 3. Create a pre-authorised credential offer to hand to the holder (as a link or QR code). */
async function createOffer(issuer, issuerId) {
	const { credentialOffer } = await issuer.openid4vc.issuer.createCredentialOffer({
		issuerId,
		credentialConfigurationIds: ['UniversityDegree'],
		preAuthorizedCodeFlowConfig: {},
		version: 'v1'
	});
	return credentialOffer;
}

// ---------------------------------------------------------------------------------------------------------------------
// Hold steps.
// ---------------------------------------------------------------------------------------------------------------------

/** Step 1. The holder's own key: a did:key whose key the credential is bound to (holderDidUrl). */
async function createHolderDidUrl(holder) {
	const result = await holder.dids.create({
		method: 'key',
		options: { createKey: { type: { kty: 'OKP', crv: 'Ed25519' } } }
	});
	if (result.didState.state !== 'finished')
		throw new Error(`Holder DID not created: ${JSON.stringify(result.didState)}`);
	return result.didState.didDocument.verificationMethod[0].id;
}

/**
 * Step 2. Accept the offer: read it, swap the pre-authorised code for an access token, and request the credential bound
 * to the holder's key. Credo checks the issuer's signature on receipt, resolving the did:cheqd, which is why the holder
 * needs CheqdModule.
 */
async function acceptOffer(holder, offer, holderDidUrl) {
	const resolvedCredentialOffer = await holder.openid4vc.holder.resolveCredentialOffer(offer);
	const tokenResponse = await holder.openid4vc.holder.requestToken({ resolvedCredentialOffer });
	const response = await holder.openid4vc.holder.requestCredentials({
		resolvedCredentialOffer,
		...tokenResponse,
		credentialBindingResolver: () => ({ method: 'did', didUrls: [holderDidUrl] })
	});
	return response.credentials[0];
}

// ---------------------------------------------------------------------------------------------------------------------
// The stage.
// ---------------------------------------------------------------------------------------------------------------------
async function main() {
	refuseAnythingButTestnet();
	check('Configuration is testnet only', true, `${STUDIO_API_URL}, network ${NETWORK}`);
	const payer = await payerAccount();
	check('Payer address derived from the mnemonic', payer.address.startsWith('cheqd1'), payer.address);
	if (!DRY_RUN) {
		const balance = await ensureFunds(payer.address, MIN_BALANCE_CHEQ);
		if (
			!check(`Payer holds at least ${MIN_BALANCE_CHEQ} testnet CHEQ`, balance >= MIN_BALANCE_CHEQ, `${balance} CHEQ`)
		) {
			return;
		}
	}

	const app = express();
	const holder = createHolderAgent();
	const issuer = createIssuerAgent(app, payer.mnemonic);
	await holder.initialize();
	await issuer.initialize();
	const server = app.listen(ISSUER_PORT);
	try {
		check('Agents start and the issuer listens', holder.isInitialized && issuer.isInitialized, ISSUER_BASE_URL);

		// What the Issue stage did: an issuer DID, a credential issuer and an offer.
		if (!DRY_RUN) {
			issuerDid = await createIssuerDid(issuer);
			check('Issuer did:cheqd created (Ed25519)', issuerDid.startsWith('did:cheqd:testnet:'), issuerDid);
		}
		const offer = await createOffer(issuer, await createCredentialIssuer(issuer));
		check('Credential offer created', offer.startsWith('openid-credential-offer://'));

		// Hold.
		const holderDidUrl = await createHolderDidUrl(holder);
		check('Holder did:key created', holderDidUrl.startsWith('did:key:'), holderDidUrl);

		if (DRY_RUN) {
			const resolvedOffer = await holder.openid4vc.holder.resolveCredentialOffer(offer);
			check('Holder reads the offer', 'UniversityDegree' in resolvedOffer.offeredCredentialConfigurations);
			console.log('Dry run: skipping the issuer DID (ledger write), so no credential is signed or accepted.');
			return;
		}

		const credential = await acceptOffer(holder, offer, holderDidUrl);
		check('Holder received a credential and verified the issuer signature', Boolean(credential?.record));

		// Step 3. Store it in the holder's own wallet.
		await holder.sdJwtVc.store({ record: credential.record });
		const stored = await holder.sdJwtVc.getAll();
		check('Credential stored in the holder wallet', stored.length === 1, `${stored.length} record(s)`);
		/** @type {Record<string, unknown>} */
		const claims = stored[0]?.firstCredential.prettyClaims ?? {};
		check('Stored credential has the expected type', claims.vct === CREDENTIAL_TYPE, String(claims.vct));
		check('Stored credential names the issuer DID', claims.iss === issuerDid, String(claims.iss));
		check('Stored credential holds the claims', claims.degree === 'bachelor' && Boolean(claims.university));
	} finally {
		server.close();
		await issuer.shutdown().catch(() => {});
		await holder.shutdown().catch(() => {});
	}
}

main()
	.catch((error) => check('Stage ran without an exception', false, error?.stack || String(error)))
	.finally(() => {
		process.exitCode = selfCheckPassed() ? 0 : 1;
		// The cheqd SDK can keep a socket open after shutdown, so exit explicitly.
		setTimeout(() => process.exit(), 500).unref();
	});
