import fs from 'fs';
import path from 'path';
import { findAgyBinary } from './agy-cli';

export type LlmProvider = 'agy-cli' | 'gemini-api';

export interface LlmSettings {
  provider: LlmProvider;
  agyModel: string;
  geminiModel: string;
  quotaWarningPercent: number;
  autoCleanConversation: boolean;
  updatedAt: string;
}

const SETTINGS_DIR = path.join(process.cwd(), '.local');
const SETTINGS_FILE = path.join(SETTINGS_DIR, 'llm-settings.json');

export function getSettingsFilePath(): string {
  return SETTINGS_FILE;
}

export function getDefaultLlmSettings(): LlmSettings {
  const hasAgy = Boolean(findAgyBinary());
  return {
    provider: hasAgy ? 'agy-cli' : 'gemini-api',
    agyModel: process.env.AGY_MODEL || 'gemini-helium-low',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    quotaWarningPercent: 20,
    autoCleanConversation: true,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeSettings(raw: Partial<LlmSettings> | null | undefined): LlmSettings {
  const defaults = getDefaultLlmSettings();
  const provider: LlmProvider =
    raw?.provider === 'gemini-api' || raw?.provider === 'agy-cli' ? raw.provider : defaults.provider;
  const agyModel =
    typeof raw?.agyModel === 'string' && raw.agyModel.trim() ? raw.agyModel.trim() : defaults.agyModel;
  const geminiModel =
    typeof raw?.geminiModel === 'string' && raw.geminiModel.trim()
      ? raw.geminiModel.trim()
      : defaults.geminiModel;
  const warnRaw = typeof raw?.quotaWarningPercent === 'number' ? raw.quotaWarningPercent : defaults.quotaWarningPercent;
  const quotaWarningPercent = Number.isFinite(warnRaw)
    ? Math.min(80, Math.max(5, Math.round(warnRaw)))
    : defaults.quotaWarningPercent;
  const autoCleanConversation =
    typeof raw?.autoCleanConversation === 'boolean'
      ? raw.autoCleanConversation
      : defaults.autoCleanConversation;
  const updatedAt =
    typeof raw?.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : defaults.updatedAt;

  return {
    provider,
    agyModel,
    geminiModel,
    quotaWarningPercent,
    autoCleanConversation,
    updatedAt,
  };
}

export function getLlmSettings(): LlmSettings {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) {
      return getDefaultLlmSettings();
    }
    const content = fs.readFileSync(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(content);
    return normalizeSettings(parsed);
  } catch (err: any) {
    console.warn(`[llm-settings] failed to read ${SETTINGS_FILE}: ${String(err?.message ?? err).slice(0, 120)}`);
    return getDefaultLlmSettings();
  }
}

export function saveLlmSettings(patch: Partial<Omit<LlmSettings, 'updatedAt'>>): LlmSettings {
  const current = getLlmSettings();
  const next = normalizeSettings({
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  });

  fs.mkdirSync(SETTINGS_DIR, { recursive: true });
  const tempPath = path.join(SETTINGS_DIR, `.llm-settings.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tempPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tempPath, SETTINGS_FILE);
  return next;
}
