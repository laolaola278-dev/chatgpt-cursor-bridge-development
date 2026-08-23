"""Web Preview —— 桥接自带的 Developer Dashboard（三层架构的第三层）。

由 Bridge 在 GET /dashboard 直接服务：同源访问，无 CORS 问题。
- 只读数据：health / workspace / context status / providers / audit tail
- 唯一写入口：审批队列的 批准 / 拒绝 —— 人工审批动作本身（Human-in-the-loop），
  面板不存在任何自动执行 / 自动批准 / Shell / Apply 控件
"""

DASHBOARD_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ChatGPT Cursor Bridge · Web Preview</title>
<style>
:root{--ink:#070f1d;--panel:#0b1728;--line:#22395c;--mist:#8fa5c9;--paper:#e9eff9;--cy:#5cc8ff;--ok:#3ecf8e;--warn:#ffb454;--bad:#ff6b6b}
*{box-sizing:border-box}
body{margin:0;background:var(--ink);color:var(--paper);font:13.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,"Noto Sans SC","PingFang SC",monospace}
header{display:flex;align-items:center;gap:12px;padding:14px 24px;border-bottom:1px solid var(--line);flex-wrap:wrap}
header .mark{width:10px;height:18px;background:var(--warn);flex:none}
h1{font-size:14px;letter-spacing:.1em;margin:0;font-weight:700}
.chip{border:1px solid var(--line);padding:2px 8px;font-size:11px;color:var(--mist);white-space:nowrap}
.chip.ok{color:var(--ok);border-color:rgba(62,207,142,.55)}
.chip.bad{color:var(--bad);border-color:rgba(255,107,107,.55)}
main{padding:18px 24px;display:grid;gap:14px;grid-template-columns:repeat(12,1fr)}
.card{border:1px solid var(--line);background:var(--panel);grid-column:span 12}
.card h2{margin:0;padding:9px 14px;border-bottom:1px solid var(--line);font-size:10.5px;letter-spacing:.22em;color:var(--cy);font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:8px}
.card .body{padding:12px 14px}
.cols-7{grid-column:span 7}.cols-5{grid-column:span 5}
@media(max-width:980px){.cols-7,.cols-5{grid-column:span 12}}
table{width:100%;border-collapse:collapse;font-size:12px}
td,th{padding:6px 8px;border-bottom:1px solid rgba(34,57,92,.5);text-align:left;vertical-align:top}
th{color:var(--mist);font-weight:400;font-size:10px;letter-spacing:.16em}
.risk{border:1px solid;padding:0 6px;font-size:10px;letter-spacing:.1em;white-space:nowrap}
.risk.LOW{color:var(--ok);border-color:rgba(62,207,142,.5)}
.risk.MEDIUM{color:var(--warn);border-color:rgba(255,180,84,.5)}
.risk.HIGH{color:var(--bad);border-color:rgba(255,107,107,.5)}
button{font:inherit;cursor:pointer;background:transparent;border:1px solid var(--line);color:var(--mist);padding:3px 10px;border-radius:3px}
button:hover:not(:disabled){color:var(--cy);border-color:var(--cy)}
button:disabled{opacity:.4;cursor:not-allowed}
button.ok{color:var(--ok);border-color:rgba(62,207,142,.6)}
button.ok:hover:not(:disabled){background:rgba(62,207,142,.12)}
button.bad{color:var(--bad);border-color:rgba(255,107,107,.6)}
button.bad:hover:not(:disabled){background:rgba(255,107,107,.12)}
.kv{display:flex;justify-content:space-between;gap:12px;padding:3.5px 0;font-size:12px}
.kv b{color:var(--mist);font-weight:400;flex:none}
.kv span{color:var(--paper);word-break:break-all;text-align:right}
#audit{max-height:250px;overflow:auto;font-size:11px;line-height:1.9}
#audit .l0{color:var(--cy)}#audit .l1{color:var(--warn)}
#audit .err{color:var(--bad)}#audit .okk{color:var(--ok)}#audit .dim{color:var(--mist)}
.empty{color:var(--mist);opacity:.6;font-size:12px;padding:4px 0}
#banner{display:none;margin:12px 24px 0;border:1px solid rgba(255,180,84,.55);color:var(--warn);padding:9px 14px;font-size:12px}
footer{padding:12px 24px;color:var(--mist);font-size:11px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
</style>
</head>
<body>
<header>
  <span class="mark"></span>
  <h1>CHATGPT CURSOR BRIDGE · WEB PREVIEW</h1>
  <span class="chip" id="h-service">…</span>
  <span class="chip" id="h-phase">…</span>
  <span class="chip" id="h-status">connecting</span>
  <span style="margin-left:auto;display:flex;gap:8px">
    <button id="pause" type="button">⏸ 暂停自动刷新</button>
    <button id="refresh" type="button">↻ 刷新</button>
  </span>
</header>
<div id="banner"></div>
<main>
  <section class="card cols-7">
    <h2>APPROVAL QUEUE · 人工审批入口（唯一写路径）<span class="chip" id="ap-count">…</span></h2>
    <div class="body" id="approvals"><div class="empty">加载中…</div></div>
  </section>
  <section class="card cols-5">
    <h2>SYSTEM</h2><div class="body" id="system"><div class="empty">加载中…</div></div>
  </section>
  <section class="card cols-7">
    <h2>WORKSPACE · PROJECTS</h2><div class="body" id="workspace"><div class="empty">加载中…</div></div>
  </section>
  <section class="card cols-5">
    <h2>TEMPORARY CONTEXT（workspace 之外 · TTL）</h2><div class="body" id="context"><div class="empty">加载中…</div></div>
  </section>
  <section class="card cols-7">
    <h2>PROVIDERS · VISION MATRIX（本地 mock）</h2><div class="body" id="providers"><div class="empty">加载中…</div></div>
  </section>
  <section class="card cols-5">
    <h2>AUDIT TAIL · 只追加</h2><div class="body"><div id="audit"><div class="empty">加载中…</div></div></div>
  </section>
</main>
<footer>
  <span>读操作 LEVEL_0 直返 · 写操作一律 202 pending · 批准/拒绝是人工决策，不是自动执行</span>
  <span>No automatic execution · No automatic approval · Human-in-the-loop</span>
</footer>
<script>
'use strict';
var timer = null;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function kv(k, v) {
  return '<div class="kv"><b>' + esc(k) + '</b><span>' + esc(v == null || v === '' ? '—' : v) + '</span></div>';
}
async function api(path, opts) {
  try {
    var r = await fetch(path, opts || {});
    var data = null;
    try { data = await r.json(); } catch (e) { /* 非 JSON 响应 */ }
    return { status: r.status, data: data };
  } catch (e) {
    return { status: 0, data: null };
  }
}
function banner(msg) {
  var b = document.getElementById('banner');
  if (msg) { b.style.display = 'block'; b.textContent = msg; }
  else { b.style.display = 'none'; }
}
function payloadSummary(p) {
  if (!p) return '—';
  return p.path || p.file_id || p.image_id || JSON.stringify(p).slice(0, 48);
}
function approvalTable(pending) {
  var rows = pending.map(function (it) {
    return '<tr><td>' + esc(it.action) + '</td>' +
      '<td>' + esc(payloadSummary(it.payload)) + '</td>' +
      '<td><span class="risk ' + esc(it.risk) + '">' + esc(it.risk) + '</span></td>' +
      '<td>' + esc((it.created_at || '').replace('T', ' ').replace('Z', '')) + '</td>' +
      '<td style="white-space:nowrap">' +
      '<button class="ok" type="button" data-approve="' + esc(it.id) + '">批准</button> ' +
      '<button class="bad" type="button" data-reject="' + esc(it.id) + '">拒绝</button>' +
      '</td></tr>';
  }).join('');
  return '<table><tr><th>ACTION</th><th>PAYLOAD</th><th>RISK</th><th>CREATED</th><th></th></tr>' + rows + '</table>';
}
function offline() {
  document.getElementById('h-status').textContent = 'offline';
  document.getElementById('h-status').className = 'chip bad';
  banner('Bridge 不可达。启动：cd local-bridge && pip install -r requirements.txt && uvicorn app.main:app --host 127.0.0.1 --port 8765');
  ['approvals', 'system', 'workspace', 'context', 'providers'].forEach(function (id) {
    document.getElementById(id).innerHTML = '<div class="empty">Bridge 离线 —— 数据不可用</div>';
  });
  document.getElementById('audit').innerHTML = '<div class="empty">Bridge 离线</div>';
  document.getElementById('ap-count').textContent = '—';
}
/* Phase 43：审批状态即时同步 —— 以真实后端响应为准，去重 + 冲突回查，不编造成功 */
var __ccbInflight = {};
async function decideApproval(id, kind, btn) {
  if (!id || __ccbInflight[id]) return; // duplicate 点击不重复执行
  __ccbInflight[id] = true;
  var cell = btn.parentElement;
  cell.innerHTML = '<span style="color:#ffb454">执行中…</span>';
  var r = await api('/approvals/' + encodeURIComponent(id) + '/' + kind, { method: 'POST' });
  var st = r && r.data && r.data.status;
  if (r.status === 200 && st === 'executed') {
    cell.innerHTML = '<span style="color:#3ecf8e">✓ 已执行 · 审计留痕</span>';
  } else if (r.status === 200 && st === 'rejected') {
    cell.innerHTML = '<span style="color:#ff6b6b">✕ 已拒绝 · 永不执行</span>';
  } else if (r.status === 409) {
    cell.innerHTML = '<span style="color:#8fa5c9">已被其他决策处理 · 同步中</span>';
  } else {
    var msg = (r.data && (r.data.message || r.data.error)) || 'Backend unreachable.';
    cell.innerHTML = '<span style="color:#ff6b6b">失败：' + esc(msg) + '</span>';
  }
  delete __ccbInflight[id];
  refresh();
}
async function refresh() {
  var h = await api('/health');
  if (h.status !== 200 || !h.data || h.data.status !== 'ok') { offline(); return; }
  banner(null);
  document.getElementById('h-status').textContent = 'online';
  document.getElementById('h-status').className = 'chip ok';
  document.getElementById('h-service').textContent = h.data.service + ' v' + h.data.version;
  document.getElementById('h-phase').textContent = 'Phase ' + h.data.phase + ' · MVP+';
  document.getElementById('system').innerHTML =
    kv('service', h.data.service) + kv('version', h.data.version) + kv('workspace', h.data.workspace);

  var ws = await api('/workspace/list');
  var projects = (ws.data && ws.data.projects) || [];
  document.getElementById('workspace').innerHTML = projects.length
    ? projects.map(function (p) {
        return '<div class="kv"><span style="text-align:left">▸ ' + esc(p) + '</span>' +
          '<button type="button" data-proj="' + esc(p) + '">tree</button></div>';
      }).join('')
    : '<div class="empty">workspace/projects 为空</div>';

  var ap = await api('/approvals');
  var pending = (ap.data && ap.data.pending) || [];
  document.getElementById('ap-count').textContent = pending.length + ' pending';
  document.getElementById('approvals').innerHTML = pending.length
    ? approvalTable(pending)
    : '<div class="empty">队列清空 —— 没有等待批准的操作</div>';

  var img = await api('/files/image/status');
  var fil = await api('/files/context/status');
  var counts = (fil.data && fil.data.counts) || {};
  document.getElementById('context').innerHTML =
    kv('image · pending / active', ((img.data && img.data.pending) || 0) + ' / ' + ((img.data && img.data.active) || 0)) +
    kv('file · pending / active', (counts.pending || 0) + ' / ' + (counts.active || 0)) +
    kv('file · rejected / deleted', (counts.rejected || 0) + ' / ' + (counts.deleted || 0)) +
    kv('TTL', ((img.data && img.data.ttl_minutes) || 30) + ' 分钟 · workspace 之外');

  var pv = await api('/assistant/providers');
  var providers = (pv.data && pv.data.providers) || [];
  document.getElementById('providers').innerHTML = providers.length
    ? '<table><tr><th>PROVIDER</th><th>MODELS</th><th>VISION</th></tr>' + providers.map(function (p) {
        return '<tr><td>' + esc(p.id) + '</td><td>' +
          esc(p.models.map(function (m) { return m.id; }).join(' / ')) + '</td><td>' +
          (p.models.some(function (m) { return m.vision; })
            ? '<span class="risk LOW">SUPPORTED</span>'
            : '<span class="risk HIGH">TEXT-ONLY</span>') + '</td></tr>';
      }).join('') + '</table>'
    : '<div class="empty">—</div>';

  var au = await api('/audit/tail?limit=16');
  var entries = (au.data && au.data.entries) || [];
  document.getElementById('audit').innerHTML = entries.length
    ? entries.map(function (e) {
        var lvl = e.level === 'LEVEL_1' ? 'l1' : 'l0';
        var st = /error|failed|rejected/.test(e.status || '') ? 'err'
          : ((e.status === 'executed' || e.status === 'ok') ? 'okk' : 'dim');
        return '<div><span class="dim">' + esc((e.ts || '').slice(11, 19)) + '</span> ' +
          '<span class="' + lvl + '">' + esc(e.action) + '</span> ' +
          '<span class="' + st + '">' + esc(e.status) + '</span>' +
          (e.approval_id ? ' <span class="dim">' + esc(e.approval_id) + '</span>' : '') + '</div>';
      }).join('')
    : '<div class="empty">暂无审计记录</div>';
}
document.addEventListener('click', async function (e) {
  var t = e.target;
  if (!t || !t.dataset) return;
  if (t.dataset.approve) {
    decideApproval(t.dataset.approve || t.dataset.reject, t.dataset.approve ? 'approve' : 'reject', t);
  } else if (t.dataset.proj) {
    t.disabled = true;
    var r = await api('/project/tree?project=' + encodeURIComponent(t.dataset.proj));
    var nodes = (r.data && r.data.nodes) || [];
    t.parentElement.outerHTML =
      '<div class="kv"><span style="text-align:left">' + esc(t.dataset.proj) + ' · ' + nodes.length + ' nodes</span></div>' +
      nodes.slice(0, 14).map(function (n) {
        return '<div class="kv" style="padding-left:16px"><b>' + esc(n.type) + '</b><span>' +
          esc(n.path) + (n.size != null ? ' · ' + n.size + ' B' : '') + '</span></div>';
      }).join('') +
      (r.data && r.data.truncated ? '<div class="empty">（已截断至上限）</div>' : '');
  }
});
document.getElementById('refresh').addEventListener('click', refresh);
document.getElementById('pause').addEventListener('click', function () {
  if (timer) { clearInterval(timer); timer = null; this.textContent = '▶ 自动刷新'; }
  else { timer = setInterval(refresh, 5000); this.textContent = '⏸ 暂停自动刷新'; }
});
refresh();
timer = setInterval(refresh, 5000);
</script>
</body>
</html>
"""
