/* ==========================================================
   app.js —— 小组作业鉴定所 主控制器（阶段 2：AI + 催命 + 对线 + 分工单）
   ========================================================== */

(function () {
  'use strict';

  /* ===== DOM 引用 ===== */
  const $ = id => document.getElementById(id);
  const chatInput = $('chat-input');
  const annotationView = $('annotation-view');
  const editorWrap = $('editor-wrap');
  const dropzone = $('dropzone');
  const fileInput = $('file-input');
  const dzFile = $('dz-file');
  const charCount = $('char-count');

  const btnDiagnose = $('btn-diagnose');
  const btnBackEdit = $('btn-back-edit');
  const btnReset = $('btn-reset');
  const btnAbout = $('btn-about');

  const receiptWrap = $('receipt-wrap');
  const emptyHint = $('empty-hint');
  const receipt = $('receipt');
  const memberList = $('member-list');
  const receiptTitle = $('receipt-title');
  const receiptSub = $('receipt-sub');
  const receiptId = $('receipt-id');
  const sumBarFill = $('sum-bar-fill');
  const sumText = $('sum-text');
  const adviceBlock = $('advice-block');
  const stampEl = $('stamp');
  const stampLine1 = $('stamp-line1');
  const stampLine2 = $('stamp-line2');
  const stampLine3 = $('stamp-line3');
  const stampOuter = $('stamp-outer');
  const barcodeBars = $('barcode-bars');
  const modeSwitch = $('mode-switch');
  const modeFun = document.querySelector('.mode-fun');
  const modeTeacher = document.querySelector('.mode-teacher');

  const btnCopyMd = $('btn-copy-md');
  const btnDownloadPng = $('btn-download-png');

  /* —— 抽屉（催命 + 对线） —— */
  const cuiMask = $('cui-mask');
  const cuiDrawer = $('cui-drawer');
  const cuiClose = $('cui-close');
  const targetRow = $('target-row');
  const cuiLevelSection = $('cui-level-section');
  const cuiPanelSection = $('cui-panel-section');
  const countermockSection = $('countermock-section');
  const levelRange = $('level-range');
  const levelHint = $('level-hint');
  const cuiText = $('cui-text');
  const cuiSourceBadge = $('cui-source-badge');
  const btnCuiRegenerate = $('btn-cui-regenerate');
  const btnCopyCui = $('btn-copy-cui');
  const mockChat = $('mock-chat');
  const mockInput = $('mock-input');
  const btnMockSend = $('btn-mock-send');
  const mockFinal = $('mock-final');
  const mockFinalText = $('mock-final-text');
  const btnMockCopy = $('btn-mock-copy');
  const btnMockRestart = $('btn-mock-restart');

  /* —— 分工单弹窗 —— */
  const teamSheetBtn = $('btn-team-sheet');
  const teamModalMask = $('team-modal-mask');
  const teamModalClose = $('team-modal-close');
  const tfName = $('tf-name');
  const tfDeadline = $('tf-deadline');
  const tfTopic = $('tf-topic');
  const tfMembers = $('tf-members');
  const tfMemberTemplate = tfMembers.querySelector('.tf-member-template');
  const tfAddMember = $('tf-add-member');
  const teamResult = $('team-result');
  const trLink = $('tr-link');
  const btnTrCopy = $('btn-tr-copy');
  const btnTrOpen = $('btn-tr-open');
  const tfHint = $('tf-hint');

  // 分工单提示显隐：只要小组名+截止日期有一个空就显示提示，两个都填了就隐藏
  function refreshTfHint() {
    const ok = tfName.value.trim() && tfDeadline.value.trim();
    if (tfHint) tfHint.classList.toggle('hidden', !!ok);
  }
  tfName.addEventListener('input', refreshTfHint);
  tfDeadline.addEventListener('input', refreshTfHint);

  const toastEl = $('toast');

  /* ===== 运行时状态 ===== */
  let state = {
    currentSample: null,
    result: null,
    isTeacherMode: false,
    annotated: false,
    // 截图：压缩后的 dataURL
    imageDataUrl: null,
    imageMime: '',
    // 抽屉状态
    currentTarget: null,       // member 对象
    currentLevel: 2,
    mockStage: 1,              // 1 = 玩家刚发一次等 AI 推脱；2 = 玩家钉死终结
    mockChatLog: [],           // { role, text, excuseType? }
    mockFinalCui: '',          // 终结话术（档位 3）
    // 正在请求的 AbortController 引用（用于切人/重置时丢弃）
    pendingAbort: null
  };

  /* ===== 丢弃所有未完成的 AI 请求 ===== */
  function cancelPendingAbort() {
    if (state.pendingAbort) {
      try { state.pendingAbort.abort(); } catch (e) {}
      state.pendingAbort = null;
    }
  }

  /* ===== Toast ===== */
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  /* ===== 通用 fetch（支持传入外部 AbortController，用于切人时丢弃旧请求） ===== */
  async function fetchTimed(url, opts = {}, timeoutMs = 12000, externalAbort) {
    const timerController = new AbortController();
    const timer = setTimeout(() => timerController.abort(), timeoutMs);
    // 如果外部有 controller，串联两个 signal
    let signal = timerController.signal;
    if (externalAbort) {
      // 外部 abort 也能触发 fetch
      externalAbort.signal.addEventListener('abort', () => timerController.abort());
      // 如果外部已经 abort 就立刻抛
      if (externalAbort.signal.aborted) {
        clearTimeout(timer);
        throw new DOMException('Aborted', 'AbortError');
      }
      signal = timerController.signal;
    }
    try {
      const res = await fetch(url, { ...opts, signal });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  /* ============================================================
     图片压缩：Canvas drawImage → 长边缩到 800px，quality 0.7
     返回 dataURL（含 mime）
     ============================================================ */
  async function compressImage(file, maxEdge = 800, quality = 0.7) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read_fail'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('img_fail'));
        img.onload = () => {
          let w = img.naturalWidth;
          let h = img.naturalHeight;
          if (w > h && w > maxEdge) { h = Math.round(h * maxEdge / w); w = maxEdge; }
          else if (h > maxEdge) { w = Math.round(w * maxEdge / h); h = maxEdge; }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          resolve({ dataUrl: canvas.toDataURL(mime, quality), mime, w, h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ===== 字数统计 ===== */
  chatInput.addEventListener('input', () => {
    charCount.textContent = chatInput.value.length + ' 字';
  });

  /* ===== 统一清理所有鉴定相关状态（防止样例切换 / 重置时串数据） ===== */
  function clearAllResultState() {
    cancelPendingAbort();
    // 核心数据
    state.result = null;
    state.annotated = false;
    state.currentSample = null;
    // 截图相关
    state.imageDataUrl = null;
    state.imageMime = '';
    dzFile.classList.add('hidden');
    dzFile.textContent = '';
    if (fileInput) fileInput.value = '';
    // 抽屉（催命 + 对线）
    state.currentTarget = null;
    state.currentLevel = 2;
    state.mockStage = 1;
    state.mockChatLog = [];
    state.mockFinalCui = '';
    // 小票 & 空态
    emptyHint.classList.remove('hidden');
    receiptWrap.classList.add('hidden');
    receiptId.textContent = 'GP-2026-1208-001';
    modeSwitch.checked = false;
    state.isTeacherMode = false;
    if (modeFun) modeFun.classList.add('active');
    if (modeTeacher) modeTeacher.classList.remove('active');
    btnCopyMd.classList.add('hidden');
    // 清 AI source badge（旧 DOM 节点残留）
    const oldBadge = document.getElementById('ai-source-badge');
    if (oldBadge) oldBadge.remove();
    // 清 annotation
    exitAnnotationView();
    // 清抽屉
    closeCuiDrawer();
  }

  /* ===== 样例按钮 ===== */
  const SAMPLE_TITLES = { huashui: '高危', shuaiguo: '高危', shenxian: '正面' };
  function updateSampleBtnHighlight(activeKey) {
    document.querySelectorAll('.sample-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.sample === activeKey);
    });
  }
  document.querySelectorAll('.sample-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sample;
      clearAllResultState();
      chatInput.value = window.Samples[key];
      state.currentSample = key;
      state.annotated = false;
      charCount.textContent = chatInput.value.length + ' 字';
      updateSampleBtnHighlight(key);
      toast('样例已载入，点击"开始 X 光鉴定"');
    });
  });

  /* ===== 截图上传 / 拖拽 / Ctrl+V ===== */
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
  dropzone.addEventListener('drop', e => {
    e.preventDefault(); dropzone.classList.remove('drag');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', e => {
    if (e.target.files.length) handleFile(e.target.files[0]);
  });
  document.addEventListener('paste', e => {
    const imgs = [...(e.clipboardData?.items || [])].filter(i => i.type.startsWith('image/'));
    if (imgs.length && (document.activeElement === dropzone || dropzone.matches(':hover'))) {
      e.preventDefault();
      const f = imgs[0].getAsFile();
      if (f) handleFile(f);
    }
  });

  async function handleFile(file) {
    try {
      dzFile.textContent = '⏳ 图片压缩中... ' + file.name;
      const { dataUrl, mime, w, h } = await compressImage(file);
      state.imageDataUrl = dataUrl;
      state.imageMime = mime;
      const kb = Math.round(dataUrl.length * 3 / 4 / 1024);
      dzFile.textContent = `📎 ${file.name} → ${w}×${h} · ${kb} KB（已压缩）`;
      dzFile.classList.remove('hidden');
      toast('✅ 截图已压缩，鉴定时会一起发给后端');
    } catch (err) {
      console.warn('图片压缩失败：', err);
      toast('⚠️ 图片加载失败，请手动粘贴文本');
    }
  }

  /* ============================================================
     开始鉴定（带 AI + 12s 超时 + 无缝回退）
     ============================================================ */
  btnDiagnose.addEventListener('click', async () => {
    const raw = chatInput.value.trim();
    const hasImage = Boolean(state.imageDataUrl);
    if (!raw && !hasImage) {
      toast('⚠️ 物证台是空的，先粘贴点什么或传张截图'); return;
    }

    // —— 先走本地规则引擎必跑一遍（不管 AI 成败）——
    const localMsgs = Rules.parseChatText(raw || '');
    const localResult = localMsgs.length >= 1 ? Rules.analyze(localMsgs) : null;

    // —— 先做"AI 尝试"按钮态——
    btnDiagnose.disabled = true;
    const origText = btnDiagnose.querySelector('span').textContent;
    btnDiagnose.querySelector('span').textContent = '🔍 正在扫描群聊内容…';

    // —— 尝试调后端（12s 超时）——
    let source = 'fallback';
    let llmParsed = null;
    let apiMsg = '';
    try {
      const body = { text: raw };
      if (hasImage) {
        body.imageBase64 = state.imageDataUrl.split(',')[1] || '';
        body.imageMime = state.imageMime;
      }
      const resp = await fetchTimed('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }, 12000);
      const data = await resp.json();
      source = data.source || 'fallback';
      llmParsed = data.parsed;
      if (source === 'fallback') apiMsg = '（' + (data.reason || '未知') + '）';
    } catch (err) {
      source = 'fallback';
      apiMsg = '（超时/网络异常）';
    }

    btnDiagnose.disabled = false;
    btnDiagnose.querySelector('span').textContent = origText;

    // —— 以本地规则引擎结果为主干，LLM 作为增强 ——
    let result = localResult;
    let msgs = localMsgs;

    if (!result) {
      // 纯图片、本地没有文本 → 只能用 LLM 结构，再套一层简化版本地 analyze（我们做个"结构还原"）
      if (llmParsed && llmParsed.analysis && llmParsed.analysis.length) {
        msgs = reconstructMsgsFromLLM(llmParsed);
        result = Rules.analyze(msgs);
      }
    } else if (llmParsed && llmParsed.analysis) {
      // 两边都有 → 用 LLM verdict 改总体结论（保留本地成员列表不变，因为本地 parse 更准）
      result.summaryText = (llmParsed.verdict || result.summaryText) + '（本地规则 + AI 综合评估）';
    }

    if (!result) {
      toast('⚠️ 没识别出有效聊天内容'); return;
    }

    // 打 source 标签（塞到 receipt 顶部一个新元素，在 applyMode 前渲染）
    renderAiBadge(source, apiMsg);

    state.result = result;
    state.annotated = true;
    renderAnnotation(msgs);
    renderReceipt(result);

    // 盖章动画
    stampEl.classList.add('hidden');
    setTimeout(() => {
      stampEl.classList.remove('hidden');
      stampEl.style.animation = 'none';
      stampEl.offsetHeight;
      stampEl.style.animation = '';
    }, 50);

    emptyHint.classList.add('hidden');
    receiptWrap.classList.remove('hidden');
    btnBackEdit.classList.remove('hidden');

    toast(source === 'llm' ? '🔬 智能分析完成！' : '✅ 智能分析已生成鉴定报告');
  });

  // 从 LLM 结构化结果重建伪消息列表
  function reconstructMsgsFromLLM(parsed) {
    const msgs = [];
    for (const a of (parsed.analysis || [])) {
      const g = Number(a.green) || 0;
      const am = Number(a.amber) || 0;
      const r = Number(a.red) || 0;
      for (let i = 0; i < g; i++) msgs.push({ speaker: a.speaker, text: '（AI 识别的干货交付）', cat: 'green' });
      for (let i = 0; i < am; i++) msgs.push({ speaker: a.speaker, text: '（AI 识别的水话）', cat: 'amber' });
      for (let i = 0; i < r; i++) msgs.push({ speaker: a.speaker, text: '（AI 识别的甩锅）', cat: 'red' });
    }
    return msgs;
  }

  // 在 receipt 顶部渲染 AI / 本地 标签
  function renderAiBadge(source, extra) {
    let badge = document.getElementById('ai-source-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'ai-source-badge';
      // top:20px 预留足够空间，避免被 receipt 顶部截断
      badge.style.cssText = 'position:absolute; top:20px; right:14px; padding:3px 10px; font-size:10px; font-family:var(--mono); letter-spacing:1px; border:1px solid;';
      receipt.style.position = 'relative';
      receipt.appendChild(badge);
    }
    if (source === 'llm') {
      badge.textContent = '🔬 AI 辅助鉴定';
      badge.style.borderColor = 'var(--green-deep)';
      badge.style.background = '#E8F6E9';
      badge.style.color = 'var(--green-deep)';
    } else {
      badge.textContent = '📜 本地规则鉴定';
      badge.style.borderColor = 'var(--amber-deep)';
      badge.style.background = '#FFF4D6';
      badge.style.color = 'var(--amber-deep)';
    }
  }

  /* ===== 切回编辑 ===== */
  btnBackEdit.addEventListener('click', exitAnnotationView);
  function exitAnnotationView() {
    state.annotated = false;
    annotationView.classList.add('hidden');
    chatInput.classList.remove('hidden');
    btnBackEdit.classList.add('hidden');
  }

  /* ===== 荧光批注 ===== */
  function renderAnnotation(msgs) {
    chatInput.classList.add('hidden');
    annotationView.classList.remove('hidden');
    annotationView.innerHTML = '';
    const tagMap = {
      green: { text: '干货', cls: 'green' },
      amber: { text: '水话', cls: 'amber' },
      red: { text: '甩锅', cls: 'red' },
      muted: { text: '—', cls: 'muted' }
    };
    msgs.forEach(m => {
      const tag = tagMap[m.cat];
      if (!tag) return;
      const line = document.createElement('div');
      line.className = 'msg-line ' + m.cat;
      line.innerHTML = `
        <span class="msg-tag ${tag.cls}">${tag.text}</span>
        <span class="msg-content"><strong>${escapeHtml(m.speaker)}</strong>：${escapeHtml(m.text)}</span>
      `;
      annotationView.appendChild(line);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  /* ===== 小票渲染 ===== */
  function renderReceipt(result) {
    receiptId.textContent = 'GP-2026-1208-' + String(Math.floor(Math.random() * 900) + 100);
    barcodeBars.innerHTML = generateBarcodeBars(receiptId.textContent);
    const s = result.stamp;
    stampEl.classList.remove('red', 'green', 'amber', 'hidden');
    stampEl.classList.add(s.type);
    stampLine1.textContent = s.line1;
    stampLine2.textContent = s.line2;
    stampLine3.textContent = s.line3;
    // 印章颜色统一用 currentColor，让外层 .stamp.red/.green/.amber 的 CSS 控制
    stampOuter.setAttribute('stroke', 'currentColor');
    // 清理旧的 fill/stroke 属性（让 HTML 内联 style 生效：白字 + 描边红/绿）
    [stampLine1, stampLine2, stampLine3].forEach(t => {
      t.removeAttribute('fill');
      t.removeAttribute('stroke');
    });
    // sumBar + 大百分比数字
    sumBarFill.style.width = result.avgWater + '%';
    sumBarFill.classList.remove('low', 'mid');
    const isLow = result.avgWater <= 30;
    const isMid = result.avgWater > 30 && result.avgWater <= 55;
    const pctBig = document.getElementById('sum-pct-big');
    if (pctBig) {
      // teacher 模式下显示"均衡度"= 100 - 含水率
      const display = isTeacher ? (100 - result.avgWater) : result.avgWater;
      pctBig.textContent = display + '%';
      pctBig.classList.remove('low', 'mid', 'high');
      // teacher 模式颜色逻辑也反转：均衡度高=绿
      const pctForColor = isTeacher ? 100 - result.avgWater : result.avgWater;
      pctBig.classList.add(pctForColor <= 30 ? 'high' : pctForColor <= 55 ? 'mid' : 'low');
    }
    sumBarFill.classList.toggle('low', isLow);
    sumBarFill.classList.toggle('mid', isMid);
    // teacher-mode 时整张小票加 class，让 CSS 彻底脱敏
    receipt.classList.toggle('teacher-mode', state.isTeacherMode);
    applyMode();
  }

  function applyMode() {
    const result = state.result;
    if (!result) return;
    const isTeacher = state.isTeacherMode;
    const isShenxian = result.avgWater <= 30;
    // teacher-mode 整小票 class（让 CSS 隐藏水印 / 网络称号 / 含水率标签）
    receipt.classList.toggle('teacher-mode', isTeacher);

    // —— 顶部标题 + summary 标题 ——
    const sumTitleText = document.getElementById('sum-title-text');
    if (isTeacher) {
      receiptTitle.textContent = '小组成员分工与贡献度说明表';
      receiptSub.textContent = '—— 小组作业鉴定所 · 正式版 ——';
      if (sumTitleText) sumTitleText.textContent = '整体协作均衡度';
    } else {
      receiptTitle.textContent = '含水率 X 光鉴定报告';
      receiptSub.textContent = '—— 小组作业鉴定所 出 ——';
      if (sumTitleText) sumTitleText.textContent = '总体含水率';
    }

    // —— 神仙组：把底部红色催命按钮换成中性的"下次分工确认单" ——
    const btnCui = document.getElementById('btn催命');
    if (btnCui) {
      if (isTeacher) {
        btnCui.classList.add('hidden');
      } else if (isShenxian) {
        btnCui.classList.remove('hidden', 'btn-warn');
        btnCui.classList.add('btn-primary');
        btnCui.innerHTML = '🎉 生成下次分工确认单';
        btnCui.title = '全员靠谱神仙组，直接开分工';
      } else {
        btnCui.classList.remove('hidden', 'btn-primary');
        btnCui.classList.add('btn-warn');
        btnCui.innerHTML = '💌 生成体面催命话术';
        btnCui.title = '针对摸鱼组员生成';
      }
    }

    memberList.innerHTML = '';
    result.members.forEach((m, idx) => {
      const row = document.createElement('div');
      row.className = 'member-row ' + m.tag + (isTeacher ? ' teacher-mode' : '');
      const greenW = m.deliveryPct;
      const amberW = m.waterPct;
      const redW = m.riskPct;

      // 有梗版显示"催 TA"小按钮（含水率偏高才显示）
      const cuiBtnHTML = !isTeacher && m.waterContent >= 35
        ? `<button class="btn-cui-mini" data-member-idx="${idx}">💌 催 TA</button>`
        : '';

      // teacher-mode 完全脱敏：
      // - "含水率 XX%" → "客观贡献度占比 XX%"
      // - "干货/水话/甩锅" → "有效推进/常规回复/待确认项"
      const descHTML = isTeacher
        ? `客观贡献度占比 <b>${m.suggestedShare}%</b> · 有效推进 ${m.green} 条 · 常规回复 ${m.amber} 条 · 待确认项 ${m.red} 条`
        : `建议贡献占比 <b>${m.suggestedShare}%</b>
          · 干货 ${m.green} 条 · 水话 ${m.amber} 条 · 甩锅 ${m.red} 条`;

      const pctLabel = isTeacher
        ? `客观贡献度 ${m.suggestedShare}%`
        : `含水率 ${m.waterContent}%`;

      row.innerHTML = `
        <div class="member-head">
          <div>
            <span class="member-name">${escapeHtml(m.name)}</span>
            <span class="member-title">${escapeHtml(isTeacher ? m.titleTeacher : m.title)}</span>
          </div>
          <div class="member-pct ${getPctClass(isTeacher ? 100 - m.deliveryPct : m.waterContent)}">${pctLabel}</div>
          ${cuiBtnHTML}
        </div>
        <div class="member-bar">
          ${greenW > 0 ? `<div class="member-bar-fill-green" style="width:${greenW}%"></div>` : ''}
          ${amberW > 0 ? `<div class="member-bar-fill-amber" style="width:${amberW}%;left:${greenW}%"></div>` : ''}
          ${redW > 0 ? `<div class="member-bar-fill-red" style="width:${redW}%;left:${greenW + amberW}%"></div>` : ''}
        </div>
        <div class="member-desc">${descHTML}</div>
      `;
      memberList.appendChild(row);
    });

    // 绑定 member list 内的"催 TA"按钮
    memberList.querySelectorAll('.btn-cui-mini').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.memberIdx);
        openCuiDrawer(state.result.members[idx]);
      });
    });

    sumText.textContent = isTeacher ? result.summaryTeacher : result.summaryText;
    adviceBlock.innerHTML = '';
    const adviceUl = document.createElement('ul');
    adviceBlock.className = isTeacher ? 'advice-block teacher' : 'advice-block';
    const items = isTeacher ? buildTeacherAdvice(result) : buildFunAdvice(result);
    items.forEach(t => { const li = document.createElement('li'); li.textContent = t; adviceUl.appendChild(li); });
    adviceBlock.appendChild(adviceUl);
    btnCopyMd.classList.toggle('hidden', !isTeacher);
  }

  function getPctClass(p) { if (p <= 35) return 'high'; if (p <= 60) return 'mid'; return 'low'; }

  function buildFunAdvice(result) {
    const items = [];
    const shenxian = result.members.filter(m => m.tag === 'is-shenxian');
    const huashui = result.members.filter(m => m.tag === 'huashui');
    const shuaiguo = result.members.filter(m => m.tag === 'shuaiguo');
    if (result.avgWater <= 30) {
      items.push('👏 全员靠谱！这组可以原地封神，奶茶走起！');
      if (shenxian.length) items.push(`🏆 ${shenxian.map(m => m.name).join('、')} 是全场 MVP，必须 C 位庆功`);
      items.push('📈 建议向导师主动汇报"我们这组效率特别高"，拉好感');
    } else {
      if (shenxian.length) items.push(`👑 ${shenxian.map(m => m.name).join('、')} 是孤勇者大冤种，AA 给他/她点杯奶茶`);
      if (huashui.length) items.push(`🎈 ${huashui.map(m => m.name).join('、')} 是氛围组，只适合开动员大会`);
      if (shuaiguo.length) items.push(`🚨 ${shuaiguo.map(m => m.name).join('、')} 触发甩锅预警，提前留沟通记录`);
      items.push('⏰ DDL 前 24h 建"倒计时作战群"，只进干货');
      items.push('📝 所有交付物保留时间戳证据');
    }
    return items;
  }

  function buildTeacherAdvice(result) {
    const items = [];
    items.push(`小组共 ${result.members.length} 名成员，整体协作 ${result.avgWater <= 30 ? '顺畅' : '不均衡'}。`);
    items.push(`建议贡献占比如上表所示，依据为实质交付节点数量与独立性。`);
    if (result.avgWater > 30) {
      const low = result.members.filter(m => m.deliveryPct < 25);
      if (low.length) items.push(`${low.length} 名成员交付占比较低，建议评分中体现差异。`);
    }
    items.push('如对贡献度存疑，建议各成员提交独立工作证明（代码提交、文档版本）。');
    return items;
  }

  function generateBarcodeBars(text) {
    let html = '', x = 0;
    for (let i = 0; i < text.length; i++) {
      const w = (text.charCodeAt(i) % 3) + 1;
      const gap = (text.charCodeAt(i + 1) % 2) + 1;
      const h = 20 + (text.charCodeAt(i) % 12);
      html += `<rect x="${x}" y="${20 - h}" width="${w}" height="${h}" fill="#2B2724"/>`;
      x += w + gap;
    }
    return html;
  }

  /* ===== 模式切换 ===== */
  modeSwitch.addEventListener('change', () => {
    state.isTeacherMode = modeSwitch.checked;
    modeFun.classList.toggle('active', !state.isTeacherMode);
    modeTeacher.classList.toggle('active', state.isTeacherMode);
    applyMode();
  });

  /* ===== 复制 Markdown ===== */
  btnCopyMd.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(Rules.makeTeacherMarkdown(state.result)); toast('✅ Markdown 已复制'); }
    catch { toast('❌ 复制失败'); }
  });

  /* ===== 下载 PNG ===== */
  btnDownloadPng.addEventListener('click', () => {
    if (!state.result) return;
    const png = renderReceiptToPng(state.result, state.isTeacherMode);
    const a = document.createElement('a');
    a.href = png; a.download = `GP-2026-1208-${Date.now()}.png`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    toast('🖼️ 高清小票 PNG 已下载');
  });

  /* ====== Canvas 小票渲染（保持原版）====== */
  function renderReceiptToPng(result, isTeacher) {
    const scale = 2;
    const W = 440 * scale;
    let H = 1600 * scale;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, 440, 1600);
    ctx.fillStyle = '#2B2724'; ctx.textBaseline = 'top';
    let y = 24;
    // 条码
    ctx.fillStyle = '#2B2724';
    let bx = 24;
    const idText = receiptId.textContent;
    for (let i = 0; i < idText.length; i++) {
      const w = (idText.charCodeAt(i) % 3) + 1;
      const h = 20 + (idText.charCodeAt(i) % 12);
      ctx.fillRect(bx, y + 12, w, h);
      bx += w + ((idText.charCodeAt(i + 1) % 2) + 1);
    }
    ctx.font = '10px Courier New, monospace'; ctx.fillStyle = '#5A534C';
    ctx.fillText(idText, 24, y + 40); y += 60;
    // 盖章
    ctx.font = 'bold 11px sans-serif';
    ctx.fillStyle = result.stamp.type === 'green' ? '#1F9C3E' : '#E8453C';
    ctx.save(); ctx.translate(380, 50); ctx.rotate(-0.06);
    ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 40, 0, Math.PI * 2); ctx.stroke();
    ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(result.stamp.line1, 0, -6);
    ctx.font = '9px sans-serif'; ctx.fillText(result.stamp.line2, 0, 6);
    if (result.stamp.line3) ctx.fillText(result.stamp.line3, 0, 18);
    ctx.restore(); ctx.textAlign = 'start';
    // 标题
    ctx.fillStyle = '#2B2724'; ctx.font = 'bold 18px SimSun, Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillText(isTeacher ? '小组成员分工与贡献度说明表' : '含水率 X 光鉴定报告', 220, y); y += 26;
    ctx.font = '10px Courier New, monospace'; ctx.fillStyle = '#9A9188';
    ctx.fillText('—— 小组作业鉴定所 出 ——', 220, y); y += 20; ctx.textAlign = 'start';
    // 虚线
    ctx.strokeStyle = '#2B2724'; ctx.setLineDash([4, 4]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(420, y); ctx.stroke(); ctx.setLineDash([]); y += 14;
    // 组员
    ctx.font = 'bold 13px SimSun, Georgia, serif';
    for (const m of result.members) {
      const borderColor = m.tag === 'shuaiguo' ? '#E8453C' : m.tag === 'huashui' ? '#B27C00' : m.tag === 'is-shenxian' ? '#1F9C3E' : '#2B2724';
      ctx.fillStyle = borderColor; ctx.fillRect(20, y, 3, 64);
      ctx.fillStyle = '#2B2724'; ctx.fillText(m.name, 30, y);
      ctx.font = 'italic 12px SimSun, Georgia, serif'; ctx.fillStyle = '#5A534C';
      ctx.fillText(isTeacher ? m.titleTeacher : m.title, 30 + ctx.measureText(m.name + '  ').width, y + 1);
      ctx.font = 'bold 11px Courier New, monospace';
      ctx.fillStyle = getPctClass(m.waterContent) === 'high' ? '#1F9C3E' : getPctClass(m.waterContent) === 'mid' ? '#B27C00' : '#E8453C';
      ctx.textAlign = 'right'; ctx.fillText(`含水率 ${m.waterContent}%`, 415, y); ctx.textAlign = 'start'; y += 22;
      const bx2 = 30, bw = 380, bh = 10;
      ctx.fillStyle = '#E0DCD2'; ctx.fillRect(bx2, y, bw, bh);
      const greenW = bw * m.deliveryPct / 100, amberW = bw * m.waterPct / 100, redW = bw * m.riskPct / 100;
      ctx.fillStyle = '#39E761'; ctx.fillRect(bx2, y, greenW, bh);
      ctx.fillStyle = '#FFC83A'; ctx.fillRect(bx2 + greenW, y, amberW, bh);
      ctx.fillStyle = '#E8453C'; ctx.fillRect(bx2 + greenW + amberW, y, redW, bh);
      y += bh + 4;
      ctx.font = '10px Courier New, monospace'; ctx.fillStyle = '#5A534C';
      ctx.fillText(`建议贡献占比 ${m.suggestedShare}% · 干货 ${m.green} · 水话 ${m.amber} · 甩锅 ${m.red}`, 30, y); y += 18;
    }
    ctx.strokeStyle = '#2B2724'; ctx.setLineDash([4, 4]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(420, y); ctx.stroke(); ctx.setLineDash([]); y += 18;
    ctx.font = 'bold 13px SimSun, Georgia, serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#2B2724';
    ctx.fillText('📋 总体含水率', 220, y); y += 22;
    ctx.fillStyle = '#E0DCD2'; ctx.fillRect(40, y, 360, 14);
    const wFill = Math.min(result.avgWater, 100);
    const fillColor = result.avgWater <= 30 ? '#39E761' : result.avgWater <= 55 ? '#FFC83A' : '#E8453C';
    ctx.fillStyle = fillColor; ctx.fillRect(40, y, 360 * wFill / 100, 14);
    ctx.strokeStyle = '#2B2724'; ctx.lineWidth = 1; ctx.strokeRect(40, y, 360, 14); ctx.textAlign = 'start'; y += 22;
    ctx.font = '11px SimSun, Georgia, serif'; ctx.fillStyle = '#5A534C';
    const summary = isTeacher ? result.summaryTeacher : result.summaryText;
    wrapText(ctx, summary, 400).forEach(line => { ctx.fillText(line, 24, y); y += 16; });
    ctx.strokeStyle = '#2B2724'; ctx.setLineDash([4, 4]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, y); ctx.lineTo(420, y); ctx.stroke(); ctx.setLineDash([]); y += 14;
    ctx.font = '11px SimSun, Georgia, serif'; ctx.fillStyle = '#2B2724';
    const adviceItems = isTeacher ? buildTeacherAdvice(result) : buildFunAdvice(result);
    adviceItems.forEach(t => { wrapText(ctx, '• ' + t, 400).forEach(line => { ctx.fillText(line, 24, y); y += 16; }); });
    y += 6;
    const toothR = 6; ctx.fillStyle = '#FFFFFF';
    for (let x = 0; x < 440; x += toothR * 2) { ctx.beginPath(); ctx.arc(x + toothR, y, toothR, 0, Math.PI, true); ctx.fill(); }
    const finalH = Math.round((y + 12) * scale);
    const out = document.createElement('canvas'); out.width = W; out.height = finalH;
    const octx = out.getContext('2d'); octx.drawImage(canvas, 0, 0, W, finalH, 0, 0, W, finalH);
    return out.toDataURL('image/png');
  }

  function wrapText(ctx, text, maxWidth) {
    const chars = [...text]; const lines = []; let cur = '';
    for (const c of chars) {
      const test = cur + c;
      if (ctx.measureText(test).width > maxWidth && cur.length) { lines.push(cur); cur = c; }
      else { cur = test; }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  /* ============================================================
     抽屉：打开（由"生成体面催命话术"触发，也可传入指定成员）
     ============================================================ */
  document.getElementById('btn催命').addEventListener('click', () => openCuiDrawer());

  function openCuiDrawer(forceMember) {
    if (!state.result) { toast('⚠️ 先做一份鉴定再说'); return; }

    // 丢弃之前还在路上的 AI 请求，保证新成员不会被旧请求覆盖
    cancelPendingAbort();

    // 初始化目标成员按钮
    targetRow.innerHTML = '';
    state.result.members.forEach((m, i) => {
      const btn = document.createElement('button');
      btn.className = 'target-btn';
      btn.textContent = `${m.name}（含水率 ${m.waterContent}%）`;
      btn.addEventListener('click', () => selectTarget(m));
      targetRow.appendChild(btn);
    });

    let initial;
    if (forceMember) {
      initial = forceMember;
    } else {
      // 默认选第一个"摸鱼/甩锅"的，否则选最后一个
      initial = state.result.members.find(m => m.tag === 'huashui' || m.tag === 'shuaiguo')
             || state.result.members[state.result.members.length - 1];
    }

    selectTarget(initial);
    cuiMask.classList.remove('hidden');
    cuiDrawer.classList.remove('hidden');
  }

  function closeCuiDrawer() {
    cancelPendingAbort();
    cuiMask.classList.add('hidden');
    cuiDrawer.classList.add('hidden');
    resetMockChat();
  }
  cuiClose.addEventListener('click', closeCuiDrawer);
  cuiMask.addEventListener('click', e => { if (e.target === cuiMask) closeCuiDrawer(); });

  function resetMockChat() {
    state.mockStage = 1;
    state.mockChatLog = [];
    mockChat.innerHTML = '';
    mockInput.value = cuiText.value;   // 当前催命话术放进输入框
    mockInput.placeholder = '发送上一步生成的话术，或自己打字催他…';
    if (btnMockSend.querySelector('span')) btnMockSend.querySelector('span').textContent = '发 1 回合';
    mockFinal.classList.add('hidden');
  }
  btnMockRestart.addEventListener('click', resetMockChat);

  // clean up: remove that weird placeholder
  // (handled above already)

  /* ===== 选目标 → 显示三档 + 话术 + 对线区 ===== */
  function selectTarget(member) {
    // 丢弃旧成员未返回的 AI 请求，绝对不能让王五的文案覆盖到赵六的框里
    cancelPendingAbort();

    state.currentTarget = member;
    targetRow.querySelectorAll('.target-btn').forEach(b => b.classList.remove('active'));
    [...targetRow.children].forEach(b => {
      if (b.textContent.includes(member.name)) b.classList.add('active');
    });

    cuiLevelSection.classList.remove('hidden');
    cuiPanelSection.classList.remove('hidden');
    countermockSection.classList.remove('hidden');

    state.currentLevel = Number(levelRange.value) || 2;
    refreshLevelUI();

    // 1 档：温和提醒，2 档：群里留痕，3 档：直接核威慑
    // deadline 只传时间，不带"前"字 —— 模板里统一拼 "${deadline} 前"
    const deadline = '明天晚上';
    const local3 = Rules.make催命3档(member, { level: 3, deadline, teamContext: '整个组都在收尾' });
    state.mockFinalCui = local3;
    const localCur = Rules.make催命3档(member, { level: state.currentLevel, deadline, teamContext: '咱们整个组都在收尾了' });
    cuiText.value = localCur;
    cuiSourceBadge.textContent = '本地模板 · 可立即使用';
    cuiSourceBadge.className = 'llm-badge fallback';

    // 再重置对线（用新成员的话术填进 mockInput）
    resetMockChat();

    // 然后异步请求 AI，带 AbortController，切人时可丢弃
    generateCuiText();
  }

  /* ===== 三档滑块 + 点击档位卡片双向联动 ===== */
  const LEVEL_HINTS = {
    1: '适合离截止还有两三天，温和提醒推进，语气柔和带鼓励',
    2: '适合只剩 24 小时，明确交付物和时间节点，群里留证据',
    3: '适合 DDL 前夜彻底摆烂，体面带刀，明确准备按实际贡献上报'
  };

  levelRange.addEventListener('input', () => {
    state.currentLevel = Number(levelRange.value);
    refreshLevelUI();
    generateCuiText();
    // 切档位时立刻把新话术同步到对线输入框
    setTimeout(() => { if (mockInput) mockInput.value = cuiText.value; }, 50);
  });

  // 档位卡片直接点击 → 同步滑块 + 生成话术 + 同步 mockInput
  document.querySelectorAll('.level-tag').forEach(tag => {
    tag.addEventListener('click', () => {
      const lv = Number(tag.dataset.level);
      if (!lv || lv === state.currentLevel) return;
      levelRange.value = lv;
      state.currentLevel = lv;
      refreshLevelUI();
      generateCuiText();
      setTimeout(() => { if (mockInput) mockInput.value = cuiText.value; }, 50);
    });
  });

  function refreshLevelUI() {
    document.querySelectorAll('.level-tag').forEach(t => {
      const lv = Number(t.dataset.level);
      t.classList.remove('active-1', 'active-2', 'active-3');
      if (lv === state.currentLevel) t.classList.add('active-' + state.currentLevel);
    });
    levelHint.textContent = LEVEL_HINTS[state.currentLevel] || '';
  }

  /* ===== 生成催命话术（带 AbortController 防串台） ===== */
  async function generateCuiText() {
    const m = state.currentTarget;
    if (!m) return;

    // 取消上一轮未完成的请求
    cancelPendingAbort();
    const ac = new AbortController();
    state.pendingAbort = ac;

    // 本地模板先立刻渲染（零等待）
    const deadline = '明天晚上';
    const local = Rules.make催命3档(m, {
      level: state.currentLevel, deadline,
      teamContext: '咱们整个组都在收尾了'
    });
    cuiText.value = local;
    cuiSourceBadge.textContent = '本地模板 · 可立即使用';
    cuiSourceBadge.className = 'llm-badge fallback';

    // 异步尝试 AI（串接 AbortController，切人时立刻丢弃）
    try {
      const body = {
        targetName: m.name,
        targetProfile: m.title + '（客观贡献度 ' + (m.suggestedShare || '—') + '%）',
        sampleMessages: m.messages ? m.messages.map(x => x.text) : [],
        teamContext: state.result ? state.result.avgWater > 38 ? '组内出现明显交付失衡迹象' : '整体还算稳定但仍有滞后' : '',
        deadline,
        level: state.currentLevel
      };
      const resp = await fetchTimed('/api/cui', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }, 12000, ac);
      // 如果 ac 已被 abort（切人了），即使请求返回也直接丢弃
      if (ac.signal.aborted) return;
      const data = await resp.json();
      if (data.source === 'llm' && data.cui) {
        let text = data.cui.replace(/[\u{1F300}-\u{1FAFF}]/gu, '').trim(); // 去表情包
        // —— 名字兜底替换：把 AI 可能留的占位符（XX / XXX / {target} / 你的同学等）全换成真实姓名 ——
        const realName = m.name;
        text = text
          .replace(/\{target\}/g, realName)
          .replace(/\{\s*name\s*\}/g, realName)
          .replace(/\bXXX\b/g, realName)
          .replace(/\bXX\b/g, realName)
          .replace(/你的同学/g, realName)
          .replace(/那个同学/g, realName)
          .replace(/某位同学/g, realName);
        cuiText.value = text;
        cuiSourceBadge.textContent = '🔬 AI 润色';
        cuiSourceBadge.className = 'llm-badge llm';
      }
    } catch (err) {
      // 超时/断网/abort → 保持本地模板，什么都不做
    } finally {
      if (state.pendingAbort === ac) state.pendingAbort = null;
    }
  }

  btnCuiRegenerate.addEventListener('click', generateCuiText);
  btnCopyCui.addEventListener('click', async () => {
    if (!cuiText.value) { toast('⚠️ 先生成话术'); return; }
    try { await navigator.clipboard.writeText(cuiText.value); toast('✅ 话术已复制，直接发微信群'); }
    catch { toast('❌ 复制失败'); }
  });

  /* ============================================================
     两回合对线模拟
     stage 1：玩家发第一次，AI 必须嘴硬找借口
     stage 2：玩家把 DDL + 交付钉死，AI 必须认怂 → 终结复盘
     ============================================================ */
  // resetMockChat 已在上面 closeCuiDrawer 旁定义并绑定到 btnMockRestart

  function appendBubble(role, text, excuseType) {
    const wrap = document.createElement('div');
    wrap.className = 'mock-wrap';
    const b = document.createElement('div');
    b.className = 'mock-bubble ' + role;
    const sender = role === 'player' ? '你（催命人）' : state.currentTarget.name;
    b.innerHTML = `<div class="bubble-sender">${escapeHtml(sender)}</div>${escapeHtml(text)}`;
    wrap.appendChild(b);
    if (role === 'target' && excuseType) {
      const cap = document.createElement('div');
      cap.className = 'excuse-capsule';
      cap.textContent = '借口类型：' + excuseType;
      wrap.appendChild(cap);
    }
    mockChat.appendChild(wrap);
    mockChat.scrollTop = mockChat.scrollHeight;
  }

  async function sendMockMessage() {
    const msg = (mockInput.value || cuiText.value || '').trim();
    if (!msg) { toast('⚠️ 先发点什么'); return; }

    appendBubble('player', msg);
    mockInput.value = '';

    // —— 根据 stage 决定调用哪个 API（也串 AbortController，防止切抽屉时串台）——
    cancelPendingAbort();
    const ac = new AbortController();
    state.pendingAbort = ac;

    let result;
    try {
      const body = {
        stage: state.mockStage,
        targetName: state.currentTarget.name,
        targetProfile: state.currentTarget.title + '（客观贡献度 ' + (state.currentTarget.suggestedShare || '—') + '%）',
        playerMessage: msg
      };
      const resp = await fetchTimed('/api/countermock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }, 12000, ac);
      if (ac.signal.aborted) return; // 抽屉已关 / 切人了
      const data = await resp.json();
      if (data.source === 'llm' && data.reply) result = data;
    } catch {}
    finally { if (state.pendingAbort === ac) state.pendingAbort = null; }

    if (!result) {
      result = Rules.localMockCountermock(state.mockStage, state.currentTarget, msg);
      result.source = 'fallback';
    }

    appendBubble('target', result.reply, result.excuseType);
    state.mockChatLog.push({ role: 'player', text: msg });
    state.mockChatLog.push({ role: 'target', text: result.reply, excuseType: result.excuseType });

    // —— 如果 stage 2 且 final=true → 弹出终结复盘 ——
    if (state.mockStage === 2 && result.final) {
      showMockFinal();
    } else {
      // 推进到第 2 轮
      state.mockStage = 2;
      mockInput.placeholder = '把 DDL 和交付物钉死他…';
      mockInput.value = state.mockFinalCui;
      btnMockSend.querySelector('span').textContent = '发第 2 回合 · 钉死 DDL';
      toast('😏 他找借口了！现在把 DDL 钉死他');
    }
  }

  btnMockSend.addEventListener('click', sendMockMessage);
  mockInput.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendMockMessage(); }
  });

  function showMockFinal() {
    mockFinal.classList.remove('hidden');
    const excuseNames = state.mockChatLog.filter(x => x.excuseType).map(x => x.excuseType);
    const unique = [...new Set(excuseNames)];
    const texts = [
      '🎯 拿捏成功！对方从 "' + unique.join(' → ') + '" 一路退到认怂。',
      '💡 终结关键：把具体截止时间点和交付物钉死（别再模糊说"尽快"）。',
      '⚖️ 这一套话术群里发出去，既留了证据也不会显得你刻薄。'
    ];
    mockFinalText.innerHTML = texts.map(t => `<div>· ${t}</div>`).join('');
  }

  btnMockCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.mockFinalCui);
      toast('✅ 终结话术已复制');
    } catch { toast('❌ 复制失败'); }
  });

  /* ============================================================
     分工单：表单 → URL 编码 → 带参链接
     以及 URL 参数解析：首屏渲染分工单到 receipt 下方
     ============================================================ */
  function ensureTeamRowHTML() {
    const tpl = tfMemberTemplate;
    if (!tpl) return;
    // 首次初始化 3 行
    for (let i = 0; i < 3; i++) addMemberRow();
  }

  function addMemberRow() {
    const rows = tfMembers.querySelectorAll('.tf-member:not(.tf-member-template)');
    if (rows.length >= 4) { toast('⚠️ 最多 4 位成员'); return; }
    const tpl = tfMemberTemplate.cloneNode(true);
    tpl.classList.remove('hidden', 'tf-member-template');
    tfMembers.appendChild(tpl);
    tpl.querySelector('.tf-m-del').addEventListener('click', () => {
      tpl.remove();
      // 至少保留 2 位
      if (tfMembers.querySelectorAll('.tf-member:not(.tf-member-template)').length < 2) addMemberRow();
    });
  }

  tfAddMember.addEventListener('click', addMemberRow);

  teamSheetBtn.addEventListener('click', () => {
    const neutralTasks = ['资料收集与初稿', '排版与图表核对', '核心代码实现', '数据采集与图表', '文献综述撰写', '模型搭建与测试', '最终整合与校对'];
    const placeholderNames = ['张三', '李四', '王五', '赵六'];

    // 清空旧行（保留 template）
    tfMembers.querySelectorAll('.tf-member:not(.tf-member-template)').forEach(r => r.remove());

    if (state.result && state.result.members.length) {
      // 有鉴定结果 → 预填 4 行以内的成员（用中性占位词）
      state.result.members.slice(0, 4).forEach((m, i) => {
        addMemberRow();
        const last = tfMembers.querySelector('.tf-member:not(.tf-member-template):last-of-type');
        last.querySelector('.tf-m-name').value = m.name;
        last.querySelector('.tf-m-task').value = neutralTasks[i % neutralTasks.length];
        last.querySelector('.tf-m-check').value = '';
      });
    } else {
      // 没有鉴定结果 → 预填 3 行中性占位（名字+任务），用户直接改就能发
      for (let i = 0; i < 3; i++) {
        addMemberRow();
        const last = tfMembers.querySelector('.tf-member:not(.tf-member-template):last-of-type');
        last.querySelector('.tf-m-name').value = placeholderNames[i];
        last.querySelector('.tf-m-task').value = neutralTasks[i % neutralTasks.length];
        last.querySelector('.tf-m-check').value = '';
      }
    }
    teamResult.classList.add('hidden');
    refreshTfHint();
    teamModalMask.classList.remove('hidden');
  });
  teamModalClose.addEventListener('click', () => teamModalMask.classList.add('hidden'));
  teamModalMask.addEventListener('click', e => { if (e.target === teamModalMask) teamModalMask.classList.add('hidden'); });

  btnTrCopy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(trLink.textContent); toast('✅ 链接已复制，发群里吧'); }
    catch { toast('❌ 复制失败'); }
  });
  btnTrOpen.addEventListener('click', () => {
    window.open(trLink.textContent, '_blank');
  });

  // 表单"生成"—— 其实我们是实时的，每次 input 都刷新链接
  const teamInputs = [tfName, tfDeadline, tfTopic];
  teamInputs.forEach(el => el.addEventListener('input', buildTeamLink));
  tfMembers.addEventListener('input', e => { if (e.target.matches('.tf-member input')) buildTeamLink(); });

  function buildTeamLink() {
    const name = tfName.value.trim();
    const deadline = tfDeadline.value.trim();
    if (!name || !deadline) { teamResult.classList.add('hidden'); return; }

    const members = [...tfMembers.querySelectorAll('.tf-member:not(.tf-member-template)')]
      .map(r => ({
        n: r.querySelector('.tf-m-name').value.trim(),
        t: r.querySelector('.tf-m-task').value.trim(),
        c: r.querySelector('.tf-m-check').value.trim()
      })).filter(m => m.n);

    if (members.length < 2) { teamResult.classList.add('hidden'); return; }

    const data = {
      name,
      d: deadline,
      topic: tfTopic.value.trim(),
      members
    };

    // Base64 encode（UTF-8 safe）
    const json = JSON.stringify(data);
    const b64 = btoa(unescape(encodeURIComponent(json)));
    const url = `${location.origin}${location.pathname}?team=${b64}`;
    trLink.textContent = url;
    teamResult.classList.remove('hidden');
  }

  // URL 参数解析：首屏检查 ?team= → 渲染分工单
  function tryRenderTeamFromURL() {
    const params = new URLSearchParams(location.search);
    const b64 = params.get('team');
    if (!b64) return;
    let data;
    try {
      const json = decodeURIComponent(escape(atob(b64)));
      data = JSON.parse(json);
    } catch (err) {
      console.warn('team 参数解析失败', err); return;
    }
    if (!data || !data.name || !Array.isArray(data.members)) return;

    // 在 receipt 下方渲染（如果有 receipt），否则直接插到 empty-hint 上方
    const wrap = document.createElement('div');
    wrap.className = 'team-sheet-inline';
    const d = data.d || data.deadline || '';
    wrap.innerHTML = `
      <div class="tsi-header">
        <div>
          <div class="tsi-title">📋 《小组分工留痕确认单》</div>
          ${data.topic ? `<div class="tsi-topic" style="margin-top:4px;color:var(--ink-soft);font-size:12px;">${escapeHtml(data.topic)}</div>` : ''}
        </div>
        <div class="tsi-meta">小组名 ${escapeHtml(data.name)}　截止 ${escapeHtml(d)}</div>
      </div>
      <div class="tsi-row tsi-row-head">
        <div>成员</div><div>负责模块</div><div>中期检查点</div>
      </div>
      ${data.members.map(m => `
        <div class="tsi-row">
          <div class="tsi-name">${escapeHtml(m.n || m.name || '')}</div>
          <div>${escapeHtml(m.t || m.task || '')}</div>
          <div>${escapeHtml(m.c || m.check || '—')}</div>
        </div>
      `).join('')}
      <div style="margin-top:14px;font-size:11px;color:var(--ink-soft);font-family:var(--mono);">
        ⚠️ 本单仅为分工确认用途，不自动提交导师 / 存档。建议截图发群里留底。
      </div>
    `;

    const anchor = receiptWrap.classList.contains('hidden') ? emptyHint : receiptWrap;
    anchor.parentElement.insertBefore(wrap, anchor);

    // 把小组名和截止日期也填回表单（方便用户重新编辑）
    // 但不改 URL（保持原样）
    document.title = `${data.name} · 小组分工确认单`;
  }

  /* ===== 重置 ===== */
  btnReset.addEventListener('click', () => {
    chatInput.value = '';
    charCount.textContent = '0 字';
    clearAllResultState();
    toast('🧼 物证台已清空');
  });

  /* ===== 关于（真实弹窗） ===== */
  btnAbout.addEventListener('click', openAboutModal);
  function openAboutModal() {
    let modal = document.getElementById('about-modal-mask');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'about-modal-mask';
      modal.className = 'modal-mask hidden';
      modal.innerHTML = `
        <div class="modal about-modal">
          <div class="modal-header">
            <span>关于 · 小组作业鉴定所</span>
            <button class="modal-close" id="about-close" aria-label="关闭"><svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M1 1l8 8M9 1l-8 8"/></svg></button>
          </div>
          <div class="modal-body">
            <p><b>含水率 X 光</b> 帮你看清谁在真干活、谁在划水、谁在拖后腿。</p>
            <p><b>体面催命台</b> 三档语气话术，直接复制发微信群，既留证据也不撕破脸。</p>
            <p><b>对线预演</b> 两回合模拟 + 终结复盘，先排练一遍再上场。</p>
            <p><b>防甩锅分工单</b> 免登录 URL 分享，点开直接看。</p>
            <h3>🔬 鉴定原理</h3>
            <ul>
              <li>词典规则引擎：干货/水话/甩锅 三维度关键词 + 量词启发式</li>
              <li>AI 增强：多模态截图 OCR + 语气润色，直呼组员名字不占位</li>
              <li>AI 与本地规则双引擎协同，网络波动也能秒出结果</li>
            </ul>
            <div class="privacy-banner">
              🔒 隐私保护：所有聊天记录仅在你当前浏览器会话内处理，鉴定所不保存、不上传、不转发。
            </div>
            <h3>📖 双口径用法</h3>
            <ul>
              <li>有梗版：含水率、表情包称号、网络黑话 —— 适合组内互相吐槽</li>
              <li>提交老师版：客观贡献度、有效推进/常规回复/待确认项 —— 可直接导出 PNG / 复制 Markdown 发给任课老师</li>
            </ul>
            <p style="text-align:center;color:var(--muted);font-size:11px;margin-top:14px;">
              v2.0 · 仅作协作辅助参考，不鼓励挑拨离间
            </p>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
      modal.querySelector('#about-close').addEventListener('click', () => modal.classList.add('hidden'));
      modal.addEventListener('click', e => { if (e.target === modal) modal.classList.add('hidden'); });
    }
    modal.classList.remove('hidden');
  }

  /* ===== 首屏初始化 ===== */
  chatInput.value = window.Samples.huashui;
  state.currentSample = 'huashui';
  charCount.textContent = chatInput.value.length + ' 字';
  updateSampleBtnHighlight('huashui');
  // 分工单初始化（为了 UI 有内容）
  ensureTeamRowHTML();
  // 刷新 level 标签默认态
  refreshLevelUI();
  // 检查 URL 参数
  tryRenderTeamFromURL();

})();
