// Holds the hover preview, built at idle time once the first page has rendered.
import type { ThemeController } from "./theme.js";
import type { ReaderContext } from "./readerSession.js";
import { DOCUMENT_REPLACED } from "./pdfLoader.js";
import { DestPreview } from "./destPreview.js";
import { HoverPreview } from "./hoverPreview.js";
import type { PreviewCitations } from "./citations.js";
import { CitationResolver, FloatResolver, PageTextCache } from "./textLayer.js";
import type { GlossaryStore } from "./glossaryStore.js";

/**
 * Holds the hover preview, which is built at idle time after the first page renders because reading page one never needs it.
 */

interface DocumentText {
  citations: CitationResolver;
  floats: FloatResolver;
  pageText: PageTextCache;
}


export class DeferredHover {
  private preview: HoverPreview | null = null;

  constructor(
    private readonly ctx: ReaderContext,
    private readonly theme: ThemeController,
    private readonly citations: PreviewCitations,
    /** The paper's glossary, whose terms the preview underlines and explains. */
    private readonly glossary?: GlossaryStore,
  ) {
    ctx.eventBus.on(DOCUMENT_REPLACED, () => {
      if (!this.preview) { return; }
      const text = this.readText();
      this.preview.useText(text.citations, text.floats, text.pageText);
    });
  }

  /**
   * Closes the popup if the preview exists yet.
   */
  close(): void {
    this.preview?.close();
  }

  /**
   * Builds the preview once the browser is idle.
   */
  createWhenIdle(): void {
    requestIdleCallback(() => {
      const text = this.readText();
      this.preview = new HoverPreview(this.ctx, text.citations, text.floats, new DestPreview(this.ctx, this.theme), this.citations, text.pageText, this.glossary);
    });
  }

  // The reference list is located and captions are indexed in the background, so the first hover answers at once.
  private readText(): DocumentText {
    const pageText = new PageTextCache(this.ctx);
    const text = { citations: new CitationResolver(pageText), floats: new FloatResolver(pageText), pageText };
    if (this.ctx.prefs.hoverPreviews) { text.citations.warmUp(); text.floats.warmUp(); }
    return text;
  }
}
