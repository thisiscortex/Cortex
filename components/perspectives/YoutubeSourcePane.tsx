'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import type { YoutubeSourceState } from './useYoutubeSource';
import styles from './perspectives.module.css';
import { BrainProgressBar } from './BrainProgressBar';
import progressStyles from './brainBuildProgress.module.css';

export function YoutubeSourcePane({ state, category, categoryLabel, categoryField }: {
  state: YoutubeSourceState; category: string; categoryLabel: string; categoryField: ReactNode;
}) {
  const ui = useTranslations('interfaceLabels');
  const seed = state.source?.kind === 'video' ? state.source : null;
  const channelName = seed?.channelName || (state.source?.kind === 'channel' ? state.source.scan.channelName : '');
  return <>
    <label className={styles.field}><span>{ui('youTubeLink')}</span>
      <div className={styles.inlineField}>
        <input value={state.url} onChange={event => state.setUrl(event.target.value)} placeholder={ui('videoURLChannelURLOrHandle')} />
        <button type="button" onClick={() => void state.resolve()} disabled={state.working || !state.url.trim()}>{state.working ? <LoaderCircle className={styles.spin} size={13} /> : null}{ui('scan')}</button>
      </div>
    </label>
    {state.working && <div className={progressStyles.lookup}><div role="status" aria-live="polite">{seed ? ui('readingMoreVideosFromThisChannel') : ui('readingYouTubeSource')}</div><BrainProgressBar label={ui('youtubeReading')} /></div>}
    {seed && <>
      <div className={styles.youtubeVideoCard}>
        <input type="checkbox" checked disabled aria-label={ui('originalVideoIsAlwaysIncluded')} />
        <div className={styles.youtubeVideoDetails}>
          {seed.video.thumbnailUrl && <img src={seed.video.thumbnailUrl} alt="" />}
          <span><strong>{seed.video.title}</strong><small>{[seed.channelName, seed.video.durationLabel].filter(Boolean).join(' · ')}</small><small>{ui('originalVideoAlwaysIncluded')}</small></span>
        </div>
      </div>
      <div className={styles.youtubeScopeActions} role="group" aria-label={ui('youTubeSourceScope')}>
        <button type="button" className={!state.expanded ? styles.youtubeScopeSelected : ''} aria-pressed={!state.expanded} onClick={state.useOnlyVideo}>{ui('useOnlyThisVideo')}</button>
        <button type="button" aria-expanded={state.expanded} disabled={state.working} onClick={() => void state.expand()}>{ui('chooseMoreFromThisChannel')}</button>
      </div>
      <p className={styles.youtubeScopeSummary}>{state.selected.size === 1 ? ui('singleVideoHint') : ui('valueVideosSelectedIncludingTheOriginal', { value: state.selected.size })}</p>
    </>}
    {state.source && <>
      {(!seed || state.expanded) && <div className={styles.videoList}>
        <div className={styles.videoListHeader}><strong>{channelName}</strong><span>{state.selected.size} {ui('videosSelectedLimit')}</span></div>
        {state.candidates.map(video => <label className={styles.videoRow} key={video.id}>
          <input type="checkbox" checked={state.selected.has(video.id)} disabled={state.working || (!state.selected.has(video.id) && state.selected.size >= 20)} onChange={event => state.toggle(video.id, event.target.checked)} />
          <span><strong>{video.title}</strong><small>{[video.durationLabel, video.publishedLabel].filter(Boolean).join(' · ')}</small></span>
        </label>)}
      </div>}
      {state.selected.size >= 20 && <p className={styles.youtubeScopeSummary} role="status">{ui('maximum20VideosUncheckOneToChooseAnother')}</p>}
      {categoryField}
      {state.confirmed ? <div className={styles.confirmationCard} role="status">
        <span className={styles.confirmIcon}><Check size={15} /></span>
        <span className={styles.confirmCopy}><strong>{ui('readyToBuild')}</strong><small>{channelName} · {state.selected.size} {state.selected.size === 1 ? ui('video') : ui('videos')} · {categoryLabel}</small></span>
      </div> : <button type="button" className={styles.confirmButton} aria-label={seed ? ui('confirmSourcesAndCategory') : ui('confirmChannelAndCategory')} disabled={state.working || !category || state.selected.size === 0 || state.selected.size > 20} onClick={state.confirm}>
        <span className={styles.confirmIcon}><Check size={15} /></span>
        <span className={styles.confirmCopy}><strong>{ui('confirmSelection')}</strong><small>{category ? `${state.selected.size} ${state.selected.size === 1 ? 'video' : 'videos'} · ${categoryLabel}` : ui('chooseACategoryToContinue')}</small></span>
      </button>}
    </>}
    {state.error && <div className={styles.error} role="alert">{state.error}</div>}
  </>;
}
