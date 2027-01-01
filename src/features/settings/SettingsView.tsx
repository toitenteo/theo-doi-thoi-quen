import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  BookDown,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FileText,
  GitCommitHorizontal,
  Moon,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  clearAllDataForFreshStart,
  importLegacyV1Data,
  isLegacyV1Payload,
  seedDemoData,
} from '../../db/legacyImport';
import { db, entryShardPath, markShardsDirty } from '../../db/schema';
import { GitHubSyncProvider } from '../../sync/githubProvider';
import {
  loadGitHubConfig,
  saveGitHubConfig,
  syncManager,
  type SyncStatusSnapshot,
} from '../../sync/syncManager';
import {
  AI_PROVIDER_PRESETS,
  loadAiConfig,
  saveAiConfig,
  type AiProviderId,
} from '../../utils/aiCoach';
import {
  exportEntriesCSV,
  exportFullBackupJSON,
  exportHabitsLogCSV,
  exportMarkdownSnapshot,
  type FullBackupV2,
} from '../../utils/exportData';

interface SettingsViewProps {
  syncStatus: SyncStatusSnapshot;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenExportCenter: () => void;
  onToast: (msg: string) => void;
}

export function SettingsView({
  syncStatus,
  isDark,
  onToggleTheme,
  onOpenExportCenter,
  onToast,
}: SettingsViewProps) {
  const existingCfg = loadGitHubConfig();
  const [owner, setOwner] = useState(existingCfg?.owner ?? 'toitenteo');
  const [repo, setRepo] = useState(existingCfg?.repo ?? 'bujo-data');
  const [branch, setBranch] = useState(existingCfg?.branch ?? 'main');
  const [token, setToken] = useState(existingCfg?.token ?? '');
  const [autoSync, setAutoSync] = useState(existingCfg?.autoSync ?? true);
  const [syncMedia, setSyncMedia] = useState(existingCfg?.syncMedia !== false);
  const [showToken, setShowToken] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // BYOK AI Review Coach config (stored locally only)
  const existingAi = loadAiConfig();
  const [aiProvider, setAiProvider] = useState<AiProviderId>(existingAi?.provider ?? 'deepseek');
  const [aiModel, setAiModel] = useState(
    existingAi?.model ?? AI_PROVIDER_PRESETS.deepseek.defaultModel
  );
  const [aiKey, setAiKey] = useState(existingAi?.apiKey ?? '');
  const [aiCustomEndpoint, setAiCustomEndpoint] = useState(existingAi?.customEndpoint ?? '');
  const [showAiKey, setShowAiKey] = useState(false);
  const [aiSaved, setAiSaved] = useState(Boolean(existingAi?.apiKey));

  // QR quick transfer to phone
  const [showQr, setShowQr] = useState(false);
  const [includeTokenInQr, setIncludeTokenInQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!showQr) return;
    const payload: Record<string, string | boolean> = { owner, repo, branch, syncMedia };
    if (includeTokenInQr && token) {
      payload.token = token;
    }
    const encoded = encodeURIComponent(JSON.stringify(payload));
    const url = `${window.location.origin}${window.location.pathname}#sync-setup=${encoded}`;
    void QRCode.toDataURL(url, { width: 220, margin: 2 }).then(setQrDataUrl);
  }, [showQr, includeTokenInQr, owner, repo, branch, token, syncMedia]);

  const handleTestConnection = async () => {
    if (!owner.trim() || !repo.trim() || !token.trim()) {
      setTestResult({ ok: false, text: 'Vui lòng nhập đầy đủ Owner, tên Repo Private và Fine-Grained PAT.' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    const provider = new GitHubSyncProvider({ owner, repo, branch, token, autoSync, syncMedia });
    const res = await provider.testConnection();
    setTesting(false);
    if (res.ok) {
      setTestResult({
        ok: true,
        text: `Kết nối thành công tới ${res.repoFullName} (${res.isPrivate ? 'Private — an toàn' : 'Cảnh báo: repo đang Public!'})`,
      });
    } else {
      setTestResult({ ok: false, text: res.error || 'Không thể kết nối' });
    }
  };

  const handleSaveAndSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!owner.trim() || !repo.trim() || !token.trim()) {
      onToast('Cần nhập đủ Owner, Repo và Token');
      return;
    }
    saveGitHubConfig({
      owner: owner.trim(),
      repo: repo.trim(),
      branch: branch.trim() || 'main',
      token: token.trim(),
      autoSync,
      syncMedia,
    });
    const ok = await syncManager.syncNow('pull-and-push');
    onToast(ok ? 'Đã lưu cấu hình & đồng bộ thành công!' : 'Đã lưu cấu hình nhưng đồng bộ gặp lỗi');
  };

  const handleDisconnect = () => {
    saveGitHubConfig(null);
    setToken('');
    setTestResult(null);
    onToast('Đã ngắt kết nối GitHub Sync (dữ liệu trên máy vẫn còn nguyên)');
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);

      // Detect v2 Full Backup
      if (
        parsed &&
        typeof parsed === 'object' &&
        (parsed as Partial<FullBackupV2>).schemaVersion === 2
      ) {
        const v2 = parsed as FullBackupV2;
        const dirtySet = new Set<string>(['meta/habits.json', 'meta/goals.json']);
        await db.transaction(
          'rw',
          [
            db.habits,
            db.habitLogs,
            db.entries,
            db.goals,
            db.keyResults,
            db.reviews,
            db.diaryEntries,
            db.mediaBlobs,
          ],
          async () => {
            if (Array.isArray(v2.habits)) await db.habits.bulkPut(v2.habits);
            if (Array.isArray(v2.habitLogs)) {
              await db.habitLogs.bulkPut(v2.habitLogs);
              v2.habitLogs.forEach((l) => dirtySet.add(`logs/${l.monthKey}.json`));
            }
            if (Array.isArray(v2.entries)) {
              await db.entries.bulkPut(v2.entries);
              v2.entries.forEach((entry) => dirtySet.add(entryShardPath(entry)));
            }
            if (Array.isArray(v2.goals)) await db.goals.bulkPut(v2.goals);
            if (Array.isArray(v2.keyResults)) await db.keyResults.bulkPut(v2.keyResults);
            if (Array.isArray(v2.reviews)) {
              await db.reviews.bulkPut(v2.reviews);
              v2.reviews.forEach((r) => dirtySet.add(`plans/reviews-${r.yearKey}.json`));
            }
            if (Array.isArray(v2.diaryEntries)) {
              await db.diaryEntries.bulkPut(v2.diaryEntries);
              v2.diaryEntries.forEach((d) => dirtySet.add(`diary/${d.monthKey}.json`));
            }
            if (Array.isArray(v2.mediaBlobs)) {
              await db.mediaBlobs.bulkPut(v2.mediaBlobs);
              v2.mediaBlobs.forEach((m) => {
                const ext = m.mimeType === 'image/webp' ? 'webp' : 'jpg';
                dirtySet.add(`media/${m.monthKey}/${m.id}.${ext}`);
              });
            }
          }
        );
        await markShardsDirty(Array.from(dirtySet));
        onToast('Đã khôi phục bản sao lưu BuJoHabit v2 (kèm Nhật ký & Ảnh)!');
        return;
      }

      // Detect Legacy v1 Backup (from original index.html)
      if (isLegacyV1Payload(parsed)) {
        const stats = await importLegacyV1Data(parsed, { replaceExisting: false });
        onToast(
          `Đã nhập từ bản v1: ${stats.habitsCount} thói quen, ${stats.logsCount} lượt check-in, ${stats.entriesCount} việc.`
        );
        return;
      }

      onToast('File JSON không đúng định dạng v1 hoặc v2');
    } catch {
      onToast('Không thể đọc file JSON. Vui lòng kiểm tra lại tệp.');
    }
  };

  return (
    <div className="stack-md">
      {/* 1. GitHub Private Repo Sync */}
      <section className="paper-card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="section-title">
              <Cloud size={16} /> Đồng bộ GitHub Private Repo (Zero-Server)
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Dữ liệu lưu dưới dạng JSON phân mảnh theo tháng trong repo Private riêng của bạn, đồng bộ tự động
              bằng 1 commit nguyên tử.
            </p>
          </div>
          <span className="pill">
            <span className={`sync-dot ${syncStatus.phase}`} />
            {syncStatus.phase === 'synced'
              ? 'Đã đồng bộ'
              : syncStatus.phase === 'syncing'
                ? 'Đang đồng bộ...'
                : syncStatus.phase === 'error'
                  ? 'Lỗi đồng bộ'
                  : syncStatus.phase === 'idle'
                    ? 'Sẵn sàng'
                    : 'Chưa kết nối'}
          </span>
        </div>

        <div className="paper-card-subtle" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
          <div className="row-gap" style={{ fontWeight: 700, color: 'var(--ink-primary)', marginBottom: 4 }}>
            <ShieldCheck size={14} color="var(--accent-sage)" /> Cách thiết lập an toàn (tách biệt khỏi repo code public):
          </div>
          <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
            <li>
              Tạo 1 <strong>Private Repository</strong> mới trên GitHub (ví dụ: <code className="mono">bujo-data</code>).
            </li>
            <li>
              Vào GitHub → <em>Settings → Developer settings → Fine-grained tokens</em> → tạo token chỉ cấp quyền{' '}
              <strong>Contents: Read and write</strong> cho duy nhất repo <code className="mono">bujo-data</code>.
            </li>
            <li>
              Dán token vào ô bên dưới — token chỉ lưu cục bộ trên trình duyệt của thiết bị này, không bao giờ gửi ra
              ngoài GitHub.
            </li>
          </ol>
        </div>

        <form onSubmit={handleSaveAndSync} className="stack-sm">
          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="gh-owner">GitHub Username / Owner</label>
              <input
                id="gh-owner"
                className="input mono"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder="toitenteo"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="gh-repo">Tên Private Repo dữ liệu</label>
              <input
                id="gh-repo"
                className="input mono"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="bujo-data"
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="gh-token">Fine-Grained PAT</label>
              <div className="row-gap">
                <input
                  id="gh-token"
                  type={showToken ? 'text' : 'password'}
                  className="input mono"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="github_pat_..."
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="btn btn-icon"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label="Hiện/ẩn token"
                >
                  {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
            <div>
              <label className="field-label" htmlFor="gh-branch">Nhánh (Branch)</label>
              <input
                id="gh-branch"
                className="input mono"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
              />
            </div>
          </div>

          <label className="row-gap" style={{ fontSize: 12.5, cursor: 'pointer', marginTop: 2 }}>
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
            />
            <span>Auto-sync thông minh (tự pull khi mở app, gom thay đổi rồi push sau 8 giây)</span>
          </label>

          <label className="row-gap" style={{ fontSize: 12.5, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={syncMedia}
              onChange={(e) => setSyncMedia(e.target.checked)}
            />
            <span>Đồng bộ ảnh nhật ký lên thư mục <code className="mono">media/</code> trên repo Private (ảnh đã nén nhẹ ~100–200KB)</span>
          </label>

          {testResult && (
            <div
              className="paper-card-subtle"
              style={{
                padding: '8px 10px',
                fontSize: 12,
                color: testResult.ok ? 'var(--accent-sage)' : 'var(--accent-danger)',
                background: testResult.ok ? 'var(--bg-sage-soft)' : 'var(--bg-accent-soft)',
              }}
            >
              {testResult.ok && <CheckCircle2 size={13} style={{ display: 'inline', marginRight: 5 }} />}
              {testResult.text}
            </div>
          )}

          {syncStatus.error && (
            <div style={{ fontSize: 12, color: 'var(--accent-danger)' }}>
              Lỗi gần nhất: {syncStatus.error}
            </div>
          )}

          <div className="row-between" style={{ flexWrap: 'wrap', paddingTop: 4 }}>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={handleTestConnection} disabled={testing}>
                {testing ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={syncStatus.phase === 'syncing'}
              >
                <RefreshCw size={14} /> Lưu &amp; Đồng bộ ngay
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setShowQr((v) => !v)}
                title="Quét mã QR để nạp cấu hình sang điện thoại"
              >
                <QrCode size={14} /> QR sang điện thoại
              </button>
            </div>

            {existingCfg && (
              <button type="button" className="btn btn-danger btn-sm" onClick={handleDisconnect}>
                Ngắt kết nối
              </button>
            )}
          </div>
        </form>

        {/* QR Quick Setup Panel */}
        {showQr && (
          <div className="paper-card-subtle stack-sm" style={{ alignItems: 'center', textAlign: 'center' }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Quét QR trên điện thoại để nạp nhanh cấu hình repo</div>
            <label className="row-gap" style={{ fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeTokenInQr}
                onChange={(e) => setIncludeTokenInQr(e.target.checked)}
              />
              <span>Kèm luôn PAT trong QR (chỉ bật khi ở không gian riêng tư)</span>
            </label>
            {qrDataUrl && (
              <img
                src={qrDataUrl}
                alt="QR cấu hình đồng bộ GitHub"
                style={{ width: 196, height: 196, borderRadius: 10, border: '1px solid var(--border-hairline)' }}
              />
            )}
          </div>
        )}

        {/* Recent GitHub Commits */}
        {syncStatus.recentCommits.length > 0 && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)', marginBottom: 6 }}>
              Lịch sử commit đồng bộ gần nhất:
            </div>
            <div className="stack-sm">
              {syncStatus.recentCommits.map((c) => (
                <div
                  key={c.sha}
                  className="row-between"
                  style={{ padding: '6px 9px', background: 'var(--bg-subtle)', borderRadius: 8, fontSize: 12 }}
                >
                  <span className="row-gap" style={{ minWidth: 0 }}>
                    <GitCommitHorizontal size={13} color="var(--accent-sage)" />
                    <code className="mono" style={{ color: 'var(--ink-muted)' }}>{c.sha}</code>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.message}
                    </span>
                  </span>
                  {c.date && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', flexShrink: 0 }}>
                      {new Date(c.date).toLocaleString('vi-VN')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. AI Review Coach (BYOK — local only) */}
      <section className="paper-card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h3 className="section-title" style={{ fontSize: 15 }}>
              <Sparkles size={15} /> AI Nhận xét định kỳ (BYOK)
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Tự nhập API Key để AI phân tích thói quen, việc dời nhiều lần và gợi ý trọng tâm ở mục{' '}
              <strong>Kế hoạch → Tổng kết</strong>.
            </p>
          </div>
          <span className="pill">
            <span className={`sync-dot ${aiSaved ? 'synced' : 'unconfigured'}`} />
            {aiSaved ? `${AI_PROVIDER_PRESETS[aiProvider].label} · Đã lưu` : 'Chưa cấu hình'}
          </span>
        </div>

        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (!aiKey.trim()) {
              onToast('Vui lòng nhập API Key trước khi lưu');
              return;
            }
            if (aiProvider === 'custom' && !aiCustomEndpoint.trim()) {
              onToast('Vui lòng nhập Endpoint URL cho nhà cung cấp Custom');
              return;
            }
            saveAiConfig({
              provider: aiProvider,
              apiKey: aiKey.trim(),
              model: aiModel.trim() || AI_PROVIDER_PRESETS[aiProvider].defaultModel,
              customEndpoint: aiCustomEndpoint.trim(),
            });
            setAiSaved(true);
            onToast(`Đã lưu cấu hình AI (${AI_PROVIDER_PRESETS[aiProvider].label})`);
          }}
        >
          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="ai-provider">
                Nhà cung cấp AI
              </label>
              <select
                id="ai-provider"
                className="select"
                value={aiProvider}
                onChange={(e) => {
                  const next = e.target.value as AiProviderId;
                  setAiProvider(next);
                  setAiModel(AI_PROVIDER_PRESETS[next].defaultModel);
                }}
              >
                {Object.values(AI_PROVIDER_PRESETS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label" htmlFor="ai-model">
                Model
              </label>
              <input
                id="ai-model"
                className="input mono"
                list="ai-model-suggestions"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                placeholder={AI_PROVIDER_PRESETS[aiProvider].defaultModel}
              />
              <datalist id="ai-model-suggestions">
                {AI_PROVIDER_PRESETS[aiProvider].suggestedModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
          </div>

          {aiProvider === 'custom' && (
            <div>
              <label className="field-label" htmlFor="ai-endpoint">
                Endpoint URL (chuẩn OpenAI `/chat/completions`)
              </label>
              <input
                id="ai-endpoint"
                className="input mono"
                value={aiCustomEndpoint}
                onChange={(e) => setAiCustomEndpoint(e.target.value)}
                placeholder="https://api.example.com/v1/chat/completions"
              />
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="ai-key">
              API Key ({AI_PROVIDER_PRESETS[aiProvider].label})
            </label>
            <div className="row-gap">
              <input
                id="ai-key"
                type={showAiKey ? 'text' : 'password'}
                className="input mono"
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
                placeholder={AI_PROVIDER_PRESETS[aiProvider].keyPlaceholder}
                autoComplete="off"
              />
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => setShowAiKey((v) => !v)}
                aria-label="Hiện/ẩn API Key"
              >
                {showAiKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--ink-muted)' }}>
              API Key chỉ lưu cục bộ trên trình duyệt này, không bao giờ đồng bộ lên GitHub.
            </p>
          </div>

          <div className="row-between" style={{ paddingTop: 2 }}>
            <button type="submit" className="btn btn-primary btn-sm">
              Lưu cấu hình AI
            </button>
            {aiSaved && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  saveAiConfig(null);
                  setAiKey('');
                  setAiSaved(false);
                  onToast('Đã xóa API Key khỏi thiết bị này');
                }}
              >
                Xóa API Key
              </button>
            )}
          </div>
        </form>
      </section>

      {/* 3. Appearance */}
      <section className="paper-card row-between">
        <div>
          <h3 className="section-title" style={{ fontSize: 15 }}>
            {isDark ? <Moon size={15} /> : <Sun size={15} />} Giao diện giấy Bullet Journal
          </h3>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--ink-muted)' }}>
            Đang dùng: <strong>{isDark ? 'Chế độ Tối (Nocturnal Ink)' : 'Chế độ Sáng (Warm Archival Paper)'}</strong>
          </p>
        </div>
        <button type="button" className="btn" onClick={onToggleTheme}>
          {isDark ? <Sun size={14} /> : <Moon size={14} />} Chuyển sang {isDark ? 'Sáng' : 'Tối'}
        </button>
      </section>

      {/* 3. Backup, Export & Legacy V1 Migration */}
      <section className="paper-card stack-sm">
        <h3 className="section-title" style={{ fontSize: 15 }}>
          Sao lưu, Di trú từ bản v1 &amp; Xuất dữ liệu
        </h3>
        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          Hỗ trợ nhập trực tiếp file JSON xuất từ bản <code className="mono">index.html</code> cũ hoặc bản sao
          lưu v2 đầy đủ.
        </p>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportFile(f);
            e.target.value = '';
          }}
        />

        <div className="export-highlight-banner" style={{ marginTop: 4 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
              Trung tâm Xuất Sổ (Excel 7 tab &amp; Sổ tay A4/A5)
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Xuất file BuJo <code>.xlsx</code> đầy đủ công thức &amp; dropdown hoặc Sổ tay HTML/PDF dạng giấy
              (có trang viết tay trống).
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onOpenExportCenter}
          >
            <BookDown size={14} /> Mở Trung tâm Xuất Sổ
          </button>
        </div>

        <div className="row-gap" style={{ flexWrap: 'wrap', marginTop: 4 }}>
          <button type="button" className="btn" onClick={() => fileInputRef.current?.click()}>
            <Upload size={14} /> Nhập JSON (v1 hoặc v2)
          </button>
          <button type="button" className="btn" onClick={() => void exportFullBackupJSON()}>
            <Download size={14} /> Xuất Backup JSON v2
          </button>
          <button type="button" className="btn" onClick={() => void exportHabitsLogCSV()}>
            <Download size={14} /> Xuất CSV Thói quen
          </button>
          <button type="button" className="btn" onClick={() => void exportEntriesCSV()}>
            <Download size={14} /> Xuất CSV Việc &amp; Nhật ký
          </button>
          <button type="button" className="btn" onClick={() => void exportMarkdownSnapshot()}>
            <FileText size={14} /> Xuất Markdown (.md)
          </button>
        </div>
      </section>

      {/* 4. Reset / Demo Data */}
      <section className="paper-card row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h3 className="section-title" style={{ fontSize: 15 }}>Quản lý dữ liệu cục bộ</h3>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--ink-muted)' }}>
            Dữ liệu được lưu bền vững bằng IndexedDB (Dexie.js), hoạt động ngay cả khi mất mạng.
          </p>
        </div>
        <div className="row-gap">
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              await seedDemoData();
              onToast('Đã nạp lại bộ dữ liệu mẫu Bullet Journal');
            }}
          >
            <RotateCcw size={13} /> Nạp dữ liệu mẫu
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={async () => {
              if (!window.confirm('Xóa toàn bộ dữ liệu trên trình duyệt này để bắt đầu sổ trắng?')) return;
              await clearAllDataForFreshStart();
              onToast('Đã làm sạch sổ để bắt đầu mới');
            }}
          >
            <Trash2 size={13} /> Xóa sạch dữ liệu
          </button>
        </div>
      </section>
    </div>
  );
}
