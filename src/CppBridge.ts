'use strict'

import type {
  BroadcastResult,
  DerivedKeys,
  EncodeUriParams,
  GeneratedWallet,
  NetworkType,
  ParsedUri,
  Recipient,
  SignedTransaction,
  TransactionPriority,
  TransactionsPage,
  WalletBackend,
  WalletStatus
} from './types'
import { networkTypeToIntString } from './types'

/**
 * The shape of the native C++ module exposed to React Native.
 *
 * You do not normally need this, but it is accessible as
 * `require('react-native').NativeModules.MoneroLwsfModule`.
 *
 * Pass this object to the `CppBridge` constructor to re-assemble the API.
 */
export interface NativeMoneroLwsfModule {
  readonly callMonero: (
    name: string,
    jsonArguments: string[]
  ) => Promise<string>

  readonly methodNames: string[]
  readonly documentDirectory: string
}

export class CppBridge {
  private readonly module: NativeMoneroLwsfModule

  constructor(moneroLwsfModule: NativeMoneroLwsfModule) {
    this.module = moneroLwsfModule
  }

  /**
   * Generate a new wallet's keys in memory (no disk I/O).
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @param language - Mnemonic language (e.g., "English")
   * @returns Generated wallet with mnemonic and spend keys
   */
  async generateWallet(
    nettype: NetworkType,
    language: string = 'English'
  ): Promise<GeneratedWallet> {
    const response = await this.module.callMonero('generateWallet', [
      networkTypeToIntString(nettype),
      language
    ])
    return JSON.parse(response) as GeneratedWallet
  }

  /**
   * Derive all keys from a mnemonic (no disk I/O).
   * @param mnemonic - The 25-word mnemonic seed
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @returns All four keys (view and spend, public and secret)
   */
  async seedAndKeysFromMnemonic(
    mnemonic: string,
    nettype: NetworkType
  ): Promise<DerivedKeys> {
    const response = await this.module.callMonero('seedAndKeysFromMnemonic', [
      mnemonic,
      networkTypeToIntString(nettype)
    ])
    return JSON.parse(response) as DerivedKeys
  }

  /**
   * Sign bytes with the wallet's spend key (no disk I/O).
   * The signature proves ownership of the primary address derived from
   * the mnemonic.
   * The bytes cross the native bridge as hex, since the bridge passes
   * strings and would change some characters on the way.
   * @param mnemonic - The 25-word mnemonic seed
   * @param bytes - The bytes to sign
   * @returns The signature string ("SigV2...")
   */
  async signBytes(mnemonic: string, bytes: Uint8Array): Promise<string> {
    let hex = ''
    for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
    return await this.module.callMonero('signBytes', [mnemonic, hex])
  }

  /**
   * Get the current network blockchain height from a daemon.
   * @param backend - Backend type ('lws' or 'monerod')
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @param daemonAddress - Daemon address to query
   * @returns Current blockchain height
   */
  async getNetworkBlockHeight(
    backend: WalletBackend,
    nettype: NetworkType,
    daemonAddress: string
  ): Promise<number> {
    const response = await this.module.callMonero('getNetworkBlockHeight', [
      backend,
      networkTypeToIntString(nettype),
      daemonAddress
    ])
    return parseInt(response, 10)
  }

  /**
   * Validate a Monero address.
   * @param address - The address to validate
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @returns true if valid, false otherwise
   */
  async isValidAddress(
    address: string,
    nettype: NetworkType
  ): Promise<boolean> {
    const response = await this.module.callMonero('isValidAddress', [
      address,
      networkTypeToIntString(nettype)
    ])
    return response === 'true'
  }

  /**
   * Open or create a wallet. If already open, returns current status.
   * If wallet exists on disk, opens it. Otherwise creates from mnemonic.
   * @param walletId - Unique identifier for the wallet
   * @param backend - Backend type ("lws" or "monerod")
   * @param mnemonic - The 25-word mnemonic seed
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @param restoreHeight - Block height to restore from
   * @param daemonAddress - Daemon address to connect to
   * @returns Current wallet status (heights and balances)
   */
  async openWallet(
    walletId: string,
    backend: WalletBackend,
    mnemonic: string,
    password: string,
    nettype: NetworkType,
    restoreHeight: number,
    daemonAddress: string
  ): Promise<WalletStatus> {
    const response = await this.module.callMonero('openWallet', [
      this.module.documentDirectory,
      walletId,
      backend,
      mnemonic,
      password,
      networkTypeToIntString(nettype),
      restoreHeight.toString(),
      daemonAddress
    ])
    return JSON.parse(response) as WalletStatus
  }

  /**
   * Get the current status of an open wallet.
   * @param walletId - Unique identifier for the wallet
   * @returns Current wallet status (heights and balances)
   */
  async getWalletStatus(walletId: string): Promise<WalletStatus> {
    const response = await this.module.callMonero('getWalletStatus', [walletId])
    return JSON.parse(response) as WalletStatus
  }

  /**
   * Close an open wallet.
   * @param walletId - Unique identifier for the wallet to close
   */
  async closeWallet(walletId: string): Promise<void> {
    await this.module.callMonero('closeWallet', [walletId])
  }

  /**
   * Delete a wallet's files from disk. Closes the wallet first if it's open.
   * @param walletId - Unique identifier for the wallet
   * @param backend - Backend type ('lws' or 'monerod')
   */
  async deleteWallet(walletId: string, backend: WalletBackend): Promise<void> {
    await this.module.callMonero('deleteWallet', [
      this.module.documentDirectory,
      walletId,
      backend
    ])
  }

  /**
   * Get all transactions with pagination.
   * @param walletId - Unique identifier for the wallet
   * @param page - Page number (0-indexed)
   * @param pageSize - Number of transactions per page
   * @param sort - Sort order: 'asc' (oldest first) or 'desc' (newest first), pending always at end
   * @returns Paginated transactions with metadata
   */
  async getAllTransactions(
    walletId: string,
    page: number,
    pageSize: number,
    sort: 'asc' | 'desc' = 'asc'
  ): Promise<TransactionsPage> {
    const response = await this.module.callMonero('getAllTransactions', [
      walletId,
      page.toString(),
      pageSize.toString(),
      sort
    ])
    return JSON.parse(response) as TransactionsPage
  }

  /**
   * Get not-yet-mined transactions with pagination. Same shape as
   * getAllTransactions, filtered to pending entries. Pending transactions sort
   * behind all confirmed ones in getAllTransactions, so a cursor-based scan of
   * confirmed history never reaches them; use this to read the pending set
   * directly. The set can include entries the backend reports as permanently
   * failed (isFailed: true); callers decide how to label those.
   * @param walletId - Unique identifier for the wallet
   * @param page - Page number (0-indexed)
   * @param pageSize - Number of transactions per page
   * @returns Paginated pending transactions with metadata
   */
  async getPendingTransactions(
    walletId: string,
    page: number,
    pageSize: number
  ): Promise<TransactionsPage> {
    const response = await this.module.callMonero('getPendingTransactions', [
      walletId,
      page.toString(),
      pageSize.toString()
    ])
    return JSON.parse(response) as TransactionsPage
  }

  /**
   * Create a transaction (supports multiple recipients).
   * The transaction is created and signed but not broadcast yet: it is retained
   * natively for a later broadcastTransaction call. At most 50 transactions are
   * retained per wallet (oldest disposed first; broadcasting an evicted one
   * reports that it must be recreated), and all are released when the wallet
   * closes. Payments the wallet would split into multiple on-chain
   * transactions are rejected, so a later broadcast is atomic.
   *
   * A single recipient with the amount `'0'` sweeps the wallet. New code
   * should call createSweepTransaction for that.
   * @param walletId - Unique identifier for the wallet
   * @param recipients - Array of recipients with addresses and amounts (atomic units)
   * @param priority - Transaction priority (0=Default, 1=Low, 2=Medium, 3=High)
   * @returns SignedTransaction with txid, signedTxHex, fee, amount, and dust (atomic units)
   */
  async createTransaction(
    walletId: string,
    recipients: Recipient[],
    priority: TransactionPriority
  ): Promise<SignedTransaction> {
    const addresses = recipients.map(r => r.address).join(',')
    const amounts = recipients.map(r => r.amount).join(',')

    const response = await this.module.callMonero('createTransaction', [
      walletId,
      addresses,
      amounts,
      priority.toString(),
      this.module.documentDirectory
    ])
    return JSON.parse(response) as SignedTransaction
  }

  /**
   * Sweep the wallet's main account (account 0) to one address, with no
   * change output. The wallet picks the amount, so read it from the returned
   * `amount`. Like createTransaction, the result is signed, retained natively
   * for a later broadcastTransaction, and rejected if the outputs do not fit
   * in one on-chain transaction.
   *
   * The amount plus the fee can be less than `unlockedBalance` in the wallet
   * status, which covers every account. A full node also skips outputs worth
   * less than their own fee.
   * @param walletId - Unique identifier for the wallet
   * @param address - The destination address
   * @param priority - Transaction priority (0=Default, 1=Low, 2=Medium, 3=High)
   * @returns SignedTransaction with txid, signedTxHex, fee, amount, and dust (atomic units)
   */
  async createSweepTransaction(
    walletId: string,
    address: string,
    priority: TransactionPriority
  ): Promise<SignedTransaction> {
    const response = await this.module.callMonero('createSweepTransaction', [
      walletId,
      address,
      priority.toString(),
      this.module.documentDirectory
    ])
    return JSON.parse(response) as SignedTransaction
  }

  /**
   * Broadcast a previously created transaction. `signedTx` identifies the
   * natively retained transaction to broadcast.
   * @param walletId - Unique identifier for the wallet
   * @param signedTx - The signedTxHex returned by createTransaction
   * @returns BroadcastResult with the transaction secret key, when the wallet
   *   can report it. This is the only chance to read the key on the send path:
   *   it is not derivable from the seed, so a caller that drops it here can
   *   only recover it from this wallet's local cache later.
   * @throws Error if the transaction is no longer retained (evicted, or the
   *   wallet was closed since creation) or the broadcast fails
   */
  async broadcastTransaction(
    walletId: string,
    signedTx: string
  ): Promise<BroadcastResult> {
    const response = await this.module.callMonero('broadcastTransaction', [
      walletId,
      signedTx,
      this.module.documentDirectory
    ])
    return JSON.parse(response) as BroadcastResult
  }

  /**
   * Parse a monero: URI into its components.
   * @param uri - The monero: URI to parse
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @returns Parsed URI components
   * @throws Error if URI is invalid
   */
  async parseUri(uri: string, nettype: NetworkType): Promise<ParsedUri> {
    const response = await this.module.callMonero('parseUri', [
      uri,
      networkTypeToIntString(nettype)
    ])
    const parsed = JSON.parse(response)
    if (typeof parsed === 'object' && 'error' in parsed) {
      throw new Error(parsed.error)
    }
    return parsed as ParsedUri
  }

  /**
   * Encode a monero: URI from components.
   * @param params - URI components (address, amount, etc.)
   * @param nettype - Network type (0=mainnet, 1=testnet, 2=stagenet)
   * @returns The encoded monero: URI
   * @throws Error if parameters are invalid
   */
  async encodeUri(
    params: EncodeUriParams,
    nettype: NetworkType
  ): Promise<string> {
    const response = await this.module.callMonero('encodeUri', [
      params.address,
      params.paymentId ?? '',
      params.amount,
      params.txDescription ?? '',
      params.recipientName ?? '',
      networkTypeToIntString(nettype)
    ])
    // Check for error response (JSON object with error field)
    if (response.startsWith('{')) {
      const parsed = JSON.parse(response)
      if (typeof parsed === 'object' && 'error' in parsed) {
        throw new Error(parsed.error)
      }
    }
    return response
  }

  /**
   * Set the API key for LWS (Light Wallet Server) requests.
   * Once set, the key will be included in all subsequent LWS HTTP POST requests
   * as an "api_key" field in the JSON body.
   * @param apiKey - The API key to include in LWS requests
   */
  async setLwsApiKey(apiKey: string): Promise<void> {
    await this.module.callMonero('setLwsApiKey', [apiKey])
  }

  /**
   * Enable or disable the Nym fetch interceptor.
   *
   * When enabled, all LWSF HTTP POST requests that the C++ wallet code
   * would have issued are redirected through the native event bridge. The
   * consumer must register a handler via `NativeEventEmitter` on the
   * "MoneroWalletEvent" event with `eventName === 'nymFetchRequest'` and
   * call `resolveFetch` / `rejectFetch` to complete the request.
   *
   * @param enabled - Whether to route HTTP through the JS fetch bridge
   * @param baseUrl - scheme://host[:port] of the LWSF server (must match
   *                  the daemon address used at openWallet time). Empty
   *                  when disabling.
   */
  async setNymEnabled(enabled: boolean, baseUrl: string): Promise<void> {
    await this.module.callMonero('setNymEnabled', [
      enabled ? 'true' : 'false',
      baseUrl
    ])
  }

  /**
   * Resolve a pending nym fetch request that was emitted as a
   * `nymFetchRequest` wallet event. Must be called with the same
   * `requestId` carried on the incoming event.
   *
   * @param requestId  - id forwarded via the native event
   * @param status     - HTTP status code returned from fetch
   * @param bodyBase64 - response body encoded as base64
   */
  async resolveFetch(
    requestId: string,
    status: number,
    bodyBase64: string
  ): Promise<void> {
    await this.module.callMonero('resolveFetch', [
      requestId,
      status.toString(),
      bodyBase64
    ])
  }

  /**
   * Reject a pending nym fetch request. The blocked C++ caller will
   * receive a runtime_error bubbled as an RPC failure.
   *
   * @param requestId    - id forwarded via the native event
   * @param errorMessage - human-readable error description
   */
  async rejectFetch(requestId: string, errorMessage: string): Promise<void> {
    await this.module.callMonero('rejectFetch', [requestId, errorMessage])
  }
}
