// gzip helpers using the web-standard DecompressionStream, available in modern
// browsers and in Node 18+. No dependency, no network.

export function isGzip(bytes) {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function gunzip(arrayBuffer) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([arrayBuffer]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

export async function maybeGunzip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  return isGzip(bytes) ? await gunzip(arrayBuffer) : arrayBuffer;
}
