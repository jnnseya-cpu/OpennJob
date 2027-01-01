/**
 * Outbound provider ports (§9 connectors). Every port ships NOT-CONNECTED by default: the
 * sandbox has a real first-party job page but no partnership with any external board, so an
 * external channel reports UNKNOWN and is reconciled manually — never a fabricated "posted"
 * status (R-T04). A port is only marked connected once a real partnership/API is verified.
 */

export const FIRST_PARTY_CHANNEL = 'first_party';

/**
 * The shared communications provider (R34). NOT-CONNECTED by default: a command is accepted into
 * the sandbox outbox with a receipt, but there is no live email/SMS/WhatsApp provider, so nothing
 * is ever recorded as delivered that was not actually sent. No recipient details or PII pass
 * through — the command carries references only.
 */
export interface CommsSendResult {
  accepted: boolean;
  providerRef: string | null;
  note: string;
}

export interface CommsPort {
  readonly connected: boolean;
  send(input: { commandId: string; newProviderRef: () => string }): Promise<CommsSendResult>;
}

export const notConnectedComms: CommsPort = {
  connected: false,
  send: () => Promise.resolve({ accepted: true, providerRef: null, note: 'Queued in the sandbox outbox; no live delivery provider is connected.' }),
};

/** Coarse public-area geocoding (§19 JF03). A provider seam, NOT-CONNECTED in the sandbox. */
export interface GeoPoint {
  lat: number;
  lon: number;
}
export interface GeocodePort {
  readonly connected: boolean;
  /** Resolve a coarse public-area token (e.g. "GB-leeds") to an approximate centroid, or null. */
  resolve(token: string): Promise<GeoPoint | null>;
}
export const notConnectedGeocode: GeocodePort = {
  connected: false,
  resolve: () => Promise.resolve(null),
};

export type ChannelStatus = 'live' | 'unknown' | 'closed';

export interface PublishChannelResult {
  channel: string;
  status: ChannelStatus;
  receiptRef: string | null;
  note: string;
}

export interface JobBoardPort {
  /** Whether any external board is connected. The first-party portal is always available. */
  readonly externalConnected: boolean;
  publish(input: { jobId: string; channel: string; newReceiptRef: () => string }): Promise<PublishChannelResult>;
  close(input: { jobId: string; channel: string }): Promise<PublishChannelResult>;
}

/**
 * The employer handoff port (§15.5). The DEFAULT is a native secure manual handoff: JNN records a
 * handoff package and waits for a real employer readiness receipt entered by an operator. The
 * optional VERYX bridge adapter is OFF (see @jnn/core BRIDGE_ENABLED) and is never used until a
 * real, authorised employer integration is in place. No payroll, RTW, bank or tax data ever travels
 * through this port — only permitted placement statuses.
 */
export type HandoffChannel = 'manual' | 'veryx_bridge';

export interface HandoffResult {
  channel: HandoffChannel;
  status: 'awaiting_employer_receipt' | 'not_connected';
  receiptRef: string | null;
  note: string;
}

export interface EmployerHandoffPort {
  readonly bridgeConnected: boolean;
  handoff(input: { intentId: string; channel: HandoffChannel; newReceiptRef: () => string }): Promise<HandoffResult>;
}

export const manualEmployerHandoff: EmployerHandoffPort = {
  bridgeConnected: false,
  handoff: ({ channel, newReceiptRef }) => {
    if (channel === 'manual') {
      return Promise.resolve({ channel, status: 'awaiting_employer_receipt', receiptRef: newReceiptRef(), note: 'Handoff package recorded; awaiting a manual employer readiness receipt.' });
    }
    return Promise.resolve({ channel, status: 'not_connected', receiptRef: null, note: 'The VERYX bridge is not connected; use the manual handoff.' });
  },
};

/**
 * The default board: JNN's own first-party careers page works; every other channel is
 * NOT-CONNECTED. Publishing to an external channel yields UNKNOWN with no receipt, so nothing
 * is ever recorded as live that was not actually posted (R-T04). No account-UI automation,
 * no scraping — an external channel needs a real partnership before it is connected.
 */
export const firstPartyOnlyJobBoard: JobBoardPort = {
  externalConnected: false,
  publish: ({ channel, newReceiptRef }) => {
    if (channel === FIRST_PARTY_CHANNEL) {
      return Promise.resolve({ channel, status: 'live', receiptRef: newReceiptRef(), note: 'Published to the JNN first-party careers page.' });
    }
    return Promise.resolve({ channel, status: 'unknown', receiptRef: null, note: 'Channel not connected; reconcile manually before any retry.' });
  },
  close: ({ channel }) => {
    if (channel === FIRST_PARTY_CHANNEL) return Promise.resolve({ channel, status: 'closed', receiptRef: null, note: 'Closed on the first-party page.' });
    return Promise.resolve({ channel, status: 'unknown', receiptRef: null, note: 'Channel not connected; confirm closure manually.' });
  },
};
