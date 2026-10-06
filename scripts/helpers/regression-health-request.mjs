import { request as httpRequest } from "node:http";

// A startup probe has its own connection. Like the logout transport, it settles
// only after closing the request; additionally observe the response and socket.
// This helper reads only the isolated loopback health endpoint, never an API write.
export function readClosedLoopbackHealth(target, { signal } = {}) {
  const url = new URL(target);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port
      || url.username || url.password || url.pathname !== "/api/system/health" || url.search || url.hash) {
    throw new Error("health probe requires a loopback health URL with an explicit port");
  }
  return new Promise((resolve, reject) => {
    let request = null, response = null, socket = null;
    let requestClosed = false, responseClosed = false, socketClosed = false;
    let bodyEnded = false, settled = false, failure = null, deadlineBeforeHeaders = false;
    let requestTimer = null, closeTimer = null, bytes = 0;
    const chunks = [];
    const errorWithCode = (code) => Object.assign(new Error(code), { code });
    const closed = () => requestClosed && (!response || responseClosed) && (!socket || socketClosed);
    const finish = (transportClosed) => {
      if (settled) return;
      settled = true;
      clearTimeout(requestTimer); clearTimeout(closeTimer);
      signal?.removeEventListener("abort", onAbort);
      if (failure) {
        Object.assign(failure, { transportClosed, healthTimedOutBeforeHeaders: transportClosed && deadlineBeforeHeaders });
        reject(failure);
      } else if (transportClosed && bodyEnded && response?.complete) {
        resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString("utf8"),
          bodyConsumed: true, transportClosed: true });
      } else {
        reject(Object.assign(errorWithCode("A196_R14_HEALTH_CLOSE_UNPROVEN"),
          { transportClosed: false, healthTimedOutBeforeHeaders: false }));
      }
    };
    const maybeFinish = () => { if (closed()) finish(true); };
    const startClosing = () => {
      clearTimeout(requestTimer); requestTimer = null;
      if (closeTimer === null) closeTimer = setTimeout(() => finish(false), 1000);
      response?.destroy(); request?.destroy(); socket?.destroy();
      maybeFinish();
    };
    const fail = (error) => { failure ??= error; startClosing(); };
    const onAbort = () => fail(errorWithCode("ABORT_ERR"));
    try {
      if (signal?.aborted) {
        requestClosed = true; onAbort(); return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      request = httpRequest(url, { method: "GET", agent: false, headers: { Connection: "close" } }, (incoming) => {
        response = incoming;
        incoming.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 64 * 1024) fail(errorWithCode("A196_R14_HEALTH_BODY_TOO_LARGE"));
          else chunks.push(chunk);
        });
        incoming.once("error", fail);
        incoming.once("aborted", () => fail(errorWithCode("ERR_STREAM_PREMATURE_CLOSE")));
        incoming.once("end", () => { bodyEnded = true; startClosing(); });
        incoming.once("close", () => {
          responseClosed = true;
          if (!bodyEnded || !incoming.complete) fail(errorWithCode("ERR_STREAM_PREMATURE_CLOSE"));
          else maybeFinish();
        });
        if (failure) startClosing();
      });
      request.once("socket", (assigned) => {
        socket = assigned;
        assigned.once("close", () => { socketClosed = true; maybeFinish(); });
        if (failure) startClosing();
      });
      request.once("error", fail);
      request.once("close", () => {
        requestClosed = true;
        if (!failure && (!bodyEnded || !response?.complete)) fail(errorWithCode("ERR_STREAM_PREMATURE_CLOSE"));
        else maybeFinish();
      });
      requestTimer = setTimeout(() => {
        if (!failure) deadlineBeforeHeaders = response === null;
        fail(errorWithCode("A196_R14_HEALTH_REQUEST_TIMEOUT"));
      }, 1000);
      request.end();
    } catch (error) {
      // A synchronous refusal may occur before a request handle is created.
      if (!request) requestClosed = true;
      fail(error);
    }
  });
}
