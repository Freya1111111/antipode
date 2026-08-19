// tools/_sync-batch.mjs —— 批量同步已完成步骤为 done（用完删除）
import { readFileSync } from 'node:fs';

const BASE = 'http://8.217.99.56';
const TOKEN = readFileSync(new URL('../.tmp-token', import.meta.url), 'utf8').trim();

// 已完成步骤的关键词（项目导入前就完成的工作；排除未做的动画 4 步与未验证项）
const DONE_KEYS = [
  '明确目标用户与定位',
  '收集定位功能需求并细化',
  '确定部署方式（本地双击 + Gitee Pages）',
  '梳理 P0/P1/P2 功能清单并确认取舍',
  '定义 5 个典型使用场景与验收要点',
  '编写 7 章完整项目方案书',
  '完成技术选型与备选对比',
  '设计数据模型',
  '设计全局状态机',
  '完成功能可行性深度评估',
  '制定验收标准、测试策略与实施顺序',
  '搭建数据管线脚本',
  '生成 0.5° 海陆位图与 243 城城市库数据',
  '准备地球纹理资产',
  '搭建 3D 写实地球场景',
  '实现球面射线拾取与红蓝双标记',
  '实现坐标解析',
  '实现地名搜索',
  '实现"我的位置"浏览器定位',
  '实现对跖点信息面板',
  '实现 2D 降级模式',
  '实现位置记忆与分享链接',
  '实现单文件构建脚本',
  '编写并运行单元测试',
  '用户浏览器验证 3D 渲染、点选定位与纹理对齐',
  '推送全部代码到 Gitee 仓库',
];

const list = await (await fetch(`${BASE}/api/dev/projects`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
const proj = list.find((p) => p.id === 7);
if (!proj) { console.log('FAIL: 找不到项目 7'); process.exit(1); }

let patched = 0, skipped = 0;
const missing = [];
for (const key of DONE_KEYS) {
  const step = proj.steps.find((s) => s.title.includes(key));
  if (!step) { missing.push(key); continue; }
  if (step.status === 'done') { skipped++; continue; }
  const resp = await fetch(`${BASE}/api/dev/steps/${step.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'done' }),
  });
  if (!resp.ok) { console.log(`❌ 失败 [id=${step.id}] ${step.title} (HTTP ${resp.status})`); continue; }
  patched++;
  console.log(`✅ [id=${step.id}] → done`);
}
console.log(`\n完成: 新标 done ${patched}，已是 done ${skipped}`);
if (missing.length) console.log('⚠ 未匹配到的关键词:', missing.join(' | '));
