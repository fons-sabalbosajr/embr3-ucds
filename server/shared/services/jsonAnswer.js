const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');

// ---------------------------------------------------------------------------
// A large answer that many people are sent, made ready once.
//
// shortCache already reads such an answer once for everyone. It was still
// written out as JSON, hashed and compressed afresh for each person, on the
// one thread every request shares: with 200 people signed in, the day's
// notices alone were 900 KB of gzip per dashboard. Here the JSON is written
// and compressed once, kept only in its compressed form (a tenth of the
// memory), and handed to each person as it is.
//
//   cached(key, ttl, async () => pack(value))   keep the answer ready
//   send(req, res, packed)                      send it, or a 304
//
// The browser keeps its copy and asks whether it is still right (`no-cache`
// is "check first"): unchanged, the answer is a 304 with no body.
// ---------------------------------------------------------------------------

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

/** The value as it is sent: { gz, etag, bytes }, `bytes` its size before compression. */
async function pack(value) {
  const json = Buffer.from(JSON.stringify(value));
  return { gz: await gzip(json), etag: `W/"${crypto.createHash('sha1').update(json).digest('base64')}"`, bytes: json.length };
}

async function send(req, res, packed) {
  res.set('Cache-Control', 'private, no-cache');
  res.set('ETag', packed.etag);
  res.vary('Accept-Encoding');
  res.status(200).type('application/json');
  // Set, so the compression middleware leaves it alone.
  if (req.acceptsEncodings('gzip')) {
    res.set('Content-Encoding', 'gzip');
    return res.send(packed.gz);
  }
  return res.send(await gunzip(packed.gz));
}

module.exports = { pack, send };
