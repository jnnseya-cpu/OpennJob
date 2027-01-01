/**
 * Outbound provider ports (§9 connectors). Every port ships NOT-CONNECTED by default: the
 * sandbox has a real first-party job page but no partnership with any external board, so an
 * external channel reports UNKNOWN and is reconciled manually — never a fabricated "posted"
 * status (R-T04). A port is only marked connected once a real partnership/API is verified.
 */

export const FIRST_PARTY_CHANNEL = 'first_party';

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
