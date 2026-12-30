// Build-time guard for the API image (infra/docker/Dockerfile): every package the
// bundle loads must be installed beside it. Without this, a package missing from the
// generated dependency list shows up only when the container starts.
const fs = require('node:fs');
const { builtinModules } = require('node:module');

const bundle = process.argv[2];
const source = fs.readFileSync(bundle, 'utf8');
const names = [...new Set([...source.matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]))]
  .filter((name) => !name.startsWith('.') && !name.startsWith('/'))
  .filter((name) => !builtinModules.includes(name.replace(/^node:/, '')));
const missing = names.filter((name) => {
  try {
    require.resolve(name, { paths: [process.cwd()] });
    return false;
  } catch {
    return true;
  }
});
if (missing.length) {
  console.error(`${bundle} loads packages that are not installed: ${missing.join(', ')}`);
  process.exit(1);
}
console.log(`${bundle}: all ${names.length} packages it loads are installed`);
