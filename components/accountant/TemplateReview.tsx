'use client';
import { useState, useRef, useEffect } from 'react';
import { progressMime, readTemplateResult, type TemplateProgress } from '@/lib/accountant-template/progress';
import TemplateProgressPanel from './TemplateProgressPanel';

import { FileUp, ScanLine, RotateCw, Table2, ShieldCheck, Info } from 'lucide-react';
import TemplateSummary, { type Review } from './TemplateSummary';
import styles from './template-review.module.css';

export default function TemplateReview({
  accountId,
  slug,
  groupId,
  provider,
  needsProvider,
  saving,
  onBusy,
  url,
  accountCodesUrl,
  onSource,
}: {
  accountId: string;
  slug: string;
  groupId: string;
  provider?: string;
  needsProvider?: boolean;
  saving: boolean;
  onBusy: (value: boolean) => void;
  url: string;
  accountCodesUrl?: string;
  onSource: (url: string) => void;
}) {
  const [result, setResult] = useState<Review>();
  const [progress, setProgress] = useState<TemplateProgress>();
  const busy = !!progress || saving;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onBusy(false);
    };
  }, [onBusy]);
  const [error, setError] = useState('');
  const [start, setStart] = useState('1');
  const [vendor, setVendor] = useState('');
  const [index, setIndex] = useState(0);
  async function run(
    action: 'analyze' | 'relearn' | 'upload' | 'activate' | 'vendor',
    extra: Record<string, unknown> = {},
  ) {
    setError('');
    onBusy(true);
    setProgress({ stage: action === 'analyze' || action === 'relearn' ? 'starting' : action });
    try {
      const response = await fetch('/api/accountant/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: progressMime },
        body: JSON.stringify({ accountId, slug, groupId, provider, url, accountCodesUrl, action, start: Number(start), ...extra }),
      });
      const data = await readTemplateResult(response, setProgress);
      if (!mounted.current) return;
      if (!response.ok) throw Error(data.error || 'Could not read template.');
      if (data.url) {
        onSource(data.url);
        return;
      }
      setResult(data);
      if (action !== 'vendor') setIndex(0);
      if (data.active) setStart(String(data.start));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Template unavailable.');
    } finally {
      setProgress(undefined);
      if (mounted.current) onBusy(false);
    }
  }
  const picker = useRef<HTMLInputElement>(null);
  const example = result?.examples[index];
  return (
    <section className={`accountant-field wide ${styles.review}`}>
      <div className={styles.notice}>
        <ShieldCheck size={16} aria-hidden />
        <div>
          <strong>Read-only template</strong> · The first posting creates a separate Sheet and CSV in the company
          Drive folder.
          <div>Analysis and saving send headers and up to 250 sample rows to your AI provider.</div>
          <details>
            <summary>How account lookup works</summary>
            For ledgers, Codex searches public sources using country and language codes. Activation saves a
            separate account directory in Drive.
          </details>
        </div>
      </div>
      <div className={styles.toolbar}>
        <button
          type="button"
          className="accountant-secondary-btn"
          disabled={busy || !slug}
          onClick={() => picker.current?.click()}
        >
          <FileUp size={14} />
          Upload CSV or XLSX
        </button>
        <input
          hidden
          ref={picker}
          type="file"
          aria-label="Upload a CSV or XLSX template"
          accept=".csv,.xlsx"
          disabled={busy || !slug}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            event.target.value = '';
            if (file.size > 2000000) {
              setError('Select a file under 2 MB.');
              return;
            }
            const reader = new FileReader();
            reader.onerror = () => setError('Could not read the selected file.');
            reader.onload = () =>
              void run('upload', { name: file.name, bytes: String(reader.result).split(',')[1] });
            reader.readAsDataURL(file);
          }}
        />
        <button
          className={styles.analyze}
          type="button"
          disabled={busy || !url || !slug || needsProvider}
          onClick={() => run('analyze')}
        >
          <ScanLine size={14} />
          Analyze template
        </button>
        {result && (
          <button
            disabled={busy}
            className="accountant-secondary-btn"
            type="button"
            onClick={() => run('relearn')}
          >
            <RotateCw size={13} />
            Regenerate skill
          </button>
        )}
      </div>
      {progress && <TemplateProgressPanel progress={progress} />}
      {error && (
        <div role="alert" className="accountant-form-message error">
          {error}
        </div>
      )}
      {result && example && (
        <>
          <div className={styles.card}>
            <TemplateSummary result={result} />
            <details>
              <summary>
                <Table2 />
                Posting patterns <small>{result.examples.length} patterns</small>
              </summary>
              <div className={styles.content}>
                <select
                  aria-label="Posting pattern"
                  value={index}
                  onChange={(event) => setIndex(Number(event.target.value))}
                >
                  {result.examples.map((e, i) => (
                    <option key={i} value={i}>
                      {i + 1}. {e.kind} · {e.count} examples
                    </option>
                  ))}
                </select>
                <span>{example.examples[0]}</span>
                <div className={styles.scroll}>
                  <table>
                    <thead>
                      <tr>
                        <th>Column</th>
                        <th>Source</th>
                        <th>Observed</th>
                        {example.lines.map((_, i) => (
                          <th key={i}>Line {i + 1}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.header.map((h, j) => (
                        <tr key={j}>
                          <td>{h}</td>
                          <td>{result.roles[j]}</td>
                          <td>{result.evidence[j].join(', ') || '—'}</td>
                          {example.lines.map((r, i) => (
                            <td key={i}>{String(r[j] ?? '—')}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <details>
                  <summary>AI test input and expected CSV · synthetic example</summary>
                  <pre style={{ overflow: 'auto' }}>{JSON.stringify(example.input, null, 2)}</pre>
                  <pre style={{ overflow: 'auto' }}>{example.csv}</pre>
                </details>
                {result.active === result.version && (
                  <details>
                    <summary>Remember a vendor for this pattern ({result.rules.length} approved)</summary>
                    <span>
                      Future invoices from this vendor must match the selected pattern. Review exceptions before
                      posting.
                    </span>
                    <input
                      aria-label="Exact vendor"
                      value={vendor}
                      placeholder="Exact vendor name"
                      onChange={(e) => setVendor(e.target.value)}
                    />
                    <button
                      type="button"
                      className="accountant-secondary-btn"
                      disabled={busy || !vendor.trim()}
                      onClick={() => run('vendor', { version: result.version, pattern: index, vendor })}
                    >
                      Remember pattern {index + 1}
                    </button>
                    {result.corrections
                      .filter((c) => !result.rules.some((r) => r.vendor === c.vendor))
                      .map((c, i) => (
                        <button
                          className="accountant-secondary-btn"
                          key={i}
                          type="button"
                          disabled={busy}
                          onClick={() => run('vendor', { version: result.version, ...c })}
                        >
                          Apply correction to future invoices · {c.vendor} → {c.pattern + 1}
                        </button>
                      ))}
                    {result.rules.map((rule) => (
                      <button
                        className="accountant-secondary-btn"
                        key={rule.vendor}
                        type="button"
                        disabled={busy}
                        onClick={() => run('vendor', { version: result.version, ...rule, remove: true })}
                      >
                        Forget {rule.vendor} → {rule.pattern + 1}
                      </button>
                    ))}
                  </details>
                )}
              </div>
            </details>
          </div>
          {!result.saved ? (
            <div className={styles.hint}>
              <Info size={14} />
              Save the company to start automatic posting with this tested template.
            </div>
          ) : (
            <>
              {!result.active && (
                <label>
                  First document number
                  <input type="number" value={start} min="1" onChange={(e) => setStart(e.target.value)} />
                </label>
              )}
              {result.active !== result.version && (
                <button
                  type="button"
                  className="accountant-save-btn"
                  disabled={busy || !Number(start)}
                  onClick={() => run('activate', { version: result.version })}
                >
                  {result.chart
                    ? 'Approve patterns and chart, then activate'
                    : 'Approve all patterns and activate'}
                </button>
              )}
              {result.versions
                .filter((v) => v !== result.active && v !== result.version)
                .map((v) => (
                  <button
                    className="accountant-secondary-btn"
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => run('activate', { version: v })}
                  >
                    Restore {v.slice(0, 8)}
                  </button>
                ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
