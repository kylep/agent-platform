import { useLayoutEffect, useRef } from "react";
import type { ChatLine } from "../../village3d/chat";

// The villagers' talk scrolling by in the corner. It follows the newest line
// until you scroll up, and picks up again when you scroll back down.
export default function ChatWindow({ lines }: { lines: ChatLine[] }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  if (!lines.length) return null;
  return (
    <div ref={box} className="village-chat" role="log" aria-label="Village chat" tabIndex={0}
         onScroll={(e) => {
           const el = e.currentTarget;
           follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
         }}>
      {lines.map((l) => (
        <p key={l.id} data-kind={l.kind}>
          {l.who && <><b data-who={l.who}>[{l.name}]</b> says: </>}{l.text}
        </p>
      ))}
    </div>
  );
}
