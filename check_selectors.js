const fs = require('fs');
const js = fs.readFileSync('src/app.js', 'utf8');
const html = fs.readFileSync('src/index.html', 'utf8');

// Check all querySelectorAll in app.js
const qsaRegex = /querySelectorAll\(['"]([^'"]+)['"]\)/g;
let match;
while ((match = qsaRegex.exec(js)) !== null) {
  const sel = match[1];
  const count = (html.match(new RegExp(sel.replace('.', 'class="[^"]*'), 'g')) || []).length;
  console.log(`Selector '${sel}' found ~${count} matches`);
}
