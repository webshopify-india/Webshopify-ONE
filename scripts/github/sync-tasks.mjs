#!/usr/bin/env node
/**
 * Puts every task of Docs/Project/TASKS.md on the project board, as a draft item named "WSO-NNN · ...", with its status.
 * TASKS.md is the source; the board only shows it. Safe to run again: an item is found by its number and only what differs is changed.
 * The board has no "Blocked" column: a blocked task stands in Backlog with "[blocked]" in its name.
 *
 *   node scripts/github/sync-tasks.mjs [--dry-run]     (needs gh, signed in, with the project scope)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const dry = process.argv.includes('--dry-run');
const root = new URL('../../', import.meta.url);
const { owner, repo, projectNumber } = JSON.parse(readFileSync(new URL('Docs/Plan/milestones.json', root), 'utf8')).project;
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const COLUMN = { BACKLOG: 'Backlog', BLOCKED: 'Backlog', READY: 'Ready', REOPENED: 'Ready', 'IN PROGRESS': 'In progress', REVIEW: 'In review', COMPLETED: 'Done', CANCELLED: null };

const tasks = readFileSync(new URL('Docs/Project/TASKS.md', root), 'utf8')
  .split('\n')
  .filter((line) => /^\| WSO-\d+ \|/.test(line))
  .map((line) => {
    const [id, what, milestone, status, acceptance] = line.slice(2).split(' | ').map((cell) => cell.trim());
    if (!(status in COLUMN)) throw new Error(`${id}: unknown status "${status}"`);
    const head = what.split(/[:;(]/)[0].replace(/[*`]/g, '').trim();
    const short = head.length > 90 ? `${head.slice(0, 87).replace(/\s+\S*$/, '')}...` : head;
    return { id, column: COLUMN[status], title: `${id} · ${short}${status === 'BLOCKED' ? ' [blocked]' : ''}`, body: `${what}\n\nMilestone: ${milestone}\nStatus: ${status}\nDone when: ${acceptance}\n\nThe record: https://github.com/${owner}/${String(repo).split('/').pop()}/blob/main/Docs/Project/TASKS.md` };
  })
  .filter((task) => task.column);

const project = JSON.parse(gh('project', 'view', String(projectNumber), '--owner', owner, '--format', 'json'));
const status = JSON.parse(gh('project', 'field-list', String(projectNumber), '--owner', owner, '--format', 'json')).fields.find((f) => f.name === 'Status');
const option = (name) => status.options.find((o) => o.name === name)?.id ?? (() => { throw new Error(`the board has no column "${name}"`); })();
const items = JSON.parse(gh('project', 'item-list', String(projectNumber), '--owner', owner, '--format', 'json', '-L', '500')).items;

// The text of a draft is changed by the draft's own id, which the list above does not give.
const drafts = new Map(
  gh('api', 'graphql', '--paginate', '-F', `project=${project.id}`, '-f', 'query=query($project:ID!,$endCursor:String){node(id:$project){... on ProjectV2{items(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id content{... on DraftIssue{id}}}}}}}', '--jq', '.data.node.items.nodes[] | select(.content.id != null) | "\\(.id) \\(.content.id)"')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' ')),
);

let added = 0;
let moved = 0;
for (const task of tasks) {
  let item = items.find((i) => i.title.startsWith(`${task.id} `));
  if (!item) {
    added++;
    if (dry) { console.log(`add   ${task.column.padEnd(11)} ${task.title}`); continue; }
    item = { ...JSON.parse(gh('project', 'item-create', String(projectNumber), '--owner', owner, '--title', task.title, '--body', task.body, '--format', 'json')), status: undefined };
  } else if (drafts.has(item.id) && (item.title !== task.title || item.content.body !== task.body) && !dry) {
    gh('project', 'item-edit', '--id', drafts.get(item.id), '--title', task.title, '--body', task.body);
  }
  if (item.status !== task.column) {
    moved++;
    if (dry) console.log(`move  ${task.column.padEnd(11)} ${task.title}`);
    else gh('project', 'item-edit', '--project-id', project.id, '--id', item.id, '--field-id', status.id, '--single-select-option-id', option(task.column));
  }
}
console.log(`${tasks.length} tasks; ${added} added, ${moved} given a column${dry ? ' (dry run, nothing changed)' : ''}`);
