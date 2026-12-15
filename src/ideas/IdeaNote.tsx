import { useEffect, useRef, useState } from "react";
import "./ideas.css";

// The note on a trade idea: thesis, plan, what would prove it wrong.
// Typing is saved after a short pause, and at once when the box loses focus
// or the note closes, so a quick tab switch never drops the last words.
// Give it key={ideaId} so switching ideas starts a fresh box.

interface Props {
  value: string;
  onChange: (note: string) => void;
  /** Pause before saving, in ms. */
  delayMs?: number;
}

export function IdeaNote({ value, onChange, delayMs = 600 }: Props) {
  const [text, setText] = useState(value);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = useRef(onChange);
  save.current = onChange;

  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null) save.current(pending.current);
    pending.current = null;
  };

  // Saves what is left when the note closes (tab switch, idea closed).
  useEffect(() => flush, []);

  return (
    <label className="idea-note">
      <span className="idea-note-label">Note</span>
      <textarea
        value={text}
        placeholder="Thesis, plan, and what would prove it wrong."
        spellCheck
        onChange={(e) => {
          setText(e.target.value);
          pending.current = e.target.value;
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, delayMs);
        }}
        onBlur={flush}
      />
    </label>
  );
}
