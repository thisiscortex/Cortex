'use strict';

// The native setup steps of an Installed App (prepare, dependencies, build,
// install) as the main process runs them:
//   - the confirmation text in the user's language (only a locale code comes
//     from the renderer; every word shown is chosen here);
//   - "continue without asking" consent, given in a native checkbox and bound to
//     one app and one exact source hash for a short time;
//   - one run per app and step: a second click joins the running one;
//   - live progress and Cancel for the steps whose commands run here (build).

const os = require('node:os');
const { spawn } = require('node:child_process');

const LOCALES = new Set(['en', 'fr', 'vi']);
const CONSENT_MS = 30 * 60 * 1000;
const MAX_LINES = 40;
const MAX_OUTPUT = 8 * 1024 * 1024;

const TEXT = {
  en: {
    failure: { build: (rt) => `The local ${rt} app could not be built. The installed app was not changed.`, install: 'The native app could not be installed. The previous version was restored.' },
    cancel: 'Cancel',
    chain: 'Also run the remaining steps for this exact revision without asking again',
    chainNote: 'If you tick the box, Cortex also installs the frozen dependencies, builds the app and installs it for this exact source revision without asking again. Any change to the source asks again.',
    technical: 'Technical details',
    prepare: { confirm: 'Trust & prepare', title: (app, rt) => `Prepare ${rt} app “${app}”?`, message: 'Trust this exact source revision?', summary: 'Cortex copies the app’s source into a private workspace. No project code runs in this step.' },
    dependencies: { confirm: 'Install dependencies', title: (app, rt) => `Install ${rt} dependencies for “${app}”?`, message: 'Install exactly what the lockfile pins?', summary: 'Cortex downloads the packages the lockfile pins, with install scripts turned off. This can take a few minutes.' },
    build: { confirm: 'Build local app', title: (app, rt) => `Build “${app}” as a local ${rt} app?`, message: 'Build this exact source revision on this computer?', summary: 'The project’s build command runs on this computer, then Cortex checks and signs the result locally. Nothing is published.' },
    install: { confirm: 'Install local app', update: 'Install update', title: (app, _rt, updating) => `${updating ? 'Update' : 'Install'} “${app}”?`, message: (rt, updating) => `${updating ? 'Update' : 'Install'} this verified local ${rt} app?`, summary: 'Cortex closes this app, swaps in the new build and opens it. If anything fails, the previous version is restored.' },
    run: { confirm: 'Prepare & start', title: (app, rt) => `Run “${app}” as a native ${rt} app?`, message: 'Run this exact source revision as native code?', summary: 'Native code runs with your user account and can reach the computer outside Cortex’s bridges. Cortex keeps its output and stops it when asked.' },
  },
  fr: {
    failure: { build: (rt) => `L’app ${rt} locale n’a pas pu être construite. L’app installée n’a pas changé.`, install: 'L’app native n’a pas pu être installée. La version précédente a été restaurée.' },
    cancel: 'Annuler',
    chain: 'Exécuter aussi les étapes restantes pour cette révision exacte sans redemander',
    chainNote: 'Si vous cochez la case, Cortex installe aussi les dépendances verrouillées, construit l’app et l’installe pour cette révision exacte sans redemander. Toute modification du code redemande.',
    technical: 'Détails techniques',
    prepare: { confirm: 'Faire confiance et préparer', title: (app, rt) => `Préparer l’app ${rt} « ${app} » ?`, message: 'Faire confiance à cette révision exacte du code ?', summary: 'Cortex copie le code de l’app dans un espace de travail privé. Aucun code du projet ne s’exécute à cette étape.' },
    dependencies: { confirm: 'Installer les dépendances', title: (app, rt) => `Installer les dépendances ${rt} de « ${app} » ?`, message: 'Installer exactement ce que le lockfile fixe ?', summary: 'Cortex télécharge les paquets fixés par le lockfile, scripts d’installation désactivés. Cela peut prendre quelques minutes.' },
    build: { confirm: 'Construire l’app', title: (app, rt) => `Construire « ${app} » comme app ${rt} locale ?`, message: 'Construire cette révision exacte sur cet ordinateur ?', summary: 'La commande de build du projet s’exécute sur cet ordinateur, puis Cortex vérifie et signe le résultat localement. Rien n’est publié.' },
    install: { confirm: 'Installer l’app', update: 'Installer la mise à jour', title: (app, _rt, updating) => `${updating ? 'Mettre à jour' : 'Installer'} « ${app} » ?`, message: (rt, updating) => `${updating ? 'Mettre à jour' : 'Installer'} cette app ${rt} locale vérifiée ?`, summary: 'Cortex ferme l’app, remplace le build et la rouvre. En cas d’échec, la version précédente est restaurée.' },
    run: { confirm: 'Préparer et lancer', title: (app, rt) => `Lancer « ${app} » comme app ${rt} native ?`, message: 'Exécuter cette révision exacte comme code natif ?', summary: 'Le code natif s’exécute avec votre compte et peut accéder à l’ordinateur hors des ponts Cortex. Cortex garde sa sortie et l’arrête sur demande.' },
  },
  vi: {
    failure: { build: (rt) => `Không build được app ${rt} cục bộ. App đã cài không bị thay đổi.`, install: 'Không cài đặt được app native. Đã khôi phục phiên bản trước.' },
    cancel: 'Hủy',
    chain: 'Chạy nốt các bước còn lại cho đúng revision này mà không hỏi lại',
    chainNote: 'Nếu tích vào ô này, Cortex sẽ cài đặt dependencies đã khóa, build app và cài đặt cho đúng revision này mà không hỏi lại. Mọi thay đổi source sẽ hỏi lại.',
    technical: 'Chi tiết kỹ thuật',
    prepare: { confirm: 'Tin tưởng & chuẩn bị', title: (app, rt) => `Chuẩn bị app ${rt} “${app}”?`, message: 'Tin tưởng đúng revision source này?', summary: 'Cortex sao chép source của app vào workspace riêng. Bước này không chạy code project.' },
    dependencies: { confirm: 'Cài đặt dependencies', title: (app, rt) => `Cài đặt dependencies ${rt} cho “${app}”?`, message: 'Cài đặt đúng những gì lockfile đã khóa?', summary: 'Cortex tải các package lockfile đã khóa, tắt install scripts. Có thể mất vài phút.' },
    build: { confirm: 'Build app cục bộ', title: (app, rt) => `Build “${app}” thành app ${rt} cục bộ?`, message: 'Build đúng revision này trên máy?', summary: 'Lệnh build của project chạy trên máy, sau đó Cortex kiểm tra và ký kết quả cục bộ. Không phát hành gì.' },
    install: { confirm: 'Cài đặt app cục bộ', update: 'Cài đặt bản cập nhật', title: (app, _rt, updating) => `${updating ? 'Cập nhật' : 'Cài đặt'} “${app}”?`, message: (rt, updating) => `${updating ? 'Cập nhật' : 'Cài đặt'} app ${rt} cục bộ đã kiểm chứng này?`, summary: 'Cortex đóng app, thay build mới và mở lại. Nếu lỗi, phiên bản trước được khôi phục.' },
    run: { confirm: 'Chuẩn bị & chạy', title: (app, rt) => `Chạy “${app}” như app ${rt} native?`, message: 'Chạy đúng revision này như code native?', summary: 'Code native chạy với tài khoản của bạn và có thể chạm tới máy ngoài các bridge của Cortex. Cortex giữ output và dừng khi được yêu cầu.' },
  },
};

/** The renderer may only name a locale and ask for a chained run. */
function nativeSetupOptions(input) {
  const locale = input && typeof input === 'object' && LOCALES.has(input.locale) ? input.locale : 'en';
  return { locale, chain: !!(input && typeof input === 'object' && input.chain === true) };
}

/**
 * A native confirmation: plain words first, the technical record after. The
 * Cancel button stays default; `chain` adds the "don't ask again" checkbox.
 */
function nativeSetupDialog({ kind, locale, appTitle, runtimeName, updating = false, technical, chain = false }) {
  const text = TEXT[LOCALES.has(locale) ? locale : 'en'];
  const step = text[kind];
  const confirm = kind === 'install' && updating ? step.update : step.confirm;
  const message = typeof step.message === 'function' ? step.message(runtimeName, updating) : step.message;
  const windowsSummary = {
    en: 'The project’s build command runs here. Cortex checks a Windows .exe and its runtime files. This local build is unsigned. Nothing is published.',
    fr: 'La commande de build s’exécute ici. Cortex vérifie le .exe Windows et son runtime. Ce build local n’est pas signé. Rien n’est publié.',
    vi: 'Lệnh build của project chạy tại đây. Cortex kiểm tra file .exe Windows và runtime của nó. Build cục bộ này chưa ký. Không phát hành gì.',
  };
  const summary = kind === 'build' && runtimeName === 'Electron' && process.platform === 'win32' ? windowsSummary[LOCALES.has(locale) ? locale : 'en'] : step.summary;
  const rustSetup = {
    en: 'If Rust/Cargo 1.92.0 is missing, Cortex downloads a verified installer and installs it in its own data folder. No system PATH change or administrator access.',
    fr: 'Si Rust/Cargo 1.92.0 manque, Cortex télécharge un programme vérifié et l’installe dans son propre dossier, sans modifier le PATH système ni demander de droits administrateur.',
    vi: 'Nếu thiếu Rust/Cargo 1.92.0, Cortex tải trình cài đặt đã kiểm chứng và cài vào thư mục dữ liệu riêng, không đổi PATH hệ thống hay cần quyền quản trị.',
  };
  const detail = [summary, (kind === 'dependencies' || (kind === 'prepare' && chain)) && runtimeName === 'Tauri' && process.platform === 'win32' ? rustSetup[LOCALES.has(locale) ? locale : 'en'] : null, chain ? text.chainNote : null, `${text.technical}:\n${technical}`].filter(Boolean).join('\n\n');
  return {
    type: 'warning',
    buttons: [confirm, text.cancel],
    defaultId: 1,
    cancelId: 1,
    title: step.title(appTitle, runtimeName, updating),
    message,
    detail,
    ...(chain ? { checkboxLabel: text.chain, checkboxChecked: false } : {}),
  };
}

/** "Continue without asking", bound to one app and one exact source hash. */
function createNativeSetupConsent({ now = () => Date.now() } = {}) {
  const grants = new Map();
  return {
    grant(appId, sourceHash) { if (appId && sourceHash) grants.set(appId, { sourceHash, until: now() + CONSENT_MS }); },
    has(appId, sourceHash) {
      const grant = grants.get(appId);
      if (!grant) return false;
      if (grant.until < now() || grant.sourceHash !== sourceHash) { grants.delete(appId); return false; }
      return true;
    },
    clear(appId) { grants.delete(appId); },
  };
}

/** One run per key: a second request joins the first instead of starting again. */
function createInflight() {
  const running = new Map();
  return (key, task) => {
    const current = running.get(key);
    if (current) return current;
    const job = Promise.resolve().then(task).finally(() => running.delete(key));
    running.set(key, job);
    return job;
  };
}

function redact(line) {
  return String(line).replaceAll(os.homedir(), '<home>').replace(/\x1b\[[0-9;]*m/g, '').slice(0, 400);
}

function cancelledError() {
  return Object.assign(new Error('Cancelled.'), { code: 'INSTALLED_APP_NATIVE_STEP_CANCELLED' });
}

/**
 * Live progress of the steps that run commands in this process. `begin`
 * returns an `exec` with the same contract as execFile's promise wrappers used
 * by the artifact builders, but streaming and cancellable.
 */
function createNativeStepTracker({ spawnProcess = spawn, platform = process.platform } = {}) {
  const entries = new Map();

  const kill = (child) => {
    if (!child.pid) return;
    if (platform === 'win32') spawnProcess('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } } }
  };

  const append = (entry, text) => {
    const parts = (entry.partial + text).split(/\r?\n|\r/);
    entry.partial = parts.pop() || '';
    for (const line of parts) if (line.trim()) entry.lines.push(redact(line));
    if (entry.lines.length > MAX_LINES) entry.lines.splice(0, entry.lines.length - MAX_LINES);
  };

  function begin(appId, step) {
    const entry = { step, startedAt: new Date().toISOString(), lines: [], partial: '', children: new Set(), cancelled: false };
    entries.set(appId, entry);
    const exec = (command, args, options = {}) => new Promise((resolve, reject) => {
      if (entry.cancelled) { reject(cancelledError()); return; }
      // A command carrying an inline script names itself instead of echoing it.
      entry.lines.push(`$ ${options.label || [String(command).split(/[\\/]/).pop(), ...args.map((arg) => redact(arg))].join(' ')}`.slice(0, 400));
      const child = spawnProcess(command, args, {
        cwd: options.cwd, env: options.env, shell: false, windowsHide: true,
        detached: platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      });
      entry.children.add(child);
      let stdout = ''; let stderr = ''; let settled = false;
      const timer = setTimeout(() => { kill(child); done(Object.assign(new Error(`${command} timed out.`), { code: 'ETIMEDOUT' })); }, options.timeoutMs || 20 * 60 * 1000);
      timer.unref?.();
      const done = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        entry.children.delete(child);
        if (entry.cancelled) reject(Object.assign(cancelledError(), { stdout, stderr }));
        else if (error) reject(Object.assign(error, { stdout, stderr }));
        else resolve({ stdout, stderr });
      };
      const collect = (target) => (chunk) => {
        const text = chunk.toString('utf8');
        if (target === 'stdout') { if (stdout.length < MAX_OUTPUT) stdout += text; } else if (stderr.length < MAX_OUTPUT) stderr += text;
        append(entry, text);
      };
      child.stdout?.on('data', collect('stdout'));
      child.stderr?.on('data', collect('stderr'));
      child.once('error', (error) => done(error));
      child.once('exit', (code, signal) => done(code === 0 ? null : Object.assign(new Error(`${String(command).split(/[\\/]/).pop()} exited with ${code ?? signal}.`), { code, signal })));
    });
    return {
      exec,
      cancelled: () => entry.cancelled,
      end: () => { if (entries.get(appId) === entry) entries.delete(appId); },
    };
  }

  function progress(appId) {
    const entry = entries.get(appId);
    if (!entry) return null;
    const lines = entry.partial.trim() ? [...entry.lines, redact(entry.partial)] : [...entry.lines];
    return { step: entry.step, startedAt: entry.startedAt, lines: lines.slice(-MAX_LINES), cancelled: entry.cancelled };
  }

  function cancel(appId) {
    const entry = entries.get(appId);
    if (!entry) return false;
    entry.cancelled = true;
    for (const child of entry.children) kill(child);
    return true;
  }

  return { begin, progress, cancel };
}

/** A failure message the user can act on: what failed, then the redacted log tail. */
/** The one-line, localized reason a native step failed. */
function nativeFailureSummary(kind, locale, runtimeName) {
  const failure = (TEXT[LOCALES.has(locale) ? locale : 'en']).failure;
  return kind === 'build' ? failure.build(runtimeName) : failure.install;
}

function failureWithLog(summary, error) {
  const detail = redact(String(error?.message || error || '')).replace(/^Error:\s*/, '');
  const tail = String(error?.message || '').split(/\r?\n/).map(redact).filter(Boolean).slice(-24).join('\n').slice(-6000);
  return tail && tail !== summary ? `${summary}\n${tail}` : (detail ? `${summary}\n${detail}` : summary);
}

module.exports = {
  createInflight,
  createNativeSetupConsent,
  createNativeStepTracker,
  failureWithLog,
  nativeFailureSummary,
  nativeSetupDialog,
  nativeSetupOptions,
};
