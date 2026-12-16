// The viewer's requests to its host: numbers each one, keeps what to do with its answer and drops answers nobody waits for.
import { VIEWER_LIMITS, parseViewerMessage } from "../viewer/guard.js";
import type { HostToViewer, ViewerToHost } from "../viewer/protocol.js";

type Answer = Extract<HostToViewer, { requestId: string }>;
type Request = Extract<ViewerToHost, { requestId: string }>;
/** A request as its sender writes it; `send` adds the id. */
type Unsent<T> = T extends { requestId: string } ? Omit<T, "requestId"> : never;

export interface ViewerRequests {
  /** Posts `message`; `onAnswer` runs once with its answer, unless the returned function cancelled it first. */
  send(message: Unsent<Request>, onAnswer: (answer: Answer) => void): () => void;
  /** Hands an answer to the request it belongs to; one with an unknown id is ignored. */
  settle(answer: Answer): void;
  clear(): void;
}

/** Why the host would refuse `message`, in words. */
function describeRefusal(message: Request): string {
  if ("body" in message && message.body.length > VIEWER_LIMITS.body) {
    return `The note is too long: it has ${message.body.length.toLocaleString("en")} characters, and at most ${VIEWER_LIMITS.body.toLocaleString("en")} fit.`;
  }
  if (message.type === "bring.apply" && message.notes.length > VIEWER_LIMITS.notes) {
    return `At most ${VIEWER_LIMITS.notes.toLocaleString("en")} notes can be brought at a time. Leave some out and bring them next.`;
  }
  return "path" in message ? "LabShelf cannot use this file's name." : "LabShelf cannot do this for this source.";
}

export function createViewerRequests(post: (message: ViewerToHost) => void): ViewerRequests {
  const waiting = new Map<string, (answer: Answer) => void>();
  let count = 0;
  return {
    send(message, onAnswer) {
      const requestId = `r${++count}`;
      const request = { ...message, requestId } as Request;
      // The host gives a message its guard refuses no answer, so one is given here.
      if (!parseViewerMessage(request)) {
        onAnswer({ type: "failed", requestId, error: describeRefusal(request) });
        return () => {};
      }
      waiting.set(requestId, onAnswer);
      post(request);
      return () => { waiting.delete(requestId); };
    },
    settle(answer) {
      const onAnswer = waiting.get(answer.requestId);
      waiting.delete(answer.requestId);
      onAnswer?.(answer);
    },
    clear() { waiting.clear(); },
  };
}
