import { toggleCutaway, useCutawayOffer, useViewOptions } from '@/render/viewOptions';
import { Button, ToolButton } from '../kit';

const HINT = 'Lowers walls to 3 ft and hides roofs in your view, so tokens indoors stay visible; players see no change';

/**
 * Toggle of the DM's cutaway. Mount it only where the cutaway makes sense (3D view, not while viewing as
 * a player): the cutaway applies while a toggle is on screen and stays off otherwise.
 * `header` renders a header button instead of a canvas tool button.
 */
export function CutawayToggle({ header = false }: { header?: boolean }) {
  useCutawayOffer();
  const on = useViewOptions((s) => s.cutaway);
  return header ? (
    <Button icon="layers" label="Cutaway" active={on} title={HINT} onClick={toggleCutaway} />
  ) : (
    <ToolButton icon="layers" label="Cutaway" active={on} onClick={toggleCutaway} />
  );
}
