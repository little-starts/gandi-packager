import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const generated = /(?:^|\/)(?:\.git|\.cache|\.local|node_modules|dist|artifacts|standalone|coverage)(?:\/|$)|^(?:public\/(?:runtimes|native)|packages\/core\/(?:generated|android-template|webview2))(?:\/|$)/i;
const archive = /\.(?:exe|dll|apk|appx|dmg|msi|asar|tar|tgz|zip|7z|map|p12|pfx|pem|key|keystore|jks|log)$/i;
const local = /(?:^|\/)(?:\.env(?:\.[^/]+)?|\.npmrc|[^/]+\.local\.(?:json|ya?ml|[cm]?[jt]s))$/i;
// Operators may supply organization-specific rules without publishing the rule list.
const extra = JSON.parse(process.env.BOUNDARY_EXTRA_RULES || '[]');
if (!Array.isArray(extra) || extra.some(rule => !Array.isArray(rule) || rule.length < 2 || typeof rule[0] !== 'string' || typeof rule[1] !== 'string')) {
  throw new Error('Invalid BOUNDARY_EXTRA_RULES; expected an array of [label, pattern, flags?].');
}
const rules = [
  ['private key block', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ['credential-like token', /\b(?:github_pat_[a-z0-9_]{20,}|gh[pousr]_[a-z0-9]{25,}|(?:AKIA|ASIA)[0-9A-Z]{16})\b/i],
  ['credential in URL', /https?:\/\/[^\s/"'<>:@]+:[^\s/"'<>@]+@[a-z0-9.-]+/i],
  ...extra.map(([label, source, flags = '']) => [label, new RegExp(source, flags.replace(/[gy]/g, ''))]),
];

function scan(name, bytes, packaged) {
  const hits = [];
  if ((!packaged && generated.test(name)) || archive.test(name) || (local.test(name) && !/\.env\.example$/.test(name))) hits.push('local, generated, or sensitive file path');
  // Filenames may match private rules even when the file is binary. Also inspect
  // text, including Markdown, without echoing the text that triggered a rule.
  for (const [label, pattern] of rules) if (pattern.test(name)) hits.push(label);
  const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.includes(0) ? '' : bytes.toString('utf8');
  for (const [label, pattern] of rules) {
    const match = pattern.exec(text);
    if (match) hits.push(`${label} (line ${text.slice(0, match.index).split('\n').length})`);
  }
  return hits.map(hit => `${name}: ${hit}`);
}

export function auditPackageTree(directory) {
  const findings = [];
  function visit(base, prefix = '') {
    for (const entry of readdirSync(base, {withFileTypes: true})) {
      const filename = path.join(base, entry.name), relative = prefix + entry.name;
      if (entry.isDirectory()) visit(filename, relative + '/');
      else if (entry.isFile()) findings.push(...scan(relative, readFileSync(filename), true));
      else findings.push(`${relative}: unexpected link or special file`);
    }
  }
  visit(directory);
  if (findings.length) throw new Error(`Packaged boundary check failed:\n${findings.join('\n')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (args, input) => execFileSync('git', args, {cwd: root, input, maxBuffer: 32 * 1024 * 1024});
  const findings = [];
  let count = 0;
  if (process.argv.slice(2).some(arg => arg !== '--staged')) throw new Error('Usage: check-public-boundary.mjs [--staged]');
  if (process.argv.includes('--staged')) {
    const entries = [];
    for (const row of git(['ls-files', '--stage', '-z']).toString('utf8').split('\0').filter(Boolean)) {
      const tab = row.indexOf('\t'), name = row.slice(tab + 1);
      const [mode, oid, stage] = row.slice(0, tab).split(' ');
      if (stage !== '0' || !['100644', '100755'].includes(mode)) {findings.push(`${name}: unresolved, linked, or non-regular index entry`);continue;}
      entries.push({name, oid});
    }
    // Keep memory bounded while avoiding one Git process per file on Windows.
    for (let start = 0; start < entries.length; start += 64) {
      const batch = entries.slice(start, start + 64);
      const output = git(['cat-file', '--batch'], batch.map(entry => entry.oid).join('\n') + '\n');
      let offset = 0;
      for (const {name, oid} of batch) {
        const newline = output.indexOf(10, offset);
        const [id, type, length] = output.toString('ascii', offset, newline < 0 ? offset : newline).split(' ');
        const size = Number(length), end = newline + 1 + size;
        if (newline < 0 || id !== oid || type !== 'blob' || !/^\d+$/.test(length) ||
            !Number.isSafeInteger(size) || output[end] !== 10) throw new Error(`Cannot read index blob: ${name}`);
        findings.push(...scan(name, output.subarray(newline + 1, end), false));count++;
        offset = end + 1;
      }
      if (offset !== output.length) throw new Error('Unexpected trailing index blob data.');
    }
  } else {
    const names = new Set(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0').filter(Boolean));
    for (const name of names) {
      const filename = path.join(root, name), stat = lstatSync(filename, {throwIfNoEntry: false});
      if (!stat) continue; // Worktree deletions are excluded from a clean export.
      if (!stat.isFile()) {findings.push(`${name}: linked or non-regular worktree entry`);continue;}
      findings.push(...scan(name, readFileSync(filename), false));count++;
    }
  }
  if (!count) throw new Error('No source candidates to audit.');
  if (findings.length) {console.error(findings.join('\n'));process.exitCode = 1;}
  else console.log(`Public boundary passed for ${count} ${process.argv.includes('--staged') ? 'index' : 'worktree'} files.`);
}
