'use client';

import { useTranslations } from 'next-intl';
import { CheckSquare, Play, Save, X } from 'lucide-react';
import type { BrowserActionRecordingContext, BrowserRecordedAction } from '../InternalBrowser';
import { clipped, formatShortDateTime } from './browser-recordings';

export default function ActionRecordingCard({
  item,
  onRemove,
  onPlay,
  onSave,
  saved = false,
  stored = false,
  playing = false,
  disabled = false,
}: {
  item: BrowserActionRecordingContext;
  onRemove?: () => void;
  onPlay?: () => void;
  onSave?: () => void;
  saved?: boolean;
  stored?: boolean;
  playing?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations('browser');

  const clicks = item.actions.filter((action) => action.type === 'click').length;
  const scrolls = item.actions.filter((action) => action.type === 'scroll').length;
  const device = item.device;
  const deviceLabel = [
    device?.label || device?.key || 'Viewport',
    device?.width && device?.height ? `${device.width}x${device.height}` : '',
    device?.responsive ? 'responsive' : '',
  ].filter(Boolean).join(' ');
  const recentActions = item.actions.slice(-4);

  return (
    <div className="browser-element-card browser-recording-card">
      <div className="browser-element-top">
        <div>
          <div className="browser-element-label">{stored ? t("savedAction") : t("actionRecording")}</div>
          <div className="browser-element-tag">{t("actionsCount", { count: item.actionCount })}</div>
        </div>
        <div className="browser-card-actions">
          {onSave && (
            <button
              type="button"
              className="browser-save-recording"
              onClick={onSave}
              disabled={disabled || saved}
              aria-label={t("saveRecordingAria")}
              title={saved ? t("recordingSavedTitle") : t("saveRecordingTitle")}
            >
              {saved ? <CheckSquare size={13} strokeWidth={2.3} aria-hidden="true" /> : <Save size={13} strokeWidth={2.3} aria-hidden="true" />}
              {saved ? t("savedBtn") : t("saveBtn")}
            </button>
          )}
          <button
            type="button"
            className="browser-play-recording"
            onClick={onPlay}
            disabled={disabled || playing || !item.actions.length}
            aria-label={t("playRecordingAria")}
            title={t("playRecordingTitle")}
          >
            <Play size={13} strokeWidth={2.3} aria-hidden="true" />
            {playing ? t("playingBtn") : t("playBtn")}
          </button>
          <button type="button" className="browser-remove" onClick={onRemove} aria-label={t("removeRecordingAria")}>
            <X size={12} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="browser-element-selector">{item.summary}</div>
      <div className="browser-element-text">
        {t("clicksAndScrolls", { clicks, scrolls })}
      </div>
      <div className="browser-element-meta">
        {deviceLabel || t("viewportUnknown")}
      </div>
      {item.start?.url && <div className="browser-element-meta">{t("startPrefix", { url: item.start.url })}</div>}
      {item.end?.url && <div className="browser-element-meta">{t("endPrefix", { url: item.end.url })}</div>}
      {item.savedAt && <div className="browser-element-meta">{t("savedPrefix", { time: formatShortDateTime(item.savedAt) })}</div>}
      {recentActions.length > 0 && (
        <div className="browser-recording-actions">
          {recentActions.map((action, index) => (
            <div key={`${action.timestamp}-${index}`}>
              {recordedActionLabel(action)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function recordedActionLabel(action: BrowserRecordedAction): string {
  if (action.type === 'click') {
    const element = action.element;
    return `Click ${element?.tagName || 'element'} ${element?.text ? `"${clipped(element.text, 42)}"` : element?.selector || ''}`.trim();
  }
  if (action.type === 'scroll') {
    return `Scroll ${Math.round(action.deltaX || 0)}, ${Math.round(action.deltaY || 0)}`;
  }
  if (action.type === 'navigation') {
    return `Navigate ${action.page?.url || ''}`.trim();
  }
  return `Viewport ${action.viewport?.width || 0}x${action.viewport?.height || 0}`;
}
