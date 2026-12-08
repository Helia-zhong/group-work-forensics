/* ==========================================================
   rules.js —— 小组作业鉴定所规则引擎（纯前端）
   输入：解析后的群聊消息 [{ speaker, text, raw }]
   输出：每个组员的 { contribution(干货), water(水分), risk(甩锅), title, advice }
   以及总体含水率、盖章类型
   ========================================================== */

window.Rules = (function () {

  /* ====== 关键词词典 ====== */
  const DICT = {
    // 干货交付 —— 真正干活/承诺干活的信号
    deliverGreen: [
      '通宵', '写完', '做完了', '搞定', '完成了', '我来做', '我来写',
      '我负责', '我来搭', '我来处理', '我来查', '我来搜',
      '已经上传', '已上传', '已提交', '改好了', '我改了', '我做的',
      '我做', '我查', '我写', '我整理', '我处理', '我算', '我编译',
      '发给你', '文件', '代码', '截图', '我搜到', '跑通了', '测试通过',
      '跑起来', '我去问老师', '我联系', '我修', '修好了', '重构', '优化了',
      '我排版', '我配图', '我做的图', '数据采集', '数据是我',
      '我算的', '我处理', '我翻译', '我总结', '我写的报告',
      'GitHub', 'github', 'Jupyter', 'jupyter', 'SPSS', 'spss',
      'Python', 'python', 'Excel', 'excel', 'Word', 'word', 'PDF', 'pdf',
      'README', 'readme', 'PPT', 'ppt', '文献', '综述', '报告', '模型',
      '数据', '实验', '图表', '框架', '算法', '答辩',
      '我检查', '我校对', '我校', '补了', '补充了', '整合好了',
      '发给大家', '发群里', '发过去'
    ],
    // 琥珀黄 —— 纯氛围水话（不推进、不承诺、无实质）
    waterAmber: [
      '收到', '辛苦了', '加油', '好的好的', '好的~', '好滴',
      '+1', 'emmm', '嗯嗯', '嗯嗯嗯', '哦哦', '哈哈', '哈哈哈',
      'hhh', '😄', '😂', '🤣', '👍', 'okok',
      '👌', '🫡', '🙏', '💪', '我也觉得', '对对对', '没错没错',
      '可以可以', '好耶', '太棒了', '厉害厉害',
      '牛啊', '大佬', '666', '学到了', '同问', '我也是',
      '我不太懂', '我不知道呀', '等我看看', '等我想想',
      '我觉得都行', '随便', '都行吧', '听你们的', '我没意见', '我都可以',
      '划水', '摸鱼', '摆烂', '躺平',
      '冲鸭！', '冲冲冲！', '冲！'
    ],
    // 警示红 —— 高危甩锅 / 推托
    riskRed: [
      '电脑坏了', '电脑崩了', '电脑蓝屏', '重装系统', '系统崩',
      '我网不好', '我在外面', '我没网', '网断了',
      '我今天有事', '我突然有事', '临时有事', '身体不舒服',
      '我现在没空', '我太晚了', '我起不来', '我在睡觉',
      '不是我', '我没弄', '我没碰过', '别找我', '我不管',
      '我不知道啊', '我什么都没做', '我已经睡了',
      '我复习', '我在复习', '考证', '我实习', '加班',
      '关我什么事', '跟我没关系', '我没签', '谁让我', '你找别人',
      '这不是我的活', '我忘记了', '忘了忘了', '抱歉忘了'
    ]
  };

  /* 实质名词启发式 —— 分强信号 vs 弱信号 */
  const STRONG_HINTS = [
    /\d+[页条组篇份段张次小时天分钟周]/,   // 带量词的数字
    /\d+\.\d+%?/,                           // 小数/百分比
    /\d{3,}/,                               // 三位数以上
    /(文件|文档|代码|数据|报告|综述|模型|框架|算法|图表|PPT|ppt|文献|实验|附件|作业|课设|论文|Word|Excel|PDF|SPSS|Python|Jupyter|GitHub|README|APA|html|CSS|接口|前端|后端|数据库|代码库)/i
  ];
  const WEAK_HINTS = [
    /(写|查|做|负责|整理|处理|搭|编译|跑|上传|提交|发|补|校对|检查|改|总结|联系|问|调)/
  ];
  const AMBER_STARTERS = [/好的/, /ok/i, /OK/, /收到/, /行[!！。.]*/, /嗯嗯?/, /嗯嗯嗯嗯*/];

  /* ====== 消息分类 ====== */
  function classifyMessage(text) {
    if (!text || !text.trim()) return 'muted';
    const t = text.trim();

    // 1. 红色优先级最高
    for (const kw of DICT.riskRed) {
      if (t.includes(kw)) return 'red';
    }

    // 2. 绿色判定 —— 词典命中 OR 强信号命中 OR (弱信号 + 非 amber 开头)
    let hitGreen = false;
    for (const kw of DICT.deliverGreen) {
      if (t.includes(kw)) { hitGreen = true; break; }
    }
    if (!hitGreen) {
      // 强信号直接绿
      for (const hint of STRONG_HINTS) {
        if (hint.test(t)) { hitGreen = true; break; }
      }
    }
    if (!hitGreen) {
      // 弱信号要排除 amber 开头的短消息
      let hitWeak = false;
      for (const hint of WEAK_HINTS) {
        if (hint.test(t)) { hitWeak = true; break; }
      }
      if (hitWeak) {
        let isAmberStart = false;
        for (const s of AMBER_STARTERS) {
          if (s.test(t)) { isAmberStart = true; break; }
        }
        // 如果 amber 开头 + 弱动作 + 长度 <= 30，认定为水话（如"好的，我调一下字号"）
        if (!isAmberStart || t.length > 30) hitGreen = true;
      }
    }
    if (hitGreen) return 'green';

    // 3. 琥珀黄 —— 纯水话词典命中
    for (const kw of DICT.waterAmber) {
      if (t.includes(kw)) return 'amber';
    }

    // 4. 极短消息（<= 4 字）默认 amber
    if (t.length <= 4) return 'amber';

    // 5. 问号 => 中性
    if (t.includes('?') || t.includes('？')) return 'muted';

    // 6. 默认 amber
    return 'amber';
  }

  /* ====== 解析群聊文本为消息列表 ====== */
  function parseChatText(raw) {
    if (!raw) return [];
    const lines = raw.split(/\r?\n/);
    const msgs = [];
    const speakerRe = /^([^\s:：\-—~]{1,12})[\s]*[:：\-—]/;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const m = trimmed.match(speakerRe);
      let speaker, text;
      if (m) {
        speaker = m[1];
        text = trimmed.slice(m[0].length).trim();
      } else {
        // 上一条没 speaker 的，合并到上一条
        if (msgs.length > 0) {
          msgs[msgs.length - 1].text += ' ' + trimmed;
          continue;
        } else {
          speaker = '未知';
          text = trimmed;
        }
      }
      const cat = classifyMessage(text);
      msgs.push({ speaker, text, cat, raw: trimmed });
    }
    return msgs;
  }

  /* ====== 统计每位组员 ====== */
  function analyze(msgs) {
    const group = {};
    for (const m of msgs) {
      if (!group[m.speaker]) {
        group[m.speaker] = { name: m.speaker, messages: [], green: 0, amber: 0, red: 0, totalLen: 0 };
      }
      group[m.speaker].messages.push(m);
      group[m.speaker][m.cat]++;
      group[m.speaker].totalLen += m.text.length;
    }

    const members = Object.values(group).map(p => {
      const total = p.green + p.amber + p.red || 1;
      const deliveryPct = Math.round((p.green / total) * 100);
      const waterPct = Math.round((p.amber / total) * 100);
      const riskPct = Math.round((p.red / total) * 100);
      const waterContent = Math.round(waterPct * 0.3 + riskPct * 0.5 + (100 - deliveryPct) * 0.2);
      return {
        name: p.name, green: p.green, amber: p.amber, red: p.red,
        total: p.messages.length,
        deliveryPct, waterPct, riskPct, waterContent,
        title: '', titleTeacher: '', tag: '',
        messages: p.messages, totalLen: p.totalLen
      };
    });

    // —— 判断是否"均衡靠谱团队"：所有人交付占比差距 < 30% 且无人甩锅 ——
    const maxDel = Math.max(...members.map(m => m.deliveryPct));
    const minDel = Math.min(...members.map(m => m.deliveryPct));
    const balanced = members.every(m => m.red === 0) && (maxDel - minDel) < 30 && members.length >= 3;

    // 先算 avgWater，让 teamStats 带过去
    const rawAvgWater = Math.round(members.reduce((s, m) => s + m.waterContent, 0) / (members.length || 1));

    members.forEach(p => {
      const { title, titleTeacher, tag } = makeTitle({
        green: p.green, amber: p.amber, red: p.red,
        deliveryPct: p.deliveryPct, waterPct: p.waterPct,
        riskPct: p.riskPct, totalLen: p.totalLen
      }, { avgWater: rawAvgWater, balanced });
      p.title = title; p.titleTeacher = titleTeacher; p.tag = tag;
    });

    // 按 deliveryPct 降序
    members.sort((a, b) => b.deliveryPct - a.deliveryPct);

    // 总含水率
    let avgWater = Math.round(members.reduce((s, m) => s + m.waterContent, 0) / (members.length || 1));

    // 团队惩罚：有任何成员甩锅过，整体含水率上浮最多 18%（按最高 riskPct 加权）
    const maxRisk = Math.max(...members.map(m => m.riskPct));
    const riskBonus = Math.round((maxRisk / 100) * 18);
    avgWater = Math.min(100, avgWater + riskBonus);

    // —— 配平 suggestShare，让总和严格等于 100%（用余数法）——
    const totalDelivery = members.reduce((s, m) => s + Math.max(m.deliveryPct, 5), 0);
    let sumPct = 0;
    // 第一轮：floor 后记录余数
    const remainders = [];
    members.forEach(m => {
      const raw = (Math.max(m.deliveryPct, 5) / totalDelivery) * 100;
      const floored = Math.floor(raw);
      m.suggestedShare = floored;
      sumPct += floored;
      remainders.push({ m, rem: raw - floored });
    });
    // 第二轮：把剩下的 100 - sumPct 按余数从大到小依次加 1
    remainders.sort((a, b) => b.rem - a.rem);
    const gap = 100 - sumPct;
    for (let i = 0; i < gap; i++) {
      remainders[i % remainders.length].m.suggestedShare += 1;
    }
    // 兜底：极端情况再 clamp
    const finalSum = members.reduce((s, m) => s + m.suggestedShare, 0);
    if (finalSum !== 100 && members.length > 0) {
      members[0].suggestedShare += 100 - finalSum;
    }

    // 盖章判断 —— 贴近校园真实：<=30 绿 / 31-38 琥珀 / >38 红
    let stamp, summaryText, summaryTeacher, globalTag;
    if (avgWater <= 30) {
      stamp = { type: 'green', line1: '神仙队友认证', line2: '建议请喝奶茶', line3: '' };
      summaryText = `全员靠谱！整体含水率仅 ${avgWater}%，团队氛围健康，可向导师推荐为模范小组。`;
      summaryTeacher = `小组成员分工明确、交付节点齐备，整体协作效率良好。各成员均有独立、扎实的成果提交。`;
      globalTag = 'shenxian';
    } else if (avgWater <= 38) {
      stamp = { type: 'amber', line1: '含水率偏高', line2: '需适度推进', line3: '' };
      summaryText = `整体含水率 ${avgWater}%。有骨干在扛，但水话和甩锅迹象并存，建议催一波。`;
      summaryTeacher = `小组整体完成情况尚可，但部分成员的实际交付占比存在明显差异，建议在评分时综合考虑。`;
      globalTag = 'mid';
    } else {
      stamp = { type: 'red', line1: '含水率超标', line2: '风险等级：高危', line3: '建议介入' };
      summaryText = `🚨 含水率 ${avgWater}% 已严重超标。多位成员交付缺位，甩锅话术高度疑似，强烈建议拉导师介入。`;
      summaryTeacher = `小组协作过程中出现较为明显的分工失衡与交付滞后现象，建议进一步核实各成员独立贡献。`;
      globalTag = 'high';
    }

    return {
      members,
      avgWater,
      stamp,
      summaryText,
      summaryTeacher,
      globalTag,
      messages: msgs
    };
  }

  /* ====== 称号生成 ====== */
  function makeTitle({ green, amber, red, deliveryPct, waterPct, riskPct, totalLen }, teamStats) {
    // teamStats: { avgWater, balanced: bool }
    const balanced = teamStats && teamStats.balanced;

    let title, titleTeacher, tag;

    // 均衡靠谱团队（全员都很能打，没人划水）→ 不用"大冤种"
    if (balanced && teamStats.avgWater <= 30) {
      if (deliveryPct >= 75 && red === 0) {
        title = '靠谱主力';
        titleTeacher = '主要负责人';
        tag = 'is-shenxian';
      } else if (deliveryPct >= 60) {
        title = '稳健搭档';
        titleTeacher = '积极贡献者';
        tag = 'is-shenxian';
      } else {
        title = '高效队友';
        titleTeacher = '稳定贡献者';
        tag = 'is-shenxian';
      }
    } else if (deliveryPct >= 75 && red === 0) {
      title = '孤勇者大冤种';
      titleTeacher = '主要负责人 / 核心贡献者';
      tag = 'is-shenxian';
    } else if (deliveryPct >= 60 && waterPct < 35) {
      title = '靠谱骨干';
      titleTeacher = '积极承担者';
      tag = 'is-shenxian';
    } else if (deliveryPct >= 40 && riskPct < 15) {
      title = '中流砥柱';
      titleTeacher = '稳定贡献者';
      tag = '';
    } else if (deliveryPct >= 25 && riskPct < 10 && amber > 0) {
      title = '表情包氛围组';
      titleTeacher = '协作沟通参与者';
      tag = 'huashui';
    } else if (deliveryPct < 20 && amber > 0 && red === 0) {
      title = '字号微调大师';
      titleTeacher = '边缘参与者';
      tag = 'huashui';
    } else if (red > 0 && deliveryPct < 25) {
      title = 'DDL 量子幽灵';
      titleTeacher = '需重点核实贡献';
      tag = 'shuaiguo';
    } else if (red > 0 && deliveryPct === 0) {
      title = '甩锅影帝';
      titleTeacher = '无实质交付记录';
      tag = 'shuaiguo';
    } else if (deliveryPct > 0 && totalLen < 20) {
      title = '静音挂机党';
      titleTeacher = '贡献有限';
      tag = 'huashui';
    } else {
      title = '随缘选手';
      titleTeacher = '一般参与者';
      tag = '';
    }

    return { title, titleTeacher, tag };
  }

  /* ====== 催命话术生成（三档语气） ====== */
  function make催命3档(member, opts) {
    opts = opts || {};
    const level = Number(opts.level) || 2; // 1/2/3
    const deadline = opts.deadline || '（本周截止）';
    const teamContext = opts.teamContext || '咱们整个组都在收尾了';

    const name = member.name;
    const rolePct = member.deliveryPct;
    const redCount = member.red || 0;
    const isRisky = redCount > 0 || member.waterContent >= 60;

    // 档位 1 —— 温和给台阶
    if (level === 1) {
      const base = [
        `Hi ${name}～打扰啦😊\n\n${teamContext}，我这边已经把负责的部分整合得差不多了，想确认下你那边的进度咋样呀？\n\n如果有卡点或者需要搭把手的地方直接说哈，咱们一起冲！加油加油💪`,
        `Hi ${name}～ 刚看了下咱们的进度表，你那部分我还没收到，${deadline} 前如果能给到的话我可以一起整合～\n\n不急不急，有困难随时说，大家都是同学嘛🫶`
      ];
      return base[isRisky ? 1 : 0];
    }

    // 档位 2 —— 不卑不亢留痕
    if (level === 2) {
      const base = [
        `${name} 好嘞，跟你同步一下咱们小组当前的整合计划：\n\n大家现在都在收尾，${deadline} 前需要把所有可交付的初稿汇总，我负责排版和提交。你那部分大概什么时候能给？我好提前安排整合时间。\n\n方便的话麻烦群里 @ 我一下哈，留个记录～ 辛苦辛苦🙏`,
        `${name} 同学好，关于你在小组中负责的模块（目前交付进度 ${rolePct}%），想跟你确认下：\n\n距离最终提交 ${deadline}，还剩约 24 小时。能否在此之前提供可交付的初稿？如果遇到技术或时间上的困难，也请在群里说明，我们可以一起调整分工方案。\n\n—— 小组成员`
      ];
      return base[isRisky ? 1 : 0];
    }

    // 档位 3 —— 抄送老师核威慑
    const base = [
      `${name}，情况有点紧急了必须直说：\n\nDDL 就在眼前 ${deadline}，目前整个组的整合进度只有你那一块没消息了。我给了你三次提醒，一直没收到回应。\n\n如果实在遇到了无法克服的困难（电脑/家庭/健康），麻烦在群里 @ 全体同学 + 老师简单说明一下情况，我们好共同商量是否需要调整你的分工、或者按实际贡献提交。\n\n我不想在最终评分时把你标成"无实质贡献"，但也没办法替你兜底。请回复。`,
      `${name} 同学：\n\n关于本次小组作业，你负责的部分至今未交付（群聊记录可查），而 ${deadline} 就是提交截止时间。\n\n我希望你能在今晚 22:00 之前给出一个明确答复：1）能交——交什么；2）不能交——原因。\n\n如果届时还没有回复，我将把情况如实告知导师，并按实际贡献度上报。这是保护全体成员公平评分的唯一办法。\n\n—— 小组其他成员`
    ];
    return base[isRisky ? 1 : 0];
  }

  /* ====== 对线本地模拟（两回合） ====== */
  // excuse pool 按类型分；第 1 轮 AI 必推脱，第 2 轮必妥协
  const LOCAL_COUNTERMOCK = {
    excuses: {
      '拖延画饼': [
        '我今天社团太忙了明早一定发！',
        '别急别急我晚上一定弄完发你！',
        '马上马上，我正在整理！',
        '再等等我，差一点点了！'
      ],
      '情绪道德绑架': [
        '你能不能别催啊？我又不是故意拖',
        '大家都是同学别这样行吗',
        '我已经在赶了你一直催只会让我更慌',
        '要不你先帮我弄一下我请你喝奶茶'
      ],
      '甩锅推诿': [
        '这本来也不是我该做的吧',
        '当初分工的时候可不是这么说的',
        '我当时就说过我不太会这块',
        '你找别人呗我真没精力'
      ],
      '技术性阻碍': [
        '我电脑崩了！正在重装系统！',
        '网断了！今晚出故障了！',
        '保存文件丢了！我在重新弄！',
        '我手机又没电又没网……'
      ],
      '装死失联': [
        '……在在在，刚才洗澡',
        '啊？什么事？我没看到消息',
        '我刚才睡着了，抱歉抱歉',
        '我这边信号不好'
      ]
    },
    finalReply: [
      '好的好的我知道了，我现在就弄，尽快发你。',
      '行吧，我晚上十二点前一定交，不好意思拖大家后腿了。',
      '收到，那我赶紧弄，今晚之前给你，真的抱歉。',
      '明白，那我加把劲，明早一早就给你。'
    ],
    // 根据 member 画像挑一个借口类型
    pickExcuseType(member) {
      if (!member) return '拖延画饼';
      if ((member.red || 0) > 0) {
        // 已有甩锅记录 → 高概率继续技术性阻碍或甩锅
        return pick(['技术性阻碍', '甩锅推诿']);
      }
      if ((member.waterContent || 50) >= 60) {
        return pick(['拖延画饼', '情绪道德绑架']);
      }
      return pick(['拖延画饼', '装死失联']);
    }
  };

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function localMockCountermock(stage, member, playerMessage) {
    if (stage === 2) {
      return {
        reply: pick(LOCAL_COUNTERMOCK.finalReply),
        excuseType: null,
        final: true
      };
    }
    const t = LOCAL_COUNTERMOCK.pickExcuseType(member);
    const pool = LOCAL_COUNTERMOCK.excuses[t] || LOCAL_COUNTERMOCK.excuses['拖延画饼'];
    return {
      reply: pick(pool),
      excuseType: t,
      final: false
    };
  }

  /* ====== Markdown 提交版 ====== */
  function makeTeacherMarkdown(result) {
    let md = `# 小组成员分工与贡献度说明表\n\n`;
    md += `> 鉴定所编号 GP-2026-1208 · 整体含水率 ${result.avgWater}%\n\n`;
    md += `## 总体情况\n\n${result.summaryTeacher}\n\n`;
    md += `## 各成员交付节点\n\n`;
    md += `| 成员 | 实质交付次数 | 含水率 | 建议贡献占比 |\n`;
    md += `| ---- | ----------: | ----: | ----------: |\n`;
    for (const m of result.members) {
      md += `| ${m.name} | ${m.green} | ${m.waterContent}% | ${m.suggestedShare}% |\n`;
    }
    md += `\n## 时间线交付记录\n\n`;
    for (const m of result.members) {
      const g = m.messages.filter(x => x.cat === 'green');
      if (g.length === 0) continue;
      md += `**${m.name}（${m.titleTeacher}）**\n\n`;
      g.forEach((x, i) => {
        md += `${i + 1}. ${x.text}\n`;
      });
      md += `\n`;
    }
    return md;
  }

  return {
    parseChatText,
    analyze,
    classifyMessage,
    make催命: make催命3档,   // 兼容旧引用（参数从 (member, groupName) → (member, {level, deadline, teamContext})）
    make催命3档,
    localMockCountermock,
    makeTeacherMarkdown
  };
})();
