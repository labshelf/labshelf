#!/usr/bin/env node
// PostToolUse hook on Agent (synchronous results) and SubagentStop hook (every subagent, background ones included, whose
// report never passes through PostToolUse). PostToolUse is the fallback for P2 (research/hook-probes.md), where a SubagentStop
// block did not make the subagent continue; a valid block is acted on once per agent, whichever event sees it first.
// Checks the final report of an explorer, implementer, tester, diagnoser or arbiter for a valid handoff block and, if it is bad, tells the main thread to resend the gaps.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseBlocks, validate } from '../../scripts/agents/schemas.mjs';
import { emit } from '../../scripts/agents/telemetry.mjs';

const KIND_BY_AGENT = { explorer: 'brief', implementer: 'report', tester: 'report', diagnoser: 'diagnosis', arbiter: 'verdict' };
const MAX_NOTICES = 2;
const TAIL_BYTES = 512 * 1024;
const ASYNC_LAUNCH_NOTICE = 'Async agent launched successfully';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeId = (text) => String(text).replace(/[^\w.-]/g, '_');
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
};

// The text of a tool_response or content value: a string, a {text}, or an array of those.
function textOf(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textOf).join('\n');
  if (isObject(value) && typeof value.text === 'string') return value.text;
  return '';
}

// True for the result of an Agent tool launched in the background: a launch notice, not the final report, which arrives later through another channel.
function isAsyncLaunch(response) {
  if (isObject(response) && (response.isAsync === true || response.status === 'async_launched')) return true;
  return textOf(isObject(response) ? response.content : response).startsWith(ASYNC_LAUNCH_NOTICE);
}

// Candidate report texts of an Agent result, best first: the handback report, then the content, then the bare response.
function responseTexts(response) {
  if (!isObject(response)) return [textOf(response)];
  return [textOf(response.handbackReport), textOf(response.content), textOf(response.result)].filter(Boolean);
}

// The subagent transcript file: `agent_transcript_path` when the input has it (SubagentStop), else the file next to the main transcript.
function transcriptFile(input, agentId) {
  if (typeof input.agent_transcript_path === 'string' && input.agent_transcript_path) return input.agent_transcript_path;
  if (!agentId || !input.transcript_path || !input.session_id) return undefined;
  return join(dirname(input.transcript_path), input.session_id, 'subagents', `agent-${agentId}.jsonl`);
}

const parseLine = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

// Returns `{prompt, last}` of the subagent transcript: the first user message, and the last assistant message (its text parts and the message of a handback tool call); '' for what cannot be read.
function readTranscript(input, agentId) {
  const file = transcriptFile(input, agentId);
  let text;
  try {
    text = file ? readFileSync(file, 'utf8') : '';
  } catch {
    // A transcript that cannot be read leaves the hook input as the only source.
    text = '';
  }
  const lines = text.split('\n');
  let prompt = '';
  for (const line of lines) {
    const entry = line.trim() ? parseLine(line) : undefined;
    const message = entry?.message ?? entry;
    if (entry && (entry.type === 'user' || message?.role === 'user')) {
      prompt = textOf(message.content);
      break;
    }
  }
  let last = '';
  for (const line of text.slice(-TAIL_BYTES).split('\n').reverse()) {
    if (!line.includes('"assistant"')) continue;
    const content = parseLine(line)?.message?.content;
    if (!Array.isArray(content)) continue;
    const parts = content.map((part) => (part.type === 'text' ? part.text : part.type === 'tool_use' ? textOf(part.input?.message) : ''));
    last = parts.join('\n').trim();
    if (last) break;
  }
  return { prompt, last };
}

// Returns `{raw, value}` of the first text that carries a block of `kind`; `value` is undefined when no text does.
function findBlock(kind, texts) {
  for (const text of texts) {
    const found = parseBlocks(text)[kind];
    if (found !== undefined) return { value: found, raw: rawBlock(kind, text) };
  }
  return { value: undefined, raw: undefined };
}

const rawBlock = (kind, text) => text.match(new RegExp(`^\`\`\`yaml[ \\t]+${kind}/v1[ \\t]*\\r?\\n([\\s\\S]*?)^\`\`\``, 'm'))?.[1];

function runsDir(cwd) {
  if (process.env.LABSHELF_RUNS_DIR) return process.env.LABSHELF_RUNS_DIR;
  const run = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' });
  const out = run.status === 0 ? run.stdout.trim() : '';
  return join(out ? resolve(cwd, out) : join(cwd, '.git'), 'labshelf-runs');
}

// The package an agent prompt is about: `{spec, id, plan}` from its spec/v1 block, else `{id, plan}` from a
// `plan.mjs prompt <session> <id> --plan <slug>` command or "plan <slug>, session <n>, spec <id>" wording in it.
// `plan` falls back to LABSHELF_PLAN; fields the prompt does not give are undefined.
function resolveTarget(prompt) {
  const text = String(prompt ?? '');
  const block = parseBlocks(text).spec;
  if (isObject(block)) return { spec: block, id: block.id === undefined ? undefined : String(block.id), plan: block.plan || process.env.LABSHELF_PLAN || undefined };
  let id;
  let plan;
  const command = text.match(/plan\.mjs\s+prompt\s+([^`\n]*)/)?.[1];
  if (command) {
    const tokens = command.trim().split(/\s+/);
    const positional = [];
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.startsWith('--plan=')) plan = token.slice('--plan='.length);
      else if (token === '--plan') plan = tokens[(index += 1)];
      else if (token.startsWith('--')) continue;
      else positional.push(token);
    }
    id = positional[1];
  }
  if (!id) {
    const wording = text.match(/\bplan\s+([\w.-]+),\s*session\s+[\w.-]+,\s*spec\s+([\w.-]*\w)/i);
    if (wording) [, plan, id] = wording;
  }
  return { spec: undefined, id, plan: plan || process.env.LABSHELF_PLAN || undefined };
}

// Returns the implementer errors that depend on the spec in the prompt: the last test run must be green.
function testRunErrors(target, cwd) {
  const command = target.spec?.tests?.command;
  if (typeof command !== 'string' || !target.id || !target.plan) return [];
  const runs = readJson(join(runsDir(cwd), safeId(target.plan), `${safeId(target.id)}.json`));
  const last = Array.isArray(runs) ? runs[runs.length - 1] : undefined;
  return last?.exit === 0 ? [] : [`tests: last test run is not green (run \`${command}\` until it passes, or return status blocked_tests)`];
}

function saveReport(report, raw, target, cwd) {
  const id = target.id ?? report.spec;
  const file = join(runsDir(cwd), safeId(target.plan || '_'), `${safeId(id)}.report.yaml`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, raw);
}

function emitValid(kind, value, agentType) {
  const base = { agent_type: agentType, spec: value.spec ?? null };
  if (kind === 'verdict') emit('arbiter_verdict', { ...base, verdict: value.verdict });
  if (kind !== 'report') return;
  const count = (result) => value.acceptance.filter((item) => item.result === result).length;
  emit('package_report', { ...base, status: value.status, acceptance_pass: count('pass'), acceptance_fail: count('fail') });
  if (value.status === 'missing') emit('missing', { ...base, needs: value.missing.length });
}

// Per-agent state: `notices` (PostToolUse notices), `blocks` (SubagentStop blocks), `handled` (hash of the last
// valid block acted on, so the SubagentStop and PostToolUse of one synchronous agent save and emit once) and `invalid`.
const readState = (stateFile) => readJson(stateFile) ?? {};
function writeState(stateFile, state) {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state));
}

// Counts the notices of one kind (`field`) sent for one agent and returns the new count, or undefined at the cap.
function bumpNotices(stateFile, field) {
  const state = readState(stateFile);
  const count = state[field] ?? 0;
  if (count >= MAX_NOTICES) return undefined;
  writeState(stateFile, { ...state, [field]: count + 1 });
  return count + 1;
}

const instruction = (kind, agentLabel, errors) =>
  `The ${kind}/v1 handoff of ${agentLabel} is not acceptable:\n${errors.map((error) => `- ${error}`).join('\n')}\n` +
  `Resend these errors to the agent with SendMessage (agent id above) and ask for a corrected \`\`\`yaml ${kind}/v1 block; do not accept or act on its report until the block is valid.`;

const blockReason = (kind, errors) =>
  `Your \`\`\`yaml ${kind}/v1 handoff block is not acceptable:\n${errors.map((error) => `- ${error}`).join('\n')}\n` +
  `Fix these and hand back your full report again with one corrected \`\`\`yaml ${kind}/v1 block.`;

// The agent to check, from a PostToolUse on Agent (a synchronous result) or a SubagentStop (any subagent, background ones included); undefined when there is none.
function agentCall(input) {
  if (input.hook_event_name === 'SubagentStop') {
    const agentType = input.agent_type;
    if (!KIND_BY_AGENT[agentType]) return undefined;
    const agentId = input.agent_id ? String(input.agent_id) : undefined;
    const transcript = readTranscript(input, agentId);
    return { event: 'SubagentStop', agentType, agentId, prompt: transcript.prompt, texts: () => [textOf(input.last_assistant_message), transcript.last] };
  }
  const agentType = input.tool_input?.subagent_type;
  if (!KIND_BY_AGENT[agentType] || isAsyncLaunch(input.tool_response)) return undefined;
  const response = input.tool_response;
  const agentId = isObject(response) && response.agentId ? String(response.agentId) : undefined;
  return { event: 'PostToolUse', agentType, agentId, prompt: String(input.tool_input?.prompt ?? ''), texts: () => [...responseTexts(response), readTranscript(input, agentId).last] };
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const call = agentCall(input);
  if (call) {
    const { event, agentType, agentId, prompt } = call;
    const kind = KIND_BY_AGENT[agentType];
    const promptHash = createHash('sha1').update(prompt).digest('hex');
    const label = `agent ${agentId ?? `prompt-${promptHash.slice(0, 10)}`} (${agentType})`;
    const cwd = input.cwd ?? process.cwd();
    const stateDir = process.env.LABSHELF_HOOK_STATE_DIR ?? join(tmpdir(), 'labshelf-hooks');
    const stateFile = join(stateDir, safeId(input.session_id ?? 'nosession'), `${safeId(`${agentId ?? promptHash.slice(0, 16)}-handoff`)}.json`);

    const found = findBlock(kind, call.texts());
    const errors = found.value === undefined ? [`no \`\`\`yaml ${kind}/v1 block found in the final message`] : validate(kind, found.value);
    const target = resolveTarget(prompt);
    if (!errors.length && kind === 'report' && found.value.status === 'done') errors.push(...testRunErrors(target, cwd));

    if (!errors.length) {
      const handled = createHash('sha1').update(found.raw ?? JSON.stringify(found.value)).digest('hex');
      const state = readState(stateFile);
      if (state.handled !== handled) {
        if (kind === 'report' && found.raw) saveReport(found.value, found.raw, target, cwd);
        emitValid(kind, found.value, agentType);
        writeState(stateFile, { ...state, handled });
      }
    } else if (bumpNotices(stateFile, event === 'SubagentStop' ? 'blocks' : 'notices') !== undefined) {
      const output = event === 'SubagentStop' ? { decision: 'block', reason: blockReason(kind, errors) } : { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: instruction(kind, label, errors) } };
      process.stdout.write(JSON.stringify(output));
    } else {
      const state = readState(stateFile);
      if (!state.invalid) {
        emit('handoff_invalid', { agent_type: agentType, schema: kind, errors: errors.length, blocks: found.value === undefined ? 0 : 1 });
        writeState(stateFile, { ...state, invalid: true });
      }
    }
  }
} catch (error) {
  // A handoff check must never fail the tool call or the subagent stop.
  process.stderr.write(`check-handoff: ${error.message}\n`);
}
