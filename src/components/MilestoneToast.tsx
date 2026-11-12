import { useEffect, useState } from "react";
import { Glyph } from "./ui";
import "./MilestoneToast.css";

interface Props {
  message: string;
  onDone: () => void;
}

export function MilestoneToast({ message, onDone }: Props) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(false);
      setTimeout(onDone, 300);
    }, 3000);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div className={`milestone-toast ${visible ? "milestone-toast-visible" : ""}`} role="status">
      <span className="milestone-toast-ic" aria-hidden="true">
        <Glyph name="target" size={16} />
      </span>
      {message}
    </div>
  );
}
