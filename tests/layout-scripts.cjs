const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const scripts = manifest.content_scripts.flatMap(entry => entry.js || [])
  .filter(name => /^layout(?:-[\w-]+)?\.js$/.test(name));
module.exports = scripts.map(name => fs.readFileSync(path.join(root, name), 'utf8')).join('\n');
