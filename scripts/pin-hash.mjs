// Creates the FAMILY_PIN_HASHES value. The PINs are typed here and never saved.
// Run: npm run pin
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';

const family = JSON.parse(await readFile(new URL('../family.config.json', import.meta.url), 'utf8'));
const ask = createInterface({ input: process.stdin, output: process.stdout });
const hashes = {}, used = new Set();
for (const member of family.members.filter(m => m.login)) {
  let pin = '';
  // Each person needs a different PIN: the PIN is what identifies who is logging in.
  while (!/^[0-9]{6}$/.test(pin) || used.has(pin)) {
    pin = (await ask.question(`PIN de 6 dígitos para ${member.name}: `)).trim();
    if (used.has(pin)) console.log('Esse PIN já foi usado por outra pessoa. Escolha outro.');
  }
  used.add(pin);
  const salt = randomBytes(16).toString('hex');
  hashes[member.id] = { salt, hash: pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('hex') };
}
ask.close();
console.log('\nCopie a linha abaixo para FAMILY_PIN_HASHES na Vercel (Settings > Environment Variables):\n');
console.log(JSON.stringify(hashes));
