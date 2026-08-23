/**
 * Image Context 面板（Phase 36 · Task 1 / Task 4）。
 *
 * 不变量：
 * - 图片绝不自动上传：每一张都要用户点「上传到 Bridge」
 * - 上传后状态为 pending，必须人工批准后才可附加
 * - 附加是显式的：只有勾选「附加」且已批准的 image_id 才会进入下一条 Chat 请求
 * - 移除 = 本地预览 revoke + 调 DELETE /files/image/{id}（删除后立即不可读取）
 * - 本地预览使用 object URL，原始字节不离开本机除非用户显式上传
 */
(function () {
  "use strict";

  const ACCEPTED = ["png", "jpg", "jpeg", "webp"];
  const MAX_BYTES = 5 * 1024 * 1024;

  function extOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
    return m ? m[1].toLowerCase() : "";
  }

  function isAcceptedImage(name) {
    return ACCEPTED.includes(extOf(name));
  }

  /**
   * @param {{bridge: (method: string, path: string, body?: any) => Promise<any>, project: string}} opts
   * @returns {{root: HTMLElement, getAttachedIds: () => string[], destroy: () => void}}
   */
  function createImagePanel(opts) {
    const bridge = opts.bridge;
    const project = opts.project;
    const rows = []; // {id, file, previewUrl, imageId, status, attached, el}

    const root = document.createElement("div");
    root.className = "ccb-image-panel";
    root.style.cssText =
      "margin:12px 0;padding:10px 12px;border:1px solid #22395c;border-radius:6px;" +
      "background:#0b1728;color:#e9eff9;font:12px/1.6 ui-monospace,Menlo,monospace;max-width:680px;";

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:8px;";
    head.innerHTML =
      '<span style="color:#5cc8ff">IMAGE CONTEXT</span>' +
      '<span style="color:#8fa5c9;font-size:10px">临时 · TTL 30m · 需审批 · 显式附加</span>';

    const addBtn = document.createElement("button");
    addBtn.textContent = "＋ 选择图片";
    addBtn.style.cssText =
      "margin-left:auto;border:1px solid #5cc8ff;background:transparent;color:#5cc8ff;" +
      "padding:2px 10px;border-radius:4px;cursor:pointer;font:inherit;";

    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".png,.jpg,.jpeg,.webp";
    input.style.display = "none";
    input.multiple = true;

    const list = document.createElement("div");
    list.style.cssText = "margin-top:8px;display:flex;flex-direction:column;gap:6px;";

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

    async function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
        reader.onerror = () => reject(new Error("read-failed"));
        reader.readAsDataURL(file);
      });
    }

    function addRow(file) {
      if (!isAcceptedImage(file.name)) return; // 前端白名单先挡一层
      if (file.size > MAX_BYTES) return;

      const row = {
        id: "local_" + Math.random().toString(36).slice(2, 8),
        file,
        previewUrl: URL.createObjectURL(file),
        imageId: null,
        status: "local",
        attached: false,
        el: null,
      };

      const el = document.createElement("div");
      el.style.cssText =
        "display:flex;align-items:center;gap:8px;border:1px solid #1b3258;border-radius:4px;padding:6px 8px;";

      const img = document.createElement("img");
      img.src = row.previewUrl;
      img.style.cssText = "width:36px;height:36px;object-fit:cover;border-radius:3px;background:#122340;";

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
      const statusChip = chip("LOCAL", "#8fa5c9");
      line2.append(size, statusChip);
      name.append(line1, line2);

      const attachBox = document.createElement("label");
      attachBox.style.cssText =
        "display:flex;align-items:center;gap:4px;color:#8fa5c9;font-size:11px;opacity:.45;";
      const attachInput = document.createElement("input");
      attachInput.type = "checkbox";
      attachInput.disabled = true; // 批准前禁止附加
      attachInput.addEventListener("change", () => {
        row.attached = attachInput.checked;
      });
      attachBox.append(attachInput, document.createTextNode("附加"));

      const uploadBtn = btn("上传到 Bridge", "#ffb454", async () => {
        uploadBtn.disabled = true;
        statusChip.textContent = "UPLOADING";
        try {
          const data_base64 = await fileToBase64(file);
          const res = await bridge("POST", "/files/image/upload", {
            project,
            filename: file.name,
            data_base64,
          });
          if (res && res.ok && res.data && res.data.image_id) {
            row.imageId = res.data.image_id;
            row.status = "pending";
            statusChip.textContent = "PENDING 审批";
            statusChip.style.color = statusChip.style.borderColor = "#ffb454";
            refreshBtn.style.display = "";
          } else {
            const why = (res && res.data && (res.data.error || res.data.message)) || "上传被拒绝";
            statusChip.textContent = String(why).slice(0, 18);
            statusChip.style.color = statusChip.style.borderColor = "#ff6b6b";
            uploadBtn.disabled = false;
          }
        } catch (_) {
          statusChip.textContent = "FAILED";
          statusChip.style.color = statusChip.style.borderColor = "#ff6b6b";
          uploadBtn.disabled = false;
        }
      });

      const refreshBtn = btn("刷新状态", "#5cc8ff", async () => {
        if (!row.imageId) return;
        const res = await bridge("GET", "/files/image/" + row.imageId + "?project=" + encodeURIComponent(project));
        if (res && res.ok && res.data && res.data.status === "active") {
          row.status = "approved";
          statusChip.textContent = "APPROVED";
          statusChip.style.color = statusChip.style.borderColor = "#3ecf8e";
          attachInput.disabled = false;
          attachBox.style.opacity = "1";
          uploadBtn.style.display = "none";
          refreshBtn.style.display = "none";
        } else if (res && res.status === 404) {
          statusChip.textContent = "GONE";
          statusChip.style.color = statusChip.style.borderColor = "#ff6b6b";
        }
      });
      refreshBtn.style.display = "none";

      const removeBtn = btn("移除", "#ff6b6b", async () => {
        if (row.imageId) {
          await bridge("DELETE", "/files/image/" + row.imageId); // 删除后立即不可读取
        }
        URL.revokeObjectURL(row.previewUrl);
        el.remove();
        rows.splice(rows.indexOf(row), 1);
      });

      el.append(img, name, attachBox, uploadBtn, refreshBtn, removeBtn);
      row.el = el;
      rows.push(row);
      list.appendChild(el);
    }

    addBtn.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      Array.from(input.files || []).forEach(addRow);
      input.value = ""; // 允许重复选择同一文件
    });

    head.append(addBtn, input);
    root.append(head, list);

    return {
      root,
      /** 只有「已批准 + 显式勾选附加」的 id 才会进入下一条 Chat 请求 */
      getAttachedIds() {
        return rows.filter((r) => r.status === "approved" && r.attached && r.imageId).map((r) => r.imageId);
      },
      destroy() {
        rows.forEach((r) => URL.revokeObjectURL(r.previewUrl));
        rows.length = 0;
        root.remove();
      },
    };
  }

  globalThis.CCB = Object.assign(globalThis.CCB || {}, { isAcceptedImage, createImagePanel });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = Object.assign(module.exports || {}, { isAcceptedImage });
  }
})();
