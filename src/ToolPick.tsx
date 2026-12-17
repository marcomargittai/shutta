import { useState } from "react";
import { FI } from "./flowIcons";
import { Pop } from "./Pop";

/**
 * The Select button of the bottom tool pill, with a small ▾ (round 4, after CapCut): Move (V) and Hand (H) in one
 * place. The button shows the tool in use; Space-drag still pans whichever is on.
 */
export function ToolPick({ hand, on, onPick }: { hand: boolean; on: boolean; onPick: (t: "move" | "hand") => void }) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  return (
    <span className="fl-toolpick">
      <button className={`fl-tool${on ? " on" : ""}`} data-tip={hand ? "Hand  H" : "Select  V"} aria-label={hand ? "Hand" : "Select"} onClick={() => onPick(hand ? "hand" : "move")}>
        {hand ? FI.hand : FI.select}
      </button>
      <button className="fl-tool-more" data-tip="Move or Hand" aria-label="Choose the tool" onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>
        {FI.caret}
      </button>
      {menu ? (
        <Pop at={menu} side="above" onClose={() => setMenu(null)} keep=".fl-tool-more" className="menu fl-menu">
          <button className={hand ? "" : "check"} onClick={() => (setMenu(null), onPick("move"))}>
            {FI.select}
            <span className="fl-add-name">Move</span>
            <kbd>V</kbd>
          </button>
          <button className={hand ? "check" : ""} onClick={() => (setMenu(null), onPick("hand"))}>
            {FI.hand}
            <span className="fl-add-name">Hand</span>
            <kbd>H</kbd>
          </button>
        </Pop>
      ) : null}
    </span>
  );
}
