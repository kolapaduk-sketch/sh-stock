import { generateKeyPairSync } from 'node:crypto';

const subject = process.argv[2];
if (!subject || !/^(?:mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/.test(subject)) {
  console.error('VAPID 운영자 연락처를 mailto: 또는 HTTPS 주소로 지정하세요.');
  process.exitCode = 1;
} else {
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y, d } = keys.privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.of(4), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]);
  console.log(JSON.stringify({
    INDEX_PUSH_SUBJECT: subject,
    INDEX_PUSH_PUBLIC_KEY: publicKey.toString('base64url'),
    INDEX_PUSH_PRIVATE_KEY: d,
  }));
}
