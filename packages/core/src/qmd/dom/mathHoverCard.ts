// The small card a computed math element shows on hover or focus (D12): an equation's Solve action and a result's state with Recompute.
import { renderElement } from "../../ui/dom/index.js";

export interface MathHoverCard {
  /** Builds the card's content and shows it under the anchor; no content hides it. */
  show(): void;
  hide(): void;
  /** Rebuilds the content of a shown card, after the state it reads changed. */
  refresh(): void;
  /** Whether `target` is inside the card, so the node view stops ProseMirror from handling the event. */
  contains(target: EventTarget | null): boolean;
  destroy(): void;
}

const HIDE_DELAY_MS = 150;

/**
 * Listens on the anchor for what shows, schedules the hiding of and closes the card; returns the function that removes the listeners.
 * `onLeave` is told whether the focus in the anchor came from the keyboard: focus a mouse press gave (the anchor or a card button) must not keep the card.
 */
function bindCardEvents(anchor: HTMLElement, card: HTMLElement, on: { show(): void; hide(): void; onLeave(keyboardFocus: boolean): void }): () => void {
  const { show, hide, onLeave } = on;
  // A press moves focus synchronously after mousedown, so the flag only needs to last until the next task.
  let pressing = false;
  let keyboardFocus = false;
  const onPress = (): void => {
    pressing = true;
    setTimeout(() => { pressing = false; }, 0);
  };
  const onFocusIn = (): void => {
    keyboardFocus = !pressing;
    show();
  };
  const onMouseLeave = (): void => onLeave(keyboardFocus);
  const onFocusOut = (event: FocusEvent): void => {
    if (!(event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget))) hide();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || card.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    hide();
  };
  anchor.addEventListener("mouseenter", show);
  anchor.addEventListener("mousedown", onPress, true);
  anchor.addEventListener("focusin", onFocusIn);
  anchor.addEventListener("mouseleave", onMouseLeave);
  anchor.addEventListener("focusout", onFocusOut);
  anchor.addEventListener("keydown", onKey);
  return () => {
    anchor.removeEventListener("mouseenter", show);
    anchor.removeEventListener("mousedown", onPress, true);
    anchor.removeEventListener("focusin", onFocusIn);
    anchor.removeEventListener("mouseleave", onMouseLeave);
    anchor.removeEventListener("focusout", onFocusOut);
    anchor.removeEventListener("keydown", onKey);
  };
}

/**
 * Attaches a card to `anchor` (a node view's dom) shown while the pointer is over it or keyboard focus is in it, and closed by leaving it,
 * moving focus out or Escape. Focus a mouse press gave does not keep the card once the pointer leaves. The card sits inside the anchor, so Tab reaches its buttons right after the anchor; `build` returns
 * the card's content when shown, or null when there is nothing to offer.
 */
export function attachMathHoverCard(anchor: HTMLElement, label: string, build: () => Array<HTMLElement | string> | null): MathHoverCard {
  const card = renderElement("span", { class: "qmd-math-card", contenteditable: "false", role: "group", "aria-label": label, hidden: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelHide = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const hide = (): void => {
    cancelHide();
    card.hidden = true;
    card.replaceChildren();
    card.remove();
  };
  const show = (): void => {
    cancelHide();
    const content = build();
    if (!content || content.length === 0) { hide(); return; }
    card.replaceChildren(...content);
    card.hidden = false;
    if (card.parentNode !== anchor) anchor.append(card);
  };
  const onLeave = (keyboardFocus: boolean): void => {
    if (keyboardFocus && anchor.contains(anchor.ownerDocument.activeElement)) return;
    cancelHide();
    timer = setTimeout(hide, HIDE_DELAY_MS);
  };
  // Pointer and focus only reveal a card already shown: rebuilding it on the focusin a mouse press gives a button would detach the
  // button between mousedown and mouseup, and the click would never fire.
  const reveal = (): void => {
    if (card.hidden || card.parentNode !== anchor) show();
    else cancelHide();
  };
  const unbind = bindCardEvents(anchor, card, { show: reveal, hide, onLeave });
  return {
    show,
    hide,
    refresh() { if (!card.hidden) show(); },
    contains: (target) => target instanceof Node && card.contains(target),
    destroy() {
      hide();
      unbind();
    },
  };
}

/** A text button of the card. */
export function renderCardAction(text: string, onClick: () => void): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-math-card-action", type: "button", text });
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return button;
}
