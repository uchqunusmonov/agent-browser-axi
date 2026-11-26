import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { AbError } from './ab.js';

export const JCODE_SESSION_START_HOOK = 'agent-browser-axi --skill';

export const SKILL_CONTENT = `---
name: agent-browser-axi
description: "Control a browser through the agent-browser-axi CLI - navigate, snapshot accessibility trees, click, fill forms, type, press keys, scroll, wait, and evaluate JavaScript. Use whenever a task needs browser automation via agent-browser."
---

# agent-browser-axi

Agent-ergonomic browser automation wrapper around \`agent-browser\` with compact accessibility snapshots, TOON metadata, and contextual next-step suggestions.

Use whenever a task needs a real browser: opening or testing a web page, clicking through a flow, filling forms, extracting page content, or running JavaScript in page context. Skip it when plain HTTP requests suffice.

## Current guidance lives in the CLI

Do not rely on static copies of flags or commands - get the current source of truth from the CLI:

- \`agent-browser-axi --help\` for commands and flags
- \`agent-browser-axi\` (no arguments) for a snapshot of the current page state
- Follow the contextual \`help[N]:\` next-step hints returned after each command

## Core workflow

1. Navigate and capture initial state: \`agent-browser-axi open <url>\`
2. Interact using element refs from the snapshot (\`ref=1\` -> \`@1\`): \`click @1\`, \`fill @2 "text"\`, \`press Enter\`
3. Narrow large pages with \`snapshot --interactive\`, \`--selector <css>\`, or \`--depth <n>\`
`;

export function getSkillContent(): string {
  return SKILL_CONTENT;
}

export function resolveJcodeHome(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): string {
  const configured = env.JCODE_HOME?.trim();
  if (!configured) {
    return path.join(homeDir, '.jcode');
  }
  if (configured === '~') {
    return homeDir;
  }
  if (configured.startsWith('~/') || configured.startsWith('~\\')) {
    return path.join(homeDir, configured.slice(2));
  }
  return path.resolve(configured);
}

export interface UpsertHookResult {
  content: string;
  changed: boolean;
}

export interface InstallJcodeHooksOptions {
  jcodeHome?: string;
  hookCommand?: string;
  env?: NodeJS.ProcessEnv;
}

export interface InstallJcodeHooksResult {
  target: 'jcode';
  status: 'installed' | 'already_installed';
  configPath: string;
  skillPath: string;
  hook: 'session_start';
  command: string;
}

interface ParsedStringToken {
  value: string;
  end: number;
}

interface ParsedArrayToken {
  items: string[];
  lastItemEnd: number | null;
  hasTrailingComma: boolean;
  closeBracketIndex: number;
}

function invalidConfigError(detail: string): AbError {
  return new AbError(
    `Cannot update [hooks].session_start in config.toml: ${detail}`,
    'VALIDATION_ERROR',
    ['Check the [hooks] section in your Jcode config.toml and fix invalid TOML syntax'],
  );
}

function parseTomlStringToken(src: string, start: number): ParsedStringToken {
  const quote = src[start];
  if (quote === '"') {
    if (src.startsWith('"""', start)) {
      throw invalidConfigError('multi-line basic strings are not supported for session_start');
    }
    let value = '';
    let i = start + 1;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\') {
        if (i + 1 >= src.length) {
          throw invalidConfigError('unterminated escape sequence in session_start');
        }
        const esc = src[i + 1];
        switch (esc) {
          case '"':
            value += '"';
            i += 2;
            break;
          case '\\':
            value += '\\';
            i += 2;
            break;
          case 'n':
            value += '\n';
            i += 2;
            break;
          case 'r':
            value += '\r';
            i += 2;
            break;
          case 't':
            value += '\t';
            i += 2;
            break;
          case 'b':
            value += '\b';
            i += 2;
            break;
          case 'f':
            value += '\f';
            i += 2;
            break;
          case 'u': {
            const hex = src.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
              throw invalidConfigError('invalid unicode escape in session_start');
            }
            value += String.fromCodePoint(parseInt(hex, 16));
            i += 6;
            break;
          }
          case 'U': {
            const hex = src.slice(i + 2, i + 10);
            if (!/^[0-9a-fA-F]{8}$/.test(hex)) {
              throw invalidConfigError('invalid unicode escape in session_start');
            }
            value += String.fromCodePoint(parseInt(hex, 16));
            i += 10;
            break;
          }
          default:
            throw invalidConfigError(`unsupported escape sequence \\${esc} in session_start`);
        }
        continue;
      }
      if (ch === '"') {
        return { value, end: i + 1 };
      }
      if (ch === '\n' || ch === '\r') {
        throw invalidConfigError('unterminated basic string in session_start');
      }
      value += ch;
      i++;
    }
    throw invalidConfigError('unterminated basic string in session_start');
  }

  if (quote === "'") {
    if (src.startsWith("'''", start)) {
      throw invalidConfigError('multi-line literal strings are not supported for session_start');
    }
    let i = start + 1;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "'") {
        return { value: src.slice(start + 1, i), end: i + 1 };
      }
      if (ch === '\n' || ch === '\r') {
        throw invalidConfigError('unterminated literal string in session_start');
      }
      i++;
    }
    throw invalidConfigError('unterminated literal string in session_start');
  }

  throw invalidConfigError('expected a string value');
}

function parseTomlArray(src: string, start: number): ParsedArrayToken {
  let i = start + 1;
  const items: string[] = [];
  let lastItemEnd: number | null = null;
  let hasTrailingComma = false;
  let expectCommaOrEnd = false;

  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') {
        i++;
      }
      continue;
    }
    if (ch === ']') {
      return { items, lastItemEnd, hasTrailingComma, closeBracketIndex: i };
    }
    if (expectCommaOrEnd) {
      if (ch !== ',') {
        throw invalidConfigError('expected comma between session_start array elements');
      }
      hasTrailingComma = true;
      expectCommaOrEnd = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const token = parseTomlStringToken(src, i);
      items.push(token.value);
      lastItemEnd = token.end;
      hasTrailingComma = false;
      expectCommaOrEnd = true;
      i = token.end;
      continue;
    }
    throw invalidConfigError('session_start array must contain only strings');
  }

  throw invalidConfigError('unterminated array in session_start');
}

function assertOnlyWhitespaceOrCommentToLineEnd(src: string, from: number): void {
  let i = from;
  while (i < src.length && src[i] !== '\n' && src[i] !== '\r') {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '#') {
      return;
    }
    throw invalidConfigError(`unexpected trailing token "${src.slice(i, i + 16).trim()}"`);
  }
}

interface LineSpan {
  start: number;
  end: number;
  text: string;
}

function getLineSpans(src: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '\n') {
      const end = i > start && src[i - 1] === '\r' ? i - 1 : i;
      spans.push({ start, end, text: src.slice(start, end) });
      start = i + 1;
    }
  }
  if (start <= src.length) {
    if (start < src.length) {
      spans.push({ start, end: src.length, text: src.slice(start) });
    }
  }
  return spans;
}

interface ScanState {
  inTripleDouble: boolean;
  inTripleSingle: boolean;
  bracketDepth: number;
}

function advanceScanState(line: string, state: ScanState): void {
  let i = 0;
  let inSingleLineDouble = false;
  let inSingleLineSingle = false;

  while (i < line.length) {
    if (state.inTripleDouble) {
      if (line[i] === '\\') {
        i += 2;
        continue;
      }
      if (line.startsWith('"""', i)) {
        state.inTripleDouble = false;
        i += 3;
        continue;
      }
      i++;
      continue;
    }
    if (state.inTripleSingle) {
      if (line.startsWith("'''", i)) {
        state.inTripleSingle = false;
        i += 3;
        continue;
      }
      i++;
      continue;
    }
    if (inSingleLineDouble) {
      if (line[i] === '\\') {
        i += 2;
        continue;
      }
      if (line[i] === '"') {
        inSingleLineDouble = false;
      }
      i++;
      continue;
    }
    if (inSingleLineSingle) {
      if (line[i] === "'") {
        inSingleLineSingle = false;
      }
      i++;
      continue;
    }

    const ch = line[i];
    if (ch === '#') {
      break;
    }
    if (line.startsWith('"""', i)) {
      state.inTripleDouble = true;
      i += 3;
      continue;
    }
    if (line.startsWith("'''", i)) {
      state.inTripleSingle = true;
      i += 3;
      continue;
    }
    if (ch === '"') {
      inSingleLineDouble = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingleLineSingle = true;
      i++;
      continue;
    }
    if (ch === '[') {
      state.bracketDepth++;
    } else if (ch === ']' && state.bracketDepth > 0) {
      state.bracketDepth--;
    }
    i++;
  }
}

function isTopLevel(state: ScanState): boolean {
  return !state.inTripleDouble && !state.inTripleSingle && state.bracketDepth === 0;
}

function isSectionHeader(trimmed: string): boolean {
  return trimmed.startsWith('[');
}

function isHooksSectionHeader(trimmed: string): boolean {
  return /^\[\s*hooks\s*\](?:\s*#.*)?$/.test(trimmed);
}

/**
 * Idempotently upsert `hookCommand` into `[hooks].session_start` in Jcode's
 * TOML config without clobbering existing hooks, comments, or unrelated sections.
 */
export function upsertJcodeSessionStartHook(
  content: string,
  hookCommand: string = JCODE_SESSION_START_HOOK,
): UpsertHookResult {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const spans = getLineSpans(content);
  const state: ScanState = {
    inTripleDouble: false,
    inTripleSingle: false,
    bracketDepth: 0,
  };

  let hooksHeaderIndex = -1;
  let hooksEndIndex = spans.length;

  for (let idx = 0; idx < spans.length; idx++) {
    const trimmed = spans[idx].text.trim();
    if (isTopLevel(state) && isSectionHeader(trimmed)) {
      if (hooksHeaderIndex === -1) {
        if (isHooksSectionHeader(trimmed)) {
          hooksHeaderIndex = idx;
        }
        continue;
      } else {
        hooksEndIndex = idx;
        break;
      }
    }
    advanceScanState(spans[idx].text, state);
  }

  // Case 1: No [hooks] section exists yet
  if (hooksHeaderIndex === -1) {
    const block = `[hooks]${eol}session_start = ${JSON.stringify(hookCommand)}${eol}`;
    if (content.length === 0) {
      return { content: block, changed: true };
    }
    const trimmedEnd = content.trimEnd();
    if (trimmedEnd.length === 0) {
      return { content: block, changed: true };
    }
    return {
      content: `${trimmedEnd}${eol}${eol}${block}`,
      changed: true,
    };
  }

  // Case 2: [hooks] exists; scan within [hooksHeaderIndex + 1, hooksEndIndex)
  const sectionState: ScanState = {
    inTripleDouble: false,
    inTripleSingle: false,
    bracketDepth: 0,
  };

  for (let idx = hooksHeaderIndex + 1; idx < hooksEndIndex; idx++) {
    const span = spans[idx];
    if (isTopLevel(sectionState)) {
      const keyMatch = span.text.match(/^([ \t]*session_start[ \t]*=[ \t]*)/);
      if (keyMatch) {
        const valueStart = span.start + keyMatch[1].length;
        const firstChar = content[valueStart];

        if (firstChar === '"' || firstChar === "'") {
          const token = parseTomlStringToken(content, valueStart);
          assertOnlyWhitespaceOrCommentToLineEnd(content, token.end);

          if (token.value.trim() === hookCommand.trim()) {
            return { content, changed: false };
          }

          const replacement =
            token.value.trim() === ''
              ? JSON.stringify(hookCommand)
              : `[${JSON.stringify(token.value)}, ${JSON.stringify(hookCommand)}]`;

          return {
            content: content.slice(0, valueStart) + replacement + content.slice(token.end),
            changed: true,
          };
        }

        if (firstChar === '[') {
          const parsed = parseTomlArray(content, valueStart);
          assertOnlyWhitespaceOrCommentToLineEnd(content, parsed.closeBracketIndex + 1);

          if (parsed.items.some((item) => item.trim() === hookCommand.trim())) {
            return { content, changed: false };
          }

          const rawArray = content.slice(valueStart, parsed.closeBracketIndex + 1);
          const isSingleLine = !rawArray.includes('\n');

          if (isSingleLine || parsed.items.length === 0) {
            const replacement = `[${[...parsed.items, hookCommand]
              .map((item) => JSON.stringify(item))
              .join(', ')}]`;
            return {
              content:
                content.slice(0, valueStart) +
                replacement +
                content.slice(parsed.closeBracketIndex + 1),
              changed: true,
            };
          }

          // Multi-line non-empty array: preserve formatting and interior comments
          const lastItemEnd = parsed.lastItemEnd!;
          const lastItemLineStart = content.lastIndexOf('\n', lastItemEnd - 1) + 1;
          const indentMatch = content.slice(lastItemLineStart, lastItemEnd).match(/^[ \t]*/);
          const itemIndent = indentMatch && indentMatch[0].length > 0 ? indentMatch[0] : '  ';
          const closeLineStart = content.lastIndexOf('\n', parsed.closeBracketIndex) + 1;

          if (closeLineStart <= lastItemEnd) {
            // Closing bracket is on the same line as the last item
            const commaPrefix = parsed.hasTrailingComma ? '' : ',';
            const insertion = `${commaPrefix}${eol}${itemIndent}${JSON.stringify(hookCommand)},${eol}`;
            return {
              content:
                content.slice(0, parsed.closeBracketIndex) +
                insertion +
                content.slice(parsed.closeBracketIndex),
              changed: true,
            };
          }

          const comma = parsed.hasTrailingComma ? '' : ',';
          const newEntry = `${itemIndent}${JSON.stringify(hookCommand)},${eol}`;
          return {
            content:
              content.slice(0, lastItemEnd) +
              comma +
              content.slice(lastItemEnd, closeLineStart) +
              newEntry +
              content.slice(closeLineStart),
            changed: true,
          };
        }

        throw invalidConfigError('session_start must be a string or an array of strings');
      }
    }
    advanceScanState(span.text, sectionState);
  }

  // Case 3: [hooks] exists, but has no session_start key yet
  let insertAfterIndex = hooksHeaderIndex;
  for (let idx = hooksHeaderIndex + 1; idx < hooksEndIndex; idx++) {
    if (spans[idx].text.trim().length > 0) {
      insertAfterIndex = idx;
    }
  }

  const anchorEnd = spans[insertAfterIndex].end;
  const insertion = `${eol}session_start = ${JSON.stringify(hookCommand)}`;
  const updated = content.slice(0, anchorEnd) + insertion + content.slice(anchorEnd);
  return {
    content: updated.endsWith('\n') ? updated : `${updated}${eol}`,
    changed: true,
  };
}

export function installJcodeHooks(
  options: InstallJcodeHooksOptions = {},
): InstallJcodeHooksResult {
  const jcodeHome = options.jcodeHome ?? resolveJcodeHome(options.env);
  const hookCommand = options.hookCommand ?? JCODE_SESSION_START_HOOK;
  const configPath = path.join(jcodeHome, 'config.toml');
  const skillPath = path.join(jcodeHome, 'skills', 'agent-browser-axi', 'SKILL.md');

  let existing = '';
  try {
    existing = readFileSync(configPath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  const { content, changed } = upsertJcodeSessionStartHook(existing, hookCommand);
  if (changed) {
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(configPath, content, 'utf8');
  }

  return {
    target: 'jcode',
    status: changed ? 'installed' : 'already_installed',
    configPath,
    skillPath,
    hook: 'session_start',
    command: hookCommand,
  };
}
