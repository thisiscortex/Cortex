import type { BrowserContextAttachment, PendingFile } from '../types';
import { FileText, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

export function ComposerAttachments({
  browserContext,
  computerMacroContext,
  files,
  busy,
  attachmentsDisabled,
  onRemoveFile,
}: {
  browserContext?: BrowserContextAttachment | null;
  computerMacroContext?: BrowserContextAttachment | null;
  files: PendingFile[];
  busy: boolean;
  attachmentsDisabled?: boolean;
  onRemoveFile: (id: string) => void;
}) {
  const t = useTranslations('chat');
  return (
    <>
      {browserContext && browserContext.count > 0 && (
        <div className="browser-composer-context">
          <div className="browser-composer-copy">
            <span className="browser-composer-kicker">
              {browserContext.count === 1 ? t('browserSelectionAttached') : t('browserSelectionsAttached', { count: browserContext.count })}
            </span>
            <span className="browser-composer-label">{browserContext.label}</span>
            {browserContext.detail && <span className="browser-composer-detail">{browserContext.detail}</span>}
          </div>
          {browserContext.onClear && (
            <button
              type="button"
              className="browser-composer-clear"
              onClick={browserContext.onClear}
              disabled={busy || attachmentsDisabled}
            >
              {t('clear')}
            </button>
          )}
        </div>
      )}
      {computerMacroContext && computerMacroContext.count > 0 && (
        <div className="browser-composer-context macro-composer-context">
          <div className="browser-composer-copy">
            <span className="browser-composer-kicker">{t('computerMacroAttached')}</span>
            <span className="browser-composer-label">{computerMacroContext.label}</span>
            {computerMacroContext.detail && <span className="browser-composer-detail">{computerMacroContext.detail}</span>}
          </div>
          {computerMacroContext.onClear && (
            <button
              type="button"
              className="browser-composer-clear"
              onClick={computerMacroContext.onClear}
              disabled={busy}
            >
              {t('clear')}
            </button>
          )}
        </div>
      )}
      {files.length > 0 && (
        <div className="attachment-chips">
          {files.map((f) => (
            <div key={f.id} className="attachment-chip" title={f.file.name}>
              {f.isImage && f.previewUrl ? (
                <img src={f.previewUrl} alt={f.file.name} className="attachment-thumb" />
              ) : (
                <FileText className="attachment-icon" size={18} strokeWidth={2.1} aria-hidden="true" />
              )}
              <span className="attachment-name">{f.file.name}</span>
              <button
                type="button"
                className="attachment-remove"
                onClick={() => onRemoveFile(f.id)}
                disabled={busy || attachmentsDisabled}
                aria-label={t('removeFile', { fileName: f.file.name })}
              >
                <X size={12} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default ComposerAttachments;
