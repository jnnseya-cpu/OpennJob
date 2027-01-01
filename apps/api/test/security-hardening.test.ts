import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { readCapped, timedFetch, MAX_SOURCE_RESPONSE_BYTES } from '../src/deps';
import { docxUncompressedTooBig, DOCX_MAX_UNCOMPRESSED_BYTES } from '../src/cv';
import { isPrivateHost, applyUrlSchema, fromLinkSchema, questionQuerySchema, matchFilterSchema } from '../src/schemas';

// A throwaway local HTTP server for the SSRF / size-cap tests. Nothing here talks to the network.
function startServer(handler: Parameters<typeof createServer>[1]): Promise<{ url: string; server: Server }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') throw new Error('no address');
      resolve({ url: `http://127.0.0.1:${addr.port}`, server });
    });
  });
}

describe('readCapped / timedFetch: a hostile job source cannot exhaust memory or forge a request', () => {
  let open: Server[] = [];
  afterEach(async () => {
    await Promise.all(open.map((s) => new Promise((r) => s.close(() => r(undefined)))));
    open = [];
  });

  it('reads a normal body in full', async () => {
    const { url, server } = await startServer((_req, res) => res.end('hello world'));
    open.push(server);
    const res = await fetch(url);
    const body = await readCapped(res, 1024);
    expect(new TextDecoder().decode(body)).toBe('hello world');
  });

  it('rejects a chunked body that streams past the cap with no declared length (streamed count wins)', async () => {
    const { url, server } = await startServer((_req, res) => {
      // No Content-Length: chunked transfer, so the cap must come from counting bytes as they arrive.
      for (let i = 0; i < 5; i += 1) res.write(Buffer.alloc(1000, 0x61));
      res.end();
    });
    open.push(server);
    const res = await fetch(url);
    await expect(readCapped(res, 1000)).rejects.toThrow(/larger than 1000 bytes/);
  });

  it('rejects up front when a truthful Content-Length already exceeds the cap', async () => {
    const { url, server } = await startServer((_req, res) => res.end(Buffer.alloc(5000, 0x61)));
    open.push(server);
    const res = await fetch(url);
    await expect(readCapped(res, 1000)).rejects.toThrow(/larger than 1000 bytes/);
  });

  it('timedFetch refuses to follow a redirect (SSRF guard: the host stays the one asked for)', async () => {
    const { url, server } = await startServer((_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'http://169.254.169.254/latest/meta-data/'); // cloud metadata
      res.end();
    });
    open.push(server);
    // redirect: 'error' makes fetch throw rather than chase the Location header.
    await expect(timedFetch(url)).rejects.toThrow();
  });

  it('timedFetch returns the decoded body for an ordinary response', async () => {
    const { url, server } = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jobs: [] }));
    });
    open.push(server);
    const r = await timedFetch(url);
    expect(r.ok).toBe(true);
    expect(await r.json()).toEqual({ jobs: [] });
  });

  it('the production cap is a sane size', () => {
    expect(MAX_SOURCE_RESPONSE_BYTES).toBe(8 * 1024 * 1024);
  });
});

describe('docxUncompressedTooBig: a decompression bomb is refused by reading header integers only', () => {
  // Builds a minimal ZIP end-of-central-directory + one central-directory entry declaring a given
  // uncompressed size. No actual compression; the function never inflates anything.
  function zipWithEntry(uncompressedSize: number): Buffer {
    const name = Buffer.from('word/document.xml');
    const cen = Buffer.alloc(46 + name.length);
    cen.writeUInt32LE(0x0201_4b50, 0); // central-dir signature
    cen.writeUInt32LE(uncompressedSize >>> 0, 24); // uncompressed size (offset 24)
    cen.writeUInt16LE(name.length, 28); // file name length
    name.copy(cen, 46);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x0605_4b50, 0); // EOCD signature
    eocd.writeUInt16LE(1, 10); // total entries
    eocd.writeUInt32LE(cen.length, 12); // central-dir size
    eocd.writeUInt32LE(0, 16); // central-dir offset (cen starts at 0 in this buffer)
    return Buffer.concat([cen, eocd]);
  }

  it('passes a plausible CV-sized docx', () => {
    expect(docxUncompressedTooBig(zipWithEntry(200_000), DOCX_MAX_UNCOMPRESSED_BYTES)).toBe(false);
  });

  it('refuses an entry whose declared uncompressed size blows the limit', () => {
    expect(docxUncompressedTooBig(zipWithEntry(60 * 1024 * 1024), DOCX_MAX_UNCOMPRESSED_BYTES)).toBe(true);
  });

  it('fails closed on a truncated / malformed directory', () => {
    const b = zipWithEntry(1000);
    // Corrupt the central-directory signature so the entry cannot be read plainly.
    b.writeUInt32LE(0xdead_beef, 0);
    expect(docxUncompressedTooBig(b, DOCX_MAX_UNCOMPRESSED_BYTES)).toBe(true);
  });

  it('fails closed on a ZIP64 marker (sizes it cannot read plainly)', () => {
    const b = zipWithEntry(1000);
    // A ZIP64 file flags the EOCD total-entries field (offset +10) as 0xffff. The EOCD here sits
    // right after the single central-directory entry: 46 header bytes + the file-name length.
    const eocdStart = 46 + Buffer.from('word/document.xml').length;
    b.writeUInt16LE(0xffff, eocdStart + 10);
    expect(docxUncompressedTooBig(b, DOCX_MAX_UNCOMPRESSED_BYTES)).toBe(true);
  });

  it('treats a too-small buffer as not-a-zip (mammoth will reject it as unreadable)', () => {
    expect(docxUncompressedTooBig(Buffer.from('nope'), DOCX_MAX_UNCOMPRESSED_BYTES)).toBe(false);
  });
});

describe('isPrivateHost: internal and link-local addresses are recognised', () => {
  for (const h of [
    'localhost',
    'db.localhost',
    '127.0.0.1',
    '0.0.0.0',
    '10.0.0.5',
    '172.16.9.9',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.100.0.1', // carrier-grade NAT
    '::1',
    '[::1]',
    'fd00:1234::1',
    'fe80::1',
    '::ffff:127.0.0.1',
  ]) {
    it(`flags ${h}`, () => expect(isPrivateHost(h)).toBe(true));
  }

  for (const h of ['example.org', 'api.example.org', '8.8.8.8', '172.32.0.1', '192.167.1.1', '100.63.0.1']) {
    it(`allows public ${h}`, () => expect(isPrivateHost(h)).toBe(false));
  }
});

describe('applyUrlSchema / fromLinkSchema: only public https URLs are accepted', () => {
  it('accepts a public https employer page', () => {
    expect(applyUrlSchema.safeParse({ url: 'https://careers.example.org/apply/123' }).success).toBe(true);
  });

  it('rejects http (not https)', () => {
    expect(applyUrlSchema.safeParse({ url: 'http://careers.example.org/apply' }).success).toBe(false);
  });

  it('rejects https pointed at the cloud metadata address', () => {
    expect(applyUrlSchema.safeParse({ url: 'https://169.254.169.254/latest/' }).success).toBe(false);
  });

  it('rejects https pointed at localhost and private ranges', () => {
    expect(applyUrlSchema.safeParse({ url: 'https://localhost/apply' }).success).toBe(false);
    expect(applyUrlSchema.safeParse({ url: 'https://10.0.0.1/apply' }).success).toBe(false);
  });

  it('fromLinkSchema applies the same URL guard', () => {
    const base = { title: 'Senior Project Manager', employer: 'Example Rail (fictional)', description: 'x'.repeat(60) };
    expect(fromLinkSchema.safeParse({ ...base, url: 'https://jobs.example.org/42' }).success).toBe(true);
    expect(fromLinkSchema.safeParse({ ...base, url: 'https://192.168.0.5/42' }).success).toBe(false);
  });
});

describe('query schemas are strict: an unknown key is a 400, not silently ignored', () => {
  it('questionQuerySchema rejects an unknown key', () => {
    expect(questionQuerySchema.safeParse({ role: 'nurse', bogus: '1' }).success).toBe(false);
    expect(questionQuerySchema.safeParse({ role: 'nurse' }).success).toBe(true);
  });

  it('matchFilterSchema rejects an unknown key', () => {
    expect(matchFilterSchema.safeParse({ pack: 'con', bogus: '1' }).success).toBe(false);
    expect(matchFilterSchema.safeParse({ pack: 'con' }).success).toBe(true);
  });
});
