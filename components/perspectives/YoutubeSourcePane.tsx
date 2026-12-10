'use client';

import type { ReactNode } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import type { YoutubeSourceState } from './useYoutubeSource';
import styles from './perspectives.module.css';
import { BrainProgressBar } from './BrainProgressBar';
import progressStyles from './brainBuildProgress.module.css';

export function YoutubeSourcePane({ state, category, categoryLabel, categoryField }: {
  state: YoutubeSourceState; category: string; categoryLabel: string; categoryField: ReactNode;
}) {
  const seed = state.source?.kind === 'video' ? state.source : null;
  const channelName = seed?.channelName || (state.source?.kind === 'channel' ? state.source.scan.channelName : '');
  return <>
    <label className={styles.field}><span>YouTube link</span>
      <div className={styles.inlineField}>
        <input value={state.url} onChange={event => state.setUrl(event.target.value)} placeholder="Video URL, channel URL, or @handle" />
        <button type="button" onClick={() => void state.resolve()} disabled={state.working || !state.url.trim()}>{state.working ? <LoaderCircle className={styles.spin} size={13} /> : null}Scan</button>
      </div>
    </label>
    {state.working && <div className={progressStyles.lookup}><div role="status" aria-live="polite">{seed ? 'Reading more videos from this channel…' : 'Reading YouTube source…'}</div><BrainProgressBar label="Reading YouTube source" /></div>}
    {seed && <>
      <div className={styles.youtubeVideoCard}>
        <input type="checkbox" checked disabled aria-label="Original video is always included" />
        <div className={styles.youtubeVideoDetails}>
          {seed.video.thumbnailUrl && <img src={seed.video.thumbnailUrl} alt="" />}
          <span><strong>{seed.video.title}</strong><small>{[seed.channelName, seed.video.durationLabel].filter(Boolean).join(' · ')}</small><small>Original video · Always included</small></span>
        </div>
      </div>
      <div className={styles.youtubeScopeActions} role="group" aria-label="YouTube source scope">
        <button type="button" className={!state.expanded ? styles.youtubeScopeSelected : ''} aria-pressed={!state.expanded} onClick={state.useOnlyVideo}>Use only this video</button>
        <button type="button" aria-expanded={state.expanded} disabled={state.working} onClick={() => void state.expand()}>Choose more from this channel</button>
      </div>
      <p className={styles.youtubeScopeSummary}>{state.selected.size === 1 ? '1 video selected. No other videos will be read.' : `${state.selected.size} videos selected, including the original.`}</p>
    </>}
    {state.source && <>
      {(!seed || state.expanded) && <div className={styles.videoList}>
        <div className={styles.videoListHeader}><strong>{channelName}</strong><span>{state.selected.size} / 20 selected</span></div>
        {state.candidates.map(video => <label className={styles.videoRow} key={video.id}>
          <input type="checkbox" checked={state.selected.has(video.id)} disabled={state.working || (!state.selected.has(video.id) && state.selected.size >= 20)} onChange={event => state.toggle(video.id, event.target.checked)} />
          <span><strong>{video.title}</strong><small>{[video.durationLabel, video.publishedLabel].filter(Boolean).join(' · ')}</small></span>
        </label>)}
      </div>}
      {state.selected.size >= 20 && <p className={styles.youtubeScopeSummary} role="status">Maximum 20 videos. Uncheck one to choose another.</p>}
      {categoryField}
      {state.confirmed ? <div className={styles.confirmationCard} role="status">
        <span className={styles.confirmIcon}><Check size={15} /></span>
        <span className={styles.confirmCopy}><strong>Ready to build</strong><small>{channelName} · {state.selected.size} {state.selected.size === 1 ? 'video' : 'videos'} · {categoryLabel}</small></span>
      </div> : <button type="button" className={styles.confirmButton} aria-label={seed ? 'Confirm sources and category' : 'Confirm channel and category'} disabled={state.working || !category || state.selected.size === 0 || state.selected.size > 20} onClick={state.confirm}>
        <span className={styles.confirmIcon}><Check size={15} /></span>
        <span className={styles.confirmCopy}><strong>Confirm selection</strong><small>{category ? `${state.selected.size} ${state.selected.size === 1 ? 'video' : 'videos'} · ${categoryLabel}` : 'Choose a category to continue'}</small></span>
      </button>}
    </>}
    {state.error && <div className={styles.error} role="alert">{state.error}</div>}
  </>;
}
