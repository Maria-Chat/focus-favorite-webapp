'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  X,
  Zap,
} from 'lucide-react';

type LlmProvider = 'agy-cli' | 'gemini-api';

interface LlmSettings {
  provider: LlmProvider;
  agyModel: string;
  geminiModel: string;
  quotaWarningPercent: number;
  autoCleanConversation: boolean;
  updatedAt: string;
}

interface QuotaHealth {
  status: 'ok' | 'warning' | 'exhausted' | 'unknown';
  groupName: string | null;
  fiveHourPercent: number | null;
  fiveHourResetTime: string | null;
  weeklyPercent: number | null;
  weeklyResetTime: string | null;
  minRemainingPercent: number | null;
  warningPercent: number;
  message: string;
}

interface AgyModelOption {
  id: string;
  label: string;
  group: 'gemini' | 'third_party';
}

interface SettingsApiResponse {
  settings: LlmSettings;
  agy: {
    installed: boolean;
    login: {
      installed: boolean;
      signedIn: boolean;
      account: string | null;
      raw: string;
      checkedAt: string;
    };
    quota: QuotaHealth;
    usageError: string | null;
    circuit: {
      paused: boolean;
      pausedUntil: string | null;
      remainingSeconds: number;
      reason: string | null;
    };
  };
  embedding: {
    provider: string;
    model: string;
    dimensions: number;
    configured: boolean;
  };
  policy: {
    autoFallbackToGeminiApi: boolean;
  };
}

interface TestResult {
  ok: boolean;
  provider: LlmProvider;
  model: string;
  durationMs: number;
  result: {
    topics: string[];
    tags: string[];
    places: { name: string; type: string }[];
  } | null;
  error: string | null;
}

interface LlmSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

function formatResetTime(iso: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('th-TH', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function barColor(percent: number | null, warningPercent: number): string {
  if (percent === null) return 'bg-slate-600';
  if (percent <= 0) return 'bg-rose-500';
  if (percent <= warningPercent) return 'bg-amber-400';
  return 'bg-emerald-400';
}

export const LlmSettingsModal: React.FC<LlmSettingsModalProps> = ({ isOpen, onClose, onSaved }) => {
  const [data, setData] = useState<SettingsApiResponse | null>(null);
  const [models, setModels] = useState<AgyModelOption[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const [provider, setProvider] = useState<LlmProvider>('agy-cli');
  const [agyModel, setAgyModel] = useState('gemini-helium-low');
  const [geminiModel, setGeminiModel] = useState('gemini-3.8-flash');
  const [quotaWarningPercent, setQuotaWarningPercent] = useState(20);
  const [autoCleanConversation, setAutoCleanConversation] = useState(true);

  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isClearingCircuit, setIsClearingCircuit] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const applyServerState = (payload: SettingsApiResponse) => {
    setData(payload);
    setProvider(payload.settings.provider);
    setAgyModel(payload.settings.agyModel);
    setGeminiModel(payload.settings.geminiModel);
    setQuotaWarningPercent(payload.settings.quotaWarningPercent);
    setAutoCleanConversation(payload.settings.autoCleanConversation);
  };

  const fetchSettings = useCallback(async (refresh = false) => {
    try {
      const res = await fetch(`/api/llm-settings${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error('โหลดการตั้งค่าไม่สำเร็จ');
      const payload: SettingsApiResponse = await res.json();
      applyServerState(payload);
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'เกิดข้อผิดพลาดในการโหลดการตั้งค่า' });
    }
  }, []);

  const fetchModels = useCallback(async (refresh = false) => {
    setIsRefreshingModels(true);
    setModelsError(null);
    try {
      const res = await fetch(`/api/llm-models${refresh ? '?refresh=1' : ''}`);
      const payload = await res.json();
      if (Array.isArray(payload.models)) {
        setModels(payload.models);
      }
      if (payload.error) {
        setModelsError(payload.error);
      }
    } catch (e: any) {
      setModelsError(e?.message || 'ดึงรายชื่อโมเดลไม่สำเร็จ');
    } finally {
      setIsRefreshingModels(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setStatusMessage(null);
    setTestResult(null);
    setIsLoading(true);
    Promise.all([fetchSettings(false), fetchModels(false)]).finally(() => {
      setIsLoading(false);
    });
  }, [isOpen, fetchSettings, fetchModels]);

  if (!isOpen) return null;

  const geminiModels = models.filter((m) => m.group === 'gemini');
  const thirdPartyModels = models.filter((m) => m.group === 'third_party');

  const handleSave = async () => {
    setIsSaving(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/llm-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          agyModel,
          geminiModel,
          quotaWarningPercent,
          autoCleanConversation,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || 'บันทึกไม่สำเร็จ');
      applyServerState(payload);
      setStatusMessage({ type: 'ok', text: 'บันทึกการตั้งค่า LLM เรียบร้อยแล้ว' });
      onSaved?.();
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'บันทึกการตั้งค่าไม่สำเร็จ' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/llm-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          agyModel,
          geminiModel,
          quotaWarningPercent,
          autoCleanConversation,
        }),
      });
      const payload: TestResult = await res.json();
      setTestResult(payload);
    } catch (e: any) {
      setTestResult({
        ok: false,
        provider,
        model: provider === 'agy-cli' ? agyModel : geminiModel,
        durationMs: 0,
        result: null,
        error: e?.message || 'เชื่อมต่อ API ทดสอบไม่สำเร็จ',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleClearCircuit = async () => {
    setIsClearingCircuit(true);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/llm-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearCircuit: true }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || 'ปลดล็อกไม่สำเร็จ');
      applyServerState(payload);
      setStatusMessage({ type: 'ok', text: 'ปลดล็อก Circuit Breaker แล้ว' });
      onSaved?.();
    } catch (e: any) {
      setStatusMessage({ type: 'err', text: e?.message || 'ปลดล็อก Circuit Breaker ไม่สำเร็จ' });
    } finally {
      setIsClearingCircuit(false);
    }
  };

  const quota = data?.agy?.quota;
  const login = data?.agy?.login;
  const circuit = data?.agy?.circuit;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="relative w-full max-w-xl max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl p-6 text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-300">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">ตั้งค่า LLM & โควตา agy</h3>
              <p className="text-xs text-slate-400">
                เลือกโมเดลสำหรับจัดหมวดหมู่ / แท็ก / สกัดสถานที่ (Mac Local)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {isLoading && !data ? (
          <div className="py-12 flex flex-col items-center justify-center space-y-3 text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
            <span className="text-xs">กำลังตรวจสอบ agy CLI และโควตา...</span>
          </div>
        ) : (
          <div className="space-y-5 mt-5">
            {/* No Auto-Fallback Policy Notice */}
            <div className="flex items-start space-x-2.5 p-3 rounded-xl bg-amber-950/30 border border-amber-800/50 text-amber-200 text-[11px] leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>นโยบายความปลอดภัย:</strong> ระบบจะ <strong>ไม่ Fallback อัตโนมัติไปหา Gemini API</strong>{' '}
                หากโควตา <code className="font-mono text-amber-300">agy</code> ใกล้เต็มจะแจ้งเตือน และเมื่อหมดโควตาจะหยุดคิวชั่วคราวทันที
              </span>
            </div>

            {/* Provider Selector */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                ผู้ให้บริการ LLM (Extraction)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setProvider('agy-cli')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    provider === 'agy-cli'
                      ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm shadow-indigo-500/20'
                      : 'bg-slate-800/50 border-slate-700/60 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="flex items-center space-x-1.5 text-xs font-semibold">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Antigravity CLI (agy)</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                      แนะนำ
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    ใช้ Google OAuth บนเครื่อง Mac (ไม่ใช้ API Key)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setProvider('gemini-api')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    provider === 'gemini-api'
                      ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm shadow-indigo-500/20'
                      : 'bg-slate-800/50 border-slate-700/60 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center space-x-1.5 text-xs font-semibold mb-1">
                    <Zap className="w-3.5 h-3.5" />
                    <span>Gemini API (Key)</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    ยิง HTTP ด้วย API Key (สลับเองเมื่อต้องการ)
                  </p>
                </button>
              </div>
            </div>

            {/* Circuit Breaker Banner */}
            {circuit?.paused && (
              <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-700/70 text-rose-200 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-rose-300 flex items-center space-x-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Circuit Breaker กำลังหยุดคิวชั่วคราว ({circuit.remainingSeconds} วิ)</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleClearCircuit}
                    disabled={isClearingCircuit}
                    className="flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-rose-100 border border-rose-500/50 text-[11px] font-medium"
                  >
                    {isClearingCircuit ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                    <span>ปลดล็อก</span>
                  </button>
                </div>
                {circuit.reason && <p className="text-[11px] text-rose-200/90">{circuit.reason}</p>}
              </div>
            )}

            {/* agy Login & Quota Panel */}
            {provider === 'agy-cli' && (
              <div className="p-4 rounded-xl bg-slate-800/50 border border-slate-700/60 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 text-xs">
                    {login?.signedIn ? (
                      <>
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="text-emerald-300 font-medium">
                          ล็อกอินแล้ว: <span className="font-mono">{login.account}</span>
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="text-rose-300 font-medium">
                          {data?.agy?.installed
                            ? 'ยังไม่ได้ล็อกอิน agy — รันคำสั่ง `agy login` ใน Terminal'
                            : 'ไม่พบ agy CLI บนเครื่องนี้'}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      fetchSettings(true);
                      fetchModels(true);
                    }}
                    disabled={isRefreshingModels}
                    className="p-1.5 rounded-lg bg-slate-700/60 hover:bg-slate-700 text-slate-300 transition-colors"
                    title="รีเฟรชสถานะและโควตา"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingModels ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {/* Quota Bars */}
                {quota && (
                  <div className="space-y-2.5 pt-1">
                    {quota.status === 'warning' && (
                      <div className="p-2 rounded-lg bg-amber-950/50 border border-amber-700/60 text-amber-200 text-[11px]">
                        {quota.message}
                      </div>
                    )}
                    {quota.status === 'exhausted' && (
                      <div className="p-2 rounded-lg bg-rose-950/50 border border-rose-700/60 text-rose-200 text-[11px]">
                        {quota.message}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-400">โควตา 5 ชั่วโมง</span>
                          <span className="font-mono text-slate-200">
                            {quota.fiveHourPercent !== null ? `${quota.fiveHourPercent}%` : '-'}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                          <div
                            className={`h-full transition-all ${barColor(quota.fiveHourPercent, quotaWarningPercent)}`}
                            style={{ width: `${Math.max(0, Math.min(100, quota.fiveHourPercent ?? 0))}%` }}
                          />
                        </div>
                        <p className="text-[10px] text-slate-500">
                          รีเซ็ต: {formatResetTime(quota.fiveHourResetTime)}
                        </p>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-400">โควตารายสัปดาห์</span>
                          <span className="font-mono text-slate-200">
                            {quota.weeklyPercent !== null ? `${quota.weeklyPercent}%` : '-'}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-900 overflow-hidden">
                          <div
                            className={`h-full transition-all ${barColor(quota.weeklyPercent, quotaWarningPercent)}`}
                            style={{ width: `${Math.max(0, Math.min(100, quota.weeklyPercent ?? 0))}%` }}
                          />
                        </div>
                        <p className="text-[10px] text-slate-500">
                          รีเซ็ต: {formatResetTime(quota.weeklyResetTime)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {data?.agy?.usageError && (
                  <p className="text-[11px] text-amber-300">ดึงโควตาไม่ได้: {data.agy.usageError}</p>
                )}
              </div>
            )}

            {/* Model Selection */}
            {provider === 'agy-cli' ? (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-300">
                      โมเดล `agy` (ดึงจาก <code className="font-mono text-indigo-300">agy models</code>)
                    </label>
                    <button
                      type="button"
                      onClick={() => fetchModels(true)}
                      disabled={isRefreshingModels}
                      className="flex items-center space-x-1 text-[11px] text-indigo-300 hover:text-indigo-200"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshingModels ? 'animate-spin' : ''}`} />
                      <span>รีเฟรชรายชื่อโมเดล</span>
                    </button>
                  </div>
                  <select
                    value={agyModel}
                    onChange={(e) => setAgyModel(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                  >
                    {models.length === 0 && (
                      <option value={agyModel}>{agyModel} (กำลังโหลด/ใช้งานค่าเดิม)</option>
                    )}
                    {geminiModels.length > 0 && (
                      <optgroup label="Gemini Models">
                        {geminiModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {thirdPartyModels.length > 0 && (
                      <optgroup label="Claude & GPT Models">
                        {thirdPartyModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {modelsError && <p className="text-[11px] text-rose-300 mt-1">{modelsError}</p>}
                  <p className="text-[10px] text-slate-500 mt-1">
                    แนะนำ <code className="font-mono">gemini-helium-low</code> สำหรับจัดหมวดหมู่ (เร็วและประหยัดโควตาที่สุด)
                  </p>
                </div>

                {/* Quota Threshold & Auto-Clean */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-700/50">
                    <div className="flex justify-between items-center text-[11px] mb-1.5">
                      <span className="text-slate-300 font-medium">แจ้งเตือนเมื่อโควตา ≤</span>
                      <span className="font-mono text-amber-300 font-bold">{quotaWarningPercent}%</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={80}
                      step={5}
                      value={quotaWarningPercent}
                      onChange={(e) => setQuotaWarningPercent(Number(e.target.value))}
                      className="w-full accent-amber-400"
                    />
                  </div>

                  <label className="p-3 rounded-xl bg-slate-800/40 border border-slate-700/50 flex items-center justify-between cursor-pointer">
                    <div className="pr-2">
                      <span className="block text-[11px] font-medium text-slate-300">
                        ล้างประวัติ conversation อัตโนมัติ
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        ป้องกันพื้นที่ดิสก์ Mac เต็ม
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoCleanConversation}
                      onChange={(e) => setAutoCleanConversation(e.target.checked)}
                      className="w-4 h-4 accent-indigo-500"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  ชื่อโมเดล Gemini API
                </label>
                <input
                  type="text"
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  placeholder="gemini-3.8-flash"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            )}

            {/* Read-only Embedding Info Card */}
            <div className="p-3.5 rounded-xl bg-slate-800/30 border border-slate-700/50 flex items-center justify-between gap-3">
              <div className="flex items-center space-x-2.5">
                <Database className="w-4 h-4 text-cyan-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-200">
                    Vector Embedding (Semantic Search)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    <code className="font-mono text-cyan-300">{data?.embedding?.model ?? 'gemini-embedding-2'}</code>{' '}
                    ({data?.embedding?.dimensions ?? 768}-dim, Gemini API) — ไม่เปลี่ยนเพื่อค้นข้อมูลเก่า 10,000+ รายการได้
                  </p>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 border ${
                  data?.embedding?.configured
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-300'
                }`}
              >
                {data?.embedding?.configured ? 'API Key พร้อม' : 'ไม่พบ API Key'}
              </span>
            </div>

            {/* Test Result Preview */}
            {testResult && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                  testResult.ok
                    ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-100'
                    : 'bg-rose-950/40 border-rose-700/60 text-rose-100'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold flex items-center space-x-1.5">
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                    )}
                    <span>{testResult.ok ? 'ทดสอบสำเร็จ' : 'ทดสอบไม่สำเร็จ'}</span>
                  </span>
                  <span className="font-mono text-[11px] opacity-80">
                    {testResult.provider} / {testResult.model} • {(testResult.durationMs / 1000).toFixed(2)}s
                  </span>
                </div>
                {testResult.ok && testResult.result && (
                  <pre className="p-2.5 rounded-lg bg-slate-950/70 text-[11px] font-mono overflow-x-auto text-emerald-200">
                    {JSON.stringify(testResult.result, null, 2)}
                  </pre>
                )}
                {!testResult.ok && testResult.error && (
                  <p className="text-[11px] text-rose-200">{testResult.error}</p>
                )}
              </div>
            )}

            {/* Status Message */}
            {statusMessage && (
              <div
                className={`p-2.5 rounded-xl text-xs border ${
                  statusMessage.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-rose-950/40 border-rose-700/60 text-rose-200'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            {/* Footer Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={handleTest}
                disabled={isTesting}
                className="flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-indigo-500/40 transition-colors disabled:opacity-50"
              >
                {isTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                <span>{isTesting ? 'กำลังทดสอบ...' : 'ทดสอบ LLM'}</span>
              </button>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/30 disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>บันทึกการตั้งค่า</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
