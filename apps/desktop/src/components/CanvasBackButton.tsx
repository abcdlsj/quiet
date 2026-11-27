import { ArrowLeft } from "lucide-react";
import { ICON_SM, ICON_STROKE } from "../ui/icons";

interface CanvasBackButtonProps {
  visible: boolean;
  previousTitle?: string | null;
  onBack: () => void;
}

/**
 * Minimalist titlebar back control shown only when navigation history has a
 * previous page to return to (`⌘[`).
 */
export function CanvasBackButton({
  visible,
  previousTitle,
  onBack,
}: CanvasBackButtonProps) {
  if (!visible) return null;

  const label = previousTitle ? `Back to ${previousTitle}` : "Back";

  return (
    <button
      type="button"
      className="icon-btn titlebar-subtle-btn canvas-back-btn"
      onClick={onBack}
      aria-label={label}
      title={`${label} (⌘[)`}
    >
      <ArrowLeft size={ICON_SM} strokeWidth={ICON_STROKE} />
    </button>
  );
}
