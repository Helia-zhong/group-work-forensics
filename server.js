/* ==========================================================
   server.js —— 小组作业鉴定所 后端
   读取 .env（绝对不进前端），提供：
     POST /api/analyze       群聊鉴定（纯文本 or 多模态带图片，12s 超时兜底本地规则引擎）
     POST /api/cui           三档语气催命话术
     POST /api/countermock   AI 扮演摆烂组员对线（第 1 轮嘴硬 / 第 2 轮玩家钉死）
   ========================================================== */

require('dotenv').config();
const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// body-parser —— 放宽 limit 以接收 base64 图片（~600KB 压缩后）
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ============ LLM 配置（仅在后端可见） ============ */
const LLM_API_KEY = process.env.LLM_API_KEY;
const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4').replace(/\/+$/, '');
const LLM_MODEL = process.env.LLM_MODEL || 'glm-4-flash';
const VISION_FALLBACK = process.env.VISION_MODEL_FALLBACK || 'glm-4.6v-flash';
const TIMEOUT_MS = 12000;

// 可用性探测
const LLM_AVAILABLE = Boolean(LLM_API_KEY && LLM_API_KEY.length > 5);

/* ============ 通用 LLM 调用（带 12s 超时 + 双视觉模型回退） ============ */
async function callLLM({ model, messages, imageDataUrl = null, temperature = 0.7 }) {
  // 12s 超时兜底
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const payload = {
    model,
    temperature,
    messages
  };

  // 视觉模型消息拼装（如果有图）
  if (imageDataUrl && messages.length) {
    // 把最后一条 user 消息升级成多模态
    const last = messages[messages.length - 1];
    if (last.role === 'user' && typeof last.content === 'string') {
      last.content = [
        { type: 'image_url', image_url: { url: imageDataUrl } },
        { type: 'text', text: last.content }
      ];
    }
  }

  try {
    const resp = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${LLM_API_KEY}`
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status} ${txt.slice(0, 200)}`);
    }
    const data = await resp.json();
    const text = data?.choices?.[0]?.message?.content || '';
    return { ok: true, text };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err) };
  }
}

/* ============ 尝试视觉模型（双模型回退） ============ */
async function callVision(firstModel, fallbackModel, messages, imageDataUrl) {
  let r = await callLLM({ model: firstModel, messages, imageDataUrl, temperature: 0.2 });
  if (r.ok) return r;
  // 第一次失败（任何原因：报错、超时、鉴权）都试一次 fallback
  if (fallbackModel && fallbackModel !== firstModel) {
    console.log(`[vision] ${firstModel} 失败：${r.error}，回退 ${fallbackModel}`);
    r = await callLLM({ model: fallbackModel, messages, imageDataUrl, temperature: 0.2 });
  }
  return r;
}

/* ============ 把 LLM 输出解析成 JSON（尽量） ============ */
function tryParseJSON(text) {
  if (!text) return null;
  // 去掉可能的 ```json ``` 包裹
  const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  try { return JSON.parse(clean); } catch {
    // 尝试从文本中抽取第一个 JSON 对象
    const m = clean.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch {} }
    return null;
  }
}

/* ============================================================
   GET /  —— 首页
   ============================================================ */
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

/* ============================================================
   POST /api/analyze
   body: { text?: string, imageBase64?: string, imageMime?: string }
   流程：
     有图 → 视觉模型（或回退）识别并结构化 → 失败/超时 → 前端收到 fallback 标识
     纯文本 → 文本模型 LLM_MODEL → 失败/超时 → 同上
   返回：{ source: "llm"|"fallback", parsed, llmText? }
   前端收到后，仍然会用本地规则引擎再跑一遍，然后根据 llm 输出做增强/兜底
   ============================================================ */
app.post('/api/analyze', async (req, res) => {
  const { text = '', imageBase64 = '', imageMime = '' } = req.body || {};
  const hasImage = Boolean(imageBase64);

  // 如果完全没内容，直接回本地引擎占位
  if (!text.trim() && !hasImage) {
    return res.json({ source: 'fallback', parsed: null, reason: 'empty' });
  }

  // —— 没有 key 的时候，直接告诉前端走纯本地规则引擎
  if (!LLM_AVAILABLE) {
    console.log('[analyze] LLM_API_KEY 未配置，走纯本地规则引擎');
    return res.json({ source: 'fallback', parsed: null, reason: 'no_key' });
  }

  let llmResult = { ok: false, error: 'not_called' };
  let dataUrl = null;

  if (hasImage) {
    const mime = imageMime || 'image/jpeg';
    const b64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');
    dataUrl = `data:${mime};base64,${b64}`;

    const promptText = text.trim()
      ? `下面是一张微信群聊截图和一段用户手工转录的文字（可能不完整）。请先识别截图里的完整聊天记录（说话人 + 消息内容），再把转录文字补进来合并成完整文本。然后按 JSON 格式输出：\n\n用户转录：\n${text}`
      : `下面是一张微信群聊截图。请识别完整聊天记录（说话人 + 消息内容），然后按 JSON 格式输出。`;

    const messages = [
      { role: 'system', content: `你是微信群聊记录识别与鉴定助手。先 OCR 图片中的完整聊天，然后对每位组员的消息做标记：green（干货交付）/amber（水话氛围）/red（甩锅推托）/muted（中性）。严格按 JSON 返回，不要多写。格式：
{
  "rawText": "完整聊天纯文本，每行 说话人：消息",
  "analysis": [
    { "speaker": "张三", "green": 3, "amber": 2, "red": 0, "title": "靠谱骨干", "risk": "low", "sampleEvidence": ["我通宵写完了", "代码发群里了"] },
    ...
  ],
  "verdict": "整体一句话结论（≤40 字）"
}` },
      { role: 'user', content: promptText }
    ];

    llmResult = await callVision('glm-4v-flash', VISION_FALLBACK, messages, dataUrl);
  } else {
    const messages = [
      { role: 'system', content: `你是大学生小组作业鉴定助手。严格按 JSON 返回，不要任何额外解释。格式：
{
  "analysis": [
    { "speaker": "张三", "green": 3, "amber": 2, "red": 0, "title": "靠谱骨干", "risk": "low" },
    ...
  ],
  "verdict": "整体一句话结论（≤40 字）"
}` },
      { role: 'user', content: `请分析下面的微信群聊，判断每位组员的贡献情况：\n\n${text}` }
    ];

    llmResult = await callLLM({ model: LLM_MODEL, messages, temperature: 0.2 });
  }

  if (!llmResult.ok) {
    console.log(`[analyze] LLM 失败/超时：${llmResult.error}，前端将无缝切到本地规则引擎`);
    return res.json({ source: 'fallback', parsed: null, reason: llmResult.error });
  }

  const parsed = tryParseJSON(llmResult.text);
  if (!parsed) {
    return res.json({ source: 'fallback', parsed: null, reason: 'parse_error', rawLLM: llmResult.text.slice(0, 400) });
  }

  return res.json({ source: 'llm', parsed, rawLLM: llmResult.text.slice(0, 600) });
});

/* ============================================================
   POST /api/cui  —— 三档语气催命话术
   body: {
     targetName, targetProfile, sampleMessages, // 目标组员画像
     teamContext,                                 // 整个组的氛围一句话
     deadline,                                    // 截止日期自然语言
     level: 1 | 2 | 3                             // 三档
   }
   同样 12s 超时，失败时前端会用本地模板兜底
   ============================================================ */
app.post('/api/cui', async (req, res) => {
  const { targetName = '某位同学', targetProfile = '', sampleMessages = [], teamContext = '', deadline = '', level = 1 } = req.body || {};

  if (!LLM_AVAILABLE) {
    return res.json({ source: 'fallback', cui: null, reason: 'no_key' });
  }

  const levelDesc = level == 1
    ? '第 1 档：温和给台阶。离截止还有两三天，提醒推进，语气柔和带鼓励。'
    : level == 2
    ? '第 2 档：不卑不亢留痕。只剩 24 小时，明确交付物和时间节点，方便群里留证据。'
    : '第 3 档：抄送老师核威慑。DDL 前夜彻底摆烂，体面带刀，明确说"如果实在困难我只能按实际贡献上报"。';

  const messages = [
    { role: 'system', content: `你是一个大学生小组作业"体面催命嘴替"。输出一段可以直接发到微信群里的话术，${levelDesc}
要求：
- 称呼同学大名（可用"XX"占位但要具体）
- 结合对方画像和他过去说过的话
- 话术可直接复制粘贴发送，不要加引号，不要额外解释
- 字数控制在 80~180 字
- 结尾要有明确的行动期待，但语气要"体面"` },
    { role: 'user', content: `目标同学：${targetName}
他在群里的典型表现：${targetProfile || '（未知）'}
他说过的话（取几句）：${(sampleMessages || []).slice(0, 5).join(' | ') || '（无）'}
小组整体氛围：${teamContext || '（未知）'}
截止日期：${deadline || '（未知）'}

请生成话术：` }
  ];

  const r = await callLLM({ model: LLM_MODEL, messages, temperature: 0.8 });
  if (!r.ok) {
    return res.json({ source: 'fallback', cui: null, reason: r.error });
  }

  return res.json({ source: 'llm', cui: r.text.trim() });
});

/* ============================================================
   POST /api/countermock  —— AI 扮演摆烂组员对线
   body: {
     stage: 1 | 2,
     targetName, targetProfile,
     playerMessage   // 玩家刚发的话术
   }
   stage=1：AI 必须嘴硬找借口推脱，返回 { reply, excuseType }
   stage=2：玩家钉死后 AI 必须认输 / 接受，返回 { reply, excuseType: null, final: true }
   excuseType 从 ["拖延画饼","情绪道德绑架","甩锅推诿","技术性阻碍","装死失联"] 里选
   ============================================================ */
app.post('/api/countermock', async (req, res) => {
  const { stage = 1, targetName = '那位同学', targetProfile = '', playerMessage = '' } = req.body || {};

  if (!LLM_AVAILABLE) {
    return res.json({ source: 'fallback', reply: null, excuseType: null });
  }

  const sysPrompt = stage === 1
    ? `你现在扮演一位大学生摆烂组员"${targetName}"，真实口吻回复对方的催命。
要求：
- 必须嘴硬找借口推脱，绝对不能答应"马上做"、"好的"、"我发你"
- 借口类型从 5 类里选：拖延画饼（"我今晚一定弄"）/ 情绪道德绑架（"你能不能别催"）/ 甩锅推诿（"这本来不是我的活"）/ 技术性阻碍（"电脑崩了网断了"）/ 装死失联（不正面回应）
- 输出严格 JSON：{ "reply": "一段 15~50 字的微信式口语", "excuseType": "五类之一" }
- 不要加 Markdown 代码块`
    : `你现在扮演那位摆烂组员"${targetName}"。前一轮对方已经把 DDL 和交付物钉死了，现在轮到你回复。
要求：
- 不能继续硬扛，必须"妥协/接受/认怂"其中一种
- 输出严格 JSON：{ "reply": "一段 15~40 字的认怂/妥协回复", "excuseType": null, "final": true }`;

  const messages = [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: `对方刚发的话：\n${playerMessage || '（空）'}\n\n请回复：` }
  ];

  const r = await callLLM({ model: LLM_MODEL, messages, temperature: 0.85 });
  if (!r.ok) {
    return res.json({ source: 'fallback', reply: null, excuseType: null, error: r.error });
  }

  const parsed = tryParseJSON(r.text) || {};
  if (!parsed.reply) {
    // JSON 解析失败，直接用原始文本当 reply
    parsed.reply = r.text.trim();
  }
  parsed.excuseType = stage === 2 ? null : (parsed.excuseType || '拖延画饼');
  parsed.final = stage === 2 ? true : false;

  return res.json({ source: 'llm', ...parsed });
});

/* ============ 兜底：所有 API 统一超时（Express 级） ============ */
app.use((err, req, res, next) => {
  console.error('[express] error:', err);
  if (!res.headersSent) {
    res.status(500).json({ source: 'fallback', reason: err?.message || 'server_error' });
  }
});

app.listen(PORT, () => {
  console.log(`📁 小组作业鉴定所已启动 → http://localhost:${PORT}`);
  if (LLM_AVAILABLE) {
    console.log(`   🔑 LLM 已就绪：${LLM_MODEL} @ ${LLM_BASE_URL}`);
    console.log(`   🔍 视觉模型：glm-4v-flash → 回退 ${VISION_FALLBACK}`);
  } else {
    console.log('   ⚠️  LLM_API_KEY 未配置，所有 AI 能力将自动回退到本地规则引擎');
    console.log('   📝 复制 .env.example 为 .env 填入 key 即可启用');
  }
  console.log(`   ⏱  LLM 超时兜底：${TIMEOUT_MS}ms`);
});
