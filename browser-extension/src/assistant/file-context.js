/**
 * Temporary File Context 面板（Phase 37 · Task 5）。
 *
 * - Multi-file upload：一次选多个文件，**每个文件独立审批**，一个失败不牵连其他
 * - File list：Name / Size / Status（Pending / Approved / Attached / Deleted / Rejected）
 * - File search：纯客户端按文件名过滤，关键词**绝不上传 Backend**
 * - File preview：GET /files/context/{id}，只读；关闭即释放前端状态
 * - File delete：DELETE → ApprovalStore → Human Approval → 立即不可读
 */
(function () {
  "use strict";

  const ALLOWED_EXT = [
    "md", "txt", "py", "js", "mjs", "ts", "tsx", "json", "yml", "yaml",
    "csv", "html", "css", "toml", "ini", "log", "sh",
  ];
  const MAX_BYTES = 1000000;

  function extOf(name) {
    const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
    return m ? m[1].toLowerCase() : "";
  }

  function isAllowedFile(name) {
    return ALLOWED_EXT.indexOf(extOf(name)) !== -1;
  }

  const STATUS_COLOR = {
    local: "#8fa5c9",
    PENDING: "#ffb454",
    APPROVED: "#3ecf8e",
    ATTACHED: "#5cc8ff",
    DELETED: "#ff6b6b",
    REJECTED: "#ff6b6b",
    FAILED: "#ff6b6b",
  };

  /**
   * @param {{bridge: (method: string, path: string, body?: any) => Promise<any>, project: string}} opts
   */
  function createFilePanel(opts) {
    const bridge = opts.bridge;
    const project = opts.project;
    const rows = []; // {id, file, fileId, status, attached, el, chip}
    let previewState = null; // {id, name, content} —— 关闭时置 null 释放

    const root = document.createElement("div");
    root.className = "ccb-file-panel";
    root.style.cssText =
      "margin:12px 0;padding:10px 12px;border:1px solid #22395c;border-radius:6px;" +
      "background:#0b1728;color:#e9eff9;font:12px/1.6 ui-monospace,Menlo,monospace;max-width:680px;";

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
    head.innerHTML =
      '<span style="color:#5cc8ff">FILE CONTEXT</span>' +
      '<span style="color:#8fa5c9;font-size:10px">每文件独立审批 · 只读预览 · 显式附加</span>';

    const addBtn = document.createElement("button");
    addBtn.textContent = "＋ 选择文件";
    addBtn.style.cssText =
      "margin-left:auto;border:1px solid #5cc8ff;background:transparent;color:#5cc8ff;" +
      "padding:2px 10px;border-radius:4px;cursor:pointer;font:inherit;";

    const searchInput = document.createElement("input");
    searchInput.placeholder = "按文件名过滤（本地，不上传）";
    searchInput.style.cssText =
      "width:100%;margin-top:8px;background:#070f1d;border:1px solid #1b3258;color:#e9eff9;" +
      "padding:4px 8px;border-radius:4px;font:inherit;font-size:11px;";
    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      rows.forEach((r) => {
        r.el.style.display = !q || r.file.name.toLowerCase().includes(q) ? "" : "none";
      });
    });

    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.style.display = "none";

    const list = document.createElement("div");
    list.style.cssText = "margin-top:8px;display:flex;flex-direction:column;gap:6px;";

    const previewBox = document.createElement("pre");
    previewBox.style.cssText =
      "display:none;margin-top:8px;padding:8px;border:1px solid #1b3258;border-radius:4px;" +
      "background:#070f1d;max-height:160px;overflow:auto;white-space:pre-wrap;font-size:11px;";

    function chip(text, color) {
      const s = document.createElement("span");
      s.textContent = text;
      s.style.cssText =
        "border:1px solid " + color + ";color:" + color + ";padding:0 6px;font-size:10px;" +
        "letter-spacing:.08em;border-radius:3px;";
      return s;
    }

    function btn(label, color, onClick) {
      const b = document.createElement("button");
      b.type = "button"; // Phase 40 a11y：显式 type
      b.setAttribute("aria-label", label);
      b.textContent = label;
      b.style.cssText =
        "border:1px solid " + color + ";background:transparent;color:" + color + ";" +
        "padding:1px 8px;border-radius:3px;cursor:pointer;font:inherit;font-size:11px;";
      b.addEventListener("click", onClick);
      return b;
    }

    function setStatus(row, status) {
      row.status = status;
      row.chip.textContent = status;
      const c = STATUS_COLOR[status] || "#8fa5c9";
      row.chip.style.color = c;
      row.chip.style.borderColor = c;
      row.attachInput.disabled = status !== "APPROVED" && status !== "ATTACHED";
      row.attachBox.style.opacity = row.attachInput.disabled ? "0.45" : "1";
    }

    function closePreview() {
      previewState = null; // 释放前端状态
      previewBox.style.display = "none";
      previewBox.textContent = "";
    }

    function addRow(file) {
      if (!isAllowedFile(file.name) || file.size > MAX_BYTES) return;

      const row = { id: "lf_" + Math.random().toString(36).slice(2, 8), file, fileId: null, status: "local", attached: false, el: null };

      const el = document.createElement("div");
      el.style.cssText =
        "display:flex;align-items:center;gap:8px;border:1px solid #1b3258;border-radius:4px;padding:6px 8px;";

      const name = document.createElement("div");
      name.style.cssText = "flex:1;min-width:0;";
      const line1 = document.createElement("div");
      line1.textContent = file.name;
      line1.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      const line2 = document.createElement("div");
      line2.style.cssText = "display:flex;gap:6px;align-items:center;margin-top:2px;";
      const size = document.createElement("span");
      size.textContent = (file.size / 1024).toFixed(1) + " KB";
      size.style.cssText = "color:#8fa5c9;font-size:10px;";
      const statusChip = chip("LOCAL", STATUS_COLOR.local);
      line2.append(size, statusChip);
      name.append(line1, line2);

      const attachBox = document.createElement("label");
      attachBox.style.cssText = "display:flex;align-items:center;gap:4px;color:#8fa5c9;font-size:11px;opacity:.45;";
      const attachInput = document.createElement("input");
      attachInput.type = "checkbox";
      attachInput.disabled = true;
      attachInput.addEventListener("change", () => {
        row.attached = attachInput.checked;
        setStatus(row, row.attached ? "ATTACHED" : row.status === "ATTACHED" ? "APPROVED" : row.status);
      });
      attachBox.append(attachInput, document.createTextNode("附加"));

      const uploadBtn = btn("上传", "#ffb454", async () => {
        uploadBtn.disabled = true;
        setStatus(row, "PENDING");
        try {
          const text = await file.text();
          const res = await bridge("POST", "/files/context/upload", { project, filename: file.name, content: text });
          if (res && res.ok && res.data && res.data.file_id) {
            row.fileId = res.data.file_id;
            setStatus(row, "PENDING");
            refreshBtn.style.display = "";
            deleteBtn.style.display = "";
          } else {
            setStatus(row, "FAILED");
            uploadBtn.disabled = false;
          }
        } catch (_) {
          setStatus(row, "FAILED");
          uploadBtn.disabled = false;
        }
      });

      const refreshBtn = btn("刷新", "#5cc8ff", async () => {
        if (!row.fileId) return;
        const res = await bridge("GET", "/files/context/" + row.fileId + "?project=" + encodeURIComponent(project));
        if (res && res.ok && res.data && res.data.status === "active") {
          uploadBtn.style.display = "none";
          refreshBtn.style.display = "none";
          previewBtn.style.display = "";
          setStatus(row, row.attached ? "ATTACHED" : "APPROVED");
        } else if (res && res.data && res.data.error === "file_rejected") {
          setStatus(row, "REJECTED");
        } else if (res && res.data && res.data.error === "file_deleted") {
          setStatus(row, "DELETED");
        }
      });
      refreshBtn.style.display = "none";

      const previewBtn = btn("预览", "#5cc8ff", async () => {
        if (!row.fileId) return;
        const res = await bridge("GET", "/files/context/" + row.fileId + "?project=" + encodeURIComponent(project));
        if (res && res.ok && res.data && typeof res.data.content === "string") {
          previewState = { id: row.fileId, name: file.name, content: res.data.content };
          previewBox.textContent = "— " + file.name + "（只读）—\n" + res.data.content;
          previewBox.style.display = "block";
          closeBtn.style.display = "";
        }
      });
      previewBtn.style.display = "none";

      const deleteBtn = btn("删除", "#ff6b6b", async () => {
        if (!row.fileId) {
          el.remove();
          rows.splice(rows.indexOf(row), 1);
          return;
        }
        const res = await bridge("DELETE", "/files/context/" + row.fileId);
        if (res && res.status === 202) {
          setStatus(row, "PENDING"); // 删除也在等审批
          row.pendingDelete = true;
        }
      });
      deleteBtn.style.display = "none";

      el.append(name, attachBox, uploadBtn, refreshBtn, previewBtn, deleteBtn);
      row.el = el;
      row.chip = statusChip;
      row.attachInput = attachInput;
      row.attachBox = attachBox;
      rows.push(row);
      list.appendChild(el);
    }

    const closeBtn = btn("关闭预览", "#8fa5c9", closePreview);
    closeBtn.style.display = "none";

    addBtn.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      Array.from(input.files || []).forEach(addRow);
      input.value = "";
    });

    head.append(addBtn, input);
    root.append(head, searchInput, list, previewBox, closeBtn);

    return {
      root,
      getAttachedIds() {
        return rows
          .filter((r) => r.fileId && r.attached && (r.status === "ATTACHED" || r.status === "APPROVED"))
          .map((r) => r.fileId);
      },
      closePreview,
      destroy() {
        closePreview();
        root.remove();
        rows.length = 0;
      },
    };
  }

  const api = { isAllowedFile, createFilePanel };
  globalThis.CCB = Object.assign(globalThis.CCB || {}, api);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, { isAllowedFile });
  }
})();
