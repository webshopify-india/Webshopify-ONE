#!/usr/bin/env node
/**
 * Sync Docs/Plan/milestones.json to GitHub.
 *
 *  - labels:      type:*, phase:*, release:*
 *  - milestones:  one repository milestone per M-id (due date = target)
 *  - issues:      one tracking issue per milestone and per gate
 *  - sub-issues:  gate issues attached to their milestone issue
 *  - project:     every issue added to the user project with Status, Priority,
 *                 Size, Start date and Target date
 *
 * Idempotent: milestones and issues are matched by the ID prefix of the title
 * ("M07 — ...", "G10 — ..."). Existing issue bodies are left alone so that
 * ticked checklists survive; pass --rewrite-bodies to regenerate them.
 *
 * Requires the GitHub CLI (gh) authenticated with repo and project scopes.
 *
 * Usage:
 *   node scripts/github/sync-milestones.mjs --dry-run
 *   node scripts/github/sync-milestones.mjs
 *   node scripts/github/sync-milestones.mjs --rewrite-bodies
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataPath = path.resolve(here, '../../Docs/Plan/milestones.json');
const data = JSON.parse(readFileSync(dataPath, 'utf8'));

const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const REWRITE_BODIES = args.has('--rewrite-bodies');

const { owner, repo, projectNumber } = data.project;
const REPO = `${owner}/${repo}`;
const DOCS_BASE = `https://github.com/${REPO}/blob/main/`;

function gh(cliArgs, input) {
  return execFileSync('gh', cliArgs, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  });
}
function ghJson(cliArgs, input) {
  return JSON.parse(gh(cliArgs, input));
}
function mutate(description, cliArgs, input) {
  if (DRY) {
    console.log(`[dry-run] ${description}`);
    return '';
  }
  console.log(description);
  return gh(cliArgs, input);
}

const phaseById = Object.fromEntries(data.phases.map((p) => [p.id, p]));
const milestoneById = Object.fromEntries(data.milestones.map((m) => [m.id, m]));
const releaseByLabel = Object.fromEntries(data.releases.map((r) => [r.label, r]));

// ---------- labels ----------
const labelDefs = [
  ['type: milestone', '0E8A16', 'Milestone tracking issue'],
  ['type: gate', 'B60205', 'Approval gate decision'],
  ['type: release', '5319E7', 'Release train'],
  ['phase: P0 discovery', 'FBCA04', 'Discovery & Design (Jan–Mar 2027)'],
  ['phase: P1 retail', '1D76DB', 'Retail R1 (Apr–Dec 2027)'],
  ['phase: P2 restaurant', 'D93F0B', 'Restaurant R2 (2028 H1)'],
  ['phase: P3 hotel', '0052CC', 'Hotel & People R3 (2028 H2)'],
  ['phase: P4 complete', '5319E7', 'Complete R4 (2029)'],
  ['release: R1', 'C2E0C6', 'Webshopify One Retail'],
  ['release: R2', 'FEF2C0', 'Webshopify One Restaurant'],
  ['release: R3', 'BFD4F2', 'Webshopify One Hotel'],
  ['release: R4', 'E99695', 'Webshopify One Complete'],
];
const phaseLabel = { P0: 'phase: P0 discovery', P1: 'phase: P1 retail', P2: 'phase: P2 restaurant', P3: 'phase: P3 hotel', P4: 'phase: P4 complete' };
const releaseLabelForPhase = { P1: 'release: R1', P2: 'release: R2', P3: 'release: R3', P4: 'release: R4' };

for (const [name, color, description] of labelDefs) {
  mutate(`label ${name}`, ['label', 'create', name, '-R', REPO, '--color', color, '--description', description, '--force']);
}

// ---------- repository milestones ----------
const existingMilestones = ghJson(['api', `repos/${REPO}/milestones?state=all&per_page=100`]);
const milestoneTitle = (m) => `${m.id} — ${m.title}`;
const milestoneNumberById = {};

for (const m of data.milestones) {
  const title = milestoneTitle(m);
  const description = [
    m.summary,
    '',
    `Phase ${m.phase} · Start ${m.start} · Target ${m.target}` + (m.release ? ` · Release ${m.release}` : ''),
    `Source: Docs/Plan/milestones.json`,
  ].join('\n');
  const dueOn = `${m.target}T12:00:00Z`;
  const found = existingMilestones.find((x) => x.title.startsWith(`${m.id} `));
  if (found) {
    milestoneNumberById[m.id] = found.number;
    const changed = found.title !== title || (found.description || '') !== description || !(found.due_on || '').startsWith(m.target);
    if (changed) {
      mutate(`update milestone ${title}`, ['api', '-X', 'PATCH', `repos/${REPO}/milestones/${found.number}`, '-f', `title=${title}`, '-f', `description=${description}`, '-f', `due_on=${dueOn}`]);
    } else {
      console.log(`milestone ok ${title}`);
    }
  } else {
    const out = mutate(`create milestone ${title}`, ['api', '-X', 'POST', `repos/${REPO}/milestones`, '-f', `title=${title}`, '-f', `description=${description}`, '-f', `due_on=${dueOn}`]);
    if (out) milestoneNumberById[m.id] = JSON.parse(out).number;
  }
}

// ---------- issues ----------
function docLinks(paths = []) {
  return paths.map((p) => `- [${p}](${DOCS_BASE}${encodeURI(p)})`).join('\n');
}
function checklist(items = []) {
  return items.map((i) => `- [ ] ${i}`).join('\n');
}
function milestoneBody(m) {
  const release = m.release ? releaseByLabel[m.release] : null;
  const releaseText = release ? `**${m.release}** ${release.name} (${release.channel})` : 'none';
  return [
    `**Phase** ${m.phase} ${phaseById[m.phase]?.name ?? ''} · **Start** ${m.start} · **Target** ${m.target} · **Release** ${releaseText} · **Confidence** ${m.confidence}`,
    '',
    m.summary,
    '',
    '### Deliverables',
    checklist(m.deliverables),
    '',
    '### Exit criteria',
    checklist(m.exit),
    '',
    '### Documents',
    docLinks(m.docs),
    '',
    `_Source of truth: [Docs/Plan/milestones.json](${DOCS_BASE}Docs/Plan/milestones.json), synced by scripts/github/sync-milestones.mjs. Tick boxes here; change wording in the JSON._`,
  ].join('\n');
}
function gateBody(g) {
  const m = milestoneById[g.milestone];
  return [
    `**Gate** ${g.id} · **Milestone** ${g.milestone} ${m ? m.title : ''} · **Target** ${g.target} · **Decision owner** ${g.owner}`,
    '',
    'A gate passes only when every criterion below has evidence linked from this issue (a document, a test log entry or a signed record). The decision is recorded in Docs/Project/Owner-Decision-Register.md.',
    '',
    '### Criteria',
    checklist(g.criteria),
    '',
    '### Decision',
    '- [ ] Passed · Date: ____ · OD entry: ____',
    '',
    `_Source of truth: [Docs/Plan/milestones.json](${DOCS_BASE}Docs/Plan/milestones.json)._`,
  ].join('\n');
}

const existingIssues = ghJson(['issue', 'list', '-R', REPO, '--state', 'all', '-L', '500', '--json', 'number,title,url,id']);
const issueByItemId = {};

function upsertIssue(id, title, body, labels, milestoneTitleForIssue) {
  const found = existingIssues.find((x) => x.title.startsWith(`${id} `));
  if (found) {
    const editArgs = ['issue', 'edit', String(found.number), '-R', REPO, '--title', title];
    for (const l of labels) editArgs.push('--add-label', l);
    if (milestoneTitleForIssue) editArgs.push('--milestone', milestoneTitleForIssue);
    if (REWRITE_BODIES) editArgs.push('--body-file', '-');
    mutate(`update issue #${found.number} ${title}`, editArgs, REWRITE_BODIES ? body : undefined);
    issueByItemId[id] = found;
    return found;
  }
  const createArgs = ['issue', 'create', '-R', REPO, '--title', title, '--body-file', '-'];
  for (const l of labels) createArgs.push('--label', l);
  if (milestoneTitleForIssue) createArgs.push('--milestone', milestoneTitleForIssue);
  const out = mutate(`create issue ${title}`, createArgs, body).trim();
  if (!out) return null;
  const url = out.split('\n').pop();
  const number = Number(url.split('/').pop());
  const created = { number, title, url };
  issueByItemId[id] = created;
  existingIssues.push(created);
  return created;
}

for (const m of data.milestones) {
  const labels = ['type: milestone', phaseLabel[m.phase]];
  if (releaseLabelForPhase[m.phase]) labels.push(releaseLabelForPhase[m.phase]);
  upsertIssue(m.id, milestoneTitle(m), milestoneBody(m), labels, milestoneTitle(m));
}
for (const g of data.gates) {
  const m = milestoneById[g.milestone];
  const labels = ['type: gate', phaseLabel[m.phase]];
  if (releaseLabelForPhase[m.phase]) labels.push(releaseLabelForPhase[m.phase]);
  upsertIssue(g.id, `${g.id} — ${g.title}`, gateBody(g), labels, milestoneTitle(m));
}

// ---------- sub-issues: gates under their milestone issue ----------
function issueDbId(number) {
  return ghJson(['api', `repos/${REPO}/issues/${number}`]).id;
}
for (const g of data.gates) {
  const parent = issueByItemId[g.milestone];
  const child = issueByItemId[g.id];
  if (!parent || !child) continue;
  try {
    const existing = DRY ? [] : ghJson(['api', `repos/${REPO}/issues/${parent.number}/sub_issues`]);
    if (existing.some((s) => s.number === child.number)) continue;
    const childId = DRY ? 0 : issueDbId(child.number);
    mutate(`attach ${g.id} as sub-issue of ${g.milestone}`, ['api', '-X', 'POST', `repos/${REPO}/issues/${parent.number}/sub_issues`, '-F', `sub_issue_id=${childId}`]);
  } catch (err) {
    console.warn(`sub-issue link skipped for ${g.id}: ${err.message}`);
  }
}

// ---------- project board ----------
const project = ghJson(['project', 'view', String(projectNumber), '--owner', owner, '--format', 'json']);
const fields = ghJson(['project', 'field-list', String(projectNumber), '--owner', owner, '--format', 'json']).fields;
const field = (name) => fields.find((f) => f.name === name);
const optionId = (fieldName, optionName) => field(fieldName)?.options?.find((o) => o.name.toLowerCase() === optionName.toLowerCase())?.id;

const statusMap = { BACKLOG: 'Backlog', READY: 'Ready', 'IN PROGRESS': 'In progress', REVIEW: 'In review', COMPLETED: 'Done' };

let items = ghJson(['project', 'item-list', String(projectNumber), '--owner', owner, '--format', 'json', '-L', '500']).items;

function findItem(issue) {
  return items.find((it) => it.content && it.content.number === issue.number && (it.content.repository || '').endsWith(repo));
}
function setSingleSelect(itemId, fieldName, value) {
  const f = field(fieldName);
  const opt = optionId(fieldName, value);
  if (!f || !opt) return;
  mutate(`  ${fieldName} = ${value}`, ['project', 'item-edit', '--project-id', project.id, '--id', itemId, '--field-id', f.id, '--single-select-option-id', opt]);
}
function setDate(itemId, fieldName, value) {
  const f = field(fieldName);
  if (!f || !value) return;
  mutate(`  ${fieldName} = ${value}`, ['project', 'item-edit', '--project-id', project.id, '--id', itemId, '--field-id', f.id, '--date', value]);
}

function syncProjectItem(entry, issue, start, target) {
  if (!issue) return;
  let item = findItem(issue);
  if (!item) {
    const out = mutate(`add to project: ${issue.title}`, ['project', 'item-add', String(projectNumber), '--owner', owner, '--url', issue.url, '--format', 'json']);
    if (!out) return;
    item = JSON.parse(out);
    items.push({ id: item.id, content: { number: issue.number, repository: REPO } });
  } else {
    console.log(`project item ok: ${issue.title}`);
  }
  setSingleSelect(item.id, 'Status', statusMap[entry.status] ?? 'Backlog');
  setSingleSelect(item.id, 'Priority', entry.priority);
  if (entry.size) setSingleSelect(item.id, 'Size', entry.size);
  setDate(item.id, 'Start date', start);
  setDate(item.id, 'Target date', target);
}

for (const m of data.milestones) syncProjectItem(m, issueByItemId[m.id], m.start, m.target);
for (const g of data.gates) syncProjectItem(g, issueByItemId[g.id], milestoneById[g.milestone]?.start, g.target);

console.log(DRY ? 'Dry run complete.' : 'Sync complete.');
