// The server keeps its own copy of the sample-campaign modules so that the
// Docker image, which copies only mail-server/, can start without the client
// tree. This test keeps the two copies from drifting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const pairs = ['campaign-demo.js', 'campaign-email-content.js'];

for (const file of pairs) {
  test(`the vendored ${file} is the client's file`, () => {
    const client = readFileSync(`${here}../../client/shared/${file}`, 'utf8');
    const server = readFileSync(`${here}../src/lib/${file}`, 'utf8');
    assert.equal(server, client, `${file} drifted: copy client/shared/${file} to mail-server/src/lib/`);
  });
}
