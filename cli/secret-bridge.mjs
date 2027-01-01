// Read a request only from the private pipe. The cf executable may delegate to
// another process. Call the verified release's parser directly so the body is
// never part of the operating system command line.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

try {
  const { args, body } = JSON.parse(readFileSync(0, 'utf8'));
  const { runMain } = await import(pathToFileURL(resolve('node_modules/cf/dist/index.mjs')).href);
  await runMain([...args, '--body', JSON.stringify(body)]);
} catch {
  process.exitCode = 1;
}
