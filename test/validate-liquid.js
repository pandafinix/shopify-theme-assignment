const fs = require('fs');
const path = require('path');

console.log('Validating Theme files and Liquid schema...');

const sectionPath = path.join(__dirname, '..', 'sections', 'multipurpose-listing.liquid');
const content = fs.readFileSync(sectionPath, 'utf8');

// Extract schema block
const schemaMatch = content.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
if (!schemaMatch) {
  console.error('FAIL: No schema block found in multipurpose-listing.liquid');
  process.exit(1);
}

try {
  const schemaJson = JSON.parse(schemaMatch[1]);
  console.log('✓ Schema JSON parsed successfully:', schemaJson.name);
  console.log(`  - Settings count: ${schemaJson.settings.length}`);
  console.log(`  - Presets count: ${schemaJson.presets.length}`);
} catch (e) {
  console.error('FAIL: Invalid JSON inside {% schema %}:', e.message);
  process.exit(1);
}

// Check snippets
const requiredSnippets = [
  'card-product.liquid',
  'card-collection.liquid',
  'card-article.liquid',
  'card-page.liquid',
  'icon-arrow.liquid'
];

requiredSnippets.forEach((snippet) => {
  const snippetPath = path.join(__dirname, '..', 'snippets', snippet);
  if (fs.existsSync(snippetPath)) {
    console.log(`✓ Snippet exists: snippets/${snippet}`);
  } else {
    console.error(`FAIL: Missing snippet: snippets/${snippet}`);
    process.exit(1);
  }
});

// Check assets
['multipurpose-listing.css', 'multipurpose-listing.js'].forEach((asset) => {
  const assetPath = path.join(__dirname, '..', 'assets', asset);
  if (fs.existsSync(assetPath)) {
    console.log(`✓ Asset exists: assets/${asset}`);
  } else {
    console.error(`FAIL: Missing asset: assets/${asset}`);
    process.exit(1);
  }
});

// Check template
const indexPath = path.join(__dirname, '..', 'templates', 'index.json');
try {
  const indexJson = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  console.log('✓ templates/index.json is valid JSON with sections:', Object.keys(indexJson.sections));
} catch (e) {
  console.error('FAIL: Invalid templates/index.json:', e.message);
  process.exit(1);
}

console.log('\nAll Part 1 theme validations passed successfully!');
