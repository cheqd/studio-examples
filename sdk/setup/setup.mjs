// cheqd Studio credentials journey, stage 1 of 4: Set up.
//
// Configures the two agents the rest of the journey uses (a holder and an issuer), derives the payer address from
// your mnemonic, and makes sure that address holds enough testnet CHEQ for the Issue stage. It writes nothing to the
// ledger. Testnet only: it refuses the production Studio API and any network other than testnet.
//
//   node setup.mjs                 run the stage and its self-check
//   node setup.mjs --dry-run       check configuration, imports and agent start-up; no Studio API calls, no ledger writes
//   node setup.mjs --new-mnemonic  create a payer mnemonic and save it to .env (printed nowhere)
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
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
// A did:cheqd costs about 2,500 testnet CHEQ, so ask for at least 5,000 before the first step that spends.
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
async function createMnemonicInDotEnv() {
	if (PAYER_MNEMONIC || (existsSync('.env') && /^CHEQD_PAYER_MNEMONIC=/m.test(readFileSync('.env', 'utf8')))) {
		console.error('CHEQD_PAYER_MNEMONIC is already set; not replacing it.');
		process.exit(1);
	}
	const wallet = await DirectSecp256k1HdWallet.generate(24, { prefix: 'cheqd' });
	appendFileSync('.env', `\nCHEQD_PAYER_MNEMONIC="${wallet.mnemonic}"\n`, { mode: 0o600 });
	const [{ address }] = await wallet.getAccounts();
	console.log(`Saved a new payer mnemonic to .env. Its testnet address is ${address}`);
}

async function payerAccount() {
	let mnemonic = PAYER_MNEMONIC;
	if (!mnemonic && DRY_RUN) {
		// A throwaway mnemonic lets a dry run check everything else without your real one.
		mnemonic = (await DirectSecp256k1HdWallet.generate(24, { prefix: 'cheqd' })).mnemonic;
	}
	if (!mnemonic) {
		console.error('CHEQD_PAYER_MNEMONIC is not set. Run `node setup.mjs --new-mnemonic` or copy .env.example to .env.');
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
// Agents. Each uses Askar for storage and keys (an in-memory SQLite store here; use a file or Postgres and a secret
// store key in a real deployment).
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

/** Set in the Issue stage once the issuer's did:cheqd exists; the mapper below reads it when a credential is requested. */
let issuerDid = '';

/**
 * Turns a credential request into the credential to sign. The Issue stage fills in the claims.
 * @type {import('@credo-ts/openid4vc').OpenId4VciCredentialRequestToCredentialMapper}
 */
const credentialRequestToCredentialMapper = async ({ credentialConfiguration, holderBinding }) => {
	if (!issuerDid) throw new Error('Create the issuer DID (Issue stage) before issuing');
	return {
		type: 'credentials',
		format: 'dc+sd-jwt',
		credentials: holderBinding.keys.map(
			/** @returns {import('@credo-ts/core').SdJwtVcSignOptions} */ (holder) => ({
				payload: { vct: credentialConfiguration.vct, degree: 'bachelor' },
				holder,
				issuer: { method: 'did', didUrl: `${issuerDid}#key-1` },
				disclosureFrame: { _sd: ['degree'] }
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
// The stage.
// ---------------------------------------------------------------------------------------------------------------------
async function main() {
	refuseAnythingButTestnet();
	if (process.argv.includes('--new-mnemonic')) return createMnemonicInDotEnv();
	check('Configuration is testnet only', true, `${STUDIO_API_URL}, network ${NETWORK}`);

	const payer = await payerAccount();
	check('Payer address derived from the mnemonic', payer.address.startsWith('cheqd1'), payer.address);

	const app = express();
	const holder = createHolderAgent();
	const issuer = createIssuerAgent(app, payer.mnemonic);
	try {
		await holder.initialize();
		check('Holder agent starts', holder.isInitialized);
		await issuer.initialize();
		check('Issuer agent starts', issuer.isInitialized);
		check('Issuer agent has the cheqd API', typeof issuer.modules.cheqd.createResource === 'function');
		check('Token Status List API is available', typeof issuer.tokenStatusList.createTokenStatusList === 'function');

		if (DRY_RUN) {
			console.log('Dry run: skipping the balance check and the faucet.');
		} else {
			const balance = await ensureFunds(payer.address, MIN_BALANCE_CHEQ);
			check(`Payer holds at least ${MIN_BALANCE_CHEQ} testnet CHEQ`, balance >= MIN_BALANCE_CHEQ, `${balance} CHEQ`);
		}
	} finally {
		await issuer.shutdown().catch(() => {});
		await holder.shutdown().catch(() => {});
	}
}

main()
	.catch((error) => check('Stage ran without an exception', false, error?.stack || String(error)))
	.finally(() => {
		if (!process.argv.includes('--new-mnemonic')) process.exitCode = selfCheckPassed() ? 0 : 1;
		// The cheqd SDK can keep a socket open after shutdown, so exit explicitly.
		setTimeout(() => process.exit(), 500).unref();
	});
