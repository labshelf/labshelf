// Shows bottom-right notifications; info/ok messages fade after a few seconds, errors stay longer; a toast that repeats one on screen replaces it.
import { renderIcon } from "../../icons/index.js";
import { renderElement } from "../dom.js";

export type ToastKind = "info" | "ok" | "error";

const AUTO_DISMISS_MS = 4500;
const ERROR_DISMISS_MS = 15000;
let host: HTMLElement | null = null;

/** Shows a toast; returns a function that dismisses it early. */
export function showToast(message: string, kind: ToastKind = "info"): () => void {
  // A page that replaced the body dropped the old host, so a detached one is put back.
  if (!host) host = renderElement("div", { class: "ls-toasts", role: "status", "aria-live": "polite" });
  if (!host.isConnected) document.body.append(host);
  const glyph = kind === "error" ? "warning" : kind === "ok" ? "check" : "info";
  const closeBtn = renderElement("button", { class: "ls-icon-btn", type: "button", title: "Dismiss", html: renderIcon("x") });
  const node = renderElement("div", { class: `ls-toast ${kind}`, role: kind === "error" ? "alert" : null },
    renderElement("span", { html: renderIcon(glyph) }),
    renderElement("div", { class: "msg", text: message }),
    closeBtn,
  );
  node.dataset.key = `${kind}:${message}`;
  // The same message again (a failed action repeated) replaces the copy on screen, so its timer starts over.
  for (const old of Array.from(host.querySelectorAll<HTMLElement>(".ls-toast"))) if (old.dataset.key === node.dataset.key) old.remove();
  const dismiss = (): void => { node.remove(); };
  closeBtn.addEventListener("click", dismiss);
  host.append(node);
  setTimeout(dismiss, kind === "error" ? ERROR_DISMISS_MS : AUTO_DISMISS_MS);
  return dismiss;
}
