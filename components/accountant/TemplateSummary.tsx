import type { Chart } from '../../lib/accountant-template/chart';
import { BookOpen, CircleCheck, CircleHelp, FileSpreadsheet, Landmark, ArrowUpRight } from 'lucide-react';
import styles from './template-review.module.css';

export type Review = {
  chart?: Chart;
  directory?: string;
  instructions: string;
  questions: string[];
  tests: { positive: number; negative: number; replayed: number; attempt: number };
  rules: { vendor: string; pattern: number }[];
  corrections: { vendor: string; pattern: number }[];
  header: string[];
  roles: string[];
  evidence: unknown[][];
  records: number;
  documents: number;
  examples: {
    kind: string;
    examples: string[];
    count: number;
    lines: unknown[][];
    input: Record<string, unknown>;
    csv: string;
  }[];
  version: string;
  versions: string[];
  active?: string;
  start: number;
  saved: boolean;
  id?: string;
  csvId?: string;
  posted: number;
  pending: boolean;
};

export default function TemplateSummary({ result: r }: { result: Review }) {
  const { tests, chart, questions } = r;
  const observed = chart?.entries.filter((entry) => entry[3]).length ?? 0;
  const active = r.active === r.version;
  return (
    <>
      <header className={styles.header}>
        <FileSpreadsheet size={18} />
        <strong>Template analysis</strong>
        <span className={active ? styles.active : styles.preview}>{active ? 'Active' : 'Preview only'}</span>
      </header>
      <dl className={styles.metrics}>
        {Object.entries({
          Columns: r.header.length,
          Rows: r.records,
          Documents: r.documents,
          Patterns: r.examples.length,
        }).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.report}>
        {r.id ? (
          <a target="_blank" rel="noreferrer" href={'https://docs.google.com/spreadsheets/d/' + r.id + '/edit'}>
            Company report <ArrowUpRight />
          </a>
        ) : (
          'Report not created yet'
        )}
        {r.csvId && (
          <a target="_blank" rel="noreferrer" href={'https://drive.google.com/open?id=' + r.csvId}>
            CSV <ArrowUpRight />
          </a>
        )}
        <span>· {r.posted} posted</span>
        {r.pending && <strong className={styles.attention}>Pending reconciliation</strong>}
      </div>
      <details>
        <summary>
          <CircleCheck className={styles.good} />
          Tests passed{' '}
          <small>
            {tests.positive + tests.negative} tests · {tests.replayed} groups replayed
          </small>
        </summary>
        <div className={styles.content}>
          {tests.positive} example tests and {tests.negative} rejection tests passed on attempt {tests.attempt}.
          Reproduced {tests.replayed} historical groups.
        </div>
      </details>
      {chart && (
        <details>
          <summary>
            <Landmark />
            Chart of accounts{' '}
            <small>
              {chart.country} · {chart.entries.length} codes
            </small>
          </summary>
          <div className={styles.content}>
            <p>{chart.basis}</p>
            {chart.reference && (
              <a href={chart.reference.url} target="_blank" rel="noreferrer">
                {chart.reference.framework} · {chart.reference.edition} <ArrowUpRight />
              </a>
            )}
            {r.directory && (
              <a
                target="_blank"
                rel="noreferrer"
                href={'https://docs.google.com/spreadsheets/d/' + r.directory + '/edit'}
              >
                Open account directory <ArrowUpRight />
              </a>
            )}
            <strong>
              {observed} observed in company data · {chart.entries.length - observed} reference only
            </strong>
            <div className={styles.scroll}>
              <table>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Company use (inferred)</th>
                    <th>Reference</th>
                    <th>Seen</th>
                  </tr>
                </thead>
                <tbody>
                  {chart.entries.map(([code, use, ref, n]) => (
                    <tr key={code}>
                      <td>{code}</td>
                      <td>{use || '—'}</td>
                      <td>{ref || '—'}</td>
                      <td>{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}
      <details>
        <summary>
          <BookOpen />
          How the skill reads invoices
        </summary>
        <div className={styles.content}>
          <p style={{ whiteSpace: 'pre-wrap' }}>{r.instructions}</p>
        </div>
      </details>
      {!!questions.length && (
        <details className={styles.questions}>
          <summary>
            <CircleHelp />
            Review questions
            <small>
              {questions.length} {questions.length === 1 ? 'question' : 'questions'}
            </small>
          </summary>
          <ol>
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
