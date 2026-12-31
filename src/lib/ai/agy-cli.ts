import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// ---------------------------------------------------------------------------
// Typed Errors
// ---------------------------------------------------------------------------

export class AgyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyUnavailableError';
  }
}

export class AgyAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyAuthError';
  }
}

export class AgyQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyQuotaError';
  }
}

export class AgyRateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyRateLimitError';
  }
}

export class AgyExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgyExecutionError';
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AgyLoginStatus {
  installed: boolean;
  signedIn: boolean;
  account: string | null;
  raw: string;
  checkedAt: string;
}

export interface AgyModelInfo {
  id: string;
  label: string;
  group: 'gemini' | 'third_party';
}

export interface AgyUsageBucket {
  id: string;
  name: string;
  description?: string;
  window: 'weekly' | '5h' | string;
  remaining_fraction: number;
  reset_time?: string;
}

export interface AgyUsageGroup {
  name: string;
  description?: string;
  buckets: AgyUsageBucket[];
}

export interface AgyUsageData {
  description?: string;
  groups: AgyUsageGroup[];
  checkedAt: string;
}

export type QuotaHealthStatus = 'ok' | 'warning' | 'exhausted' | 'unknown';

export interface QuotaHealth {
  status: QuotaHealthStatus;
  groupName: string | null;
  fiveHourPercent: number | null;
  fiveHourResetTime: string | null;
  weeklyPercent: number | null;
  weeklyResetTime: string | null;
  minRemainingPercent: number | null;
  warningPercent: number;
  message: string;
}

export interface RunAgyStructuredOptions {
  prompt: string;
  jsonSchema: Record<string, unknown>;
  model: string;
  timeoutMs?: number;
  autoClean?: boolean;
}

export interface RunAgyStructuredResult<T = unknown> {
  data: T;
  conversationId: string | null;
  durationSeconds: number | null;
  usage: Record<string, number> | null;
  rawResponse: string;
  cleaned: boolean;
}

// ---------------------------------------------------------------------------
// Caches & Constants
// ---------------------------------------------------------------------------

const LOGIN_CACHE_MS = 30_000;
const MODELS_CACHE_MS = 5 * 60_000;
const USAGE_CACHE_MS = 60_000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024; // 2MB hard cap to prevent memory bloat
const AGY_SANDBOX_DIR = path.join(os.tmpdir(), 'focus-agy-sandbox');

interface AgyCaches {
  login?: { value: AgyLoginStatus; expiresAt: number };
  models?: { value: AgyModelInfo[]; expiresAt: number };
  usage?: { value: AgyUsageData | null; expiresAt: number };
}

const globalForAgy = globalThis as typeof globalThis & { __focusAgyCaches?: AgyCaches };
function getCaches(): AgyCaches {
  if (!globalForAgy.__focusAgyCaches) {
    globalForAgy.__focusAgyCaches = {};
  }
  return globalForAgy.__focusAgyCaches;
}

// ---------------------------------------------------------------------------
// Binary Discovery & Subprocess Runner
// ---------------------------------------------------------------------------

export function findAgyBinary(): string | null {
  const candidates = [
    process.env.AGY_BIN,
    '/usr/local/bin/agy',
    '/opt/homebrew/bin/agy',
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function getSandboxDir(): string {
  fs.mkdirSync(AGY_SANDBOX_DIR, { recursive: true });
  return AGY_SANDBOX_DIR;
}

interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

async function spawnAgy(
  args: string[],
  options: { cwd?: string; timeoutMs?: number; maxBufferBytes?: number } = {}
): Promise<SpawnResult> {
  const bin = findAgyBinary();
  if (!bin) {
    throw new AgyUnavailableError('ไม่พบคำสั่ง agy CLI บนเครื่องนี้ (ตรวจสอบ /usr/local/bin/agy หรือ AGY_BIN)');
  }

  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxBytes = options.maxBufferBytes ?? MAX_BUFFER_BYTES;

  return new Promise<SpawnResult>((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options.cwd ?? getSandboxDir(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });

    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 3_000);
      killTimer.unref();
      reject(new AgyExecutionError(`agy CLI หมดเวลา (${Math.ceil(timeoutMs / 1000)} วินาที)`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes >= maxBytes) return;
      stdoutBytes += chunk.length;
      stdout += chunk.toString('utf8');
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes >= maxBytes) return;
      stderrBytes += chunk.length;
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err.code === 'ENOENT') {
        reject(new AgyUnavailableError('ไม่พบคำสั่ง agy CLI บนเครื่องนี้'));
      } else {
        reject(new AgyExecutionError(`เรียก agy CLI ไม่สำเร็จ: ${err.message}`));
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

// ---------------------------------------------------------------------------
// Parsing & Error Classification Helpers
// ---------------------------------------------------------------------------

function stripAnsi(input: string): string {
  // Remove ANSI escape sequences (colors, cursor movement, spinner control)
  return input.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');
}

function extractJsonObject(raw: string): Record<string, any> | null {
  const cleaned = stripAnsi(raw).trim();
  if (!cleaned) return null;

  // Fast path: full stdout is valid JSON
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // fall through
  }

  // Fallback: look for the last line that parses as a JSON object
  const lines = cleaned.split(/\r?\n/).reverse();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  // Final fallback: slice from first '{' to last '}'
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      const parsed = JSON.parse(cleaned.slice(first, last + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return null;
    }
  }

  return null;
}

function classifyAgyError(message: string): Error {
  const lower = message.toLowerCase();
  const compact = message.replace(/\s+/g, ' ').trim().slice(0, 300);

  if (
    lower.includes('not signed in') ||
    lower.includes('unauthenticated') ||
    lower.includes('please sign in') ||
    lower.includes('login required') ||
    lower.includes('failed to load saved credentials') ||
    lower.includes('oauth') ||
    lower.includes('invalid token') ||
    lower.includes('token expired')
  ) {
    return new AgyAuthError(`ยังไม่ได้ล็อกอิน agy CLI หรือสิทธิ์หมดอายุ: ${compact}`);
  }

  if (
    lower.includes('quota') ||
    lower.includes('limit reached') ||
    lower.includes('exhausted') ||
    lower.includes('weekly limit') ||
    lower.includes('5-hour') ||
    lower.includes('five hour') ||
    lower.includes('out of credit')
  ) {
    return new AgyQuotaError(`โควตา agy CLI หมดหรือถึงขีดจำกัด: ${compact}`);
  }

  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('resource_exhausted') ||
    lower.includes('overloaded')
  ) {
    return new AgyRateLimitError(`agy CLI ติด Rate Limit ชั่วคราว: ${compact}`);
  }

  return new AgyExecutionError(`agy CLI ทำงานไม่สำเร็จ: ${compact}`);
}

// ---------------------------------------------------------------------------
// Public API: Login, Models, Usage, Quota Evaluation, Cleanup
// ---------------------------------------------------------------------------

export async function checkAgyLogin(forceRefresh = false): Promise<AgyLoginStatus> {
  const caches = getCaches();
  if (!forceRefresh && caches.login && caches.login.expiresAt > Date.now()) {
    return caches.login.value;
  }

  const checkedAt = new Date().toISOString();
  if (!findAgyBinary()) {
    const value: AgyLoginStatus = {
      installed: false,
      signedIn: false,
      account: null,
      raw: 'ไม่พบ agy binary บนเครื่องนี้',
      checkedAt,
    };
    caches.login = { value, expiresAt: Date.now() + LOGIN_CACHE_MS };
    return value;
  }

  try {
    const res = await spawnAgy(['login', '--status'], { timeoutMs: 10_000 });
    const raw = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
    const signedIn = res.code === 0 && /signed in as/i.test(raw);
    const match = raw.match(/signed in as\s+([^\s(]+)/i);
    const value: AgyLoginStatus = {
      installed: true,
      signedIn,
      account: match ? match[1] : null,
      raw: raw.slice(0, 300),
      checkedAt,
    };
    caches.login = { value, expiresAt: Date.now() + LOGIN_CACHE_MS };
    return value;
  } catch (err: any) {
    const value: AgyLoginStatus = {
      installed: !(err instanceof AgyUnavailableError),
      signedIn: false,
      account: null,
      raw: String(err?.message ?? err).slice(0, 300),
      checkedAt,
    };
    caches.login = { value, expiresAt: Date.now() + 10_000 };
    return value;
  }
}

export async function listAgyModels(forceRefresh = false): Promise<AgyModelInfo[]> {
  const caches = getCaches();
  if (!forceRefresh && caches.models && caches.models.expiresAt > Date.now()) {
    return caches.models.value;
  }

  const res = await spawnAgy(['models'], { timeoutMs: 20_000 });
  if (res.code !== 0) {
    throw classifyAgyError(res.stderr || res.stdout || `exit code ${res.code}`);
  }

  const cleaned = stripAnsi(res.stdout);
  const segments = cleaned.split(/[\r\n]+/);
  const seen = new Set<string>();
  const models: AgyModelInfo[] = [];

  for (const segment of segments) {
    const line = segment.trim();
    if (!line || line.includes('Fetching available models')) continue;
    const match = line.match(/^([a-z0-9][a-z0-9._-]+)(?:\t+|\s{2,})(.+)$/);
    if (!match) continue;
    const id = match[1].trim();
    const label = match[2].trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const group: 'gemini' | 'third_party' =
      id.startsWith('claude-') || id.startsWith('gpt-') ? 'third_party' : 'gemini';
    models.push({ id, label, group });
  }

  if (models.length === 0) {
    throw new AgyExecutionError('ไม่พบรายชื่อโมเดลจากคำสั่ง agy models');
  }

  caches.models = { value: models, expiresAt: Date.now() + MODELS_CACHE_MS };
  return models;
}

export async function getAgyUsage(forceRefresh = false): Promise<AgyUsageData | null> {
  const caches = getCaches();
  if (!forceRefresh && caches.usage && caches.usage.expiresAt > Date.now()) {
    return caches.usage.value;
  }

  if (!findAgyBinary()) {
    caches.usage = { value: null, expiresAt: Date.now() + USAGE_CACHE_MS };
    return null;
  }

  const res = await spawnAgy(['usage', '--json'], { timeoutMs: 15_000 });
  if (res.code !== 0) {
    throw classifyAgyError(res.stderr || res.stdout || `exit code ${res.code}`);
  }

  const parsed = extractJsonObject(res.stdout);
  const data = parsed?.command?.data;
  if (!data || !Array.isArray(data.groups)) {
    caches.usage = { value: null, expiresAt: Date.now() + 15_000 };
    return null;
  }

  const value: AgyUsageData = {
    description: typeof data.description === 'string' ? data.description : undefined,
    groups: data.groups,
    checkedAt: new Date().toISOString(),
  };

  caches.usage = { value, expiresAt: Date.now() + USAGE_CACHE_MS };
  return value;
}

export function getCachedAgyUsage(): AgyUsageData | null {
  return getCaches().usage?.value ?? null;
}

export function evaluateQuotaHealth(
  usage: AgyUsageData | null,
  modelId: string,
  warningPercent = 20
): QuotaHealth {
  const normalizedWarn = Math.min(80, Math.max(5, Math.round(warningPercent || 20)));

  if (!usage || !Array.isArray(usage.groups) || usage.groups.length === 0) {
    return {
      status: 'unknown',
      groupName: null,
      fiveHourPercent: null,
      fiveHourResetTime: null,
      weeklyPercent: null,
      weeklyResetTime: null,
      minRemainingPercent: null,
      warningPercent: normalizedWarn,
      message: 'ยังไม่มีข้อมูลโควตาจาก agy CLI',
    };
  }

  const isThirdParty = modelId.startsWith('claude-') || modelId.startsWith('gpt-');
  const group =
    usage.groups.find((g) => {
      const name = (g.name || '').toLowerCase();
      return isThirdParty
        ? name.includes('claude') || name.includes('gpt') || name.includes('3p')
        : name.includes('gemini');
    }) || usage.groups[0];

  const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
  const fiveHourBucket = buckets.find((b) => b.window === '5h' || b.id?.includes('5h'));
  const weeklyBucket = buckets.find((b) => b.window === 'weekly' || b.id?.includes('weekly'));

  const toPct = (bucket?: AgyUsageBucket) => {
    if (!bucket || typeof bucket.remaining_fraction !== 'number' || Number.isNaN(bucket.remaining_fraction)) {
      return null;
    }
    return Math.max(0, Math.min(100, Math.round(bucket.remaining_fraction * 100)));
  };

  const fiveHourPercent = toPct(fiveHourBucket);
  const weeklyPercent = toPct(weeklyBucket);
  const values = [fiveHourPercent, weeklyPercent].filter((v): v is number => v !== null);
  const minRemainingPercent = values.length > 0 ? Math.min(...values) : null;

  if (minRemainingPercent === null) {
    return {
      status: 'unknown',
      groupName: group?.name ?? null,
      fiveHourPercent,
      fiveHourResetTime: fiveHourBucket?.reset_time ?? null,
      weeklyPercent,
      weeklyResetTime: weeklyBucket?.reset_time ?? null,
      minRemainingPercent: null,
      warningPercent: normalizedWarn,
      message: 'ไม่สามารถคำนวณเปอร์เซ็นต์โควตาคงเหลือได้',
    };
  }

  if (minRemainingPercent <= 0) {
    return {
      status: 'exhausted',
      groupName: group?.name ?? null,
      fiveHourPercent,
      fiveHourResetTime: fiveHourBucket?.reset_time ?? null,
      weeklyPercent,
      weeklyResetTime: weeklyBucket?.reset_time ?? null,
      minRemainingPercent,
      warningPercent: normalizedWarn,
      message: `โควตา ${group?.name ?? 'agy'} หมดแล้ว (0%) — ระบบหยุดคิวชั่วคราวโดยไม่ Fallback ไป Gemini API`,
    };
  }

  if (minRemainingPercent <= normalizedWarn) {
    return {
      status: 'warning',
      groupName: group?.name ?? null,
      fiveHourPercent,
      fiveHourResetTime: fiveHourBucket?.reset_time ?? null,
      weeklyPercent,
      weeklyResetTime: weeklyBucket?.reset_time ?? null,
      minRemainingPercent,
      warningPercent: normalizedWarn,
      message: `โควตา ${group?.name ?? 'agy'} ใกล้เต็ม (เหลือต่ำสุด ${minRemainingPercent}%, เกณฑ์เตือน ${normalizedWarn}%)`,
    };
  }

  return {
    status: 'ok',
    groupName: group?.name ?? null,
    fiveHourPercent,
    fiveHourResetTime: fiveHourBucket?.reset_time ?? null,
    weeklyPercent,
    weeklyResetTime: weeklyBucket?.reset_time ?? null,
    minRemainingPercent,
    warningPercent: normalizedWarn,
    message: `โควตาปกติ (5 ชม. ${fiveHourPercent ?? '-'}% / รายสัปดาห์ ${weeklyPercent ?? '-'}%)`,
  };
}

export async function cleanAgyConversation(conversationId: string): Promise<boolean> {
  if (!conversationId || !/^[a-zA-Z0-9_-]{8,}$/.test(conversationId)) {
    return false;
  }
  try {
    const res = await spawnAgy(['conversations', 'clean', '--yes', conversationId], {
      timeoutMs: 10_000,
    });
    if (res.code !== 0) {
      console.warn(`[agy-cli] clean conversation ${conversationId} exit ${res.code}`);
      return false;
    }
    return true;
  } catch (err: any) {
    console.warn(`[agy-cli] clean conversation ${conversationId} failed: ${String(err?.message ?? err).slice(0, 150)}`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Headless Structured Prompt Execution
// ---------------------------------------------------------------------------

export async function runAgyStructured<T = unknown>(
  options: RunAgyStructuredOptions
): Promise<RunAgyStructuredResult<T>> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const autoClean = options.autoClean ?? true;
  const timeoutSeconds = Math.max(10, Math.ceil(timeoutMs / 1000));

  // Security & disk safety:
  // - Run in an empty sandbox cwd so captions cannot inspect or alter the repo.
  // - NEVER pass --dangerously-skip-permissions.
  // - Disable slash commands and skill expansion.
  const args = [
    '-p',
    options.prompt,
    '--model',
    options.model,
    '--output-format',
    'json',
    '--disable-slash-commands',
    '--print-timeout',
    `${timeoutSeconds}s`,
    '--json-schema',
    JSON.stringify(options.jsonSchema),
  ];

  let conversationId: string | null = null;
  let cleaned = false;

  try {
    const res = await spawnAgy(args, {
      cwd: getSandboxDir(),
      timeoutMs: timeoutMs + 10_000,
    });

    const parsed = extractJsonObject(res.stdout);
    if (parsed && typeof parsed.conversation_id === 'string' && parsed.conversation_id) {
      conversationId = parsed.conversation_id;
    }

    if (res.code !== 0) {
      const errDetail =
        (parsed && typeof parsed.error === 'string' ? parsed.error : '') ||
        res.stderr ||
        res.stdout ||
        `agy exited with code ${res.code}`;
      throw classifyAgyError(errDetail);
    }

    if (!parsed) {
      throw new AgyExecutionError(`ไม่สามารถอ่าน JSON จาก agy CLI: ${stripAnsi(res.stdout).slice(0, 200)}`);
    }

    if (parsed.status && parsed.status !== 'SUCCESS') {
      const errDetail =
        (typeof parsed.error === 'string' && parsed.error) ||
        (typeof parsed.response === 'string' && parsed.response) ||
        `status=${parsed.status}`;
      throw classifyAgyError(errDetail);
    }

    let data: unknown = parsed.structured_output;
    if (data === undefined || data === null) {
      if (typeof parsed.response === 'string') {
        const inner = extractJsonObject(parsed.response);
        if (!inner) {
          throw new AgyExecutionError('agy CLI ไม่ได้ส่ง structured_output หรือ JSON ที่ใช้งานได้กลับมา');
        }
        data = inner;
      } else {
        throw new AgyExecutionError('agy CLI ไม่ได้ส่ง structured_output กลับมา');
      }
    }

    return {
      data: data as T,
      conversationId,
      durationSeconds: typeof parsed.duration_seconds === 'number' ? parsed.duration_seconds : null,
      usage: parsed.usage && typeof parsed.usage === 'object' ? parsed.usage : null,
      rawResponse: typeof parsed.response === 'string' ? parsed.response : '',
      cleaned: false, // updated after finally runs if needed
    };
  } finally {
    if (autoClean && conversationId) {
      cleaned = await cleanAgyConversation(conversationId);
      // Note: cleaned flag is returned via a tiny wrapper below when needed
      void cleaned;
    }
  }
}
