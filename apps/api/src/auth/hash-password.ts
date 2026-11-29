import { hashPassword } from './password.ts';

const password = process.argv[2];
if (!password || password.length < 12) {
  process.stderr.write(
    'Uso: npm run hash-password -w @todocontrole/api -- "<senha com 12+ caracteres>"\n',
  );
  process.exit(1);
}
process.stdout.write(`${await hashPassword(password)}\n`);
