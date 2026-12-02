const fs = require('fs');
const path = require('path');

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function main() {
  const repoRoot = __dirname;
  const staging = path.join(process.env.TEMP, 'oms-asar-staging');
  if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });

  const devSrc = path.join(repoRoot, 'src', 'desktop');
  const files = ['main.cjs', 'preload.cjs', 'database.cjs', 'installation.cjs', 'backups.cjs', 'server.cjs', 'cloudSync.cjs', 'loginLogger.cjs', 'package.json'];
  for (const f of files) {
    fs.copyFileSync(path.join(devSrc, f), path.join(staging, f));
  }

  const firebaseConfigSrc = path.join(repoRoot, 'firebase-applet-config.json');
  if (fs.existsSync(firebaseConfigSrc)) {
    fs.copyFileSync(firebaseConfigSrc, path.join(staging, 'firebase-applet-config.json'));
  }

  copyDirSync(path.join(devSrc, 'renderer'), path.join(staging, 'renderer'));

  const targets = [
    'C:/Users/7aleem/AppData/Local/Programs/Modern House OMS/resources/app.asar',
    path.join(devSrc, 'release', 'win-unpacked', 'resources', 'app.asar'),
    path.join(devSrc, 'app.asar')
  ];

  const mainTarget = targets[0];
  fs.mkdirSync(path.dirname(mainTarget), { recursive: true });

  const asar = require('@electron/asar');
  await asar.createPackage(staging, mainTarget);

  for (const t of targets.slice(1)) {
    try {
      fs.mkdirSync(path.dirname(t), { recursive: true });
      fs.copyFileSync(mainTarget, t);
      console.log('Copied app.asar to:', t);
    } catch (err) {
      console.error('Failed to copy to', t, err);
    }
  }

  console.log('SUCCESS! Updated all app.asar targets, size:', fs.statSync(mainTarget).size);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
