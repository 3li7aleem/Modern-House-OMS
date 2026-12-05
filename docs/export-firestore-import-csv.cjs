const fs = require('node:fs/promises');

const firebase = require('../firebase-applet-config.json');
const publicCollections = new Set(['products', 'store_config', 'store_pages', 'promotions', 'coupons', 'bundles']);
const csvCell = value => `"${String(value).replaceAll('"', '""')}"`;

async function exportCollection(collection, file) {
  if (!publicCollections.has(collection) || !file) {
    throw Error('Provide a supported public collection and an output CSV path. Staff data requires an authenticated export.');
  }
  const project = firebase.projectId;
  if (project !== 'modern-house-oms-bh') throw Error('Unexpected source Firestore project');
  const database = firebase.firestoreDatabaseId || '(default)';
  const parent = `projects/${project}/databases/${database}/documents`;
  const url = new URL(`https://firestore.googleapis.com/v1/${parent}/${collection}`);
  url.searchParams.set('pageSize', '100');
  const records = new Map();
  while (true) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`Firestore returned HTTP ${response.status}. No CSV was written.`);
    const page = await response.json();
    for (const record of page.documents || []) {
      const prefix = `${parent}/${collection}/`;
      const id = record.name?.startsWith(prefix) ? record.name.slice(prefix.length) : '';
      if (!id || id.includes('/') || !record.updateTime || records.has(id)) throw Error('Unexpected or duplicate source document');
      records.set(id, [collection, id, JSON.stringify(record.fields || {}), record.updateTime]);
    }
    if (!page.nextPageToken) break;
    url.searchParams.set('pageToken', page.nextPageToken);
  }
  const rows = ['collection,document_id,fields,source_updated_at'];
  for (const row of records.values()) rows.push(row.map(csvCell).join(','));
  await fs.writeFile(file, rows.join('\n') + '\n', { flag: 'wx' });
  console.log(`${collection}: ${records.size} documents exported.`);
}

exportCollection(process.argv[2], process.argv[3]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
