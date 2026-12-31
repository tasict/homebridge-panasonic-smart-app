// Checks that a version is ready to be released: CHANGELOG.md has a dated section for it and RELEASE_NOTES.md is about it.
// Usage: node scripts/check_release.js [--tag v1.2.3] [--notes]
//   (no --tag)  the version `npm version` is about to set; it runs this as its preversion script
//   --tag       the version of a pushed tag, which must also be the one in package.json and package-lock.json
//   --notes     prints the version's changelog section, the text of the GitHub release
const fs = require('fs'), path = require('path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

const args = process.argv.slice(2);
const tag = args.includes('--tag') ? String(args[args.indexOf('--tag') + 1]) : undefined;
const version = tag === undefined ? process.env.npm_new_version : tag.replace(/^v/, '');

const problems = [];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version || '')) {
  console.error(`Not a version: ${tag || version}. Run it through \`npm version\` or pass --tag v1.2.3.`);
  process.exit(1);
}

if (tag !== undefined) {
  for (const name of ['package.json', 'package-lock.json']) {
    const found = JSON.parse(read(name)).version;
    if (found !== version) {
      problems.push(`${name} has version ${found}, not ${version}.`);
    }
  }
}

// A section runs from its "## [version] - date" heading to the next "## " heading.
const section = read('CHANGELOG.md').split(/^(?=## )/m).find(text => text.startsWith(`## [${version}]`));
if (section === undefined || !/^## \[[^\]]+\] - \d{4}-\d{2}-\d{2}\s*$/m.test(section.split('\n')[0])) {
  problems.push(`CHANGELOG.md has no "## [${version}] - YYYY-MM-DD" section.`);
} else if (section.trim().split('\n').length < 2) {
  problems.push(`The ${version} section of CHANGELOG.md is empty.`);
}
if (read('RELEASE_NOTES.md').split('\n')[0].trim() !== `# v${version}`) {
  problems.push(`RELEASE_NOTES.md doesn't start with "# v${version}".`);
}

if (problems.length > 0) {
  console.error(`Not ready to release ${version}:\n${problems.map(text => `- ${text}`).join('\n')}`);
  process.exit(1);
}
console.log(args.includes('--notes') ? section.trim() : `Ready to release ${version}.`);
