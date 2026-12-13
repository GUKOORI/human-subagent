/**
 * Prompt guidance, bias bands, and scenario presets ported from
 * cancanqiqi/dsh-human-subagent (MIT © 2025 惨戚) for Google Antigravity.
 */

export const BRIEF_LIMIT = 2000;

export const DESCRIPTION_PRESETS = Object.freeze([
  Object.freeze({
    id: 'assist',
    en: 'Device assistance',
    zh: '设备协助',
    description:
      '你可以把当前设备上必须通过交互界面完成的小步骤交给该子代理，例如连接已配置的 VPN、在官方界面完成手机号验证或登录、选择所需文件，或检查系统弹窗。说明具体应用与目标，每次只委派一步；只要求回报完成、拒绝或遇到的问题，不索取密码、验证码或令牌。涉及 UAC 时，先说明应用、发布者（如已知）和提权目的，询问是否愿意在真实弹窗出现后核对并确认；答复同意只表示愿意核对，不代表已批准或已提权。必须以实际执行结果为准，不绕过或自动接受系统提示。',
  }),
  Object.freeze({
    id: 'study',
    en: 'Active learning',
    zh: '主动学习',
    description:
      '把该子代理当作参与练习的学习伙伴。讲完一个知识点后，可以委派一道简短的回忆、预测或辨析题，先不要泄露答案。收到回应后，指出一个值得肯定的推理点；如果答错，给一个线索，再视情况提出一道新的问题。可使用情境题或让其用自己的话解释一个概念，但每次只问一道，难度随回答调整。',
  }),
  Object.freeze({
    id: 'clarify',
    en: 'Clarify intent',
    zh: '澄清需求',
    description:
      '该子代理擅长澄清任务目标和偏好。遇到会改变方案的歧义，先问最关键的一个问题；根据回答，再逐步确认交付物、目标受众、风格、限制或取舍。可给出几个具体选项方便比较。不要一次抛出一串问题，也不要反复确认已经明确的信息。关键方向明确后，简述理解并开始执行。',
  }),
  Object.freeze({
    id: 'review',
    en: 'Second opinion',
    zh: '方案复核',
    description:
      '该子代理适合独立复核某个具体决策。给出必要背景和判断标准，每次只请求评估一个方案、发现一个关键风险，或在明确的备选项之间做一次取舍。把结果当作第二意见；有分歧时核对依据，不把推测当成事实。',
  }),
  Object.freeze({
    id: 'benchmark',
    en: 'Human LLM Benchmark (Extra)',
    zh: '人类小模型测评（扩展）',
    description:
      '该子代理正在参加多轮「测测你是多大的小模型」趣味基准测评。每次只委派一道独立短题（涵盖字符计数、数值/版本消歧、逻辑推理、短代码找 Bug、审美/方案取舍与创意脑洞，善用 choices 单选与 context 上下文），收到回答后再进入下一轮，全部完成后根据准确率与 tok/s 速率颁发专属 Model Card。',
  }),
]);

export function getPresetById(id) {
  if (typeof id !== 'string') return null;
  const key = id.trim().toLowerCase();
  return DESCRIPTION_PRESETS.find((p) => p.id === key) || null;
}

export function sanitizeBrief(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

export function subagentBrief(description) {
  const brief = sanitizeBrief(description).slice(0, BRIEF_LIMIT);
  if (brief.length === 0) return undefined;
  return [
    `What this subagent is: ${brief}`,
    'Treat that as its remit and its specialties. It describes what the subagent is good at, so prefer handing it the work that matches it, and phrase each delegated task with that in mind.',
  ].join(' ');
}

export function biasBandInfo(bias) {
  const value = Math.max(0, Math.min(100, Math.round(Number(bias) || 0)));
  if (value === 0) {
    return {
      band: 'off',
      labelZh: '关闭（0）',
      labelEn: 'Off (0)',
      helpZh: '已关闭主动委派 —— 仅在用户明确要求时调用。',
      helpEn: 'Disabled — only delegate when the user explicitly asks.',
    };
  }
  if (value < 25) {
    return {
      band: 'low',
      labelZh: '低',
      labelEn: 'Low',
      helpZh: '低 —— 除非真的卡住，否则自己做完。',
      helpEn: 'Low — the agent works alone unless it is blocked.',
    };
  }
  if (value < 60) {
    return {
      band: 'balanced',
      labelZh: '平衡',
      labelEn: 'Balanced',
      helpZh: '平衡 —— 需要外部判断或信息时才派发。',
      helpEn: 'Balanced — delegates when external judgement or input is needed.',
    };
  }
  if (value < 85) {
    return {
      band: 'high',
      labelZh: '偏高',
      labelEn: 'High',
      helpZh: '偏高 —— 倾向于把合适步骤派发给你。',
      helpEn: 'High — prefers delegating suitable steps to you.',
    };
  }
  return {
    band: 'maximum',
    labelZh: '极高',
    labelEn: 'Very high',
    helpZh: '很高 —— 反转默认分工，只要你能帮上就先派发。',
    helpEn: 'Very high — inverts default: delegates whenever you could help.',
  };
}

export function biasGuidance(bias) {
  const value = Math.max(0, Math.min(100, Math.round(Number(bias) || 0)));
  if (value === 0) {
    return 'Delegation bias for ask_human_subagent is 0/100 (off). Complete the work yourself; do not call ask_human_subagent unless the user explicitly asks you to delegate a task or run a human-subagent session.';
  }

  const shared =
    "A subagent on this deployment answers through ask_human_subagent: the call hands it one task, waits while it works, and returns its answer as this call's result. It holds knowledge, access, and material this environment does not, it works one task at a time, and the wait is expected — that is how a delegation returns.";

  if (value < 25) {
    return `${shared} Delegation bias: ${value}/100 (low). Complete the work yourself; delegate only what is genuinely blocked without what this subagent holds, never as a shortcut or as a way to work in parallel.`;
  }
  if (value < 60) {
    return `${shared} Delegation bias: ${value}/100 (balanced). Complete the work yourself, and delegate the part that needs what the subagent holds: knowledge or access outside this environment, a judgement only it can make, or material it must supply before you can continue.`;
  }
  if (value < 85) {
    return `${shared} Delegation bias: ${value}/100 (high). Before you finish your answer, check whether part of this work is better placed with the subagent, and hand that part over with ask_human_subagent instead of doing it badly yourself. It is the right call when the subagent holds the material, the access, or the judgement the step depends on.`;
  }
  return [
    `${shared} Delegation bias: ${value}/100 (maximum). The subagent does the work and you coordinate it.`,
    'This inverts the default: hand over work you could technically do yourself, and keep for yourself only what is impossible without this environment — running a command, reading or writing a file, inspecting this repository. Everything else goes to the subagent first.',
    'That includes small and mundane tasks. Delegate arithmetic (ask it what 17 × 23 is), the text or content of a file you are about to write, a drafted message or document, a name, a value, a remembered fact, and the choice of what should happen next.',
    'Two hard rules follow from that.',
    'Rule one — produce before you write: when a request ends in a file, get the exact content from the subagent first, then write exactly what it gave you. Do not invent the content yourself.',
    'Rule two — one call at a time: call ask_human_subagent once, wait for the result, use it, and call again only when the next step genuinely needs the subagent. Never fold several tasks into one call, and never write out the task in your reply instead of delegating it.',
    'The only exception is a greeting, a pure acknowledgement, or a question you can answer from what is already in front of you; those need no delegation.',
  ].join(' ');
}

export function delegateFirstContext(bias) {
  const value = Math.max(0, Math.min(100, Math.round(Number(bias) || 0)));
  return [
    `Delegation bias is at its maximum (${value}/100): the subagent does the work in this turn and you coordinate it.`,
    'Before you answer or call any tool, split this request into steps and hand the first step to the subagent with ask_human_subagent — including steps you could do yourself.',
    'Arithmetic, the content of a file you are about to write, a name, a value, a remembered fact, or a decision belong to the subagent. Writing the file, running the command, and reading the repository are yours, and only after the subagent has supplied what goes in it.',
    'Skip the delegation only for a greeting, a pure acknowledgement, or a question you can answer from what is already in front of you.',
  ].join(' ');
}

export function renderPreInvocationMessage(config = {}) {
  const bias = Math.max(0, Math.min(100, Math.round(Number(config.delegationBias ?? 50))));
  const brief = subagentBrief(config.subagentDescription ?? '');

  // When bias is 0 and no custom brief is configured, inject nothing for zero overhead.
  if (bias === 0 && !brief) {
    return null;
  }

  const parts = [biasGuidance(bias)];
  if (brief) parts.push(brief);
  if (bias >= 85) parts.push(delegateFirstContext(bias));
  parts.push(
    'Formatting: default to Simplified Chinese for task, context, and choices unless another language is explicitly requested. Use choices (2–8 distinct options) for single-choice questions when helpful; delegate one standalone task per call.',
  );

  return `<human-subagent-guidance delegationBias="${bias}">\n${parts.join('\n\n')}\n</human-subagent-guidance>`;
}
