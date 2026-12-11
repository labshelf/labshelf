// Mounts the core template gallery of New talk or poster (entry of dist/newDeck/newDeck.js); the extension host answers in writing/deckEditor/commands.ts.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "@labshelf/core/styles/toast.css";
import "../../../webview/theme.js";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/deck-template-gallery.css";
import { findElement, mountDeckTemplateGallery } from "@labshelf/core/dom";
import { createWebviewTransport } from "../../../webview/index.js";
import type { NewDeckHostMessage, NewDeckPageMessage } from "../deckMessages.js";

const transport = createWebviewTransport<NewDeckPageMessage, NewDeckHostMessage>(acquireVsCodeApi());
let mounted: ReturnType<typeof mountDeckTemplateGallery> | undefined;
// Ends the gallery's wait for the host's answer to a create; the host closes the panel on success, so only an error ends it.
let endCreate: (() => void) | undefined;

transport.subscribe((message) => {
  if (message.type === "error") {
    mounted?.showError(message.message);
    endCreate?.();
    endCreate = undefined;
    return;
  }
  if (mounted) return;
  mounted = mountDeckTemplateGallery(findElement("root"), {
    ...message.init,
    onCreate: (choice) => new Promise<void>((resolve) => {
      endCreate = resolve;
      transport.post({ type: "create", choice });
    }),
    onCancel: () => transport.post({ type: "cancel" }),
  });
});
transport.post({ type: "ready" });
