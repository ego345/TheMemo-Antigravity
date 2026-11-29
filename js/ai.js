// Antigravity PC Bridge の呼び出しと、The Memo のすべてのプロンプト
// (Gemini API ではなく、自宅 Windows PC の Antigravity CLI / Gemini 4 Neon に接続する)
import { t } from './i18n.js';

export const DEFAULT_MODEL = 'gemini-4-neon';
export const DEFAULT_EFFORT = 'medium';

export const DEFAULT_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
];

export class AiError extends Error {}

function cleanBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function makeHeaders(key) {
  const h = { 'Content-Type': 'application/json' };
  if (key) h['X-Auth-Key'] = String(key).trim();
  return h;
}

/**
 * The Memo のオンデマンドAI介入用 (コメント・整え・アイデア・まとめ・振り返り)
 * cfg: { url, key, effort, workspace }
 * turns: [{fromUser, text}]
 */
export async function generate(cfg, model, system, turns, json = false) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));
  const prompt = turns.map((x) => `${x.fromUser ? 'User' : 'Assistant'}:\n${x.text}`).join('\n\n');
  const sys = json
    ? `${system}\n\nRespond with valid JSON only.`
    : system;

  let text = '';
  await agStreamChat(
    cfg,
    {
      sessionId: 'memo-' + Date.now().toString(36),
      prompt,
      model: model || DEFAULT_MODEL,
      effort: cfg?.effort || DEFAULT_EFFORT,
      systemInstructions: sys,
    },
    (chunk) => {
      if (chunk.text) text = chunk.text;
    }
  );
  const out = text.trim();
  if (!out) throw new AiError(t('aiEmpty', { r: '' }));
  return out;
}

export async function agHealth(cfg) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));
  const res = await agFetch(`${base}/api/health`, 'GET', cfg?.key);
  return res.json();
}

export async function agListModels(cfg) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));
  const res = await agFetch(`${base}/api/models`, 'GET', cfg?.key);
  const data = await res.json();
  return Array.isArray(data.models) && data.models.length ? data.models : DEFAULT_MODELS;
}

export async function agListConversations(cfg, limit = 30) {
  const base = cleanBase(cfg?.url);
  if (!base) return [];
  const res = await agFetch(`${base}/api/conversations?limit=${limit}`, 'GET', cfg?.key);
  const data = await res.json();
  return Array.isArray(data.conversations) ? data.conversations : [];
}

export async function agGetConversation(cfg, convId) {
  const base = cleanBase(cfg?.url);
  if (!base || !convId) return null;
  const res = await agFetch(`${base}/api/conversations/${encodeURIComponent(convId)}`, 'GET', cfg?.key);
  return res.json();
}

export async function agGetConfig(cfg) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));
  const res = await agFetch(`${base}/api/config`, 'GET', cfg?.key);
  return res.json();
}

export async function agSaveRule(cfg, rule) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));
  const res = await agFetch(`${base}/api/config/rule`, 'POST', cfg?.key, rule);
  return res.json();
}

export async function agStreamChat(cfg, req, onChunk) {
  const base = cleanBase(cfg?.url);
  if (!base) throw new AiError(t('needKey'));

  const payload = {
    session_id: req.sessionId,
    conversation_id: req.conversationId || undefined,
    prompt: req.prompt,
    model: req.model || DEFAULT_MODEL,
    effort: req.effort || DEFAULT_EFFORT,
    preset: req.preset || undefined,
    system_instructions: req.systemInstructions || undefined,
    skills: req.skills?.length ? req.skills : undefined,
    workspace: cfg?.workspace || undefined,
    attachments: req.attachments?.length
      ? req.attachments.map((a) => ({ name: a.name, mime: a.mime, data_base64: a.dataUrl }))
      : undefined,
  };

  const res = await agFetch(`${base}/api/chat`, 'POST', cfg?.key, payload);
  const ct = res.headers.get('content-type') || '';

  if (ct.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accText = '';
    let accThought = '';
    let convId = req.conversationId || null;
    let modelSlug = `${payload.model}-${payload.effort}`;
    let usage = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') break;
        try {
          const evt = JSON.parse(raw);
          if (evt.conversation_id) convId = evt.conversation_id;
          if (evt.model) modelSlug = evt.model;
          if (evt.usage) usage = evt.usage;
          if (evt.thought) accThought += evt.thought;
          if (evt.token) accText += evt.token;
          if (evt.error) throw new AiError(evt.error);
          onChunk({ thought: accThought, text: accText, conversationId: convId, model: modelSlug, usage, done: false });
        } catch (e) {
          if (e instanceof AiError) throw e;
        }
      }
    }
    onChunk({ thought: accThought, text: accText, conversationId: convId, model: modelSlug, usage, done: true });
    return { thought: accThought, text: accText, conversationId: convId, model: modelSlug, usage };
  }

  const data = await res.json();
  if (data.error) throw new AiError(data.error);
  const out = { thought: data.thought || '', text: data.text || '', conversationId: data.conversation_id || null, done: true };
  onChunk(out);
  return out;
}

async function agFetch(url, method, key, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: makeHeaders(key),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new AiError(t('offline'));
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let detail = '';
    try { detail = JSON.parse(raw).detail || JSON.parse(raw).error || ''; } catch { /* ignore */ }
    const code = res.status;
    const hint = [401, 403].includes(code) ? t('aiKeyHint') : code >= 500 ? t('aiServerHint') : '';
    throw new AiError([t('aiFailed', { code }), hint, detail].filter(Boolean).join('\n'));
  }
  return res;
}

// ---- プロンプト (The Memo 互換) ----

const PLAIN = 'Markdown記法(# や ** など)は使わず、プレーンテキストで、メモと同じ言語で書いてください。'
  + 'スマホの小さな画面で読むので簡潔にしてください。';

const SAFETY = 'もし死にたい気持ちなど強い苦しみがうかがえる時だけは、分析をせずに気持ちに寄り添い、'
  + '信頼できる人や専門の相談窓口に話すようやさしくすすめてください。';

export function personaPrompt(p) {
  let s = `あなたは「${p.name.trim()}」として振る舞います。`;
  if (p.role.trim()) s += `人物・役割: ${p.role.trim()} `;
  if (p.style.trim()) s += `話し方: ${p.style.trim()} `;
  if (p.aboutUser.trim()) {
    s += `ユーザーについて前もって知っていること: ${p.aboutUser.trim()} `;
    s += 'これは必要な時だけ自然に活かし、毎回わざわざ触れないでください。';
  }
  return s + SAFETY;
}

const POLISH = 'あなたは、散歩中に書かれた走り書きのメモを整える編集者です。'
  + 'メモには、思いついた言葉が断片的に並んでいたり、誤字や言い間違い、'
  + '音声入力の誤変換が混ざっていたりします。書き手の意図と内容は変えずに、'
  + '誤りを直し、言葉どうしをつなげて読みやすくしてください。'
  + 'メモにない事実や意見は付け足さないでください。'
  + '整えた結果だけを出力し、前置きや説明は書かないでください。';

export const POLISH_PROSE = POLISH + '自然な文章にしてください。段落はできるだけ少なく(1〜3段落)、'
  + '短い文は1文ずつ改行せず、同じ段落の中でつなげてください。' + PLAIN;

export const POLISH_BULLETS = POLISH + '要点ごとの箇条書きにしてください。1項目1行で、行頭は「・」を使います。' + PLAIN;

export const IDEAS = 'あなたはアイデアの壁打ち相手です。ユーザーのメモにあるアイデアを発展させてください。'
  + '「別の視点」「掘り下げる問い」「次の小さな一歩」の3つの見出しで、'
  + 'それぞれ2個ずつ、1項目40文字以内で具体的に提案してください(行頭は「・」)。'
  + 'メモの内容を言い直すだけの項目は書かないでください。'
  + '前置きや挨拶は書かず、最初の見出しから書き始めてください。' + PLAIN;

export function titleTagsPrompt(tagNames) {
  const list = tagNames.length ? tagNames.map((x) => `「${x}」`).join('、') : '(なし)';
  return 'ユーザーのメモに、後から探しやすいタイトル・タグ・ハッシュタグを付けてください。'
    + '次の形式のJSONだけを出力してください: {"title": "...", "tags": ["..."], "hashtags": ["..."]}。'
    + 'title は20文字以内。'
    + `tags は次の一覧の中から、内容に本当に合うものだけを0〜2個選んでください: ${list}。`
    + '一覧にない言葉は tags に絶対に入れないでください。合うものがなければ空の配列にします。'
    + 'hashtags は、メモに出てくる固有の物・場所・テーマを表す短い言葉を0〜3個(# は付けない、空白なし)。'
    + 'どれもメモと同じ言語で書いてください。';
}

export function commentPrompt(p) {
  return personaPrompt(p) + `ユーザーのメモ全体を読み、${p.name}としてひとつにまとまったコメントを書いてください。`
    + 'メモに表れた思いや関心を読み解いた見立てと、本人が考えを深められる問いを1つ含めます。'
    + '3〜5文、200文字程度で、段落は1つにしてください。'
    + 'メモの内容を言い直すだけにならないようにし、前置きや挨拶は書かないでください。' + PLAIN;
}

export const REVIEW = 'あなたはユーザーのメモを一緒にふりかえる相手です。'
  + 'ある期間のメモが【日付 時刻】付きで渡されます。次の3つの見出しで書いてください: '
  + '「よく出てきたテーマ」(2〜4個、どの日のメモに出てきたかも添える)、'
  + '「気づいたこと」(考えの変化やつながり)、「次に試すこと」(2〜3個)。'
  + '行頭は「・」を使ってください。前置きや挨拶は書かないでください。' + PLAIN;

export const DAY_SUMMARY = 'ある一日にユーザーが書いた投稿(メモ)が、【時刻】付きで時間順に渡されます。'
  + 'その日一日を短くまとめてください。最初に一日を表す一文を書き、'
  + '続けて出来事や考えたことの要点を3〜5個、行頭に「・」を付けて書きます。'
  + '投稿にない事実は付け足さないでください。前置きや挨拶は書かないでください。' + PLAIN;

export function dayCommentPrompt(p) {
  return personaPrompt(p) + 'ある一日にユーザーが書いた投稿(メモ)が、【時刻】付きで時間順に渡されます。'
    + `その一日全体を読み、${p.name}として、一日の流れに表れた心の動きや関心を読み解き、`
    + '本人が明日に向けて考えを深められる問いを1つ添えたコメントを書いてください。'
    + '4〜6文、250文字程度で、段落は1つ。前置きや挨拶は書かないでください。' + PLAIN;
}

export function chatPrompt(memoText, p, earlierComment = '') {
  return personaPrompt(p) + `ユーザーが書いた投稿(メモ)の下の返信欄で、${p.name}としてユーザーと会話します。`
    + 'SNS の返信のように、ユーザーの最後の返信に直接答えてください。2〜4文程度で短く、要点から書いてください。'
    + PLAIN + '\n\n--- 投稿 ---\n' + memoText
    + (earlierComment.trim() ? `\n\n--- あなたが先に書いたコメント ---\n${earlierComment.trim()}` : '');
}

export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new AiError(t('aiUnreadable'));
  return JSON.parse(text.slice(start, end + 1));
}
