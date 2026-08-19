// tools/_test-parse.mjs —— 临时复现后端 parseMarkdownPlan，定位 500 原因（用完删除）
import { readFileSync } from 'node:fs';

const md = readFileSync(new URL('../docs/步骤清单.md', import.meta.url), 'utf8');

// 与 server/src/routes/devProjects.ts 的 parseMarkdownPlan 逐字一致
function parseMarkdownPlan(text) {
  const lines = text.split(/\r?\n/);
  const projects = [];
  let current = null;
  let group = '';
  const flush = () => {
    if (!current || !current.name) return;
    projects.push({ name: current.name, desc: current.desc, sourceMd: current.rawLines.join('\n'), steps: current.steps });
  };
  function dropLastTableHeader() {
    if (!current || current.steps.length === 0) return;
    current.steps.pop();
  }
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      flush();
      current = { name: h1[1].trim(), rawLines: [raw], steps: [] };
      group = '';
      continue;
    }
    if (!current) current = { name: '', rawLines: [], steps: [] };
    current.rawLines.push(raw);
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) { group = h2[1].trim(); continue; }
    if (/^#{3,}\s+/.test(line)) continue;
    if (/^-{3,}$/.test(line) || /^\*{3,}$/.test(line)) continue;
    if (/^!\[.*\]\(.*\)$/.test(line)) continue;
    const ul = line.match(/^[-*+]\s+(.+)$/);
    const ol = line.match(/^[1-9]\d?[.)]\s+(.+)$/);
    const tbl = line.match(/^\|(.+)\|$/);
    let content = null;
    if (ul) content = ul[1].trim();
    else if (ol) content = ol[1].trim();
    else if (tbl) {
      const cells = tbl[1].split('|').map((c) => c.trim()).filter(Boolean);
      if (cells.length === 0) continue;
      if (/^:?-{2,}:?$/.test(cells[0]) && cells.every((c) => /^:?-{2,}:?$/.test(c))) {
        dropLastTableHeader();
        continue;
      }
      content = cells.join(' · ');
    }
    if (!content) continue;
    content = content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1');
    if (!content.trim()) continue;
    const stepTitle = group ? `${group} · ${content}` : content;
    if (!current.name) current.name = group || '导入的项目';
    current.steps.push({ title: stepTitle });
  }
  flush();
  return projects;
}

try {
  const projects = parseMarkdownPlan(md);
  console.log('解析成功: 项目数', projects.length);
  for (const p of projects) {
    console.log(`  项目: ${p.name} | 步骤数: ${p.steps.length}`);
    console.log(`    首步骤: ${p.steps[0] && p.steps[0].title}`);
    console.log(`    末步骤: ${p.steps[p.steps.length - 1] && p.steps[p.steps.length - 1].title}`);
  }
} catch (e) {
  console.log('解析抛异常:', e.message);
  console.log(e.stack);
}
