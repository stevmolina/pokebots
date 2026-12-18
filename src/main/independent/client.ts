import { sourceText } from "@pokebots/i18n/source";

/** Escape for an HTML attribute value. The nonce is server-generated. */
function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export function clientHtml(nonce: string): string {
  const safeNonce = escapeAttr(nonce);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeAttr(sourceText("status.host.peer.PokebotsThreads"))}</title>
<style nonce="${safeNonce}">
:root{color-scheme:dark;--bg:#0f1419;--card:#182029;--line:#2a3542;--text:#e8edf2;--muted:#9aa7b4;--accent:#3fb27f;--accent-text:#06281b;--warn:#d9a13b;--bad:#d96a6a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:70rem;margin:0 auto;padding:1rem 1rem 3rem}
header.top{display:flex;align-items:baseline;gap:.75rem;flex-wrap:wrap;margin:.5rem 0 1rem}
header.top h1{font-size:1.25rem;margin:0}
header.top p{margin:0;color:var(--muted);font-size:.875rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:.625rem;padding:1rem;margin:0 0 1rem}
.card h2{font-size:1rem;margin:0 0 .75rem}
label{display:block;font-size:.8125rem;color:var(--muted);margin:.5rem 0 .25rem}
input[type=text],input[type=password],select,textarea{width:100%;background:#0c1116;border:1px solid var(--line);border-radius:.375rem;color:var(--text);padding:.5rem .625rem;font:inherit}
textarea{min-height:4.5rem;resize:vertical}
button{background:var(--accent);color:var(--accent-text);border:0;border-radius:.375rem;padding:.5rem .9rem;font:inherit;font-weight:600;cursor:pointer;margin-top:.75rem}
button:disabled{opacity:.5;cursor:default}
button.ghost{background:transparent;color:var(--text);border:1px solid var(--line)}
.row{display:flex;gap:.75rem;flex-wrap:wrap}
.row>*{flex:1 1 12rem}
.err{color:var(--bad);font-size:.875rem;min-height:1.25rem;margin:.25rem 0 0}
.note{color:var(--muted);font-size:.875rem}
.tools{display:flex;gap:.5rem;flex-wrap:wrap;margin:.5rem 0 0;padding:0;list-style:none}
.tools li{font-size:.8125rem;border:1px solid var(--line);border-radius:999px;padding:.15rem .65rem;color:var(--muted)}
.tools li.on{color:var(--accent);border-color:var(--accent)}
ul.plain{list-style:none;margin:.5rem 0 0;padding:0}
ul.plain li{padding:.5rem .25rem;border-top:1px solid var(--line);font-size:.9375rem}
ul.plain li:first-child{border-top:0}
.thread-btn{background:none;border:0;color:var(--text);padding:0;cursor:pointer;text-align:start;font-weight:600}
.thread-meta{color:var(--muted);font-size:.8125rem}
.pill{display:inline-block;font-size:.75rem;font-weight:700;border-radius:999px;padding:.1rem .6rem;margin-inline-start:.5rem;vertical-align:middle}
.pill.idle{background:#22303d;color:#b9c6d2}
.pill.busy{background:var(--warn);color:#2e2005}
.pill.moving{background:var(--warn);color:#2e2005}
.pill.moved{background:#22303d;color:#b9c6d2}
.msg{border-top:1px solid var(--line);padding:.5rem .25rem}
.msg .who{font-size:.75rem;color:var(--muted)}
.msg p{margin:.25rem 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
a{color:var(--accent)}
.hidden{display:none!important}
details{margin-top:1rem;border-top:1px solid var(--line);padding-top:.75rem}
summary{cursor:pointer;color:var(--muted)}
.tools-card{padding:.3rem .8rem}
#messages{max-height:17rem;overflow:auto}
#thread-card{scroll-margin:1rem}
#action-error:empty{display:none}
#peers a{overflow-wrap:anywhere}
@media(min-width:54rem){
.wrap{display:grid;grid-template-columns:19rem 1fr;gap:1rem}
.card{margin:0;align-self:start;min-width:0}
header.top,.tools-card,#login{grid-column:1/-1}
#dir-card{grid-column:1;grid-row:3}
#new-card{grid-column:2;grid-row:3}
#threads-card{grid-column:1;grid-row:4}
#thread-card{grid-column:2;grid-row:4}
}
@media (max-width:36rem){.wrap{padding:.75rem .75rem 2.5rem}}
</style>
</head>
<body>
<div class="wrap">
<header class="top"><h1>${escapeAttr(sourceText("status.host.peer.PokebotsThreads"))}</h1><p>${escapeAttr(sourceText("status.host.peer.IndependentWorkspace"))}</p></header>
<section class="card" id="login">
<h2>${escapeAttr(sourceText("status.host.peer.ServerSignIn"))}</h2>
<label for="server">${escapeAttr(sourceText("status.host.peer.Server"))}</label>
<input id="server" readonly type="text" inputmode="url" autocomplete="off">
<label for="token">${escapeAttr(sourceText("status.host.peer.OwnerTokenForThisServer"))}</label>
<input id="token" type="password" autocomplete="off">
<button id="connect" type="button">${escapeAttr(sourceText("status.host.peer.Connect"))}</button>
<p class="err" id="login-error" role="alert"></p>
<p class="note">${escapeAttr(sourceText("status.host.peer.OnlyThisServerReceivesThe"))}</p>
</section>
<section class="card tools-card" >

<ul class="tools">
<li class="on">${escapeAttr(sourceText("status.host.peer.LocalToolsAvailable"))}</li>
<li>${escapeAttr(sourceText("status.host.peer.HomeOnlyToolsUnavailable"))}</li>
</ul>
</section>
<section class="card hidden" id="dir-card">
<h2>${escapeAttr(sourceText("status.host.peer.Directory"))}</h2>
<p class="note">${escapeAttr(sourceText("status.host.peer.Machine"))}<span id="machine"></span></p>
<h2>${escapeAttr(sourceText("status.host.peer.Peers"))}</h2>
<ul class="plain" id="peers"></ul>
<h2>${escapeAttr(sourceText("status.host.peer.Agents"))}</h2>
<ul class="plain" id="agents"></ul>
</section>
<section class="card hidden" id="new-card">
<h2>${escapeAttr(sourceText("status.host.peer.NewThread"))}</h2>

<div class="row">
<div><label for="agent">${escapeAttr(sourceText("status.host.peer.Agent"))}</label><select id="agent"></select></div>
<div><label for="owner">${escapeAttr(sourceText("status.host.peer.Owner"))}</label><select id="owner"></select></div>
</div>
<p id="owner-link-wrap" class="hidden"><a id="owner-link" href="#">${escapeAttr(sourceText("status.host.peer.OpenThatServer"))}</a> <span class="note">${escapeAttr(sourceText("status.host.peer.ItNeedsItsOwnSign"))}</span></p>
<label for="title">${escapeAttr(sourceText("status.host.peer.Title"))}</label>
<input id="title" type="text" autocomplete="off">
<button id="create" type="button">${escapeAttr(sourceText("status.host.peer.CreateThread"))}</button><p id="new-error" role="alert"></p>
</section>
<section class="card hidden" id="threads-card">
<h2>${escapeAttr(sourceText("status.host.peer.Threads"))}</h2>
<ul class="plain" id="threads"></ul>
</section>
<section class="card hidden" id="thread-card">
<div id="thread-view">
<h2><span id="thread-title"></span><span class="pill idle" id="thread-status"></span></h2>
<p class="thread-meta" id="thread-meta"></p>
<div id="messages"></div>
<label for="composer">${escapeAttr(sourceText("status.host.peer.Message"))}</label>
<input id="composer" type="text" autocomplete="off">
<button id="send" type="button">${escapeAttr(sourceText("status.host.peer.Send"))}</button>
<details><summary>${escapeAttr(sourceText("status.host.peer.MoveThread"))}</summary>
<div class="row">
<div><label for="target">${escapeAttr(sourceText("status.host.peer.TargetServer"))}</label><select id="target"></select></div>
</div>
<button id="transfer" type="button">${escapeAttr(sourceText("status.host.peer.TransferIdleThread"))}</button>
<button id="retry" type="button" class="ghost hidden">${escapeAttr(sourceText("status.host.peer.RetryMove"))}</button>
</details><details><summary>${escapeAttr(sourceText("status.host.peer.AgentSettings"))}</summary>
<label for="edit-name">${escapeAttr(sourceText("status.host.peer.Name"))}</label>
<input id="edit-name" type="text" autocomplete="off">
<label for="edit-instructions">${escapeAttr(sourceText("status.host.peer.Instructions"))}</label>
<textarea id="edit-instructions"></textarea>
<label for="edit-model">${escapeAttr(sourceText("status.host.peer.Model"))}</label>
<input id="edit-model" type="text" autocomplete="off">
<button id="save-edit" type="button">${escapeAttr(sourceText("status.host.peer.SaveSettings"))}</button></details>
</div>
<p class="err" id="action-error" role="alert"></p>
</section>
</div>
<script nonce="${safeNonce}">
(function () {
"use strict";
const serverBase = location.origin;
var token = "";
const labels={idle:${JSON.stringify(sourceText("status.host.peer.Idle")).replaceAll("<", "\\u003c")},busy:${JSON.stringify(sourceText("status.host.peer.Busy")).replaceAll("<", "\\u003c")},moving:${JSON.stringify(sourceText("status.host.peer.Moving")).replaceAll("<", "\\u003c")},moved:${JSON.stringify(sourceText("status.host.peer.Moved")).replaceAll("<", "\\u003c")}};
var snapshot = null;
var openThreadId = null;
var pollTimer = 0;

function $(id) { return document.getElementById(id); }
function setText(id, value) { $(id).textContent = value == null ? "" : String(value); }
function setError(id, value) { if(id==="action-error" && $("thread-card").classList.contains("hidden"))id="new-error";setText(id, value); }
function clearChildren(node) { while (node.firstChild) node.removeChild(node.firstChild); }

function isLoopbackHost(host) {
  var h = String(host).toLowerCase();
  if (h === "localhost" || h === "[::1]" || h === "::1") return true;
  var parts = h.split(".");
  if (parts.length === 4 && parts[0] === "127") {
    for (var i = 0; i < 4; i++) {
      if (!/^[0-9]{1,3}$/.test(parts[i] || "")) return false;
    }
    return true;
  }
  return false;
}

/** Only https, or http on loopback. Same-origin http is allowed as typed. */
function isAllowedUrl(value, base) {
  var u;
  try {
    u = new URL(String(value), base);
  } catch (e) {
    return false;
  }
  if(u.origin!==value)return false;
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  try {
    if (new URL(String(base)).origin === u.origin) return true;
  } catch (e) {
    return false;
  }
  return isLoopbackHost(u.hostname);
}

/** Redirects are rejected: fetch with redirect "error" fails on any redirect. */
function api(path, body) {
  return fetch(serverBase + path, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify(body || {}),
  }).then(function (res) {
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  });
}

function loadState() {
  return api("/threads/state", {}).then(function (data) {
    snapshot = data;
    renderDirectory();
    renderNew();
    renderThreads();
    if (openThreadId) renderThreadHeader();
    return data;
  });
}

function loadHistory(threadId, silent) {
  return api("/threads/history", { id: threadId }).then(function (data) {
    if (threadId === openThreadId) renderMessages(data && data.entries ? data.entries : []);
    return data;
  }).catch(function (err) {
    if (!silent) setError("action-error", ${JSON.stringify(sourceText("status.host.peer.HistoryFailed")).replaceAll("<", "\\u003c")});
    throw err;
  });
}

function startPolling() {
  stopPolling();
  pollTimer = window.setInterval(function () {
    loadState().then(function () {
      var t = currentThread();
      if (openThreadId && t && t.owner===snapshot.machineId) {
        loadHistory(openThreadId, true).catch(function () {});
      }
    }).catch(function () {});
  }, 1000);
}

function stopPolling() {
  if (pollTimer) window.clearInterval(pollTimer);
  pollTimer = 0;
}

function currentThread() {
  if (!snapshot || !openThreadId) return null;
  var list = snapshot.threads || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === openThreadId) return list[i];
  }
  return null;
}

function currentAgent(agentId) {
  var list = (snapshot && snapshot.agents) || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === agentId) return list[i];
  }
  return null;
}
function renderDirectory() {
  if (!snapshot) return;
  $("dir-card").classList.remove("hidden");
  setText("machine", snapshot.machineId || "");
  var peers = $("peers");
  clearChildren(peers);
  var list = snapshot.peers || [];
  if (!list.length) {
    var none = document.createElement("li");
    none.textContent = ${JSON.stringify(sourceText("status.host.peer.NoPairedServers")).replaceAll("<", "\\u003c")};
    peers.appendChild(none);
  }
  for (var i = 0; i < list.length; i++) {
    var peer = list[i] || {};
    var li = document.createElement("li");
    var name = document.createElement("span");
    name.textContent = (peer.id || "server") + " ";
    li.appendChild(name);
    if (isAllowedUrl(peer.url || "", serverBase)) {
      var a = document.createElement("a");
      a.textContent = String(peer.url);
      a.href = String(peer.url);
      a.target = "_blank";
      a.rel = "noreferrer";
      li.appendChild(a);
    } else {
      var blocked = document.createElement("span");
      blocked.className = "note";
      blocked.textContent = ${JSON.stringify(sourceText("status.host.peer.UseHttpsForPeerLinks")).replaceAll("<", "\\u003c")};
      li.appendChild(blocked);
    }
    peers.appendChild(li);
  }
  var agents = $("agents");
  clearChildren(agents);
  var all = snapshot.agents || [];
  if (!all.length) {
    var na = document.createElement("li");
    na.textContent = ${JSON.stringify(sourceText("status.host.peer.NoAgentsOnThisServer")).replaceAll("<", "\\u003c")};
    agents.appendChild(na);
  }
  for (var j = 0; j < all.length; j++) {
    var agent = all[j] || {};
    var row = document.createElement("li");
    var title = document.createElement("div");
    title.textContent = (agent.name || agent.id || "agent") + " (" + (agent.model || "?") + ")";
    row.appendChild(title);
    var meta = document.createElement("div");
    meta.className = "thread-meta";
    var skills = agent.skills ? Object.keys(agent.skills).length : 0;
    meta.textContent = ${JSON.stringify(sourceText("status.host.peer.Skills")).replaceAll("<", "\\u003c")}+" " + skills;
    row.appendChild(meta);
    agents.appendChild(row);
  }
}

function fillSelect(node, items, getValue, getLabel) {
  const previous = node.value;
  clearChildren(node);
  for (var i = 0; i < items.length; i++) {
    var opt = document.createElement("option");
    opt.value = getValue(items[i], i);
    opt.textContent = getLabel(items[i], i);
    node.appendChild(opt);
    if(opt.value===previous) opt.selected=true;
  }
}

function renderNew() {
  if (!snapshot) return;
  $("new-card").classList.remove("hidden");
  fillSelect($("agent"), snapshot.agents || [], function (a) {
    return (a && a.id) || "";
  }, function (a) {
    return (a && a.name) || (a && a.id) || "agent";
  });
  var peers = snapshot.peers || [];
  var owners = [{ id: "", url: serverBase, local: true }].concat(peers);
  fillSelect($("owner"), owners, function (o) {
    return (o && o.id) || "";
  }, function (o) {
    if (!o || o.local) return ${JSON.stringify(sourceText("status.host.peer.ThisServer")).replaceAll("<", "\\u003c")} + (snapshot.machineId || "owner") + ")";
    return (o.id || "server") + " (" + (o.url || "") + ")";
  });
  updateOwnerLink();
}

function updateOwnerLink() {
  var ownerId = $("owner").value;
  var peers = (snapshot && snapshot.peers) || [];
  var wrap = $("owner-link-wrap");
  var link = $("owner-link");
  var create = $("create");
  var peer = null;
  for (var i = 0; i < peers.length; i++) {
    if (peers[i] && peers[i].id === ownerId) peer = peers[i];
  }
  if (peer && isAllowedUrl(peer.url || "", serverBase)) {
    wrap.classList.remove("hidden");
    link.href = String(peer.url);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = ${JSON.stringify(sourceText("status.host.peer.Open")).replaceAll("<", "\\u003c")}+" " + String(peer.url);
    create.classList.add("hidden");
  } else {
    wrap.classList.add("hidden");
    create.classList.remove("hidden");
  }
}

function renderThreads() {
  if (!snapshot) return;
  $("threads-card").classList.remove("hidden");
  var box = $("threads");
  clearChildren(box);
  var list = snapshot.threads || [];
  if (!list.length) {
    var none = document.createElement("li");
    none.textContent = ${JSON.stringify(sourceText("status.host.peer.NoThreadsYet")).replaceAll("<", "\\u003c")};
    box.appendChild(none);
    return;
  }
  for (var i = 0; i < list.length; i++) {
    (function (t) {
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "thread-btn";
      btn.textContent = (t.title || t.id || "thread") + " [" + (labels[t.status] || "?") + "]";
      if(t.owner===snapshot.machineId){
        btn.addEventListener("click", function () { openThread(t.id); });
        li.appendChild(btn);
      }else{
        const peer=snapshot.peers.find(p=>p.id===t.owner);
        const link=document.createElement("a");
        if(peer && isAllowedUrl(peer.url,serverBase)){
          link.href=peer.url+"/#"+encodeURIComponent(t.id);
          link.rel="noreferrer";
        }
        link.textContent=btn.textContent;
        li.appendChild(link);
      }
      var meta = document.createElement("div");
      meta.className = "thread-meta";
      meta.textContent = ${JSON.stringify(sourceText("status.host.peer.Owner")).replaceAll("<", "\\u003c")}+" " + (t.owner || "?") + " · " + String(t.epoch == null ? "?" : t.epoch);
      li.appendChild(meta);
      box.appendChild(li);
    })(list[i]);
  }
}
function renderThreadHeader() {
  var t = currentThread();
  if (!t || t.owner!==snapshot.machineId) {
    $("thread-card").classList.add("hidden");
    return;
  }
  $("thread-card").classList.remove("hidden");
  setText("thread-title", t.title || t.id || "thread");
  var pill = $("thread-status");
  pill.textContent = labels[t.status] || "?";
  pill.className = "pill " + (t.status || "idle");
  setText("thread-meta", ${JSON.stringify(sourceText("status.host.peer.Owner")).replaceAll("<", "\\u003c")}+" " + (t.owner || "?") + " · " + String(t.epoch == null ? "?" : t.epoch));
  var agent = currentAgent(t.agentId);
  if (agent && $("edit-name").dataset.thread !== t.id) {
    $("edit-name").dataset.thread=t.id;
    $("edit-name").value = agent.name || "";
    $("edit-instructions").value = agent.instructions || "";
    $("edit-model").value = agent.model || "";
  }
  var peers = (snapshot && snapshot.peers) || [];
  fillSelect($("target"), peers, function (p) {
    return (p && p.id) || "";
  }, function (p) {
    return (p && p.id) || "server";
  });
  var retry = $("retry");
  if (t.status === "moving" || t.status === "moved") retry.classList.remove("hidden");
  else retry.classList.add("hidden");
  var transfer = $("transfer");
  transfer.disabled = !peers.length || t.status !== "idle";
  $("send").disabled=t.status!=="idle";
}

function renderMessages(entries) {
  var box = $("messages");
  clearChildren(box);
  if (!entries.length) {
    var none = document.createElement("div");
    none.className = "msg";
    var hint = document.createElement("p");
    hint.className = "note";
    hint.textContent = ${JSON.stringify(sourceText("status.host.peer.NoMessagesYet")).replaceAll("<", "\\u003c")};
    none.appendChild(hint);
    box.appendChild(none);
    return;
  }
  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i] || {};
    var div = document.createElement("div");
    div.className = "msg";
    var who = document.createElement("div");
    who.className = "who";
    who.textContent = entry.role === "assistant" ? ${JSON.stringify(sourceText("status.host.peer.Assistant")).replaceAll("<", "\\u003c")} : ${JSON.stringify(sourceText("status.host.peer.You")).replaceAll("<", "\\u003c")};
    div.appendChild(who);
    var text = document.createElement("p");
    text.textContent = entry.text || "";
    div.appendChild(text);
    box.appendChild(div);
  }
}

function openThread(threadId) {
  openThreadId = threadId;
  location.hash = threadId;
  setError("action-error", "");
  renderThreadHeader();
  loadHistory(threadId, false).catch(function () {});
}

function connect() {
  setError("login-error", "");
  token = $("token").value || "";
  if (!token) {
    setError("login-error", ${JSON.stringify(sourceText("status.host.peer.EnterTheOwnerTokenFor")).replaceAll("<", "\\u003c")});
    return;
  }
  var btn = $("connect");
  btn.disabled = true;
  loadState().then(function () {
    $("login").classList.add("hidden");
    $("token").value = "";
    const selected = snapshot.threads.find(t=>t.id===location.hash.slice(1) && t.owner===snapshot.machineId);
    if(selected)openThread(selected.id);
    startPolling();
    setError("login-error", "");
  }).catch(function (err) {
    token = "";
    setError("login-error", ${JSON.stringify(sourceText("status.host.peer.ConnectionFailed")).replaceAll("<", "\\u003c")});
  }).then(function () {
    btn.disabled = false;
  });
}

$("connect").addEventListener("click", connect);
$("owner").addEventListener("change", updateOwnerLink);
$("create").addEventListener("click", function () {
  setError("action-error", "");
  var agentId = $("agent").value;
  var title = $("title").value.trim();
  if (!agentId) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.ChooseAnAgentFirst")).replaceAll("<", "\\u003c")});
    return;
  }
  if (!title) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.EnterAThreadTitle")).replaceAll("<", "\\u003c")});
    return;
  }
  api("/threads/create", { agentId: agentId, title: title }).then(function (thread) {
    $("title").value = "";
    return loadState().then(function () {
      if (thread && thread.id) openThread(thread.id);
    });
  }).catch(function (err) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.CreateFailed")).replaceAll("<", "\\u003c")});
  });
});
$("send").addEventListener("click", function () {
  setError("action-error", "");
  if (!openThreadId) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.OpenAThreadFirst")).replaceAll("<", "\\u003c")});
    return;
  }
  var input = $("composer");
  var text = input.value.trim();
  if (!text) return;
  var requestId = window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : String(Date.now());
  $("send").disabled=true;
  api("/threads/send", { id: openThreadId, text: text, requestId: requestId }).then(function () {
    if(input.value.trim()===text)input.value = "";
    return loadState();
  }).then(function () {
    return loadHistory(openThreadId, false);
  }).catch(function (err) {
    $("send").disabled=false;
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.SendFailed")).replaceAll("<", "\\u003c")});
  });
});
function transfer(moveId, retrying) {
  setError("action-error", "");
  if (!openThreadId) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.OpenAThreadFirst")).replaceAll("<", "\\u003c")});
    return;
  }
  var t = currentThread();
  if (!retrying && t && t.status !== "idle") {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.OnlyAnIdleThreadCan")).replaceAll("<", "\\u003c")});
    return;
  }
  api("/threads/transfer", { id: openThreadId, target: moveId }).then(function () {
    return loadState();
  }).catch(function (err) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.TransferFailed")).replaceAll("<", "\\u003c")});
  });
}
$("transfer").addEventListener("click", function () {
  transfer($("target").value, false);
});
$("retry").addEventListener("click", function () {
  transfer($("target").value, true);
});
$("save-edit").addEventListener("click", function () {
  setError("action-error", "");
  var t = currentThread();
  if (!t) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.OpenAThreadFirst")).replaceAll("<", "\\u003c")});
    return;
  }
  api("/threads/edit", {
    agentId: t.agentId,
    kind: "settings",
    value: { name: $("edit-name").value, instructions: $("edit-instructions").value, model: $("edit-model").value },
  }).then(function () {
    return loadState();
  }).catch(function (err) {
    setError("action-error", ${JSON.stringify(sourceText("status.host.peer.SaveFailed")).replaceAll("<", "\\u003c")});
  });
});
$("server").value = serverBase;
})();
</script>
</body>
</html>`;
}
