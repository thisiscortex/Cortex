'use client';

// "Submit to the Cortex App Store" in the release studio's Publish step. The
// builder describes their app and sends the installer links of the release they
// published; thisiscortex stores it as a pending submission for the team to
// review (lib/builder/app-submission.ts). Shown once a release exists.

import { useEffect, useState } from 'react';
import { BadgeCheck, CheckCircle2, CircleSlash, Clock3, Loader2, RefreshCw, Send, Store, TriangleAlert, XCircle } from 'lucide-react';
import styles from './submitToStore.module.css';
import type { BuilderAppSubmission, BuilderJob } from './types';

interface Props {
  targetId: string;
  targetName: string;
  published: { repo: string; tag: string };
  /** The finished job of that release, for its installer file names. */
  job: BuilderJob | null;
  releasePrivate: boolean;
  disabled: boolean;
}

interface Form {
  appName: string;
  description: string;
  free: boolean;
  priceUsd: string;
  macDownloadUrl: string;
  windowsDownloadUrl: string;
  contactEmail: string;
}

const HEADERS = { 'x-cortex-builder-ui': '1', 'Content-Type': 'application/json' };

function latestLink(repo: string, name: string): string {
  return `https://github.com/${repo}/releases/latest/download/${encodeURIComponent(name)}`;
}

/** Installer links of the release: "latest" links, so an approved listing keeps
 *  pointing at the newest build after the next release. */
function installerLinks(repo: string, job: BuilderJob | null): { mac: string; windows: string } {
  const assets = (job?.result?.assets || {}) as Record<string, { name?: unknown } | undefined>;
  const dmg = typeof assets.dmg?.name === 'string' ? assets.dmg.name : null;
  const exe = job?.windows?.state === 'completed'
    ? job.windows.assets.find((entry) => /-Installer\.exe$/i.test(entry.name))?.name
    : typeof assets.exe?.name === 'string' ? assets.exe.name : null;
  return { mac: dmg ? latestLink(repo, dmg) : '', windows: exe ? latestLink(repo, exe) : '' };
}

function emptyForm(targetName: string, links: { mac: string; windows: string }): Form {
  return {
    appName: targetName,
    description: '',
    free: true,
    priceUsd: '',
    macDownloadUrl: links.mac,
    windowsDownloadUrl: links.windows,
    contactEmail: '',
  };
}

function fromSubmission(submission: BuilderAppSubmission): Form {
  return {
    appName: submission.appName,
    description: submission.description,
    free: submission.priceUsd === null,
    priceUsd: submission.priceUsd === null ? '' : String(submission.priceUsd),
    macDownloadUrl: submission.macDownloadUrl || '',
    windowsDownloadUrl: submission.windowsDownloadUrl || '',
    contactEmail: submission.contactEmail,
  };
}

type Status = BuilderAppSubmission['status'];

/** What each review status says to the builder. */
const STATUS_VIEW: Record<Status, { title: string; sub: string; badge: string; tone: string; icon: React.ReactNode }> = {
  pending: {
    title: 'Sent to thisiscortex for review',
    sub: 'The Cortex team reviews it, then lists it in the App Store. Publishing a newer release does not need a new submission.',
    badge: 'Pending review',
    tone: 'pending',
    icon: <Clock3 size={15} aria-hidden />,
  },
  approved: {
    title: 'Approved',
    sub: 'The Cortex team approved your app and will list it in the App Store shortly.',
    badge: 'Approved',
    tone: 'ok',
    icon: <CheckCircle2 size={15} aria-hidden />,
  },
  published: {
    title: 'Live in the Cortex App Store',
    sub: 'Everyone can install it from the App Store. Newer releases reach them through the same download links.',
    badge: 'Published',
    tone: 'ok',
    icon: <BadgeCheck size={15} aria-hidden />,
  },
  rejected: {
    title: 'Not approved',
    sub: 'Fix what the review asks for, then edit and resubmit.',
    badge: 'Not approved',
    tone: 'error',
    icon: <XCircle size={15} aria-hidden />,
  },
  canceled: {
    title: 'Submission canceled',
    sub: 'This submission is no longer under review. Submit again to start a new review.',
    badge: 'Canceled',
    tone: 'muted',
    icon: <CircleSlash size={15} aria-hidden />,
  },
};

function priceLabel(price: number | null): string {
  return price === null ? 'Free' : `$${price.toFixed(2)}`;
}

export function SubmitToStorePanel({ targetId, targetName, published, job, releasePrivate, disabled }: Props) {
  const [submission, setSubmission] = useState<BuilderAppSubmission | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(() => emptyForm(targetName, installerLinks(published.repo, job)));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const checkStatus = () => {
    setChecking(true);
    fetch(`/api/builder/submission?targetId=${encodeURIComponent(targetId)}&refresh=1`, { headers: HEADERS })
      .then((res) => res.json())
      .then((body: { submission?: BuilderAppSubmission | null }) => setSubmission(body.submission || null))
      .catch(() => { /* keep the last known status */ })
      .finally(() => setChecking(false));
  };

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setOpen(false);
    fetch(`/api/builder/submission?targetId=${encodeURIComponent(targetId)}`, { headers: HEADERS })
      .then((res) => res.json())
      .then((body: { submission?: BuilderAppSubmission | null }) => {
        if (cancelled) return;
        setSubmission(body.submission || null);
      })
      .catch(() => { /* the panel still works; it just cannot show a past submission */ })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [targetId]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  const startForm = () => {
    const links = installerLinks(published.repo, job);
    setForm(submission
      ? { ...fromSubmission(submission), macDownloadUrl: submission.macDownloadUrl || links.mac, windowsDownloadUrl: submission.windowsDownloadUrl || links.windows }
      : emptyForm(targetName, links));
    setError(null);
    setOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/builder/submission', {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify({
          targetId,
          appName: form.appName,
          description: form.description,
          free: form.free,
          priceUsd: form.free ? null : form.priceUsd,
          macDownloadUrl: form.macDownloadUrl,
          windowsDownloadUrl: form.windowsDownloadUrl,
          contactEmail: form.contactEmail,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Submission failed (${res.status})`);
      setSubmission(body.submission);
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Submission failed');
    } finally {
      setSending(false);
    }
  };

  if (!loaded) return null;
  const view = submission ? STATUS_VIEW[submission.status] || STATUS_VIEW.pending : null;
  const showStatus = Boolean(submission && view && !open);

  return (
    <section className={styles.panel} aria-label="Submit to the Cortex App Store">
      <header className={styles.head}>
        <span className={styles.mark}><Store size={18} aria-hidden /></span>
        <div className={styles.headText}>
          <span className={styles.eyebrow}>Cortex App Store</span>
          <h3 className={styles.title}>{showStatus ? view!.title : `Submit ${published.tag} to thisiscortex`}</h3>
          <p className={styles.sub}>
            {showStatus ? view!.sub : 'Send your app for review. Once approved, the Cortex team lists it in the App Store for everyone.'}
          </p>
        </div>
        {!open ? (
          <button type="button" className={submission ? styles.secondary : styles.primary} disabled={disabled} onClick={startForm}>
            {!submission ? <><Send size={14} aria-hidden /> Submit app</>
              : submission.status === 'canceled' ? <>Submit again</>
              : submission.status === 'approved' || submission.status === 'published' ? <>Update listing</>
              : <>Edit and resubmit</>}
          </button>
        ) : null}
      </header>

      {showStatus && submission && view ? (
        <div className={styles.status} data-tone={view.tone}>
          <span className={styles.statusIcon}>{view.icon}</span>
          <div className={styles.statusText}>
            <strong>{submission.appName}</strong> · {priceLabel(submission.priceUsd)} · {submission.tag}
            <span className={styles.statusBadge}>{view.badge}</span>
            {submission.reviewNotes ? (
              <span className={styles.notes}><span className={styles.notesLabel}>Review notes</span>{submission.reviewNotes}</span>
            ) : null}
            <span className={styles.statusMeta}>
              Sent {new Date(submission.submittedAt).toLocaleString()} · we reply to {submission.contactEmail}
              {submission.tag === published.tag ? '' : ` · submitted for ${submission.tag}`}
            </span>
          </div>
          <button type="button" className={styles.recheck} disabled={checking} onClick={checkStatus} title="Check the review status now">
            <RefreshCw size={13} className={checking ? styles.spin : undefined} aria-hidden /> Check status
          </button>
        </div>
      ) : null}

      {open ? (
        <form className={styles.form} onSubmit={submit}>
          <label className={styles.field}>
            <span className={styles.label}>App name</span>
            <input value={form.appName} maxLength={60} required onChange={(e) => set('appName', e.target.value)} />
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Description</span>
            <textarea
              value={form.description}
              rows={4}
              minLength={20}
              maxLength={2000}
              required
              placeholder="What the app does and who it is for."
              onChange={(e) => set('description', e.target.value)}
            />
            <span className={styles.counter}>{form.description.trim().length} / 2000</span>
          </label>

          <fieldset className={styles.field}>
            <legend className={styles.label}>Price</legend>
            <div className={styles.priceRow}>
              <div className={styles.segment} role="radiogroup" aria-label="Price">
                <button type="button" role="radio" aria-checked={form.free} data-on={form.free} onClick={() => set('free', true)}>Free</button>
                <button type="button" role="radio" aria-checked={!form.free} data-on={!form.free} onClick={() => set('free', false)}>Paid</button>
              </div>
              {!form.free ? (
                <label className={styles.amount}>
                  <span aria-hidden>$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0.99}
                    max={999}
                    step={0.01}
                    required
                    aria-label="Price in US dollars"
                    placeholder="9.99"
                    value={form.priceUsd}
                    onChange={(e) => set('priceUsd', e.target.value)}
                  />
                  <span className={styles.unit}>USD</span>
                </label>
              ) : null}
            </div>
          </fieldset>

          <div className={styles.field}>
            <span className={styles.label}>Installer download links</span>
            <label className={styles.linkField}>
              <span className={styles.linkName}>macOS</span>
              <input type="url" value={form.macDownloadUrl} placeholder={`https://github.com/${published.repo}/releases/…`} onChange={(e) => set('macDownloadUrl', e.target.value)} />
            </label>
            <label className={styles.linkField}>
              <span className={styles.linkName}>Windows</span>
              <input type="url" value={form.windowsDownloadUrl} placeholder="Optional" onChange={(e) => set('windowsDownloadUrl', e.target.value)} />
            </label>
            <span className={styles.hint}>
              Filled in from your release; these always download the newest version.
              {releasePrivate ? ' Your release repository is private, so make it public before the listing goes live.' : ''}
            </span>
          </div>

          <label className={styles.field}>
            <span className={styles.label}>Contact email</span>
            <input type="email" value={form.contactEmail} maxLength={254} required placeholder="you@example.com" onChange={(e) => set('contactEmail', e.target.value)} />
            <span className={styles.hint}>We email you when the review is done.</span>
          </label>

          {error ? <p className={styles.error}><TriangleAlert size={14} aria-hidden /> {error}</p> : null}

          {submission && submission.status !== 'canceled' ? (
            <p className={styles.hint}>Resubmitting replaces your current submission ({view?.badge.toLowerCase()}); it starts a new review.</p>
          ) : null}

          <div className={styles.actions}>
            <button type="button" className={styles.ghost} disabled={sending} onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" className={styles.primary} disabled={sending || disabled}>
              {sending ? <Loader2 size={14} className={styles.spin} aria-hidden /> : <CheckCircle2 size={14} aria-hidden />}
              {submission && submission.status !== 'canceled' ? 'Resubmit for review' : 'Submit for review'}
            </button>
          </div>
        </form>
      ) : null}

    </section>
  );
}
