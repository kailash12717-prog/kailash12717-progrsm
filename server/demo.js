import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEMO_USER } from './auth.js';
import { buildPurchase } from './purchases.js';
import { buildStoredZip, deterministicBytes } from './lib/zipfixture.js';

/**
 * Clearly labelled SAMPLE data for local QA and screenshots.
 *
 * Only active when DZ7_DEMO_MODE=1. It never reads or writes the real TZSim
 * Store Firestore project, and every demo product name is prefixed with
 * "DEMO" so nothing can be mistaken for a real purchase or approval.
 */
const DEMO_PACKAGES = [
  {
    id: 'demo-route-01',
    orderId: 'DZ7-DEMO-1001',
    productName: 'DEMO · Mountain Pass Route',
    category: 'Route',
    version: '1.0.0',
    bytes: 1_400_000,
    seed: 11,
    status: 'approved',
    paymentStatus: 'paid',
    accessStatus: 'granted',
    palette: ['#16265f', '#7b5cff'],
    description: 'Sample route package used to exercise the download engine.'
  },
  {
    id: 'demo-loco-02',
    orderId: 'DZ7-DEMO-1002',
    productName: 'DEMO · Electric Locomotive Pack',
    category: 'Locomotive',
    version: '2.3.1',
    bytes: 2_200_000,
    seed: 29,
    status: 'approved',
    paymentStatus: 'paid',
    accessStatus: 'granted',
    palette: ['#0b1e3d', '#22a7ff'],
    description: 'Sample locomotive pack with resumable range download.'
  },
  {
    id: 'demo-coach-03',
    orderId: 'DZ7-DEMO-1003',
    productName: 'DEMO · LHB Coach Set',
    category: 'LHB Coach',
    version: '1.4.0',
    bytes: 1_050_000,
    seed: 43,
    status: 'approved',
    paymentStatus: 'paid',
    accessStatus: 'granted',
    palette: ['#241047', '#b06bff'],
    description: 'Sample coach set for integrity verification testing.'
  },
  {
    id: 'demo-pending-04',
    orderId: 'DZ7-DEMO-1004',
    productName: 'DEMO · Pending Order Example',
    category: 'Scenario',
    version: '0.9.0',
    bytes: 640_000,
    seed: 57,
    status: 'pending',
    paymentStatus: 'pending',
    accessStatus: 'pending',
    palette: ['#2a2233', '#8a8fa3'],
    description: 'Demonstrates that an unapproved order stays locked.'
  }
];

const demoDir = path.resolve(process.env.DZ7_DATA_DIR || '.data', 'demo');
const files = new Map();
let prepared = false;

function thumbnail({ productName, category, palette }) {
  const [from, to] = palette;
  const label = String(category || 'Trainz').toUpperCase();
  const title = String(productName).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 220" width="400" height="220">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="400" height="220" fill="url(#g)"/>
<g stroke="#ffffff" stroke-opacity="0.28" stroke-width="3" fill="none">
<path d="M0 176 H400"/><path d="M0 188 H400"/><path d="M0 200 H400"/>
${Array.from({ length: 11 }, (_, i) => `<path d="M${18 + i * 38} 168 V206"/>`).join('')}
</g>
<g fill="#ffffff" fill-opacity="0.9">
<rect x="96" y="86" width="150" height="62" rx="10" fill-opacity="0.16" stroke="#ffffff" stroke-opacity="0.5"/>
<rect x="108" y="98" width="42" height="26" rx="4" fill-opacity="0.55"/>
<rect x="160" y="98" width="42" height="26" rx="4" fill-opacity="0.55"/>
<circle cx="126" cy="154" r="9"/><circle cx="196" cy="154" r="9"/>
</g>
<text x="24" y="42" fill="#ffffff" fill-opacity="0.95" font-family="Arial, Helvetica, sans-serif" font-size="17" font-weight="bold" letter-spacing="3">${label}</text>
<text x="24" y="66" fill="#ffffff" fill-opacity="0.75" font-family="Arial, Helvetica, sans-serif" font-size="13">${title}</text>
<text x="376" y="204" text-anchor="end" fill="#ffffff" fill-opacity="0.6" font-family="Arial, Helvetica, sans-serif" font-size="11" letter-spacing="2">DEMO</text>
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

function packageEntries(pkg) {
  return [
    {
      name: 'readme.txt',
      data: Buffer.from(
        `${pkg.productName}\n\nThis is a DANGER_ZONE_7 CLIENT demo package.\nIt exists only to exercise the download engine, resumable range requests\nand SHA-256 verification. It is not real Trainz content.\n`,
        'utf8'
      )
    },
    {
      name: `${pkg.id}/config.txt`,
      data: Buffer.from(`category=${pkg.category}\nversion=${pkg.version}\ndemo=true\n`, 'utf8')
    },
    { name: `${pkg.id}/assets.bin`, data: deterministicBytes(pkg.bytes, pkg.seed) }
  ];
}

/** Writes the demo ZIP files once and records their real SHA-256 digests. */
export async function ensureDemoFiles() {
  if (prepared) return files;
  fs.mkdirSync(demoDir, { recursive: true });
  for (const pkg of DEMO_PACKAGES) {
    const zip = buildStoredZip(packageEntries(pkg));
    const target = path.join(demoDir, `${pkg.id}.zip`);
    let needsWrite = true;
    try {
      const stat = fs.statSync(target);
      needsWrite = stat.size !== zip.length;
    } catch {
      needsWrite = true;
    }
    if (needsWrite) fs.writeFileSync(target, zip);
    files.set(pkg.orderId, {
      localPath: target,
      fileName: `${pkg.id}.zip`,
      sizeBytes: zip.length,
      sha256: crypto.createHash('sha256').update(zip).digest('hex'),
      version: pkg.version,
      productName: pkg.productName
    });
  }
  prepared = true;
  return files;
}

export function demoPurchases() {
  return DEMO_PACKAGES.map((pkg) => {
    const file = files.get(pkg.orderId);
    const product = {
      id: pkg.id,
      name: pkg.productName,
      category: pkg.category,
      version: pkg.version,
      image: thumbnail(pkg),
      description: pkg.description,
      fileSizeBytes: file?.sizeBytes ?? pkg.bytes,
      sha256: file?.sha256 ?? '',
      fileName: file?.fileName ?? `${pkg.id}.zip`
    };
    const order = {
      id: pkg.orderId,
      orderId: pkg.orderId,
      userId: DEMO_USER.uid,
      productId: pkg.id,
      productName: pkg.productName,
      status: pkg.status,
      paymentStatus: pkg.paymentStatus,
      accessStatus: pkg.accessStatus,
      downloadLink: `demo://${pkg.id}`,
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      approvedAt: pkg.status === 'approved' ? new Date(Date.now() - 3_600_000).toISOString() : null
    };
    return buildPurchase(order, product);
  });
}

export function demoOrder(orderId) {
  return DEMO_PACKAGES.find((pkg) => pkg.orderId === String(orderId)) || null;
}

export function demoFileInfo(orderId) {
  return files.get(String(orderId)) || null;
}
