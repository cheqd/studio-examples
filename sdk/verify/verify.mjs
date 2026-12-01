// cheqd Studio credentials journey, stage 4 of 4: Verify.
//
// A verifier with its own did:cheqd asks the holder for one claim of the credential over OpenID4VP and checks the
// signature, the issuer and the status. The self-check covers the failing cases too: a tampered credential is rejected,
// and after the issuer revokes the credential (a new status list version) the same presentation is rejected.
// Self-contained: it repeats the Set up, Issue and Hold stages so that every name is defined in this file.
// Testnet only: it refuses the production Studio API and any network other than testnet.
//
//   node verify.mjs            run the stage and its self-check (writes two DIDs and two status list versions)
//   node verify.mjs --dry-run  check configuration, imports and the three agents; no ledger writes
import { randomUUID } from 'node:crypto';
import express from 'express';
import { DirectSecp256k1HdWallet } from '@cosmjs/proto-signing';
import { StargateClient } from '@cosmjs/stargate';
import { Agent, DidsModule, KeyDidRegistrar, KeyDidResolver } from '@credo-ts/core';
import { agentDependencies } from '@credo-ts/node';
import { AskarModule } from '@credo-ts/askar';
import { NativeAskar } from '@openwallet-foundation/askar-nodejs';
import { CheqdDidRegistrar, CheqdDidResolver, CheqdModule, CheqdModuleConfig } from '@credo-ts/cheqd';
import { OpenId4VcModule, OpenId4VcVerificationSessionState, OpenId4VcVerifierEvents } from '@credo-ts/openid4vc';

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
// Two did:cheqd (about 2,500 testnet CHEQ each) plus two status list versions.
const MIN_BALANCE_CHEQ = Number(process.env.MIN_BALANCE_CHEQ || 7500);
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

// Workaround: the cheqd resolver has answered HTTP 406 to `Accept: application/statuslist+jwt`, the header Credo sends
// when it fetches a status list, while serving the same resource to other Accept values. Ask the resolver for any type.
const RESOLVER_URL = 'https://resolver.cheqd.net/1.0/identifiers/';
const dependencies = {
	...agentDependencies,
	fetch: (url, init = {}) => {
		if (String(url).startsWith(RESOLVER_URL) && init.headers) {
			const headers = new Headers(init.headers);
			if ((headers.get('accept') ?? '').includes('statuslist')) headers.set('accept', '*/*');
			init = { ...init, headers };
		}
		return agentDependencies.fetch(url, init);
	}
};

/** The holder: no payer seed, but it needs CheqdModule to resolve the issuer's did:cheqd when it checks a credential. */
function createHolderAgent() {
	return new Agent({
		config: agentConfig,
		dependencies,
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
/** Set when a status list is published; each credential then gets the next index in it. */
let statusListUri = '';
let nextStatusIndex = 0;

/**
 * Turns a credential request into the credential to sign: the claims, the holder's key, the issuer's signing key and
 * which claims the holder may disclose selectively. With a status list, the `status` claim points at this credential's
 * index in it, so the issuer can revoke it later.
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
					degree: 'bachelor',
					...(statusListUri ? { status: { status_list: { idx: nextStatusIndex++, uri: statusListUri } } } : {})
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
		dependencies,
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

/**
 * Step 3 (optional). Publish a Token Status List as a DID-Linked Resource. Sign the list with Credo's tokenStatusList
 * API, then publish the JWT as base64 text (a raw JWT string fails, and bytes are stored as a JSON object). The resolver
 * URL below, which names the resource rather than a version, always returns the latest version, so revoking means
 * publishing a new version under the same name. Resources cannot be deleted.
 */
async function publishStatusList(issuer, did, name) {
	const uri = `${RESOLVER_URL}${did}?resourceName=${name}&resourceType=TokenStatusList`;
	const signer = { method: 'did', didUrl: `${did}#key-1` };
	const { statusList } = await issuer.tokenStatusList.createTokenStatusList({
		format: 'jwt',
		statusList: { statusListLength: 1024, bitsPerStatus: 1 },
		statusListUri: uri,
		signer,
		alg: 'EdDSA',
		timeToLive: 60
	});
	const result = await issuer.modules.cheqd.createResource(did, {
		id: randomUUID(),
		collectionId: did.split(':').pop(),
		name,
		resourceType: 'TokenStatusList',
		version: '1',
		data: Buffer.from(statusList, 'utf8').toString('base64')
	});
	if (result.resourceState.state !== 'finished') {
		throw new Error(`Status list not published: ${JSON.stringify(result.resourceState).slice(0, 300)}`);
	}
	return uri;
}

/** Waits until the published status list can be read back through the resolver. */
async function statusListReadable(agent, uri) {
	for (let i = 0; i < 30; i++) {
		try {
			await agent.tokenStatusList.fetchTokenStatusList({ uri, acceptedFormats: ['jwt'] });
			return true;
		} catch {
			await sleep(2000);
		}
	}
	return false;
}

/** Step 4. Create a pre-authorised credential offer to hand to the holder (as a link or QR code). */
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
// Hold steps (as in the Hold stage).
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
// Verify steps.
// ---------------------------------------------------------------------------------------------------------------------
const VERIFIER_PORT = Number(process.env.VERIFIER_PORT || 3102);
const VERIFIER_BASE_URL = `http://localhost:${VERIFIER_PORT}/oid4vp`;

/**
 * Step 1. Configure the verifier. Here it is a separate agent with its own Express app and port, as it would be in its
 * own service. (If one agent both issues and verifies, put `issuer` and `verifier` in the same OpenId4VcModule.) It
 * needs CheqdDidResolver to check the issuer's DID, and the payer mnemonic only to create its own did:cheqd.
 */
function createVerifierAgent(app, payerMnemonic) {
	return new Agent({
		config: agentConfig,
		dependencies,
		modules: {
			askar: askarModule('verifier'),
			dids: new DidsModule({
				registrars: [new CheqdDidRegistrar()],
				resolvers: [new CheqdDidResolver(), new KeyDidResolver()]
			}),
			cheqd: new CheqdModule(
				new CheqdModuleConfig({ networks: [{ network: NETWORK, cosmosPayerSeed: payerMnemonic }] })
			),
			openid4vc: new OpenId4VcModule({ app, verifier: { baseUrl: VERIFIER_BASE_URL } })
		}
	});
}

/**
 * Steps 3 to 5. Ask for the credential (only the `university` claim), let the holder share it, and read the result.
 * The listener is registered before the holder responds, so the verified state cannot be missed.
 */
async function requestAndPresent(verifier, holder, verifierId, verifierDid) {
	const { authorizationRequest, verificationSession } = await verifier.openid4vc.verifier.createAuthorizationRequest({
		verifierId,
		requestSigner: { method: 'did', didUrl: `${verifierDid}#key-1` },
		dcql: {
			query: {
				credentials: [
					{
						id: 'UniversityDegree',
						format: 'dc+sd-jwt',
						meta: { vct_values: [CREDENTIAL_TYPE] },
						claims: [{ path: ['university'] }]
					}
				]
			}
		},
		version: 'v1'
	});

	const finalState = new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), 60_000);
		/** @param {import('@credo-ts/openid4vc').OpenId4VcVerificationSessionStateChangedEvent} event */
		const listener = (event) => {
			const session = event.payload.verificationSession;
			if (session.id !== verificationSession.id) return;
			if (
				session.state === OpenId4VcVerificationSessionState.ResponseVerified ||
				session.state === OpenId4VcVerificationSessionState.Error
			) {
				clearTimeout(timer);
				verifier.events.off(OpenId4VcVerifierEvents.VerificationSessionStateChanged, listener);
				resolve(session);
			}
		};
		verifier.events.on(OpenId4VcVerifierEvents.VerificationSessionStateChanged, listener);
	});

	// Step 4 (the holder): read the request, pick the matching credential and share only what was asked for.
	const request = await holder.openid4vc.holder.resolveOpenId4VpAuthorizationRequest(authorizationRequest);
	const selected = holder.openid4vc.holder.selectCredentialsForDcqlRequest(request.dcql.queryResult);
	await holder.openid4vc.holder
		.acceptOpenId4VpAuthorizationRequest({
			authorizationRequestPayload: request.authorizationRequestPayload,
			dcql: { credentials: selected }
		})
		.catch(() => {}); // A rejected presentation is reported through the verifier's session below.

	const session =
		(await finalState) ?? (await verifier.openid4vc.verifier.getVerificationSessionById(verificationSession.id));
	if (session.state !== OpenId4VcVerificationSessionState.ResponseVerified) {
		return { verified: false, reason: session.errorMessage ?? session.state };
	}
	// Step 5. Read the result: the verified presentation with only the disclosed claims.
	const response = await verifier.openid4vc.verifier.getVerifiedAuthorizationResponse(verificationSession.id);
	const [presentation] = response.dcql?.presentations.UniversityDegree ?? [];
	const claims = presentation && 'prettyClaims' in presentation ? presentation.prettyClaims : {};
	return { verified: true, claims: /** @type {Record<string, unknown>} */ (claims) };
}

/** Changes one claim in the signed part of the credential and keeps the original signature. */
function tamper(compactSdJwtVc) {
	const [jwt, ...disclosures] = compactSdJwtVc.split('~');
	const [header, payload, signature] = jwt.split('.');
	const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
	claims.vct = 'SomethingElse';
	const forged = Buffer.from(JSON.stringify(claims)).toString('base64url');
	return [`${header}.${forged}.${signature}`, ...disclosures].join('~');
}

/**
 * Revoke: set the credential's bit in the status list and publish the list as a new version of the same resource.
 * The resolver URL returns the latest version, so verifiers see the change once the new version is on the ledger.
 */
async function revoke(issuer, did, uri, index) {
	const signer = { method: 'did', didUrl: `${did}#key-1` };
	const current = await issuer.tokenStatusList.fetchTokenStatusList({ uri, acceptedFormats: ['jwt'] });
	const { statusList } = await issuer.tokenStatusList.updateTokenStatusList({
		format: 'jwt',
		token: /** @type {string} */ (current.statusList),
		status: { index, status: 1 },
		signer,
		alg: 'EdDSA',
		timeToLive: 60
	});
	const result = await issuer.modules.cheqd.createResource(did, {
		id: randomUUID(),
		collectionId: did.split(':').pop(),
		name: STATUS_LIST_NAME,
		resourceType: 'TokenStatusList',
		version: '2',
		data: Buffer.from(statusList, 'utf8').toString('base64')
	});
	if (result.resourceState.state !== 'finished') {
		throw new Error(`Revocation not published: ${JSON.stringify(result.resourceState).slice(0, 300)}`);
	}
	for (let i = 0; i < 30; i++) {
		const served = await fetch(uri, { headers: { accept: '*/*' } }).then((r) => r.text());
		if (served.trim() === statusList) return true;
		await sleep(2000);
	}
	return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// The stage.
// ---------------------------------------------------------------------------------------------------------------------
const STATUS_LIST_NAME = 'degree-status';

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

	const issuerApp = express();
	const verifierApp = express();
	const holder = createHolderAgent();
	const issuer = createIssuerAgent(issuerApp, payer.mnemonic);
	const verifier = createVerifierAgent(verifierApp, payer.mnemonic);
	for (const agent of [holder, issuer, verifier]) await agent.initialize();
	const servers = [issuerApp.listen(ISSUER_PORT), verifierApp.listen(VERIFIER_PORT)];
	try {
		check('Agents start and listen', verifier.isInitialized, `${ISSUER_BASE_URL}, ${VERIFIER_BASE_URL}`);
		const { verifierId } = await verifier.openid4vc.verifier.createVerifier({});
		check('Verifier created', Boolean(verifierId), verifierId);
		if (DRY_RUN) {
			console.log('Dry run: skipping DIDs, the status list, issuance and presentation (they need ledger writes).');
			return;
		}

		// What the Issue and Hold stages did: an issuer DID, a status list, and a credential in the holder's wallet.
		issuerDid = await createIssuerDid(issuer);
		check('Issuer did:cheqd created (Ed25519)', issuerDid.startsWith('did:cheqd:testnet:'), issuerDid);
		statusListUri = await publishStatusList(issuer, issuerDid, STATUS_LIST_NAME);
		check('Status list published and readable', await statusListReadable(issuer, statusListUri), statusListUri);
		const statusIndex = nextStatusIndex;
		const offer = await createOffer(issuer, await createCredentialIssuer(issuer));
		const holderDidUrl = await createHolderDidUrl(holder);
		const credential = await acceptOffer(holder, offer, holderDidUrl);
		await holder.sdJwtVc.store({ record: credential.record });
		check('Holder holds the credential', (await holder.sdJwtVc.getAll()).length === 1);

		// Step 2. The verifier's own identity: a did:cheqd it signs requests with (the same call as the issuer's).
		const verifierDid = await createIssuerDid(verifier);
		check('Verifier did:cheqd created', verifierDid.startsWith('did:cheqd:testnet:'), verifierDid);

		// Steps 3 to 5.
		const first = await requestAndPresent(verifier, holder, verifierId, verifierDid);
		check('Valid credential is accepted', first.verified, first.reason);
		check('Requested claim is disclosed', first.claims?.university === 'Example University');
		check('Claim that was not requested stays hidden', first.claims !== undefined && !('degree' in first.claims));

		// Step 6 (optional). Check the issuer is one you trust: here, a list of DIDs you accept.
		const trustedIssuers = new Set([issuerDid]);
		check('Issuer is on the trusted list', trustedIssuers.has(String(first.claims?.iss)), String(first.claims?.iss));

		// A failing case: a tampered credential must not verify.
		const tampered = tamper(credential.record.firstCredential.compact);
		const tamperedResult = await verifier.sdJwtVc.verify({ compactSdJwtVc: tampered }).catch(() => null);
		check('Tampered credential is rejected', !tamperedResult?.isValid);

		// Revocation: once the status list marks the credential, the same presentation must fail.
		check(
			'Revocation published as a new status list version',
			await revoke(issuer, issuerDid, statusListUri, statusIndex)
		);
		const second = await requestAndPresent(verifier, holder, verifierId, verifierDid);
		check('Revoked credential is rejected', !second.verified, second.reason?.split('\n')[0]);
	} finally {
		for (const server of servers) server.close();
		for (const agent of [verifier, issuer, holder]) await agent.shutdown().catch(() => {});
	}
}

main()
	.catch((error) => check('Stage ran without an exception', false, error?.stack || String(error)))
	.finally(() => {
		process.exitCode = selfCheckPassed() ? 0 : 1;
		// The cheqd SDK can keep a socket open after shutdown, so exit explicitly.
		setTimeout(() => process.exit(), 500).unref();
	});
