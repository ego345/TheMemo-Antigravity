// Antigravity チャット空間 & プリセット・Rules 管理 v42
// ・The Memo (iOS 27 Liquid Glass) のデザイン・入力欄・フォント/文字サイズ/行間/余白と完全統一
// ・メモ領域とは厳密に分離 (セッションは kv['agSessions']、AIモデルもメモ用/チャット用で分離)
// ・パターン1 (オンデマンドの一方的介入: アイコン1タップで新規メモに保存、既存メモは変更しない)
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import { db } from './db.js';
import {
  DEFAULT_MODEL,
  DEFAULT_MODELS,
  agListConversations,
  agGetConversation,
  agGetConfig,
  agSaveRule,
  agStreamChat,
  AiError,
} from './ai.js';
import { NavBar } from './detail.js';
import { Icon } from './icons.js';
import { Sheet, AutoText, ProfileAvatar, PersonaAvatar, copyText, focusWithoutSlide } from './ui.js';
import { haptic } from './util.js';
import { t } from './i18n.js';

// ---- XSS-safe Markdown Renderer (no raw ** or ###) ----

function renderInline(text) {
  const out = [];
  const regex = /(`[^`]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let last = 0;
  let m;
  let key = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('`') && tok.endsWith('`')) {
      out.push(html`<code key=${key++} class="ag-inline-code">${tok.slice(1, -1)}</code>`);
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      out.push(html`<strong key=${key++}>${tok.slice(2, -2)}</strong>`);
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      out.push(html`<em key=${key++}>${tok.slice(1, -1)}</em>`);
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (lm) out.push(html`<a key=${key++} class="ag-link" href=${lm[2]} target="_blank" rel="noopener noreferrer">${lm[1]}</a>`);
      else out.push(tok);
    }
    last = regex.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CopyIconBtn({ text, label }) {
  const [ok, setOk] = useState(false);
  const run = () => {
    copyText(text || '');
    setOk(true);
    setTimeout(() => setOk(false), 1200);
  };
  return html`<button type="button" class=${`ag-icon-act ${ok ? 'accent' : ''}`} aria-label=${label} title=${label} onClick=${run}>
    ${ok ? Icon.check(16) : Icon.copy(16)}
  </button>`;
}

function MarkdownView({ text }) {
  const nodes = useMemo(() => {
    const raw = String(text || '').replace(/\r\n/g, '\n');
    const segs = raw.split(/(```[^\n]*\n[\s\S]*?```)/g);
    const out = [];
    let k = 0;

    for (const seg of segs) {
      if (seg.startsWith('```') && seg.endsWith('```')) {
        const nl = seg.indexOf('\n');
        const lang = nl > 3 ? seg.slice(3, nl).trim() : 'code';
        const body = nl >= 0 ? seg.slice(nl + 1, -3).replace(/\n$/, '') : seg.slice(3, -3);
        out.push(html`<div key=${k++} class="ag-code-card">
          <div class="ag-code-head">
            <span>${lang || 'code'}</span>
            <${CopyIconBtn} text=${body} label=${t('copy')} />
          </div>
          <pre class="ag-code-pre"><code>${body}</code></pre>
        </div>`);
        continue;
      }

      const lines = seg.split('\n');
      let i = 0;
      while (i < lines.length) {
        const trimmed = lines[i].trim();
        if (!trimmed) { i++; continue; }

        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          out.push(html`<hr key=${k++} class="ag-hr" />`);
          i++;
          continue;
        }

        const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (hm) {
          const lv = hm[1].length;
          out.push(html`<div key=${k++} class=${`ag-h ag-h${lv}`}>${renderInline(hm[2].trim())}</div>`);
          i++;
          continue;
        }

        if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
          const parseRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
          const headers = parseRow(lines[i]);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim().includes('|')) { rows.push(parseRow(lines[i])); i++; }
          out.push(html`<div key=${k++} class="ag-table-wrap"><table class="ag-table">
            <thead><tr>${headers.map((h, hi) => html`<th key=${hi}>${renderInline(h)}</th>`)}</tr></thead>
            <tbody>${rows.map((r, ri) => html`<tr key=${ri}>${r.map((c, ci) => html`<td key=${ci}>${renderInline(c)}</td>`)}</tr>`)}</tbody>
          </table></div>`);
          continue;
        }

        if (trimmed.startsWith('>')) {
          const ql = [];
          while (i < lines.length && lines[i].trim().startsWith('>')) { ql.push(lines[i].trim().replace(/^>\s?/, '')); i++; }
          out.push(html`<blockquote key=${k++} class="ag-quote">${renderInline(ql.join('\n'))}</blockquote>`);
          continue;
        }

        if (/^[-*•]\s+/.test(trimmed)) {
          const items = [];
          while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^[-*•]\s+/, '')); i++; }
          out.push(html`<ul key=${k++} class="ag-list">${items.map((it, ii) => html`<li key=${ii}>${renderInline(it)}</li>`)}</ul>`);
          continue;
        }

        if (/^\d+\.\s+/.test(trimmed)) {
          const items = [];
          while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+\.\s+/, '')); i++; }
          out.push(html`<ol key=${k++} class="ag-list">${items.map((it, ii) => html`<li key=${ii}>${renderInline(it)}</li>`)}</ol>`);
          continue;
        }

        const pl = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s?|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())) {
          pl.push(lines[i]);
          i++;
        }
        out.push(html`<p key=${k++} class="ag-p">${pl.map((line, li) => html`${li > 0 && html`<br />`}${renderInline(line)}`)}</p>`);
      }
    }
    return out;
  }, [text]);

  return html`<div class="ag-md">${nodes}</div>`;
}

function newLocalSession(title) {
  return {
    id: 'ag-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    conversationId: null,
    source: 'local',
    title: title || t('agNewChat'),
    updatedAt: Date.now(),
    messages: [],
  };
}

// ---- Main Antigravity Chat Screen (Apple Liquid Glass Sidebar + Unified Composer) ----

export function AntigravityScreen({ initialPrompt = '' }) {
  const s = S.state.settings;
  const [sessions, setSessions] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [filter, setFilter] = useState('all'); // 'all' | 'pc' | 'local'
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showMode, setShowMode] = useState(false);
  const [tools, setTools] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState(initialPrompt || '');
  const [attachments, setAttachments] = useState([]);
  const [editingIdx, setEditingIdx] = useState(null);
  const [editText, setEditText] = useState('');

  const editComposingRef = useRef(false);
  const scrollRef = useRef();
  const photoRef = useRef();
  const cameraRef = useRef();
  const fileRef = useRef();

  const saveSessions = (next) => {
    setSessions(next);
    db.set('agSessions', next);
  };

  useEffect(() => {
    let alive = true;
    db.get('agSessions').then((saved) => {
      if (!alive) return;
      const list = Array.isArray(saved) && saved.length ? saved : [newLocalSession()];
      setSessions(list);
      setActiveId(list[0].id);
      if ((s.agUrl || '').trim()) syncPc(list);
    });
    return () => { alive = false; };
  }, []);

  const syncPc = async (baseList = null) => {
    const cfg = S.agConfig(false);
    if (!cfg.url) return;
    setSyncing(true);
    try {
      const pcList = await agListConversations(cfg, 30);
      setSessions((prev) => {
        const current = baseList || prev;
        const next = current.map((x) => ({ ...x }));
        const byConv = new Map();
        next.forEach((x) => { if (x.conversationId) byConv.set(x.conversationId, x); });
        for (const item of pcList) {
          const ex = byConv.get(item.id);
          if (ex) {
            ex.title = item.title || ex.title;
            ex.updatedAt = Math.max(ex.updatedAt || 0, item.updatedAt || 0);
            // Keep existing source (do not overwrite iPad sessions or user's manual choice)
            ex.remoteCount = item.messageCount;
          } else {
            next.push({
              id: 'pc-' + item.id,
              conversationId: item.id,
              source: 'pc',
              title: item.title || item.id.slice(0, 8),
              updatedAt: item.updatedAt || Date.now(),
              remoteCount: item.messageCount || 0,
              messages: [],
            });
          }
        }
        next.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        db.set('agSessions', next);
        return next;
      });
    } catch { /* silent */ }
    finally { setSyncing(false); }
  };

  const openSession = async (sess) => {
    setActiveId(sess.id);
    setEditingIdx(null);
    setDrawerOpen(false);
    if (sess.source === 'pc' && sess.conversationId && (s.agUrl || '').trim()) {
      try {
        const data = await agGetConversation(S.agConfig(false), sess.conversationId);
        if (data && Array.isArray(data.messages)) {
          setSessions((prev) => {
            const next = prev.map((x) => (x.id === sess.id ? { ...x, title: data.title || x.title, messages: data.messages } : x));
            db.set('agSessions', next);
            return next;
          });
        }
      } catch { /* keep cached */ }
    }
  };

  const createNew = () => {
    const fresh = newLocalSession();
    // Respect current tab filter if user is on PC tab vs iPad/All tab
    if (filter === 'pc') fresh.source = 'pc';
    const next = [fresh, ...sessions];
    saveSessions(next);
    setActiveId(fresh.id);
    setEditingIdx(null);
    setDrawerOpen(false);
  };

  const toggleSessionSource = (id, e) => {
    e.stopPropagation();
    const next = sessions.map((x) => (x.id === id ? { ...x, source: x.source === 'pc' ? 'local' : 'pc' } : x));
    saveSessions(next);
  };

  const active = sessions.find((x) => x.id === activeId) || sessions[0];
  const presets = s.agPresets || [];
  const activePreset = presets.find((p) => p.id === s.agActivePresetId) || presets[0];
  const modelMeta = DEFAULT_MODELS.find((m) => m.id === (s.agModel || DEFAULT_MODEL)) || DEFAULT_MODELS[0];
  const shortModel = modelMeta.label.replace('Gemini 4 ', '').replace('Gemini 3.8 ', '').replace('Claude ', '');
  const effortCap = (s.agEffort || 'medium').replace(/^./, (c) => c.toUpperCase());

  useEffect(() => {
    if (scrollRef.current && editingIdx === null) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [active?.messages?.length, sending]);

  const addFiles = (fileList) => {
    Array.from(fileList || []).slice(0, 8).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        setAttachments((prev) => [...prev, {
          name: file.name || 'image.jpg',
          mime: file.type || 'application/octet-stream',
          dataUrl: typeof reader.result === 'string' ? reader.result : '',
        }]);
      };
      reader.readAsDataURL(file);
    });
  };

  const sendMessage = async (rawText, { isRegen = false, trimTo = null } = {}) => {
    if (!active || sending) return;
    const atts = isRegen ? [] : [...attachments];
    const text = String(rawText || '').trim() || (atts.length ? '添付したファイルを確認してください。' : '');
    if (!text) return;

    const cfg = S.agConfig(false);
    if (!cfg.url) {
      S.say(t('agNeedUrl'));
      return;
    }

    haptic();
    setSending(true);
    if (!isRegen) {
      setDraft('');
      setAttachments([]);
      setTools(false);
    }

    const activeRules = (s.agRules || []).filter((r) => r.enabled).map((r) => `[${r.name}]\n${r.content}`);
    const activeSkills = (s.agSkills || []).filter((sk) => sk.enabled).map((sk) => sk.name);
    const sysInst = [activePreset?.systemPrompt || '', ...activeRules].filter(Boolean).join('\n\n');

    const userMsg = {
      role: 'user',
      text,
      attachments: atts.map((a) => ({ name: a.name, mime: a.mime, dataUrl: a.mime.startsWith('image/') ? a.dataUrl : null })),
      ts: Date.now(),
    };
    const asstStub = {
      role: 'assistant',
      text: t('agThinking'),
      thought: '',
      model: `${s.agModel || DEFAULT_MODEL}-${s.agEffort || 'medium'}`,
      ts: Date.now(),
    };

    const targetId = active.id;
    const targetConvId = active.conversationId;

    setSessions((prev) => {
      const next = prev.map((x) => {
        if (x.id !== targetId) return x;
        let msgs = [...(x.messages || [])];
        if (trimTo !== null) msgs = msgs.slice(0, trimTo);
        msgs = isRegen ? [...msgs, asstStub] : [...msgs, userMsg, asstStub];
        const title = (!x.messages?.length && !isRegen) ? text.slice(0, 32) : x.title;
        return { ...x, title, updatedAt: Date.now(), messages: msgs };
      });
      db.set('agSessions', next);
      return next;
    });

    try {
      await agStreamChat(
        cfg,
        {
          sessionId: targetId,
          conversationId: targetConvId,
          prompt: text,
          model: s.agModel || DEFAULT_MODEL,
          effort: s.agEffort || 'medium',
          preset: activePreset?.id,
          systemInstructions: sysInst,
          skills: activeSkills,
          attachments: atts,
        },
        (chunk) => {
          setSessions((prev) => prev.map((x) => {
            if (x.id !== targetId) return x;
            const msgs = [...x.messages];
            const last = msgs[msgs.length - 1];
            if (last && last.role === 'assistant') {
              msgs[msgs.length - 1] = {
                ...last,
                thought: chunk.thought ?? last.thought,
                text: chunk.text || last.text,
                model: chunk.model || last.model,
                usage: chunk.usage || last.usage,
              };
            }
            return {
              ...x,
              conversationId: chunk.conversationId || x.conversationId,
              // Never overwrite session source (iPad stays iPad unless user toggles it)
              source: x.source,
              updatedAt: Date.now(),
              messages: msgs,
            };
          }));
        }
      );
    } catch (e) {
      const msg = e instanceof AiError ? e.message : t('aiUnreadable');
      setSessions((prev) => prev.map((x) => {
        if (x.id !== targetId) return x;
        const msgs = [...x.messages];
        if (msgs.length && msgs[msgs.length - 1].role === 'assistant') {
          msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], text: msg };
        }
        return { ...x, messages: msgs };
      }));
    } finally {
      setSending(false);
      setSessions((prev) => { db.set('agSessions', prev); return prev; });
    }
  };

  const pcCount = sessions.filter((x) => x.source === 'pc').length;
  const localCount = sessions.length - pcCount;
  const filteredSessions = sessions.filter((x) => (filter === 'pc' ? x.source === 'pc' : filter === 'local' ? x.source !== 'pc' : true));
  const canSend = !sending && (Boolean(draft.trim()) || attachments.length > 0);
  const isOnline = Boolean((s.agUrl || '').trim());

  return html`<div class="screen ag-shell">
    <!-- Apple Liquid Glass Sidebar (Permanent on Landscape >= 960px, Slide-in Drawer on iPad mini Portrait) -->
    <aside class=${`ag-sidebar ${drawerOpen ? 'open' : ''}`} aria-label=${t('agSessions')}>
      <div class="safe-top"></div>
      <div class="ag-sb-head">
        <div class="ag-sb-brand">
          <span class=${`ag-dot ${isOnline ? 'on' : ''}`}></span>
          <span class="ag-sb-title">${t('agTitle')}</span>
        </div>
        <div class="ag-sb-tools">
          <button type="button" class=${`glass-icon small ${syncing ? 'ag-spin' : ''}`} aria-label=${t('agSyncPc')} onClick=${() => syncPc()}>${Icon.sync(16)}</button>
          <button type="button" class="glass-icon small" aria-label=${t('agNewChat')} onClick=${createNew}>${Icon.plus(17)}</button>
        </div>
      </div>

      <div class="ag-sb-tabs">
        <div class="segmented" role="tablist">
          <button class=${filter === 'all' ? 'on' : ''} onClick=${() => setFilter('all')}>${t('agAll')} ${sessions.length}</button>
          <button class=${filter === 'pc' ? 'on' : ''} onClick=${() => setFilter('pc')}>PC ${pcCount}</button>
          <button class=${filter === 'local' ? 'on' : ''} onClick=${() => setFilter('local')}>iPad ${localCount}</button>
        </div>
      </div>

      <div class="ag-sb-list">
        ${filteredSessions.map((x) => html`<button key=${x.id} class=${`ag-sb-item ${x.id === active?.id ? 'on' : ''}`} onClick=${() => openSession(x)}>
          <div class="ag-sb-item-row">
            <span class="ag-sb-item-title">${x.title}</span>
            <span role="button" tabindex="0" class=${`ag-sb-badge ${x.source === 'pc' ? 'pc' : ''}`}
              title="タップで PC / iPad 枠を切替"
              onClick=${(e) => toggleSessionSource(x.id, e)}>${x.source === 'pc' ? 'PC' : 'iPad'}</span>
          </div>
          <div class="ag-sb-item-meta">${(x.messages?.length || x.remoteCount || 0)}件</div>
        </button>`)}
        ${!filteredSessions.length && html`<div class="ag-sb-empty">${t('noPosts')}</div>`}
      </div>

      <div class="ag-sb-foot">
        ${s.agRemoteUrl && html`<button type="button" class="ag-sb-foot-btn" onClick=${() => window.open(s.agRemoteUrl, '_blank', 'noopener,noreferrer')}>
          ${Icon.external(16)}<span>${t('agOpenRemote')}</span>
        </button>`}
        <button type="button" class="ag-sb-foot-btn" onClick=${() => { setDrawerOpen(false); S.open({ name: 'agPresets' }); }}>
          ${Icon.sparkle(16)}<span>${t('agPresetsNav')}</span>
        </button>
        <button type="button" class="ag-sb-foot-btn" onClick=${() => { setDrawerOpen(false); S.open({ name: 'settings' }); }}>
          ${Icon.gear(16)}<span>${t('settings')}</span>
        </button>
      </div>
    </aside>

    ${drawerOpen && html`<div class="ag-drawer-bg" onClick=${() => setDrawerOpen(false)}></div>`}

    <!-- Main Chat Canvas -->
    <div class="ag-main">
      <div class="safe-top"></div>
      <header class="ag-menubar">
        <div class="ag-menubar-left">
          <button type="button" class="glass-icon ag-drawer-btn glass" aria-label=${t('agSessions')} onClick=${() => setDrawerOpen(!drawerOpen)}>${Icon.sessions(19)}</button>
          <span class="ag-bar-title">${active?.title || t('agTitle')}</span>
        </div>

        <div class="space-switch glass" role="tablist" aria-label="Space">
          <button type="button" role="tab" aria-selected="false" class="space-tab" onClick=${() => S.goHome()}>${t('tabMemo')}</button>
          <button type="button" role="tab" aria-selected="true" class="space-tab on">${t('tabChat')}</button>
        </div>

        <div class="ag-menubar-right">
          <div class="glass-group">
            <button type="button" class=${`glass-icon ${showMode ? 'accent' : ''}`} aria-expanded=${showMode} aria-label=${t('chatAiModel')} title=${`${shortModel} · ${effortCap}`}
              onClick=${() => setShowMode((v) => !v)}>${Icon.sparkle(19)}</button>
            <button type="button" class="glass-icon" aria-label=${t('agNewChat')} title=${t('agNewChat')} onClick=${createNew}>${Icon.plus(20)}</button>
            <button type="button" class="glass-icon" aria-label=${t('settings')} title=${t('settings')} onClick=${() => S.open({ name: 'settings' })}>${Icon.gear(20)}</button>
          </div>

          ${showMode && html`<div class="ag-menu-backdrop" onClick=${() => setShowMode(false)}></div>
          <div class="ag-model-menu glass" role="dialog" aria-label=${t('chatAiModel')}>
            <div class="ag-menu-sec-label">${t('chatAiEffort')}</div>
            <div class="segmented" style="width:100%">
              ${(modelMeta.efforts || ['low', 'medium', 'high']).map((ef) => html`<button
                key=${ef}
                class=${(s.agEffort || 'medium') === ef ? 'on' : ''}
                onClick=${() => S.updateSettings({ agEffort: ef })}>${ef.toUpperCase()}</button>`)}
            </div>

            <details class="ag-fold" open>
              <summary class="ag-fold-sum">
                <span>${t('chatAiModel')}</span>
                <span class="muted small-text">${shortModel}</span>
              </summary>
              <div class="ag-fold-list">
                ${DEFAULT_MODELS.map((m) => html`<button key=${m.id} type="button" class=${`ag-fold-item ${(s.agModel || DEFAULT_MODEL) === m.id ? 'on' : ''}`}
                  onClick=${() => S.updateSettings({ agModel: m.id })}>
                  <span>${m.label}</span>
                  ${(s.agModel || DEFAULT_MODEL) === m.id && html`<span class="accent">${Icon.check(15)}</span>`}
                </button>`)}
              </div>
            </details>

            <details class="ag-fold">
              <summary class="ag-fold-sum">
                <span>${t('agPresetsNav')}</span>
                <span class="muted small-text">${activePreset?.name || ''}</span>
              </summary>
              <div class="ag-fold-list">
                ${presets.map((p) => html`<button key=${p.id} type="button" class=${`ag-fold-item ${p.id === s.agActivePresetId ? 'on' : ''}`}
                  onClick=${() => {
                    S.updateSettings({ agActivePresetId: p.id, ...(p.model ? { agModel: p.model } : {}), ...(p.effort ? { agEffort: p.effort } : {}) });
                    setShowMode(false);
                  }}>
                  <span>${p.name}</span>
                  ${p.id === s.agActivePresetId && html`<span class="accent">${Icon.check(15)}</span>`}
                </button>`)}
                <button type="button" class="ag-fold-item accent" onClick=${() => { setShowMode(false); S.open({ name: 'agPresets' }); }}>
                  <span>${t('agPresetsNav')} …</span>
                  <span>${Icon.chevronRight(12)}</span>
                </button>
              </div>
            </details>
          </div>`}
        </div>
      </header>

      <div class="ag-scroll" ref=${scrollRef}>
        <div class="ag-thread">
          ${(!active || !active.messages?.length) && html`<div class="empty">
            <strong>${t('agTitle')}</strong>
            <p>${t('agEmptyHint')}</p>
          </div>`}

          ${(active?.messages || []).map((msg, idx) => html`<div key=${idx} class=${`ag-msg-row ag-row-${msg.role}`}>
            ${msg.role === 'assistant' && html`<button type="button" class="ag-avatar-btn" aria-label=${t('aiCharacter')} title=${t('aiCharacter')}
              onClick=${() => S.open({ name: 'character' })}><${PersonaAvatar} size=${26} /></button>`}

            <div class=${`ag-msg ag-msg-${msg.role}`}>
              ${msg.role === 'assistant' && msg.thought && html`<details class="ag-thought">
                <summary>${t('agThoughtLabel')}</summary>
                <div class="ag-thought-body">${msg.thought}</div>
              </details>`}

              ${msg.role === 'user' && editingIdx === idx ? html`<div class="ag-edit-card">
                <textarea class="ag-edit-ta" value=${editText}
                  oncompositionstart=${() => { editComposingRef.current = true; }}
                  oncompositionend=${() => { editComposingRef.current = false; }}
                  onInput=${(e) => setEditText(e.target.value)} />
                <div class="ag-edit-btns">
                  <button type="button" class="link-btn" onClick=${() => setEditingIdx(null)}>${t('cancel')}</button>
                  <button type="button" class="link-btn strong" onClick=${() => {
                    if (editComposingRef.current || sending) return;
                    const val = editText.trim();
                    if (!val) return;
                    setEditingIdx(null);
                    sendMessage(val, { trimTo: idx });
                  }}>${t('agEditResend')}</button>
                </div>
              </div>` : html`
                ${msg.role === 'user' && msg.attachments?.length > 0 && html`<div class="ag-sent-atts">
                  ${msg.attachments.map((a, ai) => a.mime?.startsWith('image/') && a.dataUrl
                    ? html`<img key=${ai} class="ag-sent-img" src=${a.dataUrl} alt=${a.name} />`
                    : html`<span key=${ai} class="ag-sent-pill">${a.name}</span>`)}
                </div>`}
                <div class="ag-bubble">
                  ${msg.role === 'user' ? msg.text : html`<${MarkdownView} text=${msg.text} />`}
                </div>
                <div class=${`ag-actions ${msg.role === 'user' ? 'right' : ''}`}>
                  ${msg.role === 'user' && html`
                    <${CopyIconBtn} text=${msg.text || ''} label=${t('copy')} />
                    <button type="button" class="ag-icon-act" aria-label=${t('edit')} title=${t('edit')}
                      onClick=${() => { setEditingIdx(idx); setEditText(msg.text || ''); }}>${Icon.edit(16)}</button>
                  `}
                  ${msg.role === 'assistant' && html`
                    <${CopyIconBtn} text=${msg.text || ''} label=${t('agCopyAll')} />
                    <button type="button" class="ag-icon-act" aria-label=${t('agSaveMemo')} title=${t('agSaveMemo')}
                      onClick=${() => S.saveFromAntigravity(msg.text || '')}>${Icon.book(16)}</button>
                    ${idx === active.messages.length - 1 && !sending && html`<button type="button" class="ag-icon-act" aria-label=${t('agRegen')} title=${t('agRegen')}
                      onClick=${() => {
                        const lastU = [...active.messages].slice(0, idx).reverse().find((x) => x.role === 'user');
                        if (lastU) sendMessage(lastU.text, { isRegen: true, trimTo: idx });
                      }}>${Icon.repeat(16)}</button>`}
                    ${(msg.model || msg.usage) && html`<span class="ag-meta">
                      ${[msg.model, msg.usage ? `in ${msg.usage.input_tokens || 0} / out ${msg.usage.output_tokens || 0}` : ''].filter(Boolean).join(' · ')}
                    </span>`}
                  `}
                </div>
              `}
            </div>

            ${msg.role === 'user' && html`<div class="ag-avatar-btn"><${ProfileAvatar} size=${26} /></div>`}
          </div>`)}
        </div>
      </div>

      <!-- Unified Composer (keyboard-safe + button keeps iOS keyboard open) -->
      <div class="composer">
        <div class="composer-card glass">
          ${tools && html`<div class="tools" onPointerDown=${(e) => e.preventDefault()}>
            <button type="button" tabIndex="-1" class="tool" onClick=${() => photoRef.current?.click()}><span>${Icon.photo(24)}</span>${t('photos')}</button>
            <button type="button" tabIndex="-1" class="tool" onClick=${() => cameraRef.current?.click()}><span>${Icon.camera(24)}</span>${t('camera')}</button>
            <button type="button" tabIndex="-1" class="tool" onClick=${() => fileRef.current?.click()}><span>${Icon.file(24)}</span>${t('agFiles')}</button>
          </div>`}
          ${attachments.length > 0 && html`<div class="pending">
            ${attachments.map((a, i) => a.mime.startsWith('image/') && a.dataUrl
              ? html`<div key=${i} class="thumb"><img class="thumb-img" src=${a.dataUrl} alt=${a.name} />
                  <button type="button" tabIndex="-1" class="thumb-x" aria-label=${t('remove')} onClick=${() => setAttachments((p) => p.filter((_, idx) => idx !== i))}>${Icon.close(12)}</button></div>`
              : html`<span key=${i} class="ag-file-pill">${a.name}
                  <button type="button" tabIndex="-1" class="ag-att-rm" aria-label=${t('remove')} onClick=${() => setAttachments((p) => p.filter((_, idx) => idx !== i))}>×</button></span>`)}
          </div>`}
          <div class="compose-row">
            <button
              type="button"
              tabIndex="-1"
              class=${`round ${tools ? 'on' : ''}`}
              aria-label=${tools ? t('closeTools') : t('addTools')}
              onPointerDown=${(e) => { e.preventDefault(); setTools((v) => !v); }}
              onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTools((v) => !v); } }}
            >${tools ? Icon.close() : Icon.plus()}</button>
            <div class="field" onTouchEnd=${(e) => {
              const ta = e.currentTarget.querySelector('textarea');
              if (!ta || document.activeElement === ta) return;
              e.preventDefault();
              focusWithoutSlide(ta);
            }}>
              <${AutoText} value=${draft} onInput=${setDraft} placeholder=${t('agPlaceholder')} label=${t('agPlaceholder')} maxRows=${6} class="field-input" onSubmit=${() => sendMessage(draft)} />
            </div>
            <button type="button" tabIndex="-1" class=${`round send ${canSend ? 'ready' : ''}`} aria-label=${t('send')} disabled=${!canSend}
              onPointerDown=${(e) => { e.preventDefault(); if (canSend) sendMessage(draft); }}>${Icon.send()}</button>
          </div>
        </div>
      </div>

      <input ref=${photoRef} type="file" accept="image/*" multiple hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref=${cameraRef} type="file" accept="image/*" capture="environment" hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref=${fileRef} type="file" multiple hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = ''; }} />
    </div>
  </div>`;
}

// ---- Full Preset / Rules / Skills Editor Screen ----

export function AgPresetsScreen() {
  const s = S.state.settings;
  const presets = s.agPresets || [];
  const rules = s.agRules || [];
  const skills = s.agSkills || [];
  const [busy, setBusy] = useState(false);

  const updatePresets = (next) => S.updateSettings({ agPresets: next });
  const updateRules = (next) => S.updateSettings({ agRules: next });
  const updateSkills = (next) => S.updateSettings({ agSkills: next });

  const syncFromPc = async () => {
    setBusy(true);
    try {
      const data = await agGetConfig(S.agConfig(false));
      if (Array.isArray(data.rules) && data.rules.length) updateRules(data.rules);
      if (Array.isArray(data.skills) && data.skills.length) updateSkills(data.skills);
      S.say('PC の .agents 設定を同期しました。');
    } catch (e) {
      S.say(e instanceof AiError ? e.message : t('offline'));
    } finally {
      setBusy(false);
    }
  };

  return html`<div class="screen grouped">
    <${NavBar} title=${t('agPresetsNav')} />
    <div class="scroll">
      <div class="group-title">Presets</div>
      ${presets.map((p, idx) => html`<div key=${p.id} class="group">
        <div class="row">
          <input class="row-input" value=${p.name} placeholder="Name"
            onInput=${(e) => updatePresets(presets.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} />
          ${presets.length > 1 && html`<button type="button" class="link-btn danger"
            onClick=${() => updatePresets(presets.filter((_, i) => i !== idx))}>${t('delete')}</button>`}
        </div>
        <div class="row">
          <input class="row-input" value=${p.desc || ''} placeholder="Description"
            onInput=${(e) => updatePresets(presets.map((x, i) => (i === idx ? { ...x, desc: e.target.value } : x)))} />
        </div>
        <div class="row">
          <textarea class="ag-preset-ta" value=${p.systemPrompt || ''} placeholder="System Prompt…"
            onInput=${(e) => updatePresets(presets.map((x, i) => (i === idx ? { ...x, systemPrompt: e.target.value } : x)))} />
        </div>
      </div>`)}

      <div class="group">
        <button class="row" onClick=${() => updatePresets([...presets, {
          id: 'p-' + Date.now().toString(36),
          name: 'New Preset',
          desc: '',
          model: s.agModel || DEFAULT_MODEL,
          effort: s.agEffort || 'medium',
          systemPrompt: '',
        }])}>
          <span class="row-label accent">${t('agAddPreset')}</span>
        </button>
      </div>

      <div class="group-title">Rules</div>
      ${rules.map((r, idx) => html`<div key=${r.id} class="group">
        <div class="row">
          <input class="row-input" value=${r.name}
            onInput=${(e) => updateRules(rules.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} />
          <input type="checkbox" checked=${!!r.enabled}
            onChange=${(e) => updateRules(rules.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x)))} />
          <button type="button" class="link-btn danger"
            onClick=${() => updateRules(rules.filter((_, i) => i !== idx))}>${t('delete')}</button>
        </div>
        <div class="row">
          <textarea class="ag-preset-ta" value=${r.content || ''} placeholder="Rule content…"
            onInput=${(e) => updateRules(rules.map((x, i) => (i === idx ? { ...x, content: e.target.value } : x)))} />
        </div>
        ${(s.agUrl || '').trim() && html`<button class="row" onClick=${async () => {
          try { await agSaveRule(S.agConfig(false), r); S.say('PC 側のルールに反映しました。'); }
          catch (e) { S.say(e instanceof AiError ? e.message : t('offline')); }
        }}><span class="row-label accent">${t('agPushRule')}</span></button>`}
      </div>`)}

      <div class="group">
        <button class="row" onClick=${() => updateRules([...rules, { id: 'r-' + Date.now().toString(36), name: 'custom-rule', enabled: true, content: '' }])}>
          <span class="row-label accent">${t('agAddRule')}</span>
        </button>
        ${(s.agUrl || '').trim() && html`<button class="row" disabled=${busy} onClick=${syncFromPc}>
          <span class="row-label accent">${busy ? '…' : t('agSyncConfig')}</span>
        </button>`}
      </div>

      <div class="group-title">Skills</div>
      <div class="group">
        ${skills.map((sk, idx) => html`<label key=${sk.id} class="row">
          <div class="flex"><div class="row-label">${sk.name}</div><div class="muted small-text">${sk.desc || ''}</div></div>
          <input type="checkbox" checked=${!!sk.enabled}
            onChange=${(e) => updateSkills(skills.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x)))} />
        </label>`)}
      </div>
    </div>
  </div>`;
}
