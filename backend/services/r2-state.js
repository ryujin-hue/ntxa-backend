const fs = require('fs');
const path = require('path');
const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const backup = require('./backup');
const paths = require('../utils/paths');

const enabled = () => process.env.NTXA_STATE_BACKEND === 'r2';
let client;
let timer;
let pending = Promise.resolve();

function getClient() {
  if (!enabled()) return null;
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('R2 enabled but R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET_NAME must be configured.');
  }
  if (!client) client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  const prefix = (process.env.R2_PREFIX || 'ntxa').replace(/^\/+|\/+$/g, '');
  return { client, bucket, key: prefix ? prefix + '/latest.zip' : 'latest.zip' };
}

async function bodyToBuffer(body) {
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function restore() {
  const cfg = getClient();
  if (!cfg) return false;
  try {
    const result = await cfg.client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: cfg.key }));
    if (!result.Body) throw new Error('R2 returned an empty snapshot body.');
    const maxBytes = Math.max(1, Number(process.env.NTXA_R2_MAX_SNAPSHOT_MB) || 300) * 1024 * 1024;
    if (Number(result.ContentLength) > maxBytes) throw new Error('R2 snapshot exceeds the configured size limit.');
    fs.mkdirSync(paths.storage, { recursive: true });
    const archive = await bodyToBuffer(result.Body);
    if (archive.length > maxBytes) throw new Error('R2 snapshot exceeds the configured size limit.');
    const tempFile = path.join(paths.storage, `.r2-restore-${process.pid}.zip`);
    try {
      fs.writeFileSync(tempFile, archive, { mode: 0o600 });
      backup.stageRestore(tempFile);
    } finally {
      fs.rmSync(tempFile, { force: true });
    }
    console.log('[NTXA] Persistent state restored from Cloudflare R2.');
    return true;
  } catch (error) {
    if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) {
      console.log('[NTXA] No R2 snapshot found; starting with local storage.');
      return false;
    }
    throw new Error(`Unable to restore persistent state from R2: ${error.message}`);
  }
}

function save() {
  if (!enabled()) return Promise.resolve(false);
  pending = pending.catch(() => false).then(async () => {
    const cfg = getClient();
    const archive = backup.createBackup();
    await cfg.client.send(new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: cfg.key,
      Body: archive,
      ContentType: 'application/zip',
      CacheControl: 'no-store',
    }));
    console.log('[NTXA] Persistent state snapshot uploaded to Cloudflare R2.');
    return true;
  });
  return pending;
}

function start() {
  if (!enabled() || timer) return;
  const interval = Math.max(60000, Number(process.env.NTXA_R2_SYNC_INTERVAL_MS) || 300000);
  timer = setInterval(() => save().catch((e) => console.error('[NTXA] R2 snapshot failed:', e.message)), interval);
  timer.unref?.();
}

async function shutdown() {
  if (timer) clearInterval(timer);
  timer = null;
  if (enabled()) await save();
  if (client) await client.destroy();
  client = null;
}

module.exports = { restore, start, save, shutdown };
