import type { EngineKind } from '@/lib/engines/types';
import type { CouncilAggregateEntry } from './types';

/**
 * MCP-UI page for a finished Council run, shown in the chat that asked for it.
 *
 * It follows the Council page (components/CouncilView.tsx): stage 1 member
 * answers as tabs, stage 2 peer-ranking leaderboard with the reviewer
 * critiques folded away. The chairman's synthesis is left out: the chat reply
 * right below the page already carries it. A Mermaid flowchart of the run sits
 * in a collapsed "Council flow" section.
 *
 * Under the Claude CLI the page's HTML is flattened into the model's context,
 * so every text is capped (TEXT_LIMITS) and the page stays a few tens of KB.
 * The iframe CSP allows inline styles/scripts, data: images and one script
 * origin (app/api/mcp-ui/[id]/route.ts), so provider marks are drawn as
 * lettered tiles and Mermaid loads from MERMAID_SCRIPT_PATH only when the flow
 * section is opened. The host has no action channel back from the page, so
 * the Council page's "Continue with …" buttons have no counterpart here.
 */
export const MERMAID_SCRIPT_PATH = '/api/mcp-ui/vendor/mermaid';

const TEXT_LIMITS = { answer: 3000, critique: 1200, question: 300 } as const;

interface CouncilUiMember { id: string; provider: EngineKind; model: string }

export interface CouncilUiInput {
  operationId: string;
  question?: string;
  roster: CouncilUiMember[];
  chairman: CouncilUiMember;
  answers: Array<{ memberId: string; response: string }>;
  critiques: Array<{ memberId: string; provider: EngineKind; model: string; ranking: string }>;
  labelToMemberId: Record<string, string>;
  aggregateRankings: CouncilAggregateEntry[];
}

const PROVIDER_LABELS: Record<EngineKind, string> = {
  claude: 'Claude', codex: 'Codex', meta: 'Meta', local: 'Local', antigravity: 'Antigravity', grok: 'Grok', kimi: 'Kimi',
};

const providerLabel = (provider: EngineKind) => PROVIDER_LABELS[provider] ?? provider;

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function capped(text: string, max: number): { text: string; truncated: boolean } {
  const trimmed = text.trim();
  return trimmed.length > max ? { text: `${trimmed.slice(0, max - 1)}…`, truncated: true } : { text: trimmed, truncated: false };
}

/** A Mermaid node label: entity codes for the characters that end or inject a label. */
function mermaidText(text: string, max = 80): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const bounded = single.length > max ? `${single.slice(0, max - 1)}…` : single;
  return bounded.replace(/[#"<>\\[\]{}()|`;]/g, (char) => `#${char.charCodeAt(0)};`);
}

/** Inline Markdown on already-escaped text: code, bold, italic, http(s) links. */
function inlineMarkdown(escaped: string): string {
  const codes: string[] = [];
  return escaped
    .replace(/`([^`\n]+)`/g, (_, code: string) => `\u0000${codes.push(`<code>${code}</code>`) - 1}\u0000`)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => codes[Number(index)]);
}

function tableRow(line: string, cell: 'td' | 'th'): string {
  const cells = line.trim().replace(/^\||\|$/g, '').split('|');
  return `<tr>${cells.map((value) => `<${cell}>${inlineMarkdown(value.trim())}</${cell}>`).join('')}</tr>`;
}

/**
 * The Markdown subset model answers use, rendered from escaped text so no
 * model output reaches the page as markup: paragraphs, headings, lists,
 * quotes, fenced code and pipe tables.
 */
export function renderCouncilMarkdown(markdown: string): string {
  const lines = escapeHtml(markdown.replace(/\r\n?/g, '\n')).split('\n');
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => {
    if (paragraph.length) out.push(`<p>${inlineMarkdown(paragraph.join(' '))}</p>`);
    paragraph = [];
    if (list) out.push(`<${list.tag}>${list.items.map((item) => `<li>${inlineMarkdown(item)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      const body: string[] = [];
      for (index += 1; index < lines.length && !/^\s*(```|~~~)/.test(lines[index]); index += 1) body.push(lines[index]);
      out.push(`<pre><code>${body.join('\n')}</code></pre>`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows: string[] = [];
      for (; index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index]); index += 1) rows.push(lines[index]);
      index -= 1;
      const hasHeader = rows.length > 1 && /^\s*\|[\s:|-]+\|\s*$/.test(rows[1]);
      const body = hasHeader ? rows.slice(2) : rows;
      out.push(`<div class="tbl"><table>${hasHeader ? `<thead>${tableRow(rows[0], 'th')}</thead>` : ''}<tbody>${body.map((row) => tableRow(row, 'td')).join('')}</tbody></table></div>`);
      continue;
    }
    const heading = line.match(/^\s*#{1,6}\s+(.+)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    const quote = line.match(/^\s*&gt;\s?(.*)$/);
    if (!line.trim()) flush();
    else if (heading) { flush(); out.push(`<h4>${inlineMarkdown(heading[1].replace(/\s*#+\s*$/, ''))}</h4>`); }
    else if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol';
      if (paragraph.length || (list && list.tag !== tag)) flush();
      list ??= { tag, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (quote) { flush(); out.push(`<blockquote>${inlineMarkdown(quote[1])}</blockquote>`); }
    else if (list && /^\s{2,}\S/.test(line)) list.items[list.items.length - 1] += ` ${line.trim()}`;
    else { if (list) flush(); paragraph.push(line.trim()); }
  }
  flush();
  return out.join('');
}

function prose(text: string, max: number): string {
  const { text: shown, truncated } = capped(text, max);
  return `<div class="prose">${renderCouncilMarkdown(shown)}${truncated ? '<p class="faint">Shortened here. The full text is in the Council run.</p>' : ''}</div>`;
}

function mark(provider: EngineKind): string {
  return `<span class="mark p-${escapeHtml(provider)}" aria-hidden="true">${escapeHtml(providerLabel(provider).charAt(0))}</span>`;
}

function memberMeta(member: { provider: EngineKind; model: string }): string {
  return `<div class="meta">${mark(member.provider)}${escapeHtml(providerLabel(member.provider))} · ${escapeHtml(member.model)}</div>`;
}

function stageHead(number: number, title: string, count = ''): string {
  return `<div class="stage-head"><span class="stage-num">${number}</span><h2>${title}</h2>${count ? `<span class="count">${count}</span>` : ''}</div>`;
}

export function buildCouncilMermaid(input: CouncilUiInput): string {
  const answered = new Set(input.answers.map((answer) => answer.memberId));
  const rankByMember = new Map(input.aggregateRankings.map((entry, index) => [entry.memberId, { entry, place: index + 1 }]));
  const labelByMember = new Map(Object.entries(input.labelToMemberId).map(([label, memberId]) => [memberId, label]));
  const nodeId = new Map(input.roster.map((member, index) => [member.id, `m${index}`]));
  const lines = ['flowchart LR'];

  // The question itself is in the page header; a long label here makes the diagram outgrow the frame.
  lines.push('  Q(["Question"])');
  lines.push('  subgraph S1["Stage 1 · Independent answers"]');
  for (const member of input.roster) {
    const status = answered.has(member.id) ? (labelByMember.get(member.id) ?? 'answered') : 'no answer';
    lines.push(`    ${nodeId.get(member.id)}["${mermaidText(providerLabel(member.provider), 24)}<br/>${mermaidText(member.model, 40)}<br/>${mermaidText(status, 24)}"]`);
  }
  lines.push('  end');

  const ranked = input.roster.filter((member) => rankByMember.has(member.id));
  lines.push('  subgraph S2["Stage 2 · Blind peer ranking"]');
  if (ranked.length) {
    for (const member of ranked) {
      const { entry, place } = rankByMember.get(member.id)!;
      lines.push(`    r${nodeId.get(member.id)}["#35;${place} ${mermaidText(providerLabel(member.provider), 24)}<br/>avg ${entry.averageRank.toFixed(2)} · ${entry.rankingsCount} votes"]`);
    }
  } else {
    lines.push('    rnone["No usable rankings"]');
  }
  lines.push('  end');

  lines.push(`  C[["Chairman<br/>${mermaidText(providerLabel(input.chairman.provider), 24)}<br/>${mermaidText(input.chairman.model, 40)}"]]`);
  lines.push('  F(["Final answer"])');

  for (const member of input.roster) lines.push(`  Q --> ${nodeId.get(member.id)}`);
  for (const member of ranked) lines.push(`  ${nodeId.get(member.id)} --> r${nodeId.get(member.id)}`);
  if (ranked.length) for (const member of ranked) lines.push(`  r${nodeId.get(member.id)} --> C`);
  else lines.push('  rnone --> C');
  lines.push('  C --> F');

  lines.push('  classDef failed stroke-dasharray:4 3,opacity:0.55');
  lines.push('  classDef top stroke:#d4a72c,stroke-width:3px');
  lines.push('  classDef chair stroke:#8b5cf6,stroke-width:3px');
  const failed = input.roster.filter((member) => !answered.has(member.id)).map((member) => nodeId.get(member.id));
  if (failed.length) lines.push(`  class ${failed.join(',')} failed`);
  const winner = input.aggregateRankings[0] && nodeId.get(input.aggregateRankings[0].memberId);
  if (winner) lines.push(`  class r${winner} top`);
  lines.push('  class C chair');
  return lines.join('\n');
}

function memberAnswersSection(input: CouncilUiInput): string {
  const answerByMember = new Map(input.answers.map((answer) => [answer.memberId, answer.response]));
  const firstAnswered = input.roster.find((member) => answerByMember.has(member.id))?.id ?? input.roster[0]?.id;
  const tabs = input.roster.map((member, index) => {
    const failed = !answerByMember.has(member.id);
    const active = member.id === firstAnswered;
    return `<button type="button" class="tab p-${escapeHtml(member.provider)}${active ? ' active' : ''}${failed ? ' failed' : ''}" data-tab="${index}" aria-pressed="${active}">${mark(member.provider)}${escapeHtml(providerLabel(member.provider))}${failed ? '<span class="tab-err">failed</span>' : ''}</button>`;
  }).join('');
  const panels = input.roster.map((member, index) => {
    const response = answerByMember.get(member.id);
    const body = response === undefined ? '<p class="faint">This member did not answer.</p>' : prose(response, TEXT_LIMITS.answer);
    return `<article class="card p-${escapeHtml(member.provider)}" data-panel="${index}"${member.id === firstAnswered ? '' : ' hidden'}>${memberMeta(member)}${body}</article>`;
  }).join('');
  return `<section>${stageHead(1, 'Member answers', `${input.answers.length} responded`)}<div class="tabs">${tabs}</div>${panels}</section>`;
}

function peerRankingsSection(input: CouncilUiInput): string {
  const maxRank = Math.max(input.aggregateRankings.length, 1);
  const rows = input.aggregateRankings.map((entry, index) => {
    const fill = Math.max(0, Math.min(100, ((maxRank - entry.averageRank + 1) / maxRank) * 100));
    return `<div class="board-row"><span class="medal medal-${index < 3 ? index + 1 : 'n'}">#${index + 1}</span>${mark(entry.provider)}<span class="board-name">${escapeHtml(providerLabel(entry.provider))} <span class="faint">· ${escapeHtml(entry.model)}</span></span><span class="bar"><span class="fill p-${escapeHtml(entry.provider)}" style="width:${fill.toFixed(1)}%"></span></span><span class="score">avg ${Number(entry.averageRank.toFixed(2))}</span></div>`;
  }).join('');
  const critiques = input.critiques.map((critique) =>
    `<article class="card p-${escapeHtml(critique.provider)}">${memberMeta(critique)}${prose(critique.ranking, TEXT_LIMITS.critique)}</article>`).join('');
  return `<section>${stageHead(2, 'Peer rankings')}${rows ? `<div class="board">${rows}</div>` : '<p class="faint">No usable rankings.</p>'}${critiques ? `<details class="fold"><summary>Reviewer critiques (${input.critiques.length})</summary>${critiques}</details>` : ''}</section>`;
}

const STYLES = `
:root{--bg:#080808;--surface:#0e0e0e;--fg:#e5e5e5;--muted:#999;--faint:#777;--line:rgba(255,255,255,.15);--accent:rgb(25,224,140);--accent-grad:linear-gradient(#22e89a,#0caf67);
--claude:rgb(232,145,45);--codex:#99f6e4;--antigravity:#93c5fd;--meta:#93c5fd;--grok:rgb(192,132,252);--kimi:#fde68a;--local:#f9a8d4;--silver:#c4cbd4}
[data-theme=light]{--bg:#fff;--surface:#f6f6f7;--fg:#1a1a1a;--muted:#6a6a6a;--faint:#8a8a8a;--line:rgba(22,22,26,.15);--accent:rgb(12,175,103);--accent-grad:linear-gradient(#16c982,#0a9d5c);
--codex:#0d9488;--antigravity:#2563eb;--meta:#2563eb;--grok:rgb(124,58,237);--kimi:#b45309;--local:#db2777;--silver:#8a94a0}
*{box-sizing:border-box}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.p-claude{--pc:var(--claude)}.p-codex{--pc:var(--codex)}.p-antigravity{--pc:var(--antigravity)}.p-meta{--pc:var(--meta)}.p-grok{--pc:var(--grok)}.p-kimi{--pc:var(--kimi)}.p-local{--pc:var(--local)}
header{display:flex;gap:12px;align-items:flex-start}
.badge{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:11px;background:var(--accent-grad);color:#04150d;flex-shrink:0}
h1{font-size:17px;margin:0;letter-spacing:-.01em}.sub{margin:2px 0 0;font-size:12.5px;color:var(--muted)}
.question{margin:12px 0 0;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--surface);overflow-wrap:anywhere}
section{margin-top:24px}
.stage-head{display:flex;align-items:center;gap:10px;margin-bottom:12px}
.stage-num{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:8px;font-size:13px;font-weight:800;background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
h2{font-size:16px;font-weight:700;margin:0;letter-spacing:-.01em}.count{margin-left:auto;font-size:12px;font-weight:600;color:var(--muted)}
.mark{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:5px;font-size:10px;font-weight:800;background:var(--pc,var(--accent));color:#0b0b0b;flex-shrink:0}
[data-theme=light] .mark{color:#fff}
.tabs{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:12px}
.tab{display:inline-flex;align-items:center;gap:7px;padding:7px 13px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--muted);font:600 13px/1.2 inherit;cursor:pointer}
.tab:hover{color:var(--fg)}.tab.active{border-color:var(--pc);color:var(--fg);background:color-mix(in srgb,var(--pc) 12%,var(--surface))}
.tab.failed{opacity:.55}.tab-err{color:#ef4444;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
.card{position:relative;border:1px solid var(--line);border-radius:14px;padding:16px 16px 16px 20px;background:var(--surface);margin-bottom:10px;overflow:hidden}
.card::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--pc,var(--accent));opacity:.8}
.meta{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:700;color:var(--muted);margin-bottom:8px}
.prose{overflow-wrap:anywhere}.prose p{margin:0 0 10px}.prose h4{margin:14px 0 8px;font-size:14px}.prose ul,.prose ol{margin:0 0 10px;padding-left:22px}.prose li{margin:2px 0}
.prose code{font:12.5px ui-monospace,SFMono-Regular,Menlo,monospace;padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--fg) 8%,transparent)}
.prose pre{margin:0 0 10px;padding:10px 12px;border-radius:9px;background:color-mix(in srgb,var(--fg) 6%,transparent);overflow-x:auto}.prose pre code{padding:0;background:none}
.prose blockquote{margin:0 0 10px;padding-left:12px;border-left:3px solid var(--line);color:var(--muted)}.prose a{color:var(--accent)}
.prose .tbl{overflow-x:auto;margin:0 0 10px}.prose table{border-collapse:collapse;font-size:13px}.prose th,.prose td{border:1px solid var(--line);padding:5px 9px;text-align:left}
.prose>:last-child{margin-bottom:0}.faint{color:var(--faint);font-weight:500}
.board{border:1px solid var(--line);border-radius:14px;overflow:hidden;margin-bottom:10px}
.board-row{display:flex;align-items:center;gap:12px;padding:11px 16px;background:var(--surface)}.board-row+.board-row{border-top:1px solid var(--line)}
.medal{font-weight:800;font-size:13px;width:28px;color:var(--faint)}.medal-1{color:#f5c518}.medal-2{color:var(--silver)}.medal-3{color:#cd7f32}
.board-name{font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}
.bar{flex:1;height:7px;border-radius:4px;background:var(--line);overflow:hidden;min-width:40px}.fill{display:block;height:100%;border-radius:4px;background:var(--pc)}
.score{font-size:12.5px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.fold{margin-top:4px}.fold summary{cursor:pointer;font-size:13px;font-weight:600;color:var(--muted);margin-bottom:10px}.fold summary:hover{color:var(--fg)}
.diagram{overflow-x:auto;padding:8px;border:1px solid var(--line);border-radius:12px;background:var(--surface)}
.diagram svg{max-width:100%;height:auto}pre.mermaid{margin:0;white-space:pre-wrap;color:var(--muted);font-size:11px}
@media (max-width:520px){body{padding:12px}.board-row{gap:8px;padding:10px 12px}.board-name{max-width:40%}}
`;

// Lucide "landmark", the Council page's badge icon.
const LANDMARK_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 18v-7"/><path d="M11.12 2.198a2 2 0 0 1 1.76.006l7.866 3.847c.476.233.31.949-.22.949H3.474c-.53 0-.695-.716-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/></svg>';

export function buildCouncilUiHtml(input: CouncilUiInput): string {
  const question = input.question ? capped(input.question, TEXT_LIMITS.question).text : '';
  const chair = `${providerLabel(input.chairman.provider)} · ${input.chairman.model}`;

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Council</title>
<style>${STYLES}</style></head>
<body>
<header><span class="badge">${LANDMARK_ICON}</span><div><h1>AI Council</h1><p class="sub">${input.answers.length}/${input.roster.length} members answered · chaired by ${escapeHtml(chair)}</p></div></header>
${question ? `<p class="question">${escapeHtml(question)}</p>` : ''}
${memberAnswersSection(input)}
${peerRankingsSection(input)}
<section><details class="fold" id="flow"><summary>Council flow</summary><div class="diagram"><pre class="mermaid">${escapeHtml(buildCouncilMermaid(input))}</pre></div></details></section>
<script>
(function(){
  var theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  // Content height, not scrollHeight: scrollHeight never drops below the frame, so a frame grown once would never shrink.
  function report(){ parent.postMessage({ type: 'ui-size-change', payload: { height: Math.ceil(document.body.getBoundingClientRect().height) + 2 } }, '*'); }
  document.querySelectorAll('.tab').forEach(function(tab){
    tab.addEventListener('click', function(){
      document.querySelectorAll('.tab').forEach(function(other){ var on = other === tab; other.classList.toggle('active', on); other.setAttribute('aria-pressed', String(on)); });
      document.querySelectorAll('[data-panel]').forEach(function(panel){ panel.hidden = panel.getAttribute('data-panel') !== tab.getAttribute('data-tab'); });
    });
  });
  // Mermaid lays out wrong inside a closed <details>, so it loads and renders on first open.
  var flow = document.getElementById('flow'), loaded = false;
  flow.addEventListener('toggle', function(){
    if (!flow.open || loaded) return;
    loaded = true;
    var script = document.createElement('script');
    script.src = '${MERMAID_SCRIPT_PATH}';
    script.onload = function(){
      window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'dark' ? 'dark' : 'default' });
      window.mermaid.run({ querySelector: 'pre.mermaid' });
    };
    document.head.appendChild(script);
  });
  // A height read before the frame has its width is far too tall, and tabs, folds and the diagram all
  // resize the content, so the observer reports every settled content height instead of chosen moments.
  if (window.ResizeObserver) new ResizeObserver(report).observe(document.body);
  window.addEventListener('load', report);
  report();
})();
</script>
</body></html>`;
}
