/**
 * MV3 service worker。
 *
 * 职责刻意保持最小：只把 content script 的请求中继到本地 Bridge。
 * 它不会主动发起任何写操作，也不会在用户不知情时联系 Bridge——
 * 因此不存在绕过审批的路径。
 */
const BRIDGE_ORIGIN = "http://127.0.0.1:8765";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "ccb:bridge") return false;

  const { method = "GET", path = "/", body } = message;

  fetch(BRIDGE_ORIGIN + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
    .then(async (res) => ({
      ok: res.status < 400,
      status: res.status,
      data: await res.json().catch(() => null),
    }))
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, status: 0, data: { error: String(err) } }));

  return true; // 异步 sendResponse
});
